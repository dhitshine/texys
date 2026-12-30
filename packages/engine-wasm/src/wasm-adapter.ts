/**
 * Main-thread adapter implementing CompilerAdapter atop @siglum/engine primitives
 * and the TeXys accelerated TeXam Web Worker.
 *
 * Adapted from Siglum (https://github.com/SiglumProject/siglum, MIT License).
 * See LICENSE and THIRD_PARTY_NOTICES.md for full attribution.
 */

import {
  BundleManager,
  CTANFetcher,
  clearCTANCache,
  extractFontNames,
  listAllCachedPackages,
} from '@siglum/engine';
import type {
  CacheStats,
  CompileCallbacks,
  CompileRequest,
  CompileResult,
  CompilerAdapter,
  FileDelta,
  FileDeltaEntry,
  ProjectFileValue,
  TexEngine,
} from '@texys/compiler-core';
import {
  type ResolvedTexamAssets,
  type ResolvedTexysRuntime,
  resolveTexysRuntime,
  type TexysRuntimeEnv,
} from './runtime-config.js';
import type { WorkerInboundMessage, WorkerOutboundMessage } from './texys-worker.js';
import { type BundleDepsData, type FileManifest, normalizeProjectPath } from './worker-vfs.js';

const DEFAULT_RANGE_DEBOUNCE_MS = 10;
const DEFAULT_RANGE_COALESCE_GAP_BYTES = 64 * 1024;
const DEFAULT_INIT_TIMEOUT_MS = 30_000;
const LOCAL_FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc', '.pfb']);

