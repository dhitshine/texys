/**
 * Texys accelerated BusyTeX Web Worker & testable controller.
 *
 * Adapted from Siglum (https://github.com/SiglumProject/siglum, MIT License)
 * and BusyTeX (https://github.com/busytex/busytex, MIT License).
 * See LICENSE and THIRD_PARTY_NOTICES.md for full attribution.
 */

import {
  type CompileRequest,
  type CompileResult,
  computePreambleCacheKey,
  type Diagnostic,
  detectBiberRequired,
  extractPreambleDependencyGraph,
  type FileDelta,
  type FileDeltaEntry,
  type FormatCacheStatus,
  type ProjectFileValue,
  padStrippedPreambleLines,
  parseTexLog,
  sha256Hex,
  type TexEngine,
} from '@texys/compiler-core';
import {
  type CachedFormatEntry,
  createOpfsOrIdbDiskBackend,
  FormatCacheStore,
} from './format-cache.js';
import {
  shouldRunAnotherTexPass,
  shouldRunBibtex,
  shouldRunXdvipdfmx,
  shouldUseFormatCache,
} from './pass-planner.js';
import {
  type BundleDepsData,
  type BundleMeta,
  type BusyTeXModule,
  buildMainDocBase,
  buildManifestIndex,
  CUSTOM_FMT_PATH,
  collectAuxFiles,
  collectSideEffectFiles,
  configureTexEnvironment,
  DEFAULT_PDFLATEX_FMT,
  DEFAULT_XELATEX_FMT,
  destroyBusyTeXModule,
  type EmbeddedIcuData,
  ensureDirectoryPath,
  extractAllMissingFiles,
  extractEmbeddedIcuCnvalias,
  type FileManifest,
  type FinalizeOutput,
  fileExists,
  getPackageFromFile,
  injectKernelCompatShim,
  injectMicrotypeWorkaround,
  type ManifestIndex,
  normalizeProjectPath,
  readFileBytes,
  readFileUtf8,
  resetWorkFS,
  restoreAuxFiles,
  restoreSideEffectFiles,
  snapshotWorkTree,
  TexysVfs,
} from './worker-vfs.js';

const DEFAULT_MAX_RETRIES = 15;
const DEFAULT_MAX_PASSES = 3;
const MAX_MERKLE_PDF_ENTRIES = 8;
export const DEFAULT_MAX_BUNDLE_DISK_BYTES = 250 * 1024 * 1024;
const BUNDLE_CACHE_DIR = 'bundle-cache';
const BUNDLE_FILES_DIR = 'bundles';
const BUNDLE_INDEX_FILE = 'index.json';
const BUNDLE_FETCH_TIMEOUT_MS = 60_000;
export const BUNDLE_NETWORK_TIMEOUT_MS = 12_000;
const RANGE_FETCH_TIMEOUT_MS = 30_000;
const CTAN_FETCH_TIMEOUT_MS = 60_000;

export interface BundleDiskIndexEntry {
  fileName: string;
  byteSize: number;
  lastUsedAt: number;
}

export interface OpfsFileHandleLike {
  getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; text(): Promise<string> }>;
  createWritable(): Promise<{
    write(data: BufferSource | string): Promise<void>;
    close(): Promise<void>;
  }>;
}

export interface OpfsDirectoryHandleLike {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<OpfsDirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandleLike>;
  removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>;
  keys?(): AsyncIterable<string>;
}

function shortHashHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function sanitizeCachePrefix(runtimeKey: string, bundlesUrl: string): string {
  const trimmedKey = runtimeKey.trim();
  if (trimmedKey) {
    const slug = trimmedKey
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^[-._]+|[-._]+$/g, '')
      .slice(0, 48);
    if (slug && slug === trimmedKey) {
      return `${slug}-`;
    }
    return `${slug || 'runtime'}-${shortHashHex(trimmedKey)}-`;
  }

  const releaseMatch = bundlesUrl.match(/\/releases\/(tl2026-[a-f0-9]{16})(?:\/|$)/)?.[1];
  if (releaseMatch) {
    return `${releaseMatch}-`;
  }

  const trimmedUrl = bundlesUrl.trim();
  if (trimmedUrl) {
    return `custom-${shortHashHex(trimmedUrl)}-`;
  }

  return 'default-';
}

export async function maybeGunzipArrayBuffer(raw: ArrayBuffer): Promise<ArrayBuffer> {
  const u8 = new Uint8Array(raw);
  if (u8.byteLength >= 2 && u8[0] === 0x1f && u8[1] === 0x8b) {
    return new Response(
      new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer();
  }
  return raw;
}

export class OpfsBundleDiskCache {
  private readonly getRootDirectory: () => Promise<OpfsDirectoryHandleLike>;
  private readonly maxBytes: number;
  private readonly now: () => number;
  private lastTimestamp = 0;
  private queue: Promise<void> = Promise.resolve();

  constructor(options: {
    getRootDirectory: () => Promise<OpfsDirectoryHandleLike>;
    maxBytes?: number;
    now?: () => number;
  }) {
    this.getRootDirectory = options.getRootDirectory;
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_BUNDLE_DISK_BYTES;
    this.now = options.now ?? (() => Date.now());
  }

  private nextTimestamp(): number {
    const current = this.now();
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, current);
    return this.lastTimestamp;
  }

  private enqueue<T>(task: () => Promise<T>, fallback: T): Promise<T> {
    const next = this.queue.then(task, task).catch(() => fallback);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readIndex(cacheDir: OpfsDirectoryHandleLike): Promise<BundleDiskIndexEntry[]> {
    try {
      const handle = await cacheDir.getFileHandle(BUNDLE_INDEX_FILE, { create: false });
      const file = await handle.getFile();
      const parsed: unknown = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (entry): entry is BundleDiskIndexEntry =>
          Boolean(entry) &&
          typeof entry === 'object' &&
          typeof (entry as BundleDiskIndexEntry).fileName === 'string' &&
          typeof (entry as BundleDiskIndexEntry).byteSize === 'number' &&
          Number.isFinite((entry as BundleDiskIndexEntry).byteSize) &&
          (entry as BundleDiskIndexEntry).byteSize >= 0 &&
          typeof (entry as BundleDiskIndexEntry).lastUsedAt === 'number' &&
          Number.isFinite((entry as BundleDiskIndexEntry).lastUsedAt),
      );
    } catch {
      return [];
    }
  }

  private async writeIndex(
    cacheDir: OpfsDirectoryHandleLike,
    entries: BundleDiskIndexEntry[],
  ): Promise<void> {
    const handle = await cacheDir.getFileHandle(BUNDLE_INDEX_FILE, { create: true });
    const writable = await handle.createWritable();
    await writable.write(JSON.stringify(entries));
    await writable.close();
  }

  get(fileName: string): Promise<ArrayBuffer | null> {
    return this.enqueue(async () => {
      const root = await this.getRootDirectory();
      const cacheDir = await root.getDirectoryHandle(BUNDLE_CACHE_DIR, { create: false });
      const bundlesDir = await cacheDir.getDirectoryHandle(BUNDLE_FILES_DIR, { create: false });
      const handle = await bundlesDir.getFileHandle(fileName, { create: false });
      const file = await handle.getFile();
      const data = await file.arrayBuffer();
      if (data.byteLength === 0) return null;

      try {
        const entries = await this.readIndex(cacheDir);
        const now = this.nextTimestamp();
        const existing = entries.find((entry) => entry.fileName === fileName);
        if (existing) {
          existing.byteSize = data.byteLength;
          existing.lastUsedAt = now;
        } else {
          entries.push({ fileName, byteSize: data.byteLength, lastUsedAt: now });
        }
        await this.writeIndex(cacheDir, entries);
      } catch {
        // Best-effort LRU metadata update.
      }
      return data;
    }, null);
  }

  put(fileName: string, data: ArrayBuffer): Promise<void> {
    return this.enqueue(async () => {
      if (data.byteLength === 0 || data.byteLength > this.maxBytes) return;
      const root = await this.getRootDirectory();
      const cacheDir = await root.getDirectoryHandle(BUNDLE_CACHE_DIR, { create: true });
      const bundlesDir = await cacheDir.getDirectoryHandle(BUNDLE_FILES_DIR, { create: true });

      const entries = (await this.readIndex(cacheDir)).filter((e) => e.fileName !== fileName);
      let totalBytes = entries.reduce((sum, entry) => sum + entry.byteSize, 0);

      if (totalBytes + data.byteLength > this.maxBytes) {
        entries.sort((a, b) => a.lastUsedAt - b.lastUsedAt);
        while (entries.length > 0 && totalBytes + data.byteLength > this.maxBytes) {
          const evicted = entries.shift();
          if (!evicted) break;
          totalBytes -= evicted.byteSize;
          try {
            await bundlesDir.removeEntry(evicted.fileName);
          } catch {
            // Entry may already be gone.
          }
        }
      }

      const handle = await bundlesDir.getFileHandle(fileName, { create: true });
      const writable = await handle.createWritable();
      await writable.write(new Uint8Array(data));
      await writable.close();

      entries.push({
        fileName,
        byteSize: data.byteLength,
        lastUsedAt: this.nextTimestamp(),
      });
      await this.writeIndex(cacheDir, entries);
    }, undefined);
  }

  clear(): Promise<void> {
    return this.enqueue(async () => {
      const root = await this.getRootDirectory();
      try {
        await root.removeEntry(BUNDLE_CACHE_DIR, { recursive: true });
        return;
      } catch {
        // Fall back to removing tracked/present entries directly.
      }

      try {
        const cacheDir = await root.getDirectoryHandle(BUNDLE_CACHE_DIR, { create: false });
        try {
          const bundlesDir = await cacheDir.getDirectoryHandle(BUNDLE_FILES_DIR, { create: false });
          const names = new Set<string>(
            (await this.readIndex(cacheDir)).map((entry) => entry.fileName),
          );
          if (typeof bundlesDir.keys === 'function') {
            for await (const key of bundlesDir.keys()) {
              names.add(key);
            }
          }
          for (const name of names) {
            try {
              await bundlesDir.removeEntry(name);
            } catch {
              // Ignore missing files.
            }
          }
        } catch {
          // Bundles dir missing.
        }
        try {
          await cacheDir.removeEntry(BUNDLE_INDEX_FILE);
        } catch {
          // Index missing.
        }
      } catch {
        // Cache directory absent or OPFS unavailable.
      }
    }, undefined);
  }
}