function normalizeFontToken(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function collectLocalFontTokens(additionalFiles: Record<string, ProjectFileValue>): Set<string> {
  const tokens = new Set<string>();
  for (const rawPath of Object.keys(additionalFiles)) {
    const normalized = normalizeProjectPath(rawPath);
    const base = normalized.slice(normalized.lastIndexOf('/') + 1);
    const dotIdx = base.lastIndexOf('.');
    if (dotIdx <= 0) continue;
    const ext = base.slice(dotIdx).toLowerCase();
    if (!LOCAL_FONT_EXTENSIONS.has(ext)) continue;
    const stemToken = normalizeFontToken(base.slice(0, dotIdx));
    if (stemToken) tokens.add(stemToken);
  }
  return tokens;
}

export interface WorkerLike {
  onmessage: ((event: MessageEvent<WorkerOutboundMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: WorkerInboundMessage, transfer?: Transferable[]): void;
  terminate(): void;
}

export interface BundleManagerLike {
  fileManifest: FileManifest | null;
  packageMap: Record<string, string> | null;
  bundleDeps: BundleDepsData | null;
  bundleRegistry: Set<string> | null;
  loadManifest(): Promise<unknown>;
  loadBundleDeps(): Promise<unknown>;
  checkPackages(source: string, engine?: TexEngine): { packages: string[]; bundles: string[] };
  prescanForCtanPackages(
    source: string,
    engine?: TexEngine,
    additionalFiles?: Record<string, ProjectFileValue>,
    mainFile?: string,
    plannedBundles?: string[],
  ): { bundledPackages: string[]; ctanPackages: string[]; additionalBundles: string[] };
  loadBundle(bundleName: string): Promise<ArrayBuffer>;
  bundleExists(bundleName: string): boolean;
  getStats(): { bytesDownloaded: number; cacheHits: number; bundlesCached: number };
  clearCache(): void;
}

export interface CtanFetcherLike {
  resolveFontPackages(fontNames: string[]): Promise<{ packages: string[]; unresolved: string[] }>;
  lookupPackageForFile(fileName: string): Promise<string | null>;
  fetchPackage(
    packageName: string,
    options?: { tlYear?: number },
  ): Promise<{ files: Map<string, Uint8Array>; dependencies: string[]; notFound?: boolean } | null>;
  batchFetchPackages(
    packageNames: string[],
    options?: { concurrency: number },
  ): Promise<{ fetched: string[]; failed: string[]; skipped: string[] }>;
  getCachedFiles(): Record<string, Uint8Array>;
  getStats(): { fetchCount: number; mountedFiles: number };
  clearMountedFiles(): void;
}

export interface WasmCompilerAdapterOptions {
  runtimeEnv?: TexysRuntimeEnv;
  resolveRuntime?: (env?: TexysRuntimeEnv) => Promise<ResolvedTexysRuntime>;
  workerFactory?: () => WorkerLike;
  bundleManagerFactory?: (
    runtime: ResolvedTexysRuntime,
    onLog: (msg: string) => void,
  ) => BundleManagerLike;
  ctanFetcherFactory?: (
    runtime: ResolvedTexysRuntime,
    onLog: (msg: string) => void,
  ) => CtanFetcherLike;
  fetchImpl?: typeof fetch;
  enableCtan?: boolean;
  enableLazyFS?: boolean;
  maxRetries?: number;
  maxPasses?: number;
  eagerBundles?: string[] | Partial<Record<TexEngine, string[]>>;
  rangeDebounceMs?: number;
  rangeCoalesceGapBytes?: number;
  verbose?: boolean;
  onLog?: (msg: string) => void;
}

interface PendingCompile {
  requestId: string;
  callbacks?: CompileCallbacks;
  resolve: (result: CompileResult) => void;
  reject: (err: Error) => void;
}

interface PendingRangeRequest {
  requestId: string;
  start: number;
  end: number;
}

function collectOverlaidFormatBundles(
  fileManifest: FileManifest | null,
  texam: ResolvedTexamAssets,
): Set<string> {
  const bundles = new Set<string>();
  if (!fileManifest) return bundles;
  for (const fmt of [texam.formats.pdflatex, texam.formats.xelatex]) {
    const bundle = fileManifest[fmt.mountPath]?.bundle;
    if (bundle) bundles.add(bundle);
  }
  return bundles;
}

function createAbortError(message = 'Compilation cancelled'): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException(message, 'AbortError');
  }
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function absolutizeTexamAssets(assets: ResolvedTexamAssets, baseHref: string): ResolvedTexamAssets {
  const resolveUrl = (raw: string) => new URL(raw, baseHref).href;
  return {
    ...assets,
    baseUrl: resolveUrl(assets.baseUrl),
    manifestUrl: resolveUrl(assets.manifestUrl),
    modules: {
      pdftex: {
        wasmUrl: resolveUrl(assets.modules.pdftex.wasmUrl),
        jsUrl: resolveUrl(assets.modules.pdftex.jsUrl),
      },
      xetex: {
        wasmUrl: resolveUrl(assets.modules.xetex.wasmUrl),
        jsUrl: resolveUrl(assets.modules.xetex.jsUrl),
      },
      xdvipdfmx: {
        wasmUrl: resolveUrl(assets.modules.xdvipdfmx.wasmUrl),
        jsUrl: resolveUrl(assets.modules.xdvipdfmx.jsUrl),
      },
      bibtex8: {
        wasmUrl: resolveUrl(assets.modules.bibtex8.wasmUrl),
        jsUrl: resolveUrl(assets.modules.bibtex8.jsUrl),
      },
    },
    formats: {
      pdflatex: {
        ...assets.formats.pdflatex,
        url: resolveUrl(assets.formats.pdflatex.url),
      },
      xelatex: {
        ...assets.formats.xelatex,
        url: resolveUrl(assets.formats.xelatex.url),
      },
    },
  };
}

export class WasmCompilerAdapter implements CompilerAdapter {
  private readonly options: WasmCompilerAdapterOptions;
  private readonly fetchImpl: typeof fetch;
  private readonly onLog: (msg: string) => void;
  private readonly rangeDebounceMs: number;
  private readonly rangeCoalesceGapBytes: number;

  private runtime: ResolvedTexysRuntime | null = null;
  private bundleManager: BundleManagerLike | null = null;
  private ctanFetcher: CtanFetcherLike | null = null;
  private enableCtan = false;

  private worker: WorkerLike | null = null;
  private workerReady = false;
  private initPromise: Promise<void> | null = null;
  private workerInitPromise: Promise<void> | null = null;

  private nextRequestId = 0;
  private compileGeneration = 0;
  private pendingPreCompile: { generation: number; reject: (err: Error) => void } | null = null;
  private activeCompile: PendingCompile | null = null;
  private readonly pendingClearCache = new Map<
    string,
    { resolve: () => void; reject: (err: Error) => void }
  >();
  private readonly pendingCacheStats = new Map<
    string,
    { resolve: (stats: { formatBytes: number; formatCount: number; bundleBytes: number }) => void }
  >();

  private readonly projectSnapshots = new Map<string, Map<string, FileDeltaEntry>>();
  private readonly workerSyncedHashes = new Map<string, Map<string, string>>();

  private readonly pendingRangeRequests = new Map<string, PendingRangeRequest[]>();
  private rangeRequestTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: WasmCompilerAdapterOptions = {}) {
    this.options = options;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.onLog = options.onLog ?? (() => {});
    this.rangeDebounceMs = options.rangeDebounceMs ?? DEFAULT_RANGE_DEBOUNCE_MS;
    this.rangeCoalesceGapBytes = options.rangeCoalesceGapBytes ?? DEFAULT_RANGE_COALESCE_GAP_BYTES;
  }

  async init(onProgress?: (stage: string, detail?: string) => void): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.doInit(onProgress).catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async doInit(onProgress?: (stage: string, detail?: string) => void): Promise<void> {
    onProgress?.('runtime', 'Resolving TeX Live runtime...');
    const resolveRuntimeFn = this.options.resolveRuntime ?? resolveTexysRuntime;
    this.runtime = await resolveRuntimeFn(this.options.runtimeEnv);
    this.enableCtan = this.options.enableCtan ?? this.runtime.ctanProxyUrl !== null;

    this.bundleManager = this.options.bundleManagerFactory
      ? this.options.bundleManagerFactory(this.runtime, this.onLog)
      : (new BundleManager({
          bundleBase: this.runtime.bundlesUrl,
          onLog: this.onLog,
        }) as unknown as BundleManagerLike);

    this.ctanFetcher = this.options.ctanFetcherFactory
      ? this.options.ctanFetcherFactory(this.runtime, this.onLog)
      : (new CTANFetcher({
          proxyUrl: this.runtime.ctanProxyUrl ?? undefined,
          bundlesUrl: this.runtime.bundlesUrl,
          xzwasmUrl: this.runtime.xzwasmUrl,
          onLog: this.onLog,
        }) as unknown as CtanFetcherLike);

    onProgress?.('loading', 'Loading compiler manifests...');
    const bundleManager = this.bundleManager;
    await bundleManager.loadManifest().then(() => bundleManager.loadBundleDeps());

    onProgress?.('worker', 'Starting compiler worker...');
    await this.ensureWorkerReady();
    onProgress?.('ready', 'Compiler ready');
  }

  getRuntimeKey(): string {
    return this.runtime?.releaseId ?? '';
  }

  getRuntimeWarmupUrls(engine: TexEngine = 'pdflatex'): string[] {
    if (!this.runtime) return [];
    const { bundlesUrl, texam, xzwasmUrl } = this.runtime;
    const engineUrls =
      engine === 'xelatex'
        ? [
            texam.modules.xetex.jsUrl,
            texam.modules.xetex.wasmUrl,
            texam.modules.xdvipdfmx.jsUrl,
            texam.modules.xdvipdfmx.wasmUrl,
            texam.formats.xelatex.url,
          ]
        : [texam.modules.pdftex.jsUrl, texam.modules.pdftex.wasmUrl, texam.formats.pdflatex.url];
    return [
      texam.manifestUrl,
      ...engineUrls,
      texam.modules.bibtex8.jsUrl,
      texam.modules.bibtex8.wasmUrl,
      xzwasmUrl,
      `${bundlesUrl}/bundles.json`,
      `${bundlesUrl}/file-manifest.json`,
      `${bundlesUrl}/package-deps.json`,
      `${bundlesUrl}/file-to-package.json`,
      `${bundlesUrl}/font-name-to-package.json`,
    ];
  }

  private getEagerBundles(engine: TexEngine): string[] {
    const eager = this.options.eagerBundles;
    if (!eager) return [];
    if (Array.isArray(eager)) return eager;
    return eager[engine] ?? [];
  }

  private async ensureWorkerReady(): Promise<void> {
    if (this.worker && this.workerReady) return;
    if (this.workerInitPromise) return this.workerInitPromise;

    this.workerInitPromise = this.spawnWorker().finally(() => {
      this.workerInitPromise = null;
    });
    return this.workerInitPromise;
  }

  private async spawnWorker(): Promise<void> {
    if (!this.runtime || !this.bundleManager) {
      throw new Error('WasmCompilerAdapter must be initialized before spawning worker.');
    }

    const worker: WorkerLike = this.options.workerFactory
      ? this.options.workerFactory()
      : (new Worker(new URL('./texys-worker.ts', import.meta.url), {
          type: 'module',
        }) as unknown as WorkerLike);

    this.worker = worker;
    this.workerReady = false;
    this.workerSyncedHashes.clear();

    const baseHref = typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
    const texam = absolutizeTexamAssets(this.runtime.texam, baseHref);

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const cleanupFailedWorker = () => {
        if (this.worker === worker) {
          this.worker = null;
          this.workerReady = false;
          this.workerSyncedHashes.clear();
        }
        worker.terminate();
      };

      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupFailedWorker();
        reject(new Error('Texys worker initialization timed out'));
      }, DEFAULT_INIT_TIMEOUT_MS);

      worker.onmessage = (event: MessageEvent<WorkerOutboundMessage>) => {
        const msg = event.data;
        if (msg.type === 'ready') {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          this.workerReady = true;
          worker.onmessage = (e) => this.handleWorkerMessage(worker, e);
          resolve();
        } else if (msg.type === 'init-error') {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          cleanupFailedWorker();
          reject(new Error(msg.error));
        } else {
          this.handleWorkerMessage(worker, event);
        }
      };

      worker.onerror = (event: ErrorEvent) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this.handleWorkerError(worker, event);
        reject(new Error(event.message || 'Worker error during initialization'));
      };

      const { runtime, bundleManager } = this;
      if (!runtime || !bundleManager) {
        clearTimeout(timeout);
        reject(new Error('Compiler adapter is not initialized'));
        return;
      }

      worker.postMessage({
        type: 'init',
        texam,
        bundlesUrl: runtime.bundlesUrl,
        runtimeKey: runtime.releaseId,
        manifest: bundleManager.fileManifest ?? {},
        packageMapData: bundleManager.packageMap ?? {},
        bundleDepsData: bundleManager.bundleDeps ?? {
          engines: {},
          bundles: {},
          deferred: [],
        },
        bundleRegistryData: bundleManager.bundleRegistry ? [...bundleManager.bundleRegistry] : [],
        verbose: this.options.verbose ?? false,
      });
    });
  }

  private handleWorkerMessage(
    sourceWorker: WorkerLike,
    event: MessageEvent<WorkerOutboundMessage>,
  ): void {
    if (this.worker !== sourceWorker) return;
    const msg = event.data;

    switch (msg.type) {
      case 'compile-progress':
        if (this.activeCompile?.requestId === msg.requestId) {
          this.activeCompile.callbacks?.onProgress?.(msg.stage, msg.detail);
        }
        break;

      case 'compile-log':
        if (this.activeCompile?.requestId === msg.requestId) {
          this.activeCompile.callbacks?.onLog?.(msg.chunk);
        }
        break;

      case 'compile-intermediate-pdf':
        if (this.activeCompile?.requestId === msg.requestId) {
          this.activeCompile.callbacks?.onIntermediatePdf?.(msg.pdf, msg.pass);
        }
        break;

      case 'compile-result':
        if (this.activeCompile?.requestId === msg.requestId) {
          const pending = this.activeCompile;
          this.activeCompile = null;
          pending.resolve(msg.result);
        }
        break;

      case 'bundle-fetch-request':
        void this.handleBundleFetchRequest(sourceWorker, msg.requestId, msg.bundleName);
        break;

      case 'range-fetch-request':
        this.queueRangeRequest(msg.requestId, msg.bundleName, msg.start, msg.end);
        break;

      case 'ctan-fetch-request':
        void this.handleCtanFetchRequest(
          sourceWorker,
          msg.requestId,
          msg.packageName,
          msg.fileName,
          msg.tlYear,
        );
        break;

      case 'clear-cache-result': {
        const pending = this.pendingClearCache.get(msg.requestId);
        if (pending) {
          this.pendingClearCache.delete(msg.requestId);
          if (msg.success) pending.resolve();
          else pending.reject(new Error(msg.error ?? 'Failed to clear cache'));
        }
        break;
      }

      case 'cache-stats-result': {
        const pending = this.pendingCacheStats.get(msg.requestId);
        if (pending) {
          this.pendingCacheStats.delete(msg.requestId);
          pending.resolve({
            formatBytes: msg.formatBytes,
            formatCount: msg.formatCount,
            bundleBytes: msg.bundleBytes,
          });
        }
        break;
      }
    }
  }

  private handleWorkerError(sourceWorker: WorkerLike, event: ErrorEvent): void {
    if (this.worker !== sourceWorker) return;
    const error = new Error(`Worker error: ${event.message || 'unknown error'}`);
    this.onLog(error.message);

    if (this.activeCompile) {
      const pending = this.activeCompile;
      this.activeCompile = null;
      pending.reject(error);
    }
    for (const pending of this.pendingClearCache.values()) {
      pending.reject(error);
    }
    this.pendingClearCache.clear();
    for (const pending of this.pendingCacheStats.values()) {
      pending.resolve({ formatBytes: 0, formatCount: 0, bundleBytes: 0 });
    }
    this.pendingCacheStats.clear();

    this.worker.terminate();
    this.worker = null;
    this.workerReady = false;
    this.workerSyncedHashes.clear();
  }

  private async handleBundleFetchRequest(
    sourceWorker: WorkerLike,
    requestId: string,
    bundleName: string,
  ): Promise<void> {
    if (!this.bundleManager) return;
    try {
      const bundleData = await this.bundleManager.loadBundle(bundleName);
      if (this.worker !== sourceWorker) return;
      const copy = bundleData.slice(0);
      sourceWorker.postMessage(
        {
          type: 'bundle-fetch-response',
          requestId,
          bundleName,
          success: true,
          bundleData: copy,
        },
        [copy],
      );
    } catch (err) {
      if (this.worker !== sourceWorker) return;
      sourceWorker.postMessage({
        type: 'bundle-fetch-response',
        requestId,
        bundleName,
        success: false,
        error: (err as Error).message,
      });
    }
  }

  private async handleCtanFetchRequest(
    sourceWorker: WorkerLike,
    requestId: string,
    packageName: string,
    fileName: string,
    tlYear?: number | null,
  ): Promise<void> {
    if (!this.ctanFetcher) return;
    try {
      let actualPackage = packageName;
      if (fileName) {
        const mapped = await this.ctanFetcher.lookupPackageForFile(fileName);
        if (mapped && mapped !== packageName) actualPackage = mapped;
      }

      const result = await this.ctanFetcher.fetchPackage(actualPackage, {
        tlYear: tlYear ?? undefined,
      });
      if (this.worker !== sourceWorker) return;
      if (!result) {
        sourceWorker.postMessage({
          type: 'ctan-fetch-response',
          requestId,
          packageName,
          success: false,
          error: 'Package not found',
        });
        return;
      }

      const files: Record<string, Uint8Array> = {};
      const transfer: Transferable[] = [];
      for (const [path, data] of result.files) {
        const copy = data.slice();
        files[path] = copy;
        transfer.push(copy.buffer);
      }

      sourceWorker.postMessage(
        {
          type: 'ctan-fetch-response',
          requestId,
          packageName,
          success: true,
          files,
        },
        transfer,
      );
    } catch (err) {
      if (this.worker !== sourceWorker) return;
      sourceWorker.postMessage({
        type: 'ctan-fetch-response',
        requestId,
        packageName,
        success: false,
        error: (err as Error).message,
      });
    }
  }

  private queueRangeRequest(
    requestId: string,
    bundleName: string,
    start: number,
    end: number,
  ): void {
    let queue = this.pendingRangeRequests.get(bundleName);
    if (!queue) {
      queue = [];
      this.pendingRangeRequests.set(bundleName, queue);
    }
    queue.push({ requestId, start, end });

    if (this.rangeRequestTimer) clearTimeout(this.rangeRequestTimer);
    this.rangeRequestTimer = setTimeout(() => {
      void this.flushRangeRequests();
    }, this.rangeDebounceMs);
  }

  private coalesceRanges(requests: PendingRangeRequest[]): PendingRangeRequest[][] {
    if (requests.length <= 1) return requests.length === 1 ? [[requests[0]]] : [];
    const sorted = [...requests].sort((a, b) => a.start - b.start);
    const groups: PendingRangeRequest[][] = [];
    let current = [sorted[0]];
    let groupEnd = sorted[0].end;

    for (let i = 1; i < sorted.length; i += 1) {
      const req = sorted[i];
      if (req.start <= groupEnd + this.rangeCoalesceGapBytes) {
        current.push(req);
        groupEnd = Math.max(groupEnd, req.end);
      } else {
        groups.push(current);
        current = [req];
        groupEnd = req.end;
      }
    }
    groups.push(current);
    return groups;
  }

  private async flushRangeRequests(): Promise<void> {
    this.rangeRequestTimer = null;
    const workerAtFlush = this.worker;
    const runtime = this.runtime;
    if (!workerAtFlush || !runtime) {
      this.pendingRangeRequests.clear();
      return;
    }

    const batch = [...this.pendingRangeRequests.entries()];
    this.pendingRangeRequests.clear();

    for (const [bundleName, requests] of batch) {
      const groups = this.coalesceRanges(requests);
      for (const group of groups) {
        const fetchStart = Math.min(...group.map((r) => r.start));
        const fetchEnd = Math.max(...group.map((r) => r.end));
        try {
          const response = await this.fetchImpl(`${runtime.bundlesUrl}/${bundleName}.raw`, {
            headers: { Range: `bytes=${fetchStart}-${fetchEnd - 1}` },
          });
          if (response.status !== 206 && response.status !== 200) {
            throw new Error(`Range request failed with HTTP ${response.status}`);
          }
          const fullData = new Uint8Array(await response.arrayBuffer());
          if (this.worker !== workerAtFlush) return;

          for (const req of group) {
            const offset = response.status === 200 ? req.start : req.start - fetchStart;
            const length = req.end - req.start;
            const slice = fullData.slice(offset, offset + length);
            if (slice.byteLength !== length) {
              throw new Error(`Incomplete range response for ${bundleName}`);
            }
            workerAtFlush.postMessage(
              {
                type: 'range-fetch-response',
                requestId: req.requestId,
                bundleName,
                start: req.start,
                end: req.end,
                success: true,
                data: slice,
              },
              [slice.buffer],
            );
          }
        } catch (err) {
          if (this.worker !== workerAtFlush) return;
          for (const req of group) {
            workerAtFlush.postMessage({
              type: 'range-fetch-response',
              requestId: req.requestId,
              bundleName,
              start: req.start,
              end: req.end,
              success: false,
              error: (err as Error).message,
            });
          }
        }
      }
    }
  }

  async syncProjectFiles(projectId: string, delta: FileDelta): Promise<void> {
    let snapshot = this.projectSnapshots.get(projectId);
    if (!snapshot) {
      snapshot = new Map<string, FileDeltaEntry>();
      this.projectSnapshots.set(projectId, snapshot);
    }

    let syncedHashes = this.workerSyncedHashes.get(projectId);
    if (!syncedHashes) {
      syncedHashes = new Map<string, string>();
      this.workerSyncedHashes.set(projectId, syncedHashes);
    }

    const effectiveUpsert: FileDelta['upsert'] = {};
    const effectiveRemove: string[] = [];

    for (const [rawPath, entry] of Object.entries(delta.upsert)) {
      const normalized = normalizeProjectPath(rawPath);
      snapshot.set(normalized, entry);
      if (syncedHashes.get(normalized) !== entry.hash) {
        effectiveUpsert[normalized] = entry;
      }
    }

    for (const rawPath of delta.remove) {
      const normalized = normalizeProjectPath(rawPath);
      snapshot.delete(normalized);
      if (syncedHashes.has(normalized)) {
        effectiveRemove.push(normalized);
      }
    }

    if (
      this.worker &&
      this.workerReady &&
      (Object.keys(effectiveUpsert).length > 0 || effectiveRemove.length > 0)
    ) {
      this.worker.postMessage({
        type: 'sync-files',
        projectId,
        delta: { upsert: effectiveUpsert, remove: effectiveRemove },
      });
      for (const [path, entry] of Object.entries(effectiveUpsert)) {
        syncedHashes.set(path, entry.hash);
      }
      for (const path of effectiveRemove) {
        syncedHashes.delete(path);
      }
    }
  }

  private ensureProjectSynced(projectId: string): void {
    const snapshot = this.projectSnapshots.get(projectId);
    if (!snapshot || !this.worker || !this.workerReady) return;

    let syncedHashes = this.workerSyncedHashes.get(projectId);
    if (!syncedHashes) {
      syncedHashes = new Map<string, string>();
      this.workerSyncedHashes.set(projectId, syncedHashes);
    }

    const upsert: FileDelta['upsert'] = {};
    const remove: string[] = [];

    for (const [path, entry] of snapshot.entries()) {
      if (syncedHashes.get(path) !== entry.hash) {
        upsert[path] = entry;
      }
    }
    for (const path of syncedHashes.keys()) {
      if (!snapshot.has(path)) {
        remove.push(path);
      }
    }

    if (Object.keys(upsert).length > 0 || remove.length > 0) {
      this.worker.postMessage({
        type: 'sync-files',
        projectId,
        delta: { upsert, remove },
      });
      for (const [path, entry] of Object.entries(upsert)) {
        syncedHashes.set(path, entry.hash);
      }
      for (const path of remove) {
        syncedHashes.delete(path);
      }
    }
  }

  compile(request: CompileRequest, callbacks?: CompileCallbacks): Promise<CompileResult> {
    const myGen = ++this.compileGeneration;

    if (this.pendingPreCompile) {
      const prev = this.pendingPreCompile;
      this.pendingPreCompile = null;
      prev.reject(createAbortError('Compilation superseded by a newer request'));
    }
    if (this.activeCompile) {
      const prev = this.activeCompile;
      this.activeCompile = null;
      prev.reject(createAbortError('Compilation superseded by a newer request'));
    }

    const assertActive = () => {
      if (this.compileGeneration !== myGen) {
        throw createAbortError();
      }
    };

    return new Promise<CompileResult>((resolve, reject) => {
      this.pendingPreCompile = { generation: myGen, reject };

      void (async () => {
        try {
          if (!this.runtime || !this.bundleManager || !this.ctanFetcher) {
            await this.init(callbacks?.onProgress);
            assertActive();
          }
          await this.ensureWorkerReady();
          assertActive();

          this.ensureProjectSynced(request.projectId);

          const snapshot = this.projectSnapshots.get(request.projectId);
          const normalizedMain = normalizeProjectPath(request.mainFile);
          const mainEntry = snapshot?.get(normalizedMain);
          const mainSource = typeof mainEntry?.content === 'string' ? mainEntry.content : '';

          const additionalFiles: Record<string, ProjectFileValue> = {};
          if (snapshot) {
            for (const [path, entry] of snapshot.entries()) {
              if (path !== normalizedMain) additionalFiles[path] = entry.content;
            }
          }

          const bundleManager = this.bundleManager;
          const ctanFetcher = this.ctanFetcher;
          if (!bundleManager || !ctanFetcher) {
            throw new Error('Compiler adapter is not initialized');
          }

          const { bundles } = bundleManager.checkPackages(mainSource, request.engine);
          const eagerBundles = this.getEagerBundles(request.engine);
          const { ctanPackages, additionalBundles = [] } = bundleManager.prescanForCtanPackages(
            mainSource,
            request.engine,
            additionalFiles,
            normalizedMain,
            bundles,
          );

          if (this.enableCtan) {
            const pendingCtan = [...ctanPackages];
            if (request.engine === 'xelatex') {
              const localFontTokens = collectLocalFontTokens(additionalFiles);
              const fontNames = extractFontNames(mainSource, additionalFiles).filter((name) => {
                const token = normalizeFontToken(name);
                return token.length === 0 || !localFontTokens.has(token);
              });
              if (fontNames.length > 0) {
                const { packages } = await ctanFetcher.resolveFontPackages(fontNames);
                assertActive();
                for (const pkg of packages) {
                  if (!pendingCtan.includes(pkg)) pendingCtan.push(pkg);
                }
              }
            }
            if (pendingCtan.length > 0) {
              callbacks?.onProgress?.('ctan', `Fetching packages (${pendingCtan.join(', ')})...`);
              await ctanFetcher
                .batchFetchPackages(pendingCtan, { concurrency: 1 })
                .catch(() => undefined);
              assertActive();
            }
          }

          assertActive();
          if (!this.worker || !this.workerReady) {
            throw createAbortError();
          }

          const overlaidFormatBundles = this.runtime
            ? collectOverlaidFormatBundles(bundleManager.fileManifest, this.runtime.texam)
            : new Set<string>();
          const bundleNames = [
            ...new Set([...bundles, ...eagerBundles, ...additionalBundles]),
          ].filter((b) => !overlaidFormatBundles.has(b));
          const deferredBundleNames = (bundleManager.bundleDeps?.deferred ?? []).filter(
            (b) =>
              !overlaidFormatBundles.has(b) &&
              !eagerBundles.includes(b) &&
              !(request.engine === 'xelatex' && b === 'cm-super'),
          );
          const ctanFiles = ctanFetcher.getCachedFiles();
          const requestId = String(++this.nextRequestId);

          if (this.pendingPreCompile?.generation === myGen) {
            this.pendingPreCompile = null;
          }
          this.activeCompile = { requestId, callbacks, resolve, reject };
          this.worker.postMessage({
            type: 'compile',
            requestId,
            request,
            bundleNames,
            deferredBundleNames,
            ctanFiles,
            enableCtan: this.enableCtan,
            enableLazyFS: this.options.enableLazyFS ?? true,
            maxRetries: this.options.maxRetries,
            maxPasses: this.options.maxPasses,
          });
        } catch (err) {
          if (this.pendingPreCompile?.generation === myGen) {
            this.pendingPreCompile = null;
            reject(err as Error);
          } else if (this.activeCompile?.resolve === resolve) {
            this.activeCompile = null;
            reject(err as Error);
          }
        }
      })();
    });
  }

  async cancel(): Promise<void> {
    this.compileGeneration += 1;

    if (this.rangeRequestTimer) {
      clearTimeout(this.rangeRequestTimer);
      this.rangeRequestTimer = null;
    }
    this.pendingRangeRequests.clear();

    const abortErr = createAbortError();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      this.workerReady = false;
      this.workerInitPromise = null;
      this.workerSyncedHashes.clear();
    }

    if (this.pendingPreCompile) {
      const pending = this.pendingPreCompile;
      this.pendingPreCompile = null;
      pending.reject(abortErr);
    }

    if (this.activeCompile) {
      const pending = this.activeCompile;
      this.activeCompile = null;
      pending.reject(abortErr);
    }

    for (const pending of this.pendingClearCache.values()) {
      pending.reject(abortErr);
    }
    this.pendingClearCache.clear();
    for (const pending of this.pendingCacheStats.values()) {
      pending.resolve({ formatBytes: 0, formatCount: 0, bundleBytes: 0 });
    }
    this.pendingCacheStats.clear();
  }

  async clearCache(scope: 'formats' | 'all' = 'all'): Promise<void> {
    const worker = this.worker;
    if (worker && this.workerReady) {
      const requestId = String(++this.nextRequestId);
      await new Promise<void>((resolve, reject) => {
        this.pendingClearCache.set(requestId, { resolve, reject });
        worker.postMessage({ type: 'clear-cache', requestId, scope });
      });
    }

    if (scope === 'all') {
      this.bundleManager?.clearCache();
      this.ctanFetcher?.clearMountedFiles();
      try {
        await clearCTANCache();
      } catch {
        // Ignore storage cleanup errors when IndexedDB/OPFS is unavailable.
      }
    }
  }

  async getCacheStats(): Promise<CacheStats> {
    let formatBytes = 0;
    let formatCount = 0;
    let workerBundleBytes = 0;

    const worker = this.worker;
    if (worker && this.workerReady) {
      const requestId = String(++this.nextRequestId);
      const workerStats = await new Promise<{
        formatBytes: number;
        formatCount: number;
        bundleBytes: number;
      }>((resolve) => {
        this.pendingCacheStats.set(requestId, { resolve });
        worker.postMessage({ type: 'cache-stats', requestId });
      });
      formatBytes = workerStats.formatBytes;
      formatCount = workerStats.formatCount;
      workerBundleBytes = workerStats.bundleBytes;
    }

    const managerStats = this.bundleManager?.getStats();
    const bundleBytes = Math.max(workerBundleBytes, managerStats?.bytesDownloaded ?? 0);

    let packageBytes = 0;
    try {
      const pkgs = await listAllCachedPackages();
      packageBytes = Array.isArray(pkgs) ? pkgs.length * 1024 : 0;
    } catch {
      packageBytes = 0;
    }

    const totalBytes = bundleBytes + packageBytes + formatBytes;
    return {
      bundleBytes,
      packageBytes,
      formatBytes,
      formatCount,
      totalBytes,
      offlineReady: (managerStats?.bundlesCached ?? 0) > 0 || workerBundleBytes > 0,
    };
  }

  dispose(): void {
    void this.cancel();
    this.projectSnapshots.clear();
    this.bundleManager?.clearCache();
    this.ctanFetcher?.clearMountedFiles();
  }
}