const FORMAT_FAILURE_PATTERNS = [
  /fatal format file error/i,
  /doesn't match.*pool|stymied|format file.*created by/i,
  /I can't find the format|custom\.fmt/i,
  /undump|corrupt.*format|bad format/i,
  /Sorry, I can't find/i,
];

// ============ Worker Message Protocol ============

export type WorkerInboundMessage =
  | {
      type: 'init';
      wasmModule: WebAssembly.Module;
      busytexJsUrl: string;
      bundlesUrl: string;
      runtimeKey: string;
      manifest: FileManifest;
      packageMapData: Record<string, string>;
      bundleDepsData: BundleDepsData;
      bundleRegistryData: string[];
      verbose?: boolean;
    }
  | {
      type: 'sync-files';
      projectId: string;
      delta: FileDelta;
    }
  | {
      type: 'compile';
      requestId: string;
      request: CompileRequest;
      bundleNames: string[];
      deferredBundleNames: string[];
      ctanFiles?: Record<string, Uint8Array>;
      enableCtan?: boolean;
      enableLazyFS?: boolean;
      maxRetries?: number;
      maxPasses?: number;
    }
  | {
      type: 'clear-cache';
      requestId: string;
      scope: 'formats' | 'all';
    }
  | {
      type: 'cache-stats';
      requestId: string;
    }
  | {
      type: 'bundle-fetch-response';
      requestId: string;
      bundleName: string;
      success: boolean;
      bundleData?: ArrayBuffer;
      bundleMeta?: BundleMeta;
      error?: string;
    }
  | {
      type: 'range-fetch-response';
      requestId: string;
      bundleName: string;
      start: number;
      end: number;
      success: boolean;
      data?: Uint8Array;
      error?: string;
    }
  | {
      type: 'ctan-fetch-response';
      requestId: string;
      packageName: string;
      success: boolean;
      files?: Record<string, Uint8Array>;
      error?: string;
    };

export type WorkerOutboundMessage =
  | { type: 'ready' }
  | { type: 'init-error'; error: string }
  | { type: 'compile-progress'; requestId: string; stage: string; detail?: string }
  | { type: 'compile-log'; requestId: string; chunk: string }
  | { type: 'compile-intermediate-pdf'; requestId: string; pdf: Uint8Array; pass: number }
  | { type: 'compile-result'; requestId: string; result: CompileResult }
  | { type: 'bundle-fetch-request'; requestId: string; bundleName: string }
  | {
      type: 'range-fetch-request';
      requestId: string;
      bundleName: string;
      start: number;
      end: number;
    }
  | {
      type: 'ctan-fetch-request';
      requestId: string;
      packageName: string;
      fileName: string;
      tlYear?: number | null;
    }
  | { type: 'clear-cache-result'; requestId: string; success: boolean; error?: string }
  | {
      type: 'cache-stats-result';
      requestId: string;
      formatBytes: number;
      formatCount: number;
      bundleBytes: number;
    };

export interface BundleFetchResult {
  success: boolean;
  bundleName?: string;
  bundleData?: ArrayBuffer;
  bundleMeta?: BundleMeta;
  error?: string;
}

export interface RangeFetchResult {
  success: boolean;
  data?: Uint8Array;
  error?: string;
}

export interface CtanFetchResult {
  success: boolean;
  files?: Record<string, Uint8Array>;
  error?: string;
}

interface AuxProjectState {
  runtimeKey: string;
  engine: TexEngine;
  mainFile: string;
  usedFormatKey: string | null;
  files: Record<string, string>;
  bibHash: string | null;
  citationsSig: string | null;
}

interface MerklePdfCacheEntry {
  runtimeKey: string;
  engine: TexEngine;
  mainFile: string;
  pdf: Uint8Array;
  syncTexRaw?: string;
  log: string;
  diagnostics: Diagnostic[];
  formatCache: FormatCacheStatus;
}

export interface TexysWorkerDeps {
  createModule: () => Promise<BusyTeXModule>;
  destroyModule?: (module: BusyTeXModule | null) => void;
  formatCache?: FormatCacheStore;
  loadBundle?: (bundleName: string, bundlesUrl: string) => Promise<ArrayBuffer>;
  clearBundleDiskCache?: () => Promise<void>;
  requestBundleFetch: (bundleName: string) => Promise<BundleFetchResult>;
  requestRangeFetch: (bundleName: string, start: number, end: number) => Promise<RangeFetchResult>;
  requestCtanFetch: (
    packageName: string,
    fileName: string,
    tlYear?: number | null,
  ) => Promise<CtanFetchResult>;
  emit: (message: WorkerOutboundMessage, transfer?: Transferable[]) => void;
  scheduleIdle?: (fn: () => void) => () => void;
  now?: () => number;
}

function isFormatFailureLog(log: string, stderr: string, stdout: string): boolean {
  const combined = `${log}\n${stderr}\n${stdout}`;
  if (!combined.trim()) return true;
  return FORMAT_FAILURE_PATTERNS.some((pattern) => pattern.test(combined));
}

function buildTexArgs(engine: TexEngine, fmtPath: string, sourcePath: string): string[] {
  if (engine === 'xelatex') {
    return [
      'xelatex',
      '--no-shell-escape',
      '--interaction=nonstopmode',
      '--file-line-error',
      '--halt-on-error',
      '--synctex=-1',
      '--no-pdf',
      `--fmt=${DEFAULT_XELATEX_FMT}`,
      sourcePath,
    ];
  }
  return [
    'pdflatex',
    '--no-shell-escape',
    '--interaction=nonstopmode',
    '--file-line-error',
    '--halt-on-error',
    '--synctex=-1',
    `--fmt=${fmtPath}`,
    sourcePath,
  ];
}

async function computeAuxFilesHash(auxFiles: Record<string, string>): Promise<string> {
  const entries = Object.entries(auxFiles).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return sha256Hex(JSON.stringify(entries));
}

async function computeBibHash(filesMap: Map<string, FileDeltaEntry>): Promise<string> {
  const bibEntries = [...filesMap.entries()]
    .filter(([path]) => path.toLowerCase().endsWith('.bib'))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, entry]) => [path, entry.hash]);
  if (bibEntries.length === 0) return '';
  return sha256Hex(JSON.stringify(bibEntries));
}

function toRecordFromMap(filesMap: Map<string, FileDeltaEntry>): Record<string, ProjectFileValue> {
  const record: Record<string, ProjectFileValue> = {};
  for (const [path, entry] of filesMap.entries()) {
    record[path] = entry.content;
  }
  return record;
}

function readPassLog(
  fs: BusyTeXModule['FS'],
  docBase: string,
  passResult: { exit_code: number; stdout: string; stderr: string },
): string {
  const fileLog = readFileUtf8(fs, `${docBase}.log`) ?? '';
  if (!fileLog.trim()) {
    return [passResult.stdout, passResult.stderr].filter(Boolean).join('\n');
  }
  const stderr = passResult.stderr?.trim();
  if (passResult.exit_code !== 0 && stderr && !fileLog.includes(stderr)) {
    return `${fileLog}\n${stderr}`;
  }
  return fileLog;
}

function extractFailureMessage(texLog: string, sourcePath: string, exitCode: number): string {
  const fileLine = /^(.+?):(\d+):\s*(.+)$/m.exec(texLog);
  if (fileLine) return `${fileLine[1]}:${fileLine[2]}: ${fileLine[3]}`;
  const bang = /^!\s*(.+)$/m.exec(texLog)?.[1];
  const line = /^l\.(\d+)\s*(.*)$/m.exec(texLog);
  if (bang) {
    return `${sourcePath}${line ? `:${line[1]}` : ''}: ${bang}${line?.[2] ? ` ${line[2]}` : ''}`;
  }
  return `TeX compilation failed for ${sourcePath} (exit code ${exitCode})`;
}

export class TexysWorkerController {
  private readonly deps: TexysWorkerDeps;
  private readonly destroyMod: (module: BusyTeXModule | null) => void;
  private readonly now: () => number;
  private readonly scheduleIdle: (fn: () => void) => () => void;
  private formatCache: FormatCacheStore;

  private runtimeKey = '';
  private bundlesUrl = '';
  private manifest: FileManifest = {};
  private manifestIndex: ManifestIndex = buildManifestIndex(null);
  private packageMap: Record<string, string> = {};
  private bundleRegistry = new Set<string>();
  private verbose = false;

  private readonly projectFiles = new Map<string, Map<string, FileDeltaEntry>>();
  private readonly auxStateByProject = new Map<string, AuxProjectState>();
  private readonly merklePdfCache = new Map<string, MerklePdfCacheEntry>();
  private readonly bundleCache = new Map<string, ArrayBuffer>();
  private readonly fetchedFilesCache = new Map<string, Uint8Array>();
  private readonly finalizeCache = new Map<string, FinalizeOutput>();

  private activeModule: BusyTeXModule | null = null;
  private compileEpoch = 0;
  private cancelIdleWarm: (() => void) | null = null;
  private idleWarmPromise: Promise<void> = Promise.resolve();

  constructor(deps: TexysWorkerDeps) {
    this.deps = deps;
    this.destroyMod = deps.destroyModule ?? destroyBusyTeXModule;
    this.formatCache = deps.formatCache ?? new FormatCacheStore();
    this.now = deps.now ?? (() => performance.now());
    this.scheduleIdle =
      deps.scheduleIdle ??
      ((fn) => {
        const timer = setTimeout(fn, 0);
        return () => clearTimeout(timer);
      });
  }

  setFormatCache(store: FormatCacheStore): void {
    this.formatCache = store;
  }

  handleInit(msg: Extract<WorkerInboundMessage, { type: 'init' }>): void {
    this.runtimeKey = msg.runtimeKey;
    this.bundlesUrl = msg.bundlesUrl;
    this.manifest = msg.manifest ?? {};
    this.manifestIndex = buildManifestIndex(this.manifest);
    this.packageMap = msg.packageMapData ?? {};
    this.bundleRegistry = new Set(msg.bundleRegistryData ?? []);
    this.verbose = msg.verbose ?? false;
    this.deps.emit({ type: 'ready' });
  }

  handleSyncFiles(msg: Extract<WorkerInboundMessage, { type: 'sync-files' }>): void {
    let filesMap = this.projectFiles.get(msg.projectId);
    if (!filesMap) {
      filesMap = new Map<string, FileDeltaEntry>();
      this.projectFiles.set(msg.projectId, filesMap);
    }

    for (const [rawPath, entry] of Object.entries(msg.delta.upsert)) {
      const normalized = normalizeProjectPath(rawPath);
      filesMap.set(normalized, entry);
    }
    for (const rawPath of msg.delta.remove) {
      try {
        filesMap.delete(normalizeProjectPath(rawPath));
      } catch {
        // Ignore invalid removal paths.
      }
    }
  }

  async handleClearCache(scope: 'formats' | 'all'): Promise<void> {
    await this.formatCache.clear();
    this.merklePdfCache.clear();
    if (scope === 'all') {
      this.auxStateByProject.clear();
      this.bundleCache.clear();
      this.fetchedFilesCache.clear();
      this.finalizeCache.clear();
      await this.deps.clearBundleDiskCache?.();
      if (this.activeModule) {
        this.destroyMod(this.activeModule);
        this.activeModule = null;
      }
    }
  }

  async handleCacheStats(): Promise<{
    formatBytes: number;
    formatCount: number;
    bundleBytes: number;
  }> {
    const fmtStats = await this.formatCache.getStats();
    let bundleBytes = 0;
    for (const buf of this.bundleCache.values()) {
      bundleBytes += buf.byteLength;
    }
    return {
      formatBytes: Math.max(fmtStats.diskBytes, fmtStats.ramBytes),
      formatCount: Math.max(fmtStats.diskEntries, fmtStats.ramEntries),
      bundleBytes,
    };
  }

  async waitForIdleTasks(): Promise<void> {
    await this.idleWarmPromise;
  }

  private async acquireFreshModule(): Promise<BusyTeXModule> {
    if (this.activeModule) {
      this.destroyMod(this.activeModule);
      this.activeModule = null;
    }
    const mod = await this.deps.createModule();
    this.activeModule = mod;
    return mod;
  }

  private setMerklePdfCache(hash: string, entry: MerklePdfCacheEntry): void {
    if (!hash) return;
    if (this.merklePdfCache.has(hash)) {
      this.merklePdfCache.delete(hash);
    }
    this.merklePdfCache.set(hash, entry);
    while (this.merklePdfCache.size > MAX_MERKLE_PDF_ENTRIES) {
      const oldestKey = this.merklePdfCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.merklePdfCache.delete(oldestKey);
    }
  }

  private getMerklePdfCache(
    hash: string,
    engine: TexEngine,
    normalizedMain: string,
  ): MerklePdfCacheEntry | null {
    if (!hash) return null;
    const entry = this.merklePdfCache.get(hash);
    if (!entry) return null;
    if (
      entry.runtimeKey !== this.runtimeKey ||
      entry.engine !== engine ||
      entry.mainFile !== normalizedMain
    ) {
      this.merklePdfCache.delete(hash);
      return null;
    }
    this.merklePdfCache.delete(hash);
    this.merklePdfCache.set(hash, entry);
    return entry;
  }

  private async ensureBundleLoaded(
    bundleName: string,
    bundleDataMap: Map<string, ArrayBuffer>,
    bundleMetaMap: Map<string, BundleMeta>,
  ): Promise<boolean> {
    if (bundleDataMap.has(bundleName)) return true;

    const cached = this.bundleCache.get(bundleName);
    if (cached) {
      bundleDataMap.set(bundleName, cached);
      return true;
    }

    if (this.deps.loadBundle) {
      try {
        const data = await this.deps.loadBundle(bundleName, this.bundlesUrl);
        if (data && data.byteLength >= 0) {
          this.bundleCache.set(bundleName, data);
          bundleDataMap.set(bundleName, data);
          return true;
        }
      } catch {
        // Fall through to main-thread bundle fetch.
      }
    }

    try {
      const fetched = await this.deps.requestBundleFetch(bundleName);
      if (fetched.success && fetched.bundleData) {
        this.bundleCache.set(bundleName, fetched.bundleData);
        bundleDataMap.set(bundleName, fetched.bundleData);
        if (fetched.bundleMeta) bundleMetaMap.set(bundleName, fetched.bundleMeta);
        return true;
      }
    } catch {
      // Bundle unavailable.
    }
    return false;
  }

  private finalizeVfs(vfs: TexysVfs, sig: string | null): void {
    const canUseFinalizeCache = sig !== null && !vfs.hasCustomFonts;
    const cachedFinalize = canUseFinalizeCache ? this.finalizeCache.get(sig) : undefined;
    if (cachedFinalize) {
      vfs.applyFinalizeOutput(cachedFinalize);
      return;
    }
    vfs.finalize();
    if (canUseFinalizeCache) {
      this.finalizeCache.set(sig, vfs.captureFinalizeOutput());
    }
  }

  private scheduleIdleFormatWarm(params: {
    epoch: number;
    preambleCacheKey: string;
    splitLine: number;
    preambleSource: string;
    workingDirectory: string;
    filesMap: Map<string, FileDeltaEntry>;
    bundleDataMap: Map<string, ArrayBuffer>;
    bundleMetaMap: Map<string, BundleMeta>;
    deferredBundles: Set<string>;
    ctanFiles: Map<string, ProjectFileValue>;
    enableLazyFS: boolean;
  }): void {
    if (this.cancelIdleWarm) {
      this.cancelIdleWarm();
      this.cancelIdleWarm = null;
    }

    const filesSnapshot = new Map<string, FileDeltaEntry>(params.filesMap);
    const bundlesSnapshot = new Map<string, ArrayBuffer>(params.bundleDataMap);
    const metaSnapshot = new Map<string, BundleMeta>(params.bundleMetaMap);
    const deferredSnapshot = new Set<string>(params.deferredBundles);
    const ctanSnapshot = new Map<string, ProjectFileValue>(params.ctanFiles);

    this.cancelIdleWarm = this.scheduleIdle(() => {
      this.cancelIdleWarm = null;
      const run = this.warmFormat({
        epoch: params.epoch,
        preambleCacheKey: params.preambleCacheKey,
        splitLine: params.splitLine,
        preambleSource: params.preambleSource,
        workingDirectory: params.workingDirectory,
        filesSnapshot,
        bundlesSnapshot,
        metaSnapshot,
        deferredSnapshot,
        ctanSnapshot,
        enableLazyFS: params.enableLazyFS,
      }).catch(() => undefined);
      this.idleWarmPromise = run;
    });
  }

  private async warmFormat(params: {
    epoch: number;
    preambleCacheKey: string;
    splitLine: number;
    preambleSource: string;
    workingDirectory: string;
    filesSnapshot: Map<string, FileDeltaEntry>;
    bundlesSnapshot: Map<string, ArrayBuffer>;
    metaSnapshot: Map<string, BundleMeta>;
    deferredSnapshot: Set<string>;
    ctanSnapshot: Map<string, ProjectFileValue>;
    enableLazyFS: boolean;
  }): Promise<void> {
    if (
      this.compileEpoch !== params.epoch ||
      this.formatCache.isNegative(params.preambleCacheKey)
    ) {
      return;
    }

    let warmMod: BusyTeXModule | null = null;
    try {
      warmMod = await this.deps.createModule();
      if (this.compileEpoch !== params.epoch) return;

      const fs = warmMod.FS;
      resetWorkFS(fs);

      const vfs = new TexysVfs(fs, {
        lazyEnabled: params.enableLazyFS,
        manifestIndex: this.manifestIndex,
        fetchedFilesCache: this.fetchedFilesCache,
        icuCnvalias: warmMod.icuCnvalias,
      });
      if (params.enableLazyFS) vfs.patchForLazyLoading();

      for (const [bundleName, data] of params.bundlesSnapshot) {
        vfs.mountBundle(
          bundleName,
          data,
          this.manifest,
          params.metaSnapshot.get(bundleName) ?? null,
        );
      }
      for (const bundleName of params.deferredSnapshot) {
        if (!params.bundlesSnapshot.has(bundleName)) {
          vfs.mountDeferredBundle(bundleName, this.manifest, null);
        }
      }
      if (params.ctanSnapshot.size > 0) {
        vfs.mountCtanFiles(params.ctanSnapshot);
      }

      vfs.mountProjectFiles(
        [...params.filesSnapshot.entries()].map(([path, entry]) => [path, entry.content]),
      );

      ensureDirectoryPath(fs, params.workingDirectory);
      fs.chdir(params.workingDirectory);

      const sig =
        params.ctanSnapshot.size === 0
          ? `b:${[...params.bundlesSnapshot.keys()].sort().join(',')}|d:${[...params.deferredSnapshot].sort().join(',')}`
          : null;
      this.finalizeVfs(vfs, sig);

      const preparedPreamble = injectKernelCompatShim(
        injectMicrotypeWorkaround(params.preambleSource),
      );
      fs.writeFile('/myformat.ini', `${preparedPreamble}\n\\dump\n`);
      const filesBefore = snapshotWorkTree(fs);

      const res = warmMod.callMainWithRedirects([
        'pdflatex',
        '-ini',
        '--no-shell-escape',
        '--interaction=nonstopmode',
        '--file-line-error',
        '--halt-on-error',
        '-jobname=myformat',
        '&/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex',
        '/myformat.ini',
      ]);

      if (this.compileEpoch !== params.epoch) return;

      if (res.exit_code !== 0) {
        await this.formatCache.markNegative(params.preambleCacheKey);
        return;
      }

      const dirPrefix =
        params.workingDirectory === '/' ? '' : `${params.workingDirectory.slice(1)}/`;
      const fmtData = readFileBytes(fs, `/${dirPrefix}myformat.fmt`);
      if (!fmtData || fmtData.byteLength === 0) {
        await this.formatCache.markNegative(params.preambleCacheKey);
        return;
      }

      const sideEffectFiles = collectSideEffectFiles(fs, filesBefore, `${dirPrefix}myformat.`);
      let byteSize = fmtData.byteLength;
      for (const data of Object.values(sideEffectFiles)) {
        byteSize += data.byteLength;
      }

      await this.formatCache.put({
        key: params.preambleCacheKey,
        runtimeKey: this.runtimeKey,
        splitLine: params.splitLine,
        fmtData,
        sideEffectFiles,
        byteSize,
        lastUsedAt: Date.now(),
      });
    } catch {
      if (this.compileEpoch === params.epoch) {
        await this.formatCache.markNegative(params.preambleCacheKey);
      }
    } finally {
      if (warmMod) {
        this.destroyMod(warmMod);
        warmMod = null;
      }
    }
  }

  async handleCompile(
    msg: Extract<WorkerInboundMessage, { type: 'compile' }>,
  ): Promise<CompileResult> {
    const startMs = this.now();
    this.compileEpoch += 1;
    const currentEpoch = this.compileEpoch;
    if (this.cancelIdleWarm) {
      this.cancelIdleWarm();
      this.cancelIdleWarm = null;
    }

    const { requestId, request } = msg;
    const enableCtan = msg.enableCtan ?? false;
    const enableLazyFS = msg.enableLazyFS ?? true;
    const maxRetries = msg.maxRetries ?? DEFAULT_MAX_RETRIES;
    const maxPasses = msg.maxPasses ?? DEFAULT_MAX_PASSES;

    let normalizedMain: string;
    let sourcePath: string;
    let docBase: string;
    let workingDirectory: string;
    let jobName: string;
    try {
      const parsed = buildMainDocBase(request.mainFile);
      normalizedMain = parsed.normalizedMain;
      sourcePath = parsed.sourcePath;
      docBase = parsed.docBase;
      workingDirectory = parsed.workingDirectory;
      jobName = parsed.jobName;
    } catch (err) {
      const error = (err as Error).message;
      return {
        success: false,
        log: '',
        diagnostics: [{ severity: 'error', file: request.mainFile, line: 0, message: error }],
        stats: {
          totalMs: Math.max(0, this.now() - startMs),
          texMs: 0,
          bibtexMs: 0,
          passes: 0,
          formatCache: request.engine === 'pdflatex' ? 'bypassed' : 'not-applicable',
          pdfCacheHit: false,
          fetchedPackages: [],
        },
        error,
      };
    }

    const filesMap = this.projectFiles.get(request.projectId);
    const mainEntry = filesMap?.get(normalizedMain);
    if (!filesMap || !mainEntry || typeof mainEntry.content !== 'string') {
      const error = `Main file "${normalizedMain}" not found in synced project "${request.projectId}".`;
      return {
        success: false,
        log: '',
        diagnostics: [{ severity: 'error', file: normalizedMain, line: 0, message: error }],
        stats: {
          totalMs: Math.max(0, this.now() - startMs),
          texMs: 0,
          bibtexMs: 0,
          passes: 0,
          formatCache: request.engine === 'pdflatex' ? 'bypassed' : 'not-applicable',
          pdfCacheHit: false,
          fetchedPackages: [],
        },
        error,
      };
    }

    // 1. Merkle PDF cache hit (<50ms path)
    if (!request.forceFullRebuild && request.projectMerkleHash) {
      const cachedPdf = this.getMerklePdfCache(
        request.projectMerkleHash,
        request.engine,
        normalizedMain,
      );
      if (cachedPdf) {
        return {
          success: true,
          pdf: cachedPdf.pdf.slice(),
          syncTexRaw: cachedPdf.syncTexRaw,
          log: cachedPdf.log,
          diagnostics: cachedPdf.diagnostics,
          stats: {
            totalMs: Math.max(0, this.now() - startMs),
            texMs: 0,
            bibtexMs: 0,
            passes: 0,
            formatCache: cachedPdf.formatCache,
            pdfCacheHit: true,
            fetchedPackages: [],
          },
        };
      }
    }

    const mainSource = mainEntry.content;
    const plainFiles = toRecordFromMap(filesMap);

    // 2. Preamble dependency graph & .fmt cache lookup
    const graph = extractPreambleDependencyGraph(normalizedMain, plainFiles);
    const mainFileDir = workingDirectory === '/' ? '' : workingDirectory.slice(1);
    let preambleCacheKey: string | null = null;
    if (graph.cacheable) {
      const depHashes: Array<[string, string]> = graph.dependencies.map((dep) => [
        dep,
        filesMap.get(dep)?.hash ?? '',
      ]);
      preambleCacheKey = await computePreambleCacheKey({
        runtimeKey: this.runtimeKey,
        engine: request.engine,
        mainFileDir,
        splitLine: graph.splitLine,
        preambleSource: graph.preambleSource,
        depHashes,
      });
    }

    const isNegative = preambleCacheKey ? this.formatCache.isNegative(preambleCacheKey) : false;
    const allowFmt = shouldUseFormatCache(
      request.engine,
      graph.cacheable,
      Boolean(request.forceFullRebuild),
      isNegative,
    );

    let activeFormat: CachedFormatEntry | null = null;
    let formatCacheStatus: FormatCacheStatus =
      request.engine !== 'pdflatex' ? 'not-applicable' : 'bypassed';

    if (allowFmt && preambleCacheKey) {
      const hit = await this.formatCache.get(preambleCacheKey, this.runtimeKey);
      if (hit) {
        activeFormat = hit.entry;
        formatCacheStatus = hit.status;
      } else {
        formatCacheStatus = 'miss-warming';
      }
    }

    // 3. Prepare bundles, CTAN files, bib hash, and warm .aux state
    const bundleDataMap = new Map<string, ArrayBuffer>();
    const bundleMetaMap = new Map<string, BundleMeta>();
    const deferredBundles = new Set<string>(msg.deferredBundleNames ?? []);
    const accumulatedCtanFiles = new Map<string, ProjectFileValue>(
      Object.entries(msg.ctanFiles ?? {}),
    );
    const fetchedPackages = new Set<string>();
    const currentBibHash = await computeBibHash(filesMap);

    if (msg.bundleNames.length > 0) {
      const total = msg.bundleNames.length;
      let loaded = 0;
      this.deps.emit({
        type: 'compile-progress',
        requestId,
        stage: 'loading',
        detail: `Loading TeX bundles (0/${total})...`,
      });
      await Promise.all(
        msg.bundleNames.map(async (name) => {
          try {
            await this.ensureBundleLoaded(name, bundleDataMap, bundleMetaMap);
          } finally {
            loaded += 1;
            this.deps.emit({
              type: 'compile-progress',
              requestId,
              stage: 'loading',
              detail: `Loading TeX bundles (${loaded}/${total})...`,
            });
          }
        }),
      );
    }

    const auxKey = `${request.projectId}:${request.engine}:${normalizedMain}`;
    const storedAux = !request.forceFullRebuild ? this.auxStateByProject.get(auxKey) : undefined;
    let initialAuxFiles: Record<string, string> =
      storedAux && storedAux.runtimeKey === this.runtimeKey ? { ...storedAux.files } : {};
    let prevBibHash: string | null =
      storedAux && storedAux.runtimeKey === this.runtimeKey ? storedAux.bibHash : null;
    let prevCitationsSig: string | null =
      storedAux && storedAux.runtimeKey === this.runtimeKey ? storedAux.citationsSig : null;

    const computeFinalizeSig = (): string | null =>
      accumulatedCtanFiles.size === 0
        ? `b:${[...bundleDataMap.keys()].sort().join(',')}|d:${[...deferredBundles].sort().join(',')}`
        : null;

    const mountFreshPass = async (
      passAuxFiles: Record<string, string>,
    ): Promise<{ mod: BusyTeXModule; vfs: TexysVfs }> => {
      const mod = await this.acquireFreshModule();
      const fs = mod.FS;
      resetWorkFS(fs, docBase);

      const vfs = new TexysVfs(fs, {
        lazyEnabled: enableLazyFS,
        manifestIndex: this.manifestIndex,
        fetchedFilesCache: this.fetchedFilesCache,
        icuCnvalias: mod.icuCnvalias,
      });
      if (enableLazyFS) vfs.patchForLazyLoading();

      for (const [bundleName, data] of bundleDataMap) {
        vfs.mountBundle(bundleName, data, this.manifest, bundleMetaMap.get(bundleName) ?? null);
      }
      for (const bundleName of deferredBundles) {
        if (!bundleDataMap.has(bundleName)) {
          vfs.mountDeferredBundle(bundleName, this.manifest, null);
        }
      }
      if (accumulatedCtanFiles.size > 0) {
        vfs.mountCtanFiles(accumulatedCtanFiles);
      }
      vfs.mountProjectFiles([...filesMap.entries()].map(([path, entry]) => [path, entry.content]));

      ensureDirectoryPath(fs, workingDirectory);
      fs.chdir(workingDirectory);
      const filteredAuxFiles: Record<string, string> = {};
      for (const [key, content] of Object.entries(passAuxFiles)) {
        const targetPath = key.startsWith('@/')
          ? key.slice(2)
          : (docBase + key).replace(/^\/+/, '');
        if (filesMap.has(targetPath)) continue;
        filteredAuxFiles[key] = content;
      }
      restoreAuxFiles(fs, docBase, filteredAuxFiles);
      this.finalizeVfs(vfs, computeFinalizeSig());

      return { mod, vfs };
    };

    const preparePassSource = (
      fs: BusyTeXModule['FS'],
      fmtEntry: CachedFormatEntry | null,
    ): { docSource: string; fmtPath: string } => {
      if (fmtEntry && request.engine === 'pdflatex' && graph.cacheable) {
        fs.writeFile(CUSTOM_FMT_PATH, fmtEntry.fmtData);
        restoreSideEffectFiles(fs, fmtEntry.sideEffectFiles);
        const padded = padStrippedPreambleLines(mainSource, graph.splitIndex);
        return { docSource: injectKernelCompatShim(padded), fmtPath: CUSTOM_FMT_PATH };
      }
      const prepared =
        request.engine === 'pdflatex' ? injectMicrotypeWorkaround(mainSource) : mainSource;
      return {
        docSource: injectKernelCompatShim(prepared),
        fmtPath: request.engine === 'pdflatex' ? DEFAULT_PDFLATEX_FMT : DEFAULT_XELATEX_FMT,
      };
    };

    let texMs = 0;
    let bibtexMs = 0;
    let xdvipdfmxMs = 0;
    let passesCompleted = 0;
    let retryCount = 0;
    let compileSuccess = false;
    let pdfData: Uint8Array | null = null;
    let syncTexRaw: string | undefined;
    let texLog = '';
    let compileError: string | undefined;
    let finalAuxFiles: Record<string, string> = {};

    while (!compileSuccess && retryCount < maxRetries) {
      let mod: BusyTeXModule;
      let vfs: TexysVfs;
      try {
        const mounted = await mountFreshPass(initialAuxFiles);
        mod = mounted.mod;
        vfs = mounted.vfs;
      } catch (err) {
        compileError = (err as Error).message;
        break;
      }

      const fs = mod.FS;
      const usedCustomFormat = activeFormat !== null && request.engine === 'pdflatex';
      const { docSource, fmtPath } = preparePassSource(fs, activeFormat);
      fs.writeFile(sourcePath, docSource);

      this.deps.emit({
        type: 'compile-progress',
        requestId,
        stage: 'compile',
        detail: `Running ${request.engine}...`,
      });

      const passStart = this.now();
      let passResult = mod.callMainWithRedirects(buildTexArgs(request.engine, fmtPath, sourcePath));
      texMs += Math.max(0, this.now() - passStart);
      passesCompleted = 1;

      texLog = readPassLog(fs, docBase, passResult);
      if (texLog) {
        this.deps.emit({ type: 'compile-log', requestId, chunk: texLog });
      }

      // Review Focus #3: self-heal if cached custom.fmt causes BusyTeX to fail.
      if (
        passResult.exit_code !== 0 &&
        usedCustomFormat &&
        preambleCacheKey &&
        isFormatFailureLog(texLog, passResult.stderr, passResult.stdout)
      ) {
        await this.formatCache.markNegative(preambleCacheKey);
        activeFormat = null;
        formatCacheStatus = 'bypassed';
        initialAuxFiles = {};
        retryCount += 1;
        continue;
      }

      if (passResult.exit_code !== 0) {
        const retried = await this.tryFetchMissingResources({
          requestId,
          vfs,
          logOutput: `${texLog}\n${passResult.stdout}\n${passResult.stderr}`,
          fetchedPackages,
          bundleDataMap,
          bundleMetaMap,
          deferredBundles,
          accumulatedCtanFiles,
          enableCtan,
        });
        if (retried) {
          retryCount += 1;
          continue;
        }
        compileError = extractFailureMessage(texLog, sourcePath, passResult.exit_code);
        break;
      }

      // Detect Biber requirement early with an actionable error.
      const hasBcf = fileExists(fs, `${docBase}.bcf`);
      const hasBblFile =
        fileExists(fs, `${docBase}.bbl`) || filesMap.has(normalizedMain.replace(/\.tex$/i, '.bbl'));
      if (detectBiberRequired(texLog, hasBcf, hasBblFile)) {
        compileError =
          'This document requires Biber, which is not available in the browser engine. Use biblatex with backend=bibtex or provide a pre-generated .bbl file.';
        texLog += `\n! ${compileError}\n`;
        break;
      }

      const pass1Pdf = request.engine === 'pdflatex' ? readFileBytes(fs, `${docBase}.pdf`) : null;
      let auxAfterPass = collectAuxFiles(fs, docBase);
      let nextAuxHash = await computeAuxFilesHash(auxAfterPass);
      let prevAuxHash: string | null =
        Object.keys(initialAuxFiles).length > 0 ? await computeAuxFilesHash(initialAuxFiles) : null;

      // Smart BibTeX decision (gated on \bibdata{...} inside shouldRunBibtex).
      let bibtexRan = false;
      const auxCombined = Object.values(auxAfterPass).join('\n');
      const hasBbl = Object.hasOwn(auxAfterPass, '.bbl');
      const bibDecision = shouldRunBibtex({
        auxContent: auxCombined,
        hasBbl,
        currentBibHash,
        prevBibHash,
        prevCitationsSig,
      });

      if (bibDecision.run) {
        const styleBundles = new Set<string>(['bibtex']);
        for (const match of auxCombined.matchAll(/\\bibstyle\{([^}]+)\}/g)) {
          const bundle = this.manifestIndex.bstFileToBundle.get(`${match[1]}.bst`);
          if (bundle) styleBundles.add(bundle);
        }
        for (const bundleName of styleBundles) {
          if (!bundleDataMap.has(bundleName)) {
            await this.ensureBundleLoaded(bundleName, bundleDataMap, bundleMetaMap);
          }
        }

        const bibMount = await mountFreshPass(auxAfterPass);
        this.deps.emit({
          type: 'compile-progress',
          requestId,
          stage: 'bibtex',
          detail: 'Running BibTeX...',
        });
        const bibStart = this.now();
        const bibRes = bibMount.mod.callMainWithRedirects(['bibtex8', '--8bit', jobName]);
        bibtexMs += Math.max(0, this.now() - bibStart);

        const bibLog =
          readFileUtf8(bibMount.mod.FS, `${docBase}.blg`) ??
          [bibRes.stdout, bibRes.stderr].filter(Boolean).join('\n');
        if (bibRes.exit_code !== 0) {
          texLog += `\n${bibLog}`;
          compileError =
            bibLog.match(/^(?:I couldn.t|I found no|.*---line).*$/m)?.[0] ??
            'BibTeX failed; check the bibliography file and compiler log.';
          break;
        }
        if (!fileExists(bibMount.mod.FS, `${docBase}.bbl`)) {
          compileError = 'BibTeX did not produce a bibliography (.bbl) file.';
          texLog += `\n! ${compileError}\n`;
          break;
        }
        auxAfterPass = collectAuxFiles(bibMount.mod.FS, docBase);
        nextAuxHash = await computeAuxFilesHash(auxAfterPass);
        bibtexRan = true;
        prevBibHash = currentBibHash;
        prevCitationsSig = bibDecision.citationsSig;
        mod = bibMount.mod;
      }

      // Multi-pass loop with smart convergence & XeLaTeX xdvipdfmx skipping on non-final passes.
      let willRerun = shouldRunAnotherTexPass({
        passNumber: passesCompleted,
        maxPasses,
        bibtexRan,
        log: texLog,
        prevAuxHash,
        nextAuxHash,
      });
      let hasEmittedIntermediate = false;
      let retryWholeCompile = false;
      let fatalPassError = false;

      if (willRerun && request.engine === 'pdflatex' && pass1Pdf && pass1Pdf.byteLength > 0) {
        const transferCopy = pass1Pdf.slice();
        this.deps.emit(
          {
            type: 'compile-intermediate-pdf',
            requestId,
            pdf: transferCopy,
            pass: passesCompleted,
          },
          [transferCopy.buffer],
        );
        hasEmittedIntermediate = true;
      }

      while (willRerun && passesCompleted < maxPasses) {
        prevAuxHash = nextAuxHash;
        passesCompleted += 1;

        this.deps.emit({
          type: 'compile-progress',
          requestId,
          stage: 'compile',
          detail: `Pass ${passesCompleted}/${maxPasses}...`,
        });

        const rerunMount = await mountFreshPass(auxAfterPass);
        mod = rerunMount.mod;
        vfs = rerunMount.vfs;
        const rerunPrep = preparePassSource(mod.FS, activeFormat);
        mod.FS.writeFile(sourcePath, rerunPrep.docSource);

        const rerunStart = this.now();
        passResult = mod.callMainWithRedirects(
          buildTexArgs(request.engine, rerunPrep.fmtPath, sourcePath),
        );
        texMs += Math.max(0, this.now() - rerunStart);

        texLog = readPassLog(mod.FS, docBase, passResult);
        if (texLog) {
          this.deps.emit({ type: 'compile-log', requestId, chunk: texLog });
        }

        if (
          passResult.exit_code !== 0 &&
          activeFormat !== null &&
          request.engine === 'pdflatex' &&
          preambleCacheKey &&
          isFormatFailureLog(texLog, passResult.stderr, passResult.stdout)
        ) {
          await this.formatCache.markNegative(preambleCacheKey);
          activeFormat = null;
          formatCacheStatus = 'bypassed';
          initialAuxFiles = {};
          retryWholeCompile = true;
          break;
        }

        if (passResult.exit_code !== 0) {
          const retried = await this.tryFetchMissingResources({
            requestId,
            vfs,
            logOutput: `${texLog}\n${passResult.stdout}\n${passResult.stderr}`,
            fetchedPackages,
            bundleDataMap,
            bundleMetaMap,
            deferredBundles,
            accumulatedCtanFiles,
            enableCtan,
          });
          if (retried) {
            retryWholeCompile = true;
            break;
          }
          compileError = extractFailureMessage(texLog, sourcePath, passResult.exit_code);
          fatalPassError = true;
          break;
        }

        auxAfterPass = collectAuxFiles(mod.FS, docBase);
        nextAuxHash = await computeAuxFilesHash(auxAfterPass);
        willRerun = shouldRunAnotherTexPass({
          passNumber: passesCompleted,
          maxPasses,
          bibtexRan: false,
          log: texLog,
          prevAuxHash,
          nextAuxHash,
        });
      }

      if (retryWholeCompile) {
        retryCount += 1;
        continue;
      }
      if (fatalPassError) {
        break;
      }

      // Run xdvipdfmx only on the final converged XeLaTeX pass.
      if (
        shouldRunXdvipdfmx({
          engine: request.engine,
          willRerun: false,
          hasEmittedIntermediate,
        })
      ) {
        this.deps.emit({
          type: 'compile-progress',
          requestId,
          stage: 'xdvipdfmx',
          detail: 'Generating PDF...',
        });
        const xdvStart = this.now();
        const xdvRes = mod.callMainWithRedirects([
          'xdvipdfmx',
          '-o',
          `${docBase}.pdf`,
          `${docBase}.xdv`,
        ]);
        xdvipdfmxMs += Math.max(0, this.now() - xdvStart);

        if (xdvRes.exit_code !== 0) {
          const xdvOut = [xdvRes.stdout, xdvRes.stderr].filter(Boolean).join('\n');
          const retried = await this.tryFetchMissingResources({
            requestId,
            vfs,
            logOutput: `${texLog}\n${xdvOut}`,
            fetchedPackages,
            bundleDataMap,
            bundleMetaMap,
            deferredBundles,
            accumulatedCtanFiles,
            enableCtan,
          });
          if (retried) {
            retryCount += 1;
            continue;
          }
          texLog += xdvOut ? `\n${xdvOut}` : '';
          compileError = xdvOut.trim() || `xdvipdfmx failed (exit code ${xdvRes.exit_code})`;
          break;
        }
      }

      pdfData = readFileBytes(mod.FS, `${docBase}.pdf`);
      if (!pdfData || pdfData.byteLength === 0) {
        compileError = `No PDF produced for ${sourcePath}`;
        break;
      }
      syncTexRaw = readFileUtf8(mod.FS, `${docBase}.synctex`) ?? undefined;
      finalAuxFiles = auxAfterPass;
      compileSuccess = true;
    }

    const diagnostics = parseTexLog(texLog, normalizedMain);
    if (!compileSuccess && !diagnostics.some((d) => d.severity === 'error')) {
      diagnostics.push({
        severity: 'error',
        file: normalizedMain,
        line: 0,
        message: compileError ?? `Compilation failed for ${normalizedMain}`,
      });
    }

    const stats: CompileResult['stats'] = {
      totalMs: Math.max(0, this.now() - startMs),
      texMs,
      bibtexMs,
      ...(request.engine === 'xelatex' ? { xdvipdfmxMs } : {}),
      passes: passesCompleted,
      formatCache: formatCacheStatus,
      pdfCacheHit: false,
      fetchedPackages: [...fetchedPackages],
    };

    if (compileSuccess && pdfData) {
      this.auxStateByProject.set(auxKey, {
        runtimeKey: this.runtimeKey,
        engine: request.engine,
        mainFile: normalizedMain,
        usedFormatKey: activeFormat?.key ?? null,
        files: finalAuxFiles,
        bibHash: prevBibHash,
        citationsSig: prevCitationsSig,
      });

      this.setMerklePdfCache(request.projectMerkleHash, {
        runtimeKey: this.runtimeKey,
        engine: request.engine,
        mainFile: normalizedMain,
        pdf: new Uint8Array(pdfData),
        syncTexRaw,
        log: texLog,
        diagnostics,
        formatCache: formatCacheStatus,
      });

      if (
        request.engine === 'pdflatex' &&
        allowFmt &&
        graph.cacheable &&
        preambleCacheKey &&
        activeFormat === null &&
        !this.formatCache.isNegative(preambleCacheKey)
      ) {
        this.scheduleIdleFormatWarm({
          epoch: currentEpoch,
          preambleCacheKey,
          splitLine: graph.splitLine,
          preambleSource: graph.preambleSource,
          workingDirectory,
          filesMap,
          bundleDataMap,
          bundleMetaMap,
          deferredBundles,
          ctanFiles: accumulatedCtanFiles,
          enableLazyFS,
        });
      }

      return {
        success: true,
        pdf: pdfData,
        syncTexRaw,
        log: texLog,
        diagnostics,
        stats,
      };
    }

    return {
      success: false,
      log: texLog,
      diagnostics,
      stats,
      error: compileError ?? `No PDF produced for ${sourcePath}`,
    };
  }

  private async tryFetchMissingResources(params: {
    requestId: string;
    vfs: TexysVfs;
    logOutput: string;
    fetchedPackages: Set<string>;
    bundleDataMap: Map<string, ArrayBuffer>;
    bundleMetaMap: Map<string, BundleMeta>;
    deferredBundles: Set<string>;
    accumulatedCtanFiles: Map<string, ProjectFileValue>;
    enableCtan: boolean;
  }): Promise<boolean> {
    const pendingFiles = params.vfs.getPendingDeferredFiles();
    if (pendingFiles.length > 0) {
      const grouped = new Map<string, Array<{ bundleName: string; start: number; end: number }>>();
      for (const req of pendingFiles) {
        let list = grouped.get(req.bundleName);
        if (!list) {
          list = [];
          grouped.set(req.bundleName, list);
        }
        list.push(req);
      }

      let fetchedAny = false;
      for (const [bundleName, reqs] of grouped) {
        this.deps.emit({
          type: 'compile-progress',
          requestId: params.requestId,
          stage: 'loading',
          detail: `Loading bundle ${bundleName}...`,
        });
        if (params.deferredBundles.has(bundleName) && !params.bundleDataMap.has(bundleName)) {
          const loaded = await this.ensureBundleLoaded(
            bundleName,
            params.bundleDataMap,
            params.bundleMetaMap,
          );
          if (loaded) {
            params.deferredBundles.delete(bundleName);
            fetchedAny = true;
            continue;
          }
        }
        const results = await Promise.all(
          reqs.map(async (f) => {
            try {
              const res = await this.deps.requestRangeFetch(f.bundleName, f.start, f.end);
              if (res.success && res.data) {
                params.vfs.storeFetchedFile(f.bundleName, f.start, f.end, res.data);
                return true;
              }
            } catch {
              // Ignore failed range read.
            }
            return false;
          }),
        );
        if (results.some(Boolean)) fetchedAny = true;
      }
      if (fetchedAny) return true;
    }

    const missingFiles = extractAllMissingFiles(
      params.logOutput,
      params.fetchedPackages,
      this.manifestIndex.fontFileToBundle,
    );
    if (missingFiles.length === 0) return false;

    const bundlesToFetch: Array<{ pkgName: string; bundleName: string }> = [];
    const ctanToFetch: Array<{ missingFile: string; pkgName: string }> = [];

    for (const missingFile of missingFiles) {
      const pkgName = getPackageFromFile(missingFile, this.manifestIndex.fontFileToBundle);
      const basename = missingFile.slice(missingFile.lastIndexOf('/') + 1);
      const bundleName =
        this.manifestIndex.docFileToBundle.get(basename) ??
        (this.bundleRegistry.has(pkgName) ? pkgName : this.packageMap[pkgName]);

      if (bundleName && !params.bundleDataMap.has(bundleName)) {
        bundlesToFetch.push({ pkgName, bundleName });
      } else if (!bundleName && params.enableCtan) {
        ctanToFetch.push({ missingFile, pkgName });
      }
    }

    if (bundlesToFetch.length === 0 && ctanToFetch.length === 0) return false;

    if (bundlesToFetch.length > 0) {
      const bundleNames = [...new Set(bundlesToFetch.map((entry) => entry.bundleName))];
      this.deps.emit({
        type: 'compile-progress',
        requestId: params.requestId,
        stage: 'loading',
        detail: `Loading bundle ${bundleNames.join(', ')}...`,
      });
    }

    const bundleResults = await Promise.all(
      bundlesToFetch.map(async ({ pkgName, bundleName }) => {
        const ok = await this.ensureBundleLoaded(
          bundleName,
          params.bundleDataMap,
          params.bundleMetaMap,
        );
        return ok ? pkgName : null;
      }),
    );

    if (ctanToFetch.length > 0) {
      const ctanPkgNames = [...new Set(ctanToFetch.map((entry) => entry.pkgName))];
      this.deps.emit({
        type: 'compile-progress',
        requestId: params.requestId,
        stage: 'ctan',
        detail: `Fetching packages (${ctanPkgNames.join(', ')})...`,
      });
    }

    const ctanResults = await Promise.all(
      ctanToFetch.map(async ({ missingFile, pkgName }) => {
        try {
          const res = await this.deps.requestCtanFetch(pkgName, missingFile, null);
          if (res.success && res.files) {
            for (const [path, data] of Object.entries(res.files)) {
              params.accumulatedCtanFiles.set(path, data);
            }
            return pkgName;
          }
        } catch {
          // Ignore failed CTAN fetch.
        }
        return null;
      }),
    );

    let fetchedAny = false;
    for (const pkg of [...bundleResults, ...ctanResults]) {
      if (!pkg) continue;
      params.fetchedPackages.add(pkg);
      fetchedAny = true;
    }
    return fetchedAny;
  }
}

// ============ Module-Safe BusyTeX Loader & Instantiation ============

export type BusyTeXFactory = (config: Record<string, unknown>) => Promise<BusyTeXModule>;

export interface LoadBusyTeXFactoryOptions {
  fetchImpl?: typeof fetch;
  targetGlobal?: Record<string, unknown>;
  importScriptsImpl?: (...urls: string[]) => void;
  createObjectURLImpl?: (blob: Blob) => string;
  revokeObjectURLImpl?: (url: string) => void;
}

function readBusyTeXFromModule(
  mod: unknown,
  targetGlobal: Record<string, unknown>,
): BusyTeXFactory | null {
  if (mod && typeof mod === 'object') {
    const rec = mod as Record<string, unknown>;
    if (typeof rec.default === 'function') return rec.default as BusyTeXFactory;
    if (typeof rec.busytex === 'function') return rec.busytex as BusyTeXFactory;
  }
  if (typeof targetGlobal.busytex === 'function') {
    return targetGlobal.busytex as BusyTeXFactory;
  }
  return null;
}

/**
 * Loads Emscripten's busytex.js cleanly in ES module workers (where importScripts()
 * throws TypeError) as well as classic workers and Node test environments.
 */
export async function loadBusyTeXFactory(
  jsUrl: string,
  options: LoadBusyTeXFactoryOptions = {},
): Promise<BusyTeXFactory> {
  const targetGlobal = options.targetGlobal ?? (globalThis as unknown as Record<string, unknown>);
  if (typeof targetGlobal.busytex === 'function') {
    return targetGlobal.busytex as BusyTeXFactory;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(jsUrl);
  if (!response.ok) throw new Error(`Failed to fetch busytex.js: ${response.status}`);
  const code = await response.text();

  const createUrl = options.createObjectURLImpl ?? ((blob: Blob) => URL.createObjectURL(blob));
  const revokeUrl = options.revokeObjectURLImpl ?? ((url: string) => URL.revokeObjectURL(url));

  const importAsModule = async (): Promise<BusyTeXFactory> => {
    const blobUrl = createUrl(new Blob([code], { type: 'application/javascript' }));
    try {
      const mod = (await import(/* @vite-ignore */ blobUrl)) as unknown;
      const factory = readBusyTeXFromModule(mod, targetGlobal);
      if (!factory) {
        throw new Error('busytex factory not found after importing busytex.js module');
      }
      targetGlobal.busytex = factory;
      return factory;
    } finally {
      revokeUrl(blobUrl);
    }
  };

  // Native ES module bundle: import via Blob URL directly.
  if (/(?:^|\n)\s*export\s+(?:default|function|const|var|let|\{)/.test(code)) {
    return importAsModule();
  }

  // Classic Emscripten script (MODULARIZE=1 / UMD): evaluate without importScripts()
  // so ES module workers never hit TypeError: Module scripts don't support importScripts().
  try {
    const evaluator = new Function(
      'self',
      'globalThis',
      'module',
      'exports',
      `${code}\n;return (typeof busytex === 'function' ? busytex : (self && typeof self.busytex === 'function' ? self.busytex : (globalThis && typeof globalThis.busytex === 'function' ? globalThis.busytex : (module && typeof module.exports === 'function' ? module.exports : (module && module.exports && typeof module.exports.busytex === 'function' ? module.exports.busytex : (module && module.exports && typeof module.exports.default === 'function' ? module.exports.default : (exports && typeof exports.busytex === 'function' ? exports.busytex : (exports && typeof exports.default === 'function' ? exports.default : null))))))));`,
    );
    const fakeModule: { exports: Record<string, unknown> } = { exports: {} };
    const factory = evaluator(
      targetGlobal,
      targetGlobal,
      fakeModule,
      fakeModule.exports,
    ) as unknown;
    if (typeof factory === 'function') {
      targetGlobal.busytex = factory;
      return factory as BusyTeXFactory;
    }
  } catch (evalErr) {
    // Classic-worker CSP fallback when dynamic function evaluation is blocked.
    if (typeof options.importScriptsImpl === 'function') {
      const blobUrl = createUrl(new Blob([code], { type: 'application/javascript' }));
      try {
        options.importScriptsImpl(blobUrl);
        if (typeof targetGlobal.busytex === 'function') {
          return targetGlobal.busytex as BusyTeXFactory;
        }
      } catch (importScriptsErr) {
        if (importScriptsErr instanceof TypeError) {
          return importAsModule();
        }
        throw importScriptsErr;
      } finally {
        revokeUrl(blobUrl);
      }
    }
    throw evalErr;
  }

  throw new Error('busytex factory not found after loading busytex.js');
}

export interface CreateBusyTeXModuleOptions {
  wasmModule: WebAssembly.Module;
  busytexFactory: BusyTeXFactory;
  instantiateWasmImpl?: typeof WebAssembly.instantiate;
  verboseLogging?: () => boolean;
  onStdout?: (text: string) => void;
  onInitError?: (error: string) => void;
}

const icuCnvaliasCache = new WeakMap<WebAssembly.Module, EmbeddedIcuData | null>();

export async function createBusyTeXModule(
  options: CreateBusyTeXModuleOptions,
): Promise<BusyTeXModule> {
  const instantiateImpl = options.instantiateWasmImpl ?? WebAssembly.instantiate;
  const outputCapture = { stdout: [] as string[], stderr: [] as string[] };
  let rejectInstantiate: ((err: Error) => void) | null = null;
  const instantiateFailed = new Promise<never>((_resolve, reject) => {
    rejectInstantiate = reject;
  });

  const moduleConfig: Record<string, unknown> = {
    thisProgram: '/bin/busytex',
    noInitialRun: true,
    noExitRuntime: true,
    instantiateWasm: (
      imports: WebAssembly.Imports,
      successCallback: (instance: WebAssembly.Instance) => void,
    ) => {
      Promise.resolve(instantiateImpl(options.wasmModule, imports))
        .then((instance) => {
          const wasmInstance = instance as WebAssembly.Instance;
          if (!icuCnvaliasCache.has(options.wasmModule)) {
            const memory = wasmInstance.exports?.memory;
            if (memory instanceof WebAssembly.Memory) {
              icuCnvaliasCache.set(options.wasmModule, extractEmbeddedIcuCnvalias(memory.buffer));
            }
          }
          successCallback(wasmInstance);
        })
        .catch((err: unknown) => {
          const normalized = err instanceof Error ? err : new Error(String(err));
          const message = `WebAssembly.instantiate failed: ${normalized.message}`;
          options.onInitError?.(message);
          rejectInstantiate?.(new Error(message));
        });
      return {};
    },
    print: (text: string) => {
      if (
        text.includes('ambiguous entry') ||
        text.includes('duplicates ignored') ||
        text.includes('will be treated as font file not present') ||
        text.includes('font file present but not included') ||
        text.includes('invalid entry for') ||
        text.includes('SlantFont/ExtendFont')
      ) {
        return;
      }
      outputCapture.stdout.push(text);
      if (options.verboseLogging?.()) {
        options.onStdout?.(text);
      }
    },
    printErr: (text: string) => {
      if (text.includes('mktexpk') || text.includes('kpathsea: fork')) return;
      outputCapture.stderr.push(text);
    },
    locateFile: (path: string) => path,
    preRun: [
      () => {
        const env = (moduleConfig.ENV as Record<string, string> | undefined) ?? {};
        configureTexEnvironment(env);
        moduleConfig.ENV = env;
      },
    ],
  };

  const mod = await Promise.race([options.busytexFactory(moduleConfig), instantiateFailed]);
  mod.icuCnvalias = icuCnvaliasCache.get(options.wasmModule) ?? null;
  try {
    mod.FS.mkdir('/bin');
  } catch {
    // Exists.
  }
  try {
    mod.FS.writeFile('/bin/busytex', '');
  } catch {
    // Exists.
  }

  mod.setPrefix = (prefix: string) => {
    mod.thisProgram = `/bin/${prefix}`;
  };
  mod.callMainWithRedirects = (args: string[] = [], print = false) => {
    mod.do_print = print;
    outputCapture.stdout.length = 0;
    outputCapture.stderr.length = 0;
    if (args.length > 0) mod.setPrefix(args[0]);
    const exit_code = mod.callMain(args);
    mod._flush_streams();
    return {
      exit_code,
      stdout: outputCapture.stdout.join('\n'),
      stderr: outputCapture.stderr.join('\n'),
    };
  };

  return mod;
}

// ============ Dedicated Web Worker Binding ============

interface WorkerGlobalLike {
  self?: WorkerGlobalLike;
  document?: unknown;
  WorkerGlobalScope?: abstract new (...args: never[]) => unknown;
  importScripts?: (...urls: string[]) => void;
  busytex?: BusyTeXFactory;
  onmessage: ((event: MessageEvent<WorkerInboundMessage>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: WorkerOutboundMessage, transfer?: Transferable[]): void;
}

function isDedicatedWorkerScope(): boolean {
  const g = globalThis as unknown as WorkerGlobalLike;
  return (
    typeof g.self !== 'undefined' &&
    typeof g.document === 'undefined' &&
    (typeof g.WorkerGlobalScope === 'function'
      ? g.self instanceof g.WorkerGlobalScope
      : typeof g.importScripts === 'function')
  );
}

export async function fetchBundleWithTimeout(
  url: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<{ raw: ArrayBuffer; contentEncoding: string | null }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? BUNDLE_NETWORK_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Bundle fetch timed out after ${timeoutMs}ms: ${url}`));
  }, timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.arrayBuffer();
    return { raw, contentEncoding: res.headers.get('Content-Encoding') };
  } finally {
    clearTimeout(timer);
  }
}

function bootstrapWorker(): void {
  const workerGlobal = globalThis as unknown as WorkerGlobalLike;

  let cachedWasmModule: WebAssembly.Module | null = null;
  let busytexJsUrl = '';
  let currentRuntimeKey = '';
  let cachedBusyTeXFactory: BusyTeXFactory | null = null;
  let verboseLogging = false;
  let canUseOpfs = false;
  let nextFetchId = 0;

  const pendingBundle = new Map<
    string,
    { resolve: (r: BundleFetchResult) => void; reject: (e: Error) => void }
  >();
  const pendingRange = new Map<
    string,
    { resolve: (r: RangeFetchResult) => void; reject: (e: Error) => void }
  >();
  const pendingCtan = new Map<
    string,
    { resolve: (r: CtanFetchResult) => void; reject: (e: Error) => void }
  >();

  const emit = (message: WorkerOutboundMessage, transfer?: Transferable[]) => {
    workerGlobal.postMessage(message, transfer ?? []);
  };

  const requestBundleFetch = (bundleName: string): Promise<BundleFetchResult> =>
    new Promise((resolve, reject) => {
      const requestId = String(++nextFetchId);
      const timer = setTimeout(() => {
        if (pendingBundle.delete(requestId)) reject(new Error('Bundle fetch timeout'));
      }, BUNDLE_FETCH_TIMEOUT_MS);
      pendingBundle.set(requestId, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      emit({ type: 'bundle-fetch-request', requestId, bundleName });
    });

  const requestRangeFetch = (
    bundleName: string,
    start: number,
    end: number,
  ): Promise<RangeFetchResult> =>
    new Promise((resolve, reject) => {
      const requestId = String(++nextFetchId);
      const timer = setTimeout(() => {
        if (pendingRange.delete(requestId)) reject(new Error('Range fetch timeout'));
      }, RANGE_FETCH_TIMEOUT_MS);
      pendingRange.set(requestId, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      emit({ type: 'range-fetch-request', requestId, bundleName, start, end });
    });

  const requestCtanFetch = (
    packageName: string,
    fileName: string,
    tlYear?: number | null,
  ): Promise<CtanFetchResult> =>
    new Promise((resolve, reject) => {
      const requestId = String(++nextFetchId);
      const timer = setTimeout(() => {
        if (pendingCtan.delete(requestId)) reject(new Error('CTAN fetch timeout'));
      }, CTAN_FETCH_TIMEOUT_MS);
      pendingCtan.set(requestId, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      emit({ type: 'ctan-fetch-request', requestId, packageName, fileName, tlYear });
    });

  const bundleDiskCache = new OpfsBundleDiskCache({
    getRootDirectory: async () => {
      if (
        typeof navigator === 'undefined' ||
        typeof navigator.storage?.getDirectory !== 'function'
      ) {
        throw new Error('OPFS unavailable');
      }
      return (await navigator.storage.getDirectory()) as unknown as OpfsDirectoryHandleLike;
    },
  });

  const loadBundleFromOpfsOrNetwork = async (
    bundleName: string,
    bundlesUrl: string,
  ): Promise<ArrayBuffer> => {
    const fileName = `${sanitizeCachePrefix(currentRuntimeKey, bundlesUrl)}${bundleName}.data`;
    if (canUseOpfs) {
      const cached = await bundleDiskCache.get(fileName);
      if (cached && cached.byteLength > 0) return cached;
    }

    const { raw, contentEncoding: encoding } = await fetchBundleWithTimeout(
      `${bundlesUrl}/${bundleName}.data.gz`,
    );
    const decompressed = encoding === 'br' ? raw : await maybeGunzipArrayBuffer(raw);

    if (canUseOpfs) {
      void bundleDiskCache.put(fileName, decompressed);
    }

    return decompressed;
  };

  const initBusyTeX = async (): Promise<BusyTeXModule> => {
    if (!cachedWasmModule) throw new Error('WASM module not initialized');
    if (!cachedBusyTeXFactory) {
      cachedBusyTeXFactory = await loadBusyTeXFactory(busytexJsUrl, {
        targetGlobal: workerGlobal as unknown as Record<string, unknown>,
        importScriptsImpl: workerGlobal.importScripts,
      });
    }

    return createBusyTeXModule({
      wasmModule: cachedWasmModule,
      busytexFactory: cachedBusyTeXFactory,
      verboseLogging: () => verboseLogging,
      onStdout: (text) => emit({ type: 'compile-log', requestId: 'stdout', chunk: `${text}\n` }),
      onInitError: (error) => emit({ type: 'init-error', error }),
    });
  };

  const controller = new TexysWorkerController({
    createModule: initBusyTeX,
    loadBundle: loadBundleFromOpfsOrNetwork,
    clearBundleDiskCache: () => bundleDiskCache.clear(),
    requestBundleFetch,
    requestRangeFetch,
    requestCtanFetch,
    emit,
  });

  let operationQueue: Promise<void> = Promise.resolve();
  let formatCacheReady: Promise<void> = Promise.resolve();

  workerGlobal.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
    const msg = event.data;

    switch (msg.type) {
      case 'init': {
        cachedWasmModule = msg.wasmModule;
        busytexJsUrl = msg.busytexJsUrl;
        currentRuntimeKey = msg.runtimeKey;
        verboseLogging = msg.verbose ?? false;

        if (
          typeof navigator !== 'undefined' &&
          typeof navigator.storage?.getDirectory === 'function'
        ) {
          navigator.storage
            .getDirectory()
            .then(() => {
              canUseOpfs = true;
            })
            .catch(() => {
              canUseOpfs = false;
            });
        }

        formatCacheReady = createOpfsOrIdbDiskBackend()
          .then((disk) => {
            controller.setFormatCache(new FormatCacheStore({ disk }));
          })
          .catch(() => undefined);

        controller.handleInit(msg);
        break;
      }

      case 'sync-files':
        controller.handleSyncFiles(msg);
        break;

      case 'compile': {
        operationQueue = operationQueue
          .then(async () => {
            await formatCacheReady;
            const result = await controller.handleCompile(msg);
            const transfer: Transferable[] = [];
            const outgoingResult: CompileResult = result.pdf
              ? { ...result, pdf: result.pdf.slice() }
              : result;
            if (outgoingResult.pdf) transfer.push(outgoingResult.pdf.buffer);
            emit(
              { type: 'compile-result', requestId: msg.requestId, result: outgoingResult },
              transfer,
            );
          })
          .catch((err) => {
            const error = (err as Error).message || 'Worker compile failure';
            emit({
              type: 'compile-result',
              requestId: msg.requestId,
              result: {
                success: false,
                log: '',
                diagnostics: [
                  { severity: 'error', file: msg.request.mainFile, line: 0, message: error },
                ],
                stats: {
                  totalMs: 0,
                  texMs: 0,
                  bibtexMs: 0,
                  passes: 0,
                  formatCache: msg.request.engine === 'pdflatex' ? 'bypassed' : 'not-applicable',
                  pdfCacheHit: false,
                  fetchedPackages: [],
                },
                error,
              },
            });
          });
        break;
      }

      case 'clear-cache': {
        operationQueue = operationQueue.then(async () => {
          await formatCacheReady;
          try {
            await controller.handleClearCache(msg.scope);
            emit({ type: 'clear-cache-result', requestId: msg.requestId, success: true });
          } catch (err) {
            emit({
              type: 'clear-cache-result',
              requestId: msg.requestId,
              success: false,
              error: (err as Error).message,
            });
          }
        });
        break;
      }

      case 'cache-stats': {
        formatCacheReady
          .then(() => controller.handleCacheStats())
          .then((stats) => {
            emit({ type: 'cache-stats-result', requestId: msg.requestId, ...stats });
          })
          .catch(() => {
            emit({
              type: 'cache-stats-result',
              requestId: msg.requestId,
              formatBytes: 0,
              formatCount: 0,
              bundleBytes: 0,
            });
          });
        break;
      }

      case 'bundle-fetch-response': {
        const pending = pendingBundle.get(msg.requestId);
        if (pending) {
          pendingBundle.delete(msg.requestId);
          if (msg.success) pending.resolve(msg);
          else pending.reject(new Error(msg.error ?? 'Bundle fetch failed'));
        }
        break;
      }

      case 'range-fetch-response': {
        const pending = pendingRange.get(msg.requestId);
        if (pending) {
          pendingRange.delete(msg.requestId);
          if (msg.success) pending.resolve(msg);
          else pending.reject(new Error(msg.error ?? 'Range fetch failed'));
        }
        break;
      }

      case 'ctan-fetch-response': {
        const pending = pendingCtan.get(msg.requestId);
        if (pending) {
          pendingCtan.delete(msg.requestId);
          if (msg.success) pending.resolve(msg);
          else pending.reject(new Error(msg.error ?? 'CTAN fetch failed'));
        }
        break;
      }
    }
  };

  workerGlobal.onerror = (event: ErrorEvent) => {
    emit({ type: 'init-error', error: event.message || 'Unknown worker error' });
  };
}

if (isDedicatedWorkerScope()) {
  bootstrapWorker();
}
