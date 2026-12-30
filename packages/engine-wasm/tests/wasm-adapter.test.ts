import { type CompileResult, type FileDelta, sha256Hex } from '@texys/compiler-core';
import { describe, expect, it, vi } from 'vitest';
import { FormatCacheStore } from '../src/format-cache.js';
import type { ResolvedTexamAssets, TexamProgram } from '../src/runtime-config.js';
import { createTexamModule, type TexamModule, type TexamRunResult } from '../src/texam-runtime.js';
import {
  TexysWorkerController,
  type WorkerInboundMessage,
  type WorkerOutboundMessage,
} from '../src/texys-worker.js';
import {
  type BundleManagerLike,
  type CtanFetcherLike,
  WasmCompilerAdapter,
  type WorkerLike,
} from '../src/wasm-adapter.js';
import {
  configureTexEnvironment,
  DEFAULT_PDFLATEX_FMT,
  DEFAULT_XELATEX_FMT,
  type EmscriptenFS,
  TexysVfs,
} from '../src/worker-vfs.js';

function makeTestTexamAssets(baseUrl = '/texam'): ResolvedTexamAssets {
  const clean = baseUrl.replace(/\/+$/, '');
  return {
    baseUrl: clean,
    manifestUrl: `${clean}/manifest.json`,
    release: 'v0.2.0-tl2026.20260301',
    macroSnapshotId: 'tl2026-0cc2592f50103429',
    modules: {
      pdftex: { wasmUrl: `${clean}/pdftex.wasm`, jsUrl: `${clean}/pdftex.mjs` },
      xetex: { wasmUrl: `${clean}/xetex.wasm`, jsUrl: `${clean}/xetex.mjs` },
      xdvipdfmx: { wasmUrl: `${clean}/xdvipdfmx.wasm`, jsUrl: `${clean}/xdvipdfmx.mjs` },
      bibtex8: { wasmUrl: `${clean}/bibtex8.wasm`, jsUrl: `${clean}/bibtex8.mjs` },
    },
    formats: {
      pdflatex: { url: `${clean}/formats/pdflatex.fmt`, mountPath: DEFAULT_PDFLATEX_FMT },
      xelatex: { url: `${clean}/formats/xelatex.fmt`, mountPath: DEFAULT_XELATEX_FMT },
    },
  };
}

// ============ Minimal in-memory Emscripten FS fake ============

interface FakeFsNode {
  data: Uint8Array;
}

function createFakeFS() {
  const files = new Map<string, FakeFsNode>();
  const dirs = new Set<string>(['/']);
  let cwd = '/';
  const chdirCalls: string[] = [];

  const normalize = (raw: string): string => {
    const abs = raw.startsWith('/') ? raw : `${cwd === '/' ? '' : cwd}/${raw}`;
    const parts = abs.split('/');
    const out: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return out.length === 0 ? '/' : `/${out.join('/')}`;
  };

  const ensureDir = (dirPath: string): void => {
    const norm = normalize(dirPath);
    if (norm === '/') return;
    let cur = '';
    for (const seg of norm.split('/').filter(Boolean)) {
      cur += `/${seg}`;
      dirs.add(cur);
    }
  };

  const makeErrno = (msg: string): Error & { errno: number } => {
    const err = new Error(msg) as Error & { errno: number };
    err.errno = 44; // ENOENT
    return err;
  };

  const fs: EmscriptenFS = {
    filesystems: {
      MEMFS: {
        createNode(parent, name, _mode, _rdev) {
          const node = { contents: new Uint8Array(0), usedBytes: 0 };
          if (
            parent.contents &&
            typeof parent.contents === 'object' &&
            !(parent.contents instanceof Uint8Array)
          ) {
            (parent.contents as Record<string, unknown>)[name] = node;
          }
          return node;
        },
        stream_ops: {
          read() {
            return 0;
          },
        },
      },
    },
    mkdir(path: string) {
      const norm = normalize(path);
      if (dirs.has(norm)) throw new Error(`EEXIST: ${norm}`);
      dirs.add(norm);
    },
    mkdirTree(path: string) {
      ensureDir(path);
    },
    rmdir(path: string) {
      const norm = normalize(path);
      if (!dirs.has(norm)) throw makeErrno(`ENOENT: ${norm}`);
      dirs.delete(norm);
    },
    readdir(path: string) {
      const norm = normalize(path);
      if (!dirs.has(norm)) throw makeErrno(`ENOENT: ${norm}`);
      const prefix = norm === '/' ? '/' : `${norm}/`;
      const entries = new Set<string>(['.', '..']);
      for (const d of dirs) {
        if (d.startsWith(prefix) && d !== norm) {
          const rest = d.slice(prefix.length);
          const first = rest.split('/')[0];
          if (first) entries.add(first);
        }
      }
      for (const f of files.keys()) {
        if (f.startsWith(prefix)) {
          const rest = f.slice(prefix.length);
          const first = rest.split('/')[0];
          if (first) entries.add(first);
        }
      }
      return [...entries];
    },
    stat(path: string) {
      const norm = normalize(path);
      if (dirs.has(norm)) return { mode: 0o040755, size: 0 };
      const file = files.get(norm);
      if (file) return { mode: 0o100644, size: file.data.byteLength };
      throw makeErrno(`ENOENT: ${norm}`);
    },
    isDir(mode: number) {
      return (mode & 0o170000) === 0o040000;
    },
    unlink(path: string) {
      const norm = normalize(path);
      if (!files.delete(norm)) throw makeErrno(`ENOENT: ${norm}`);
    },
    readFile: ((path: string, opts?: { encoding?: 'utf8' | 'binary' }) => {
      const norm = normalize(path);
      const file = files.get(norm);
      if (!file) throw makeErrno(`ENOENT: ${norm}`);
      if (opts?.encoding === 'utf8') {
        return new TextDecoder().decode(file.data);
      }
      return file.data.slice();
    }) as EmscriptenFS['readFile'],
    writeFile(path: string, data: string | Uint8Array) {
      const norm = normalize(path);
      const slash = norm.lastIndexOf('/');
      ensureDir(slash > 0 ? norm.slice(0, slash) : '/');
      const bytes =
        typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
      files.set(norm, { data: bytes });
    },
    chdir(path: string) {
      const norm = normalize(path);
      ensureDir(norm);
      cwd = norm;
      chdirCalls.push(norm);
    },
    lookupPath(path: string) {
      const norm = normalize(path);
      return { node: { contents: {}, usedBytes: 0, path: norm } };
    },
    analyzePath(path: string) {
      const norm = normalize(path);
      return { exists: files.has(norm) || dirs.has(norm) };
    },
  };

  return {
    fs,
    files,
    dirs,
    getCwd: () => cwd,
    chdirCalls,
    hasFile: (path: string) => files.has(normalize(path)),
    readUtf8: (path: string) => {
      const f = files.get(normalize(path));
      return f ? new TextDecoder().decode(f.data) : null;
    },
    readBytes: (path: string) => {
      const f = files.get(normalize(path));
      return f ? f.data.slice() : null;
    },
  };
}

// ============ Mock Worker + Bundle/CTAN helpers ============

class MockWorker implements WorkerLike {
  onmessage: ((event: MessageEvent<WorkerOutboundMessage>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  posted: WorkerInboundMessage[] = [];
  terminated = false;
  onPost?: (msg: WorkerInboundMessage, worker: MockWorker) => void;

  postMessage(message: WorkerInboundMessage): void {
    if (this.terminated) throw new Error('Worker already terminated');
    this.posted.push(message);
    this.onPost?.(message, this);
  }

  emit(message: WorkerOutboundMessage): void {
    this.onmessage?.({ data: message } as MessageEvent<WorkerOutboundMessage>);
  }

  terminate(): void {
    this.terminated = true;
  }
}

function createStubBundleManager(): BundleManagerLike {
  return {
    fileManifest: {
      '/texlive/texmf-dist/tex/latex/base/article.cls': { bundle: 'core', start: 0, end: 10 },
    },
    packageMap: { article: 'core' },
    bundleDeps: {
      engines: { pdflatex: { required: ['core'] }, xelatex: { required: ['core'] } },
      bundles: {},
      deferred: [],
    },
    bundleRegistry: new Set(['core', 'bibtex']),
    loadManifest: vi.fn(async () => ({})),
    loadBundleDeps: vi.fn(async () => ({})),
    checkPackages: vi.fn(() => ({ packages: ['article'], bundles: ['core'] })),
    prescanForCtanPackages: vi.fn(() => ({
      bundledPackages: [],
      ctanPackages: [],
      additionalBundles: [],
    })),
    loadBundle: vi.fn(async () => new ArrayBuffer(16)),
    bundleExists: vi.fn((name: string) => name === 'core' || name === 'bibtex'),
    getStats: vi.fn(() => ({ bytesDownloaded: 1024, cacheHits: 1, bundlesCached: 1 })),
    clearCache: vi.fn(),
  };
}

function createStubCtanFetcher(): CtanFetcherLike {
  return {
    resolveFontPackages: vi.fn(async () => ({ packages: [], unresolved: [] })),
    lookupPackageForFile: vi.fn(async () => null),
    fetchPackage: vi.fn(async () => null),
    batchFetchPackages: vi.fn(async () => ({ fetched: [], failed: [], skipped: [] })),
    getCachedFiles: vi.fn(() => ({})),
    getStats: vi.fn(() => ({ fetchCount: 0, mountedFiles: 0 })),
    clearMountedFiles: vi.fn(),
  };
}

// ============ WasmCompilerAdapter tests ============

describe('WasmCompilerAdapter', () => {
  it('syncs only changed, added, and removed files without resending unchanged binary buffers', async () => {
    const workers: MockWorker[] = [];
    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000001',
        texLiveYear: 2026,
        texam: makeTestTexamAssets(),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') queueMicrotask(() => w.emit({ type: 'ready' }));
        };
        workers.push(w);
        return w;
      },
    });

    await adapter.init();
    expect(adapter.getRuntimeKey()).toBe('tl2026-test0000000001');

    const imgBytes = new Uint8Array([137, 80, 78, 71, 1, 2, 3, 4]);
    const initialDelta: FileDelta = {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\begin{document}Hi\\end{document}',
          hash: 'h-main-1',
        },
        'figures/plot.png': { content: imgBytes, hash: 'h-img-1' },
        'old.tex': { content: 'legacy', hash: 'h-old-1' },
      },
      remove: [],
    };
    await adapter.syncProjectFiles('proj-1', initialDelta);

    const secondDelta: FileDelta = {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\begin{document}Updated\\end{document}',
          hash: 'h-main-2',
        },
        'figures/plot.png': { content: imgBytes, hash: 'h-img-1' },
      },
      remove: ['old.tex', 'never-synced.tex'],
    };
    await adapter.syncProjectFiles('proj-1', secondDelta);

    const syncMessages = workers[0].posted.filter(
      (m): m is Extract<WorkerInboundMessage, { type: 'sync-files' }> => m.type === 'sync-files',
    );
    expect(syncMessages).toHaveLength(2);
    expect(Object.keys(syncMessages[0].delta.upsert).sort()).toEqual([
      'figures/plot.png',
      'main.tex',
      'old.tex',
    ]);
    expect(Object.keys(syncMessages[1].delta.upsert)).toEqual(['main.tex']);
    expect(syncMessages[1].delta.upsert['figures/plot.png']).toBeUndefined();
    expect(syncMessages[1].delta.remove).toEqual(['old.tex']);

    // Resending the exact same state emits no message at all.
    await adapter.syncProjectFiles('proj-1', {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\begin{document}Updated\\end{document}',
          hash: 'h-main-2',
        },
        'figures/plot.png': { content: imgBytes, hash: 'h-img-1' },
      },
      remove: [],
    });
    const syncMessagesAfterNoop = workers[0].posted.filter((m) => m.type === 'sync-files');
    expect(syncMessagesAfterNoop).toHaveLength(2);

    adapter.dispose();
  });

  it('forwards progress, log, and intermediate PDF callbacks and resolves CompileResult', async () => {
    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000002',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') {
            queueMicrotask(() => w.emit({ type: 'ready' }));
          } else if (msg.type === 'compile') {
            queueMicrotask(() => {
              w.emit({
                type: 'compile-progress',
                requestId: msg.requestId,
                stage: 'compile',
                detail: 'Pass 1/3',
              });
              w.emit({
                type: 'compile-log',
                requestId: msg.requestId,
                chunk: 'Output written on main.pdf',
              });
              w.emit({
                type: 'compile-intermediate-pdf',
                requestId: msg.requestId,
                pdf: new Uint8Array([37, 80, 68, 70, 49]),
                pass: 1,
              });
              const result: CompileResult = {
                success: true,
                pdf: new Uint8Array([37, 80, 68, 70, 50]),
                syncTexRaw: 'SyncTeX Version:1\n',
                log: 'Output written on main.pdf',
                diagnostics: [],
                stats: {
                  totalMs: 120,
                  texMs: 100,
                  bibtexMs: 0,
                  passes: 2,
                  formatCache: 'hit-ram',
                  pdfCacheHit: false,
                  fetchedPackages: [],
                },
              };
              w.emit({ type: 'compile-result', requestId: msg.requestId, result });
            });
          } else if (msg.type === 'cache-stats') {
            queueMicrotask(() =>
              w.emit({
                type: 'cache-stats-result',
                requestId: msg.requestId,
                formatBytes: 4096,
                formatCount: 2,
                bundleBytes: 2048,
              }),
            );
          } else if (msg.type === 'clear-cache') {
            queueMicrotask(() =>
              w.emit({
                type: 'clear-cache-result',
                requestId: msg.requestId,
                success: true,
              }),
            );
          }
        };
        return w;
      },
    });

    await adapter.init();
    await adapter.syncProjectFiles('proj-1', {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\begin{document}Hi\\end{document}',
          hash: 'h1',
        },
      },
      remove: [],
    });

    const onProgress = vi.fn();
    const onLog = vi.fn();
    const onIntermediatePdf = vi.fn();

    const result = await adapter.compile(
      {
        projectId: 'proj-1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'merkle-1',
      },
      { onProgress, onLog, onIntermediatePdf },
    );

    expect(result.success).toBe(true);
    expect(result.stats.formatCache).toBe('hit-ram');
    expect(result.stats.passes).toBe(2);
    expect(result.pdf).toEqual(new Uint8Array([37, 80, 68, 70, 50]));
    expect(onProgress).toHaveBeenCalledWith('compile', 'Pass 1/3');
    expect(onLog).toHaveBeenCalledWith('Output written on main.pdf');
    expect(onIntermediatePdf).toHaveBeenCalledWith(new Uint8Array([37, 80, 68, 70, 49]), 1);

    const cacheStats = await adapter.getCacheStats();
    expect(cacheStats.formatBytes).toBe(4096);
    expect(cacheStats.formatCount).toBe(2);
    expect(cacheStats.bundleBytes).toBe(2048);

    await adapter.clearCache('formats');
    adapter.dispose();
  });

  it('cancels by terminating the worker, rejects with AbortError, respawns cleanly, and re-syncs full project files', async () => {
    const workers: MockWorker[] = [];
    let compileAttempt = 0;

    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000003',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') {
            queueMicrotask(() => w.emit({ type: 'ready' }));
          } else if (msg.type === 'compile') {
            compileAttempt += 1;
            if (compileAttempt === 2) {
              queueMicrotask(() => {
                w.emit({
                  type: 'compile-result',
                  requestId: msg.requestId,
                  result: {
                    success: true,
                    pdf: new Uint8Array([37, 80, 68, 70]),
                    log: 'ok',
                    diagnostics: [],
                    stats: {
                      totalMs: 10,
                      texMs: 8,
                      bibtexMs: 0,
                      passes: 1,
                      formatCache: 'miss-warming',
                      pdfCacheHit: false,
                      fetchedPackages: [],
                    },
                  },
                });
              });
            }
          }
        };
        workers.push(w);
        return w;
      },
    });

    await adapter.init();
    const imgBytes = new Uint8Array([9, 8, 7, 6]);
    await adapter.syncProjectFiles('proj-1', {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\begin{document}Slow\\end{document}',
          hash: 'h1',
        },
        'chapters/intro.tex': { content: 'Intro', hash: 'h2' },
        'logo.png': { content: imgBytes, hash: 'h3' },
      },
      remove: [],
    });

    const firstCompile = adapter.compile({
      projectId: 'proj-1',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'merkle-cancel',
    });

    // Wait for compile message to reach worker #1.
    await new Promise((r) => setTimeout(r, 0));
    expect(workers[0].posted.some((m) => m.type === 'compile')).toBe(true);

    await adapter.cancel();
    expect(workers[0].terminated).toBe(true);
    await expect(firstCompile).rejects.toMatchObject({ name: 'AbortError' });

    const secondResult = await adapter.compile({
      projectId: 'proj-1',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'merkle-cancel-2',
    });

    expect(secondResult.success).toBe(true);
    expect(workers).toHaveLength(2);
    const respawnSyncs = workers[1].posted.filter(
      (m): m is Extract<WorkerInboundMessage, { type: 'sync-files' }> => m.type === 'sync-files',
    );
    expect(respawnSyncs).toHaveLength(1);
    expect(Object.keys(respawnSyncs[0].delta.upsert).sort()).toEqual([
      'chapters/intro.tex',
      'logo.png',
      'main.tex',
    ]);
    expect(respawnSyncs[0].delta.upsert['logo.png'].content).toEqual(imgBytes);

    adapter.dispose();
  });

  it('coalesces nearby file-range requests within 10ms and 64KB gap into one Range fetch', async () => {
    const fetchMock = vi.fn(async () => {
      const data = new Uint8Array(100_000);
      for (let i = 0; i < data.length; i += 1) data[i] = i % 251;
      return {
        status: 206,
        ok: true,
        arrayBuffer: async () => data.buffer,
      } as unknown as Response;
    });

    let activeWorker: MockWorker | null = null;
    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000004',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => createStubCtanFetcher(),
      fetchImpl: fetchMock,
      rangeDebounceMs: 10,
      rangeCoalesceGapBytes: 64 * 1024,
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') queueMicrotask(() => w.emit({ type: 'ready' }));
        };
        activeWorker = w;
        return w;
      },
    });

    await adapter.init();
    activeWorker!.emit({
      type: 'range-fetch-request',
      requestId: 'r1',
      bundleName: 'cm-super',
      start: 0,
      end: 100,
    });
    activeWorker!.emit({
      type: 'range-fetch-request',
      requestId: 'r2',
      bundleName: 'cm-super',
      start: 10_000,
      end: 10_050,
    });

    await new Promise((r) => setTimeout(r, 30));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const rangeResponses = activeWorker!.posted.filter(
      (m): m is Extract<WorkerInboundMessage, { type: 'range-fetch-response' }> =>
        m.type === 'range-fetch-response',
    );
    expect(rangeResponses).toHaveLength(2);
    expect(rangeResponses.find((r) => r.requestId === 'r1')?.data?.byteLength).toBe(100);
    expect(rangeResponses.find((r) => r.requestId === 'r2')?.data?.byteLength).toBe(50);

    adapter.dispose();
  });

  it('rejects with AbortError without throwing when cancel() runs during pending CTAN prefetch and supersedes concurrent compiles', async () => {
    const batchResolvers: Array<() => void> = [];
    const workers: MockWorker[] = [];
    const ctanFetcher = createStubCtanFetcher();
    type BatchResult = { fetched: string[]; failed: string[]; skipped: string[] };
    ctanFetcher.batchFetchPackages = vi.fn(
      () =>
        new Promise<BatchResult>((resolve) => {
          batchResolvers.push(() => resolve({ fetched: ['foo'], failed: [], skipped: [] }));
        }),
    );

    const bundleManager = createStubBundleManager();
    bundleManager.prescanForCtanPackages = vi.fn(() => ({
      bundledPackages: [],
      ctanPackages: ['foo'],
      additionalBundles: [],
    }));

    const adapter = new WasmCompilerAdapter({
      enableCtan: true,
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000005',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: 'https://example.test/ctan',
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => bundleManager,
      ctanFetcherFactory: () => ctanFetcher,
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') queueMicrotask(() => w.emit({ type: 'ready' }));
          if (msg.type === 'compile') {
            queueMicrotask(() =>
              w.emit({
                type: 'compile-result',
                requestId: msg.requestId,
                result: {
                  success: true,
                  pdf: new Uint8Array([37, 80, 68, 70]),
                  log: 'ok',
                  diagnostics: [],
                  stats: {
                    totalMs: 5,
                    texMs: 4,
                    bibtexMs: 0,
                    passes: 1,
                    formatCache: 'miss-warming',
                    pdfCacheHit: false,
                    fetchedPackages: [],
                  },
                },
              }),
            );
          }
        };
        workers.push(w);
        return w;
      },
    });

    await adapter.init();
    await adapter.syncProjectFiles('proj-1', {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\usepackage{foo}\\begin{document}Hi\\end{document}',
          hash: 'h1',
        },
      },
      remove: [],
    });

    const firstCompile = adapter.compile({
      projectId: 'proj-1',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'ctan-race-1',
    });

    await new Promise((r) => setTimeout(r, 0));
    expect(ctanFetcher.batchFetchPackages).toHaveBeenCalledTimes(1);

    await adapter.cancel();
    expect(workers[0].terminated).toBe(true);
    await expect(firstCompile).rejects.toMatchObject({ name: 'AbortError' });

    // Resolving the old prefetch after cancel must not post to a null worker or crash.
    batchResolvers[0]?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(workers[0].posted.some((m) => m.type === 'compile')).toBe(false);

    // A subsequent compile respawns cleanly.
    const secondCompile = adapter.compile({
      projectId: 'proj-1',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'ctan-race-2',
    });
    await new Promise((r) => setTimeout(r, 0));
    batchResolvers[1]?.();
    const res = await secondCompile;
    expect(res.success).toBe(true);
    expect(workers).toHaveLength(2);

    // Concurrent compile() calls supersede the earlier in-flight compile cleanly.
    const thirdResolvers: Array<() => void> = [];
    ctanFetcher.batchFetchPackages = vi.fn(
      () =>
        new Promise<BatchResult>((resolve) => {
          thirdResolvers.push(() => resolve({ fetched: [], failed: [], skipped: [] }));
        }),
    );
    const superseded = adapter.compile({
      projectId: 'proj-1',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'sup-1',
    });
    const winner = adapter.compile({
      projectId: 'proj-1',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'sup-2',
    });
    await expect(superseded).rejects.toMatchObject({ name: 'AbortError' });
    for (const fn of thirdResolvers) {
      fn();
    }
    expect((await winner).success).toBe(true);

    adapter.dispose();
  });

  it('terminates and clears the worker when initialization receives init-error', async () => {
    const workers: MockWorker[] = [];
    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000006',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') {
            queueMicrotask(() => {
              if (workers.length === 1) {
                w.emit({ type: 'init-error', error: 'Boom during worker init' });
              } else {
                w.emit({ type: 'ready' });
              }
            });
          }
        };
        workers.push(w);
        return w;
      },
    });

    await expect(adapter.init()).rejects.toThrow('Boom during worker init');
    expect(workers[0].terminated).toBe(true);

    // Retry spawns a fresh worker instead of reusing the failed one.
    await adapter.init();
    expect(workers).toHaveLength(2);
    expect(workers[1].terminated).toBe(false);

    adapter.dispose();
  });

  it('skips CTAN font package resolution for local project font files and emits ctan progress before prefetch', async () => {
    const callOrder: string[] = [];
    const resolveFontPackages = vi.fn(async (names: string[]) => {
      callOrder.push(`resolve:${names.join(',')}`);
      return { packages: ['extfont'], unresolved: [] };
    });
    const batchFetchPackages = vi.fn(async (packages: string[]) => {
      callOrder.push(`fetch:${packages.join(',')}`);
      return { fetched: packages, failed: [], skipped: [] };
    });
    const ctanFetcher: CtanFetcherLike = {
      ...createStubCtanFetcher(),
      resolveFontPackages,
      batchFetchPackages,
    };

    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000007',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: 'https://example.test/ctan',
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => ctanFetcher,
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') {
            queueMicrotask(() => w.emit({ type: 'ready' }));
          } else if (msg.type === 'compile') {
            queueMicrotask(() =>
              w.emit({
                type: 'compile-result',
                requestId: msg.requestId,
                result: {
                  success: true,
                  pdf: new Uint8Array([37, 80, 68, 70]),
                  log: 'ok',
                  diagnostics: [],
                  stats: {
                    totalMs: 50,
                    texMs: 40,
                    bibtexMs: 0,
                    passes: 1,
                    formatCache: 'not-applicable',
                    pdfCacheHit: false,
                    fetchedPackages: [],
                  },
                },
              }),
            );
          }
        };
        return w;
      },
    });

    await adapter.init();
    const mainSource = [
      '\\documentclass{article}',
      '\\usepackage{fontspec}',
      '\\setmainfont{DejaVu Sans}',
      '\\setsansfont{DejaVuSans}[Path=fonts/, Extension=.ttf]',
      '\\newfontfamily\\myotf{LocalDisplay}',
      '\\setmonofont{ExternalMissingFont}',
      '\\begin{document}Hi\\end{document}',
    ].join('\n');

    await adapter.syncProjectFiles('proj-font', {
      upsert: {
        'main.tex': { content: mainSource, hash: 'h-main' },
        'fonts/DejaVuSans.ttf': { content: new Uint8Array([0, 1, 0, 0]), hash: 'h-dejavu' },
        'fonts/LocalDisplay.otf': { content: new Uint8Array([0, 1, 0, 1]), hash: 'h-local' },
      },
      remove: [],
    });

    const onProgress = vi.fn((stage: string, detail?: string) => {
      callOrder.push(`progress:${stage}:${detail ?? ''}`);
    });

    const result = await adapter.compile(
      {
        projectId: 'proj-font',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'merkle-font',
      },
      { onProgress },
    );

    expect(result.success).toBe(true);
    expect(resolveFontPackages).toHaveBeenCalledTimes(1);
    expect(resolveFontPackages).toHaveBeenCalledWith(['ExternalMissingFont']);
    expect(onProgress).toHaveBeenCalledWith('ctan', 'Fetching packages (extfont)...');
    expect(batchFetchPackages).toHaveBeenCalledWith(['extfont'], { concurrency: 1 });
    expect(callOrder.indexOf('progress:ctan:Fetching packages (extfont)...')).toBeLessThan(
      callOrder.indexOf('fetch:extfont'),
    );

    adapter.dispose();
  });

  it('excludes cm-super from deferredBundleNames for xelatex while keeping it for pdflatex', async () => {
    const workers: MockWorker[] = [];
    const bundleManager: BundleManagerLike = {
      ...createStubBundleManager(),
      bundleDeps: {
        engines: { pdflatex: { required: ['core'] }, xelatex: { required: ['core'] } },
        bundles: {},
        deferred: ['cm-super', 'extra-fonts'],
      },
    };

    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'tl2026-test0000000008',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('https://example.test/texam'),
        bundlesUrl: 'https://example.test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://example.test/xzwasm.js',
      }),
      bundleManagerFactory: () => bundleManager,
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') {
            queueMicrotask(() => w.emit({ type: 'ready' }));
          } else if (msg.type === 'compile') {
            queueMicrotask(() =>
              w.emit({
                type: 'compile-result',
                requestId: msg.requestId,
                result: {
                  success: true,
                  pdf: new Uint8Array([37, 80, 68, 70]),
                  log: 'ok',
                  diagnostics: [],
                  stats: {
                    totalMs: 25,
                    texMs: 20,
                    bibtexMs: 0,
                    passes: 1,
                    formatCache: msg.request.engine === 'pdflatex' ? 'hit-ram' : 'not-applicable',
                    pdfCacheHit: false,
                    fetchedPackages: [],
                  },
                },
              }),
            );
          }
        };
        workers.push(w);
        return w;
      },
    });

    await adapter.init();
    await adapter.syncProjectFiles('proj-deferred', {
      upsert: {
        'main.tex': {
          content: '\\documentclass{article}\\begin{document}Hi\\end{document}',
          hash: 'h1',
        },
      },
      remove: [],
    });

    await adapter.compile({
      projectId: 'proj-deferred',
      mainFile: 'main.tex',
      engine: 'xelatex',
      projectMerkleHash: 'm-xe',
    });
    await adapter.compile({
      projectId: 'proj-deferred',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'm-pdf',
    });

    const compileMsgs = workers[0].posted.filter(
      (m): m is Extract<WorkerInboundMessage, { type: 'compile' }> => m.type === 'compile',
    );
    expect(compileMsgs).toHaveLength(2);
    expect(compileMsgs[0].deferredBundleNames).toEqual(['extra-fonts']);
    expect(compileMsgs[1].deferredBundleNames).toEqual(['cm-super', 'extra-fonts']);

    adapter.dispose();
  });

  it('sends absolutized TeXam init payload without main-thread WASM fetch and warms all 4 engines + 2 formats', async () => {
    const workers: MockWorker[] = [];
    const fetchSpy = vi.fn(async () => {
      throw new Error('Adapter must not fetch WASM on main thread');
    }) as unknown as typeof fetch;

    const adapter = new WasmCompilerAdapter({
      fetchImpl: fetchSpy,
      resolveRuntime: async () => ({
        releaseId: 'texam-v0.2.0-tl2026.20260301-tl2026-0cc2592f50103429',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('/texam'),
        bundlesUrl: 'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles',
        ctanProxyUrl: 'https://packages.siglum.org/releases/tl2026-0cc2592f50103429',
        xzwasmUrl: 'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/xzwasm.js',
      }),
      bundleManagerFactory: () => createStubBundleManager(),
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') queueMicrotask(() => w.emit({ type: 'ready' }));
        };
        workers.push(w);
        return w;
      },
    });

    await adapter.init();
    expect(fetchSpy).not.toHaveBeenCalled();

    const initMsg = workers[0].posted.find(
      (m): m is Extract<WorkerInboundMessage, { type: 'init' }> => m.type === 'init',
    );
    expect(initMsg).toBeDefined();
    expect('wasmModule' in (initMsg ?? {})).toBe(false);
    expect('busytexJsUrl' in (initMsg ?? {})).toBe(false);
    expect(initMsg?.texam.manifestUrl).toMatch(/^https?:\/\/.*\/texam\/manifest\.json$/);
    expect(initMsg?.texam.modules.pdftex.wasmUrl).toMatch(/^https?:\/\/.*\/texam\/pdftex\.wasm$/);
    expect(initMsg?.texam.modules.xdvipdfmx.jsUrl).toMatch(
      /^https?:\/\/.*\/texam\/xdvipdfmx\.mjs$/,
    );

    const pdfWarmup = adapter.getRuntimeWarmupUrls();
    for (const expected of [
      '/texam/manifest.json',
      '/texam/pdftex.mjs',
      '/texam/pdftex.wasm',
      '/texam/bibtex8.mjs',
      '/texam/bibtex8.wasm',
      '/texam/formats/pdflatex.fmt',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/xzwasm.js',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles/bundles.json',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles/file-manifest.json',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles/package-deps.json',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles/file-to-package.json',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles/font-name-to-package.json',
    ]) {
      expect(pdfWarmup).toContain(expected);
    }
    expect(pdfWarmup).not.toContain('/texam/xetex.wasm');
    expect(pdfWarmup).not.toContain('/texam/xdvipdfmx.wasm');
    expect(pdfWarmup).not.toContain('/texam/formats/xelatex.fmt');

    const xeWarmup = adapter.getRuntimeWarmupUrls('xelatex');
    for (const expected of [
      '/texam/manifest.json',
      '/texam/xetex.mjs',
      '/texam/xetex.wasm',
      '/texam/xdvipdfmx.mjs',
      '/texam/xdvipdfmx.wasm',
      '/texam/bibtex8.mjs',
      '/texam/bibtex8.wasm',
      '/texam/formats/xelatex.fmt',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/xzwasm.js',
      'https://packages.siglum.org/releases/tl2026-0cc2592f50103429/bundles/bundles.json',
    ]) {
      expect(xeWarmup).toContain(expected);
    }
    expect(xeWarmup).not.toContain('/texam/pdftex.wasm');
    expect(xeWarmup).not.toContain('/texam/formats/pdflatex.fmt');

    adapter.dispose();
  });

  it('excludes Siglum fmt bundles overlaid by TeXam from compile bundleNames and deferredBundleNames', async () => {
    const workers: MockWorker[] = [];
    const bundleManager: BundleManagerLike = {
      ...createStubBundleManager(),
      fileManifest: {
        [DEFAULT_PDFLATEX_FMT]: { bundle: 'fmt-pdflatex', start: 0, end: 10 },
        [DEFAULT_XELATEX_FMT]: { bundle: 'fmt-xelatex', start: 0, end: 10 },
      },
      bundleDeps: {
        engines: {},
        bundles: {},
        deferred: ['fmt-pdflatex', 'fmt-xelatex', 'fonts-cm'],
      },
      checkPackages: () => ({ packages: [], bundles: ['core', 'fmt-pdflatex', 'fmt-xelatex'] }),
      prescanForCtanPackages: () => ({
        bundledPackages: [],
        ctanPackages: [],
        additionalBundles: ['l3'],
      }),
    };

    const adapter = new WasmCompilerAdapter({
      resolveRuntime: async () => ({
        releaseId: 'texam-test-runtime',
        texLiveYear: 2026,
        texam: makeTestTexamAssets('/texam'),
        bundlesUrl: 'https://packages.siglum.org/releases/test/bundles',
        ctanProxyUrl: null,
        xzwasmUrl: 'https://packages.siglum.org/releases/test/xzwasm.js',
      }),
      bundleManagerFactory: () => bundleManager,
      ctanFetcherFactory: () => createStubCtanFetcher(),
      workerFactory: () => {
        const w = new MockWorker();
        w.onPost = (msg) => {
          if (msg.type === 'init') {
            queueMicrotask(() => w.emit({ type: 'ready' }));
          } else if (msg.type === 'compile') {
            queueMicrotask(() =>
              w.emit({
                type: 'compile-result',
                requestId: msg.requestId,
                result: {
                  success: true,
                  log: '',
                  diagnostics: [],
                  stats: {
                    totalMs: 10,
                    texMs: 5,
                    bibtexMs: 0,
                    passes: 1,
                    formatCache: 'bypassed',
                    pdfCacheHit: false,
                    fetchedPackages: [],
                  },
                },
              }),
            );
          }
        };
        workers.push(w);
        return w;
      },
    });

    await adapter.syncProjectFiles('p-fmt', {
      upsert: { 'main.tex': { content: '\\documentclass{article}', hash: 'h1' } },
      remove: [],
    });
    await adapter.compile({
      projectId: 'p-fmt',
      mainFile: 'main.tex',
      engine: 'pdflatex',
      projectMerkleHash: 'mh1',
    });

    const compileMsg = workers[0].posted.find(
      (m): m is Extract<WorkerInboundMessage, { type: 'compile' }> => m.type === 'compile',
    );
    expect(compileMsg?.bundleNames).toEqual(['core', 'l3']);
    expect(compileMsg?.deferredBundleNames).toEqual(['fonts-cm']);
    adapter.dispose();
  });
});

// ============ TexysWorkerController tests (Review Focus #2 & #3) ============

describe('TexysWorkerController', () => {
  const createControllerHarness = (
    handler: (
      program: TexamProgram,
      args: string[],
      fs: ReturnType<typeof createFakeFS>,
      callIndex: number,
    ) => TexamRunResult,
    formatCache = new FormatCacheStore(),
  ) => {
    const emitted: WorkerOutboundMessage[] = [];
    const calls: Array<{
      program: TexamProgram;
      args: string[];
      cwd: string;
      source?: string;
      chdirCalls: string[];
    }> = [];
    const idleTasks: Array<() => void> = [];
    let currentFs = createFakeFS();
    let callIndex = 0;

    const controller = new TexysWorkerController({
      createProgramModule: async (program, hooks): Promise<TexamModule> => {
        currentFs = createFakeFS();
        return createTexamModule({
          program,
          wasmModule: {} as WebAssembly.Module,
          hooks,
          factory: async (config) => {
            const print = config.print as (line: string) => void;
            const printErr = config.printErr as (line: string) => void;
            return {
              FS: currentFs.fs,
              ENV: {},
              callMain: (args: string[]) => {
                const srcArg = args[args.length - 1];
                const capturedSource =
                  typeof srcArg === 'string' && srcArg.endsWith('.tex')
                    ? (currentFs.readUtf8(srcArg) ?? undefined)
                    : undefined;
                calls.push({
                  program,
                  args: [...args],
                  cwd: currentFs.getCwd(),
                  source: capturedSource,
                  chdirCalls: [...currentFs.chdirCalls],
                });
                const idx = callIndex;
                callIndex += 1;
                const res = handler(program, args, currentFs, idx);
                if (res.stdout) print(res.stdout);
                if (res.stderr) printErr(res.stderr);
                return res.exitCode;
              },
              _flush_streams: () => {},
            };
          },
        });
      },
      loadBaseFormat: async (fmt) => new TextEncoder().encode(`TEXAM-BASE-${fmt}`),
      destroyModule: () => {},
      formatCache,
      loadBundle: async () => new ArrayBuffer(0),
      requestBundleFetch: async (bundleName) => ({
        success: true,
        bundleName,
        bundleData: new ArrayBuffer(0),
      }),
      requestRangeFetch: async () => ({ success: false, error: 'unused' }),
      requestCtanFetch: async () => ({ success: false, error: 'unused' }),
      emit: (msg) => {
        emitted.push(msg);
      },
      scheduleIdle: (fn) => {
        idleTasks.push(fn);
        return () => {
          const i = idleTasks.indexOf(fn);
          if (i >= 0) idleTasks.splice(i, 1);
        };
      },
    });

    controller.handleInit({
      type: 'init',
      texam: makeTestTexamAssets('https://example.test/texam'),
      bundlesUrl: 'https://example.test/bundles',
      runtimeKey: 'texam-v0.2.0-tl2026.20260301-worker-test',
      manifest: {},
      packageMapData: {},
      bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
      bundleRegistryData: ['core', 'bibtex'],
    });

    return {
      controller,
      emitted,
      calls,
      formatCache,
      flushIdle: async () => {
        while (idleTasks.length > 0) {
          const task = idleTasks.shift()!;
          task();
          await controller.waitForIdleTasks();
        }
      },
    };
  };

  it('warms multi-file pdflatex .fmt in idle background, hits L1 RAM with exact %-padded lines, and skips bibtex8 when unchanged', async () => {
    const mainV1 = [
      '\\documentclass{thesis}',
      '\\usepackage{microtype}',
      '\\input{preamble.tex}',
      '\\begin{document}',
      'Hello \\cite{knuth1984}.',
      '\\bibliography{refs}',
      '\\bibliographystyle{plain}',
      '\\end{document}',
    ].join('\n');
    const mainV2 = mainV1.replace('Hello', 'Updated');
    const preambleTex = '\\usepackage{amsmath}\n';
    const thesisCls = '\\LoadClass{article}\n';
    const bibContent = '@book{knuth1984, title={The TeXbook}}\n';

    const iniMountedFiles: string[] = [];
    let iniSource = '';
    const customFmtRestoredSideEffects: string[] = [];
    let iniCalls = 0;

    const harness = createControllerHarness((program, args, fakeFs) => {
      const isIni = args.includes('-ini');

      if (isIni) {
        iniCalls += 1;
        for (const key of fakeFs.files.keys()) {
          if (!key.startsWith('/texlive/')) iniMountedFiles.push(key);
        }
        iniSource = fakeFs.readUtf8('/myformat.ini') ?? '';
        const cwd = fakeFs.getCwd();
        const cwdPrefix = cwd === '/' ? '' : cwd;
        // pdfTeX writes -jobname=myformat outputs into cwd (not /).
        fakeFs.fs.writeFile(`${cwdPrefix}/myformat.fmt`, new Uint8Array([1, 2, 3, 4, 5]));
        fakeFs.fs.writeFile(`${cwdPrefix}/myformat.log`, 'ini log');
        fakeFs.fs.writeFile(`${cwdPrefix}/generated.djs`, new Uint8Array([9, 9, 9]));
        return { exitCode: 0, stdout: '', stderr: '' };
      }

      if (program === 'bibtex8') {
        fakeFs.fs.writeFile(
          '/paper/main.bbl',
          '\\begin{thebibliography}{1}\\bibitem{knuth1984}Knuth\\end{thebibliography}\n',
        );
        fakeFs.fs.writeFile('/paper/main.blg', 'BibTeX completed.');
        return { exitCode: 0, stdout: '', stderr: '' };
      }

      // pdftex
      const usedCustomFmt = args.some((a) => a === '--fmt=/custom.fmt');
      if (usedCustomFmt && fakeFs.hasFile('/paper/generated.djs')) {
        customFmtRestoredSideEffects.push('/paper/generated.djs');
      }
      fakeFs.fs.writeFile('/paper/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fakeFs.fs.writeFile('/paper/main.synctex', 'SyncTeX Version:1\n');
      fakeFs.fs.writeFile(
        '/paper/main.aux',
        '\\citation{knuth1984}\n\\bibdata{refs}\n\\bibstyle{plain}\n',
      );
      fakeFs.fs.writeFile('/paper/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    const hashes = {
      mainV1: await sha256Hex(mainV1),
      mainV2: await sha256Hex(mainV2),
      preamble: await sha256Hex(preambleTex),
      cls: await sha256Hex(thesisCls),
      bib: await sha256Hex(bibContent),
    };

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: {
          'paper/main.tex': { content: mainV1, hash: hashes.mainV1 },
          'paper/preamble.tex': { content: preambleTex, hash: hashes.preamble },
          'paper/thesis.cls': { content: thesisCls, hash: hashes.cls },
          'paper/refs.bib': { content: bibContent, hash: hashes.bib },
        },
        remove: [],
      },
    });

    // Compile 1: runs directly (NO blocking -ini), runs bibtex8, returns PDF.
    const res1 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c1',
      request: {
        projectId: 'p1',
        mainFile: 'paper/main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'merkle-v1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(res1.success).toBe(true);
    expect(res1.stats.formatCache).toBe('miss-warming');
    expect(iniCalls).toBe(0);
    expect(harness.calls.some((c) => c.program === 'bibtex8')).toBe(true);

    // Flush idle background -ini format warming.
    await harness.flushIdle();
    expect(iniCalls).toBe(1);
    const iniCall = harness.calls.find((c) => c.args.includes('-ini'));
    expect(iniCall?.cwd).toBe('/paper');
    expect(iniCall?.args).toContain('--no-shell-escape');
    expect(iniCall?.args).toContain('--halt-on-error');
    expect(iniCall?.args).toContain('--file-line-error');
    expect(iniCall?.args).toContain('--interaction=nonstopmode');
    expect(iniSource).toContain(
      '\\PassOptionsToPackage{expansion=false}{microtype}\\documentclass{thesis}',
    );
    expect(iniMountedFiles).toContain('/paper/thesis.cls');
    expect(iniMountedFiles).toContain('/paper/preamble.tex');

    // Verify subdirectory myformat.fmt / myformat.log were excluded from sideEffectFiles.
    const cachedFmt = await harness.formatCache.getStats();
    expect(cachedFmt.ramEntries).toBe(1);
    expect(cachedFmt.ramBytes).toBe(5 + 3);

    // Clear call history before compile 2 (body edit only).
    harness.calls.length = 0;
    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: {
          'paper/main.tex': { content: mainV2, hash: hashes.mainV2 },
        },
        remove: [],
      },
    });

    const res2 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c2',
      request: {
        projectId: 'p1',
        mainFile: 'paper/main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'merkle-v2',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(res2.success).toBe(true);
    expect(res2.stats.formatCache).toBe('hit-ram');
    expect(customFmtRestoredSideEffects).toEqual(['/paper/generated.djs']);
    // bibtex8 MUST be skipped because .bbl exists and .bib + citations are unchanged.
    expect(harness.calls.some((c) => c.program === 'bibtex8')).toBe(false);

    // Review Focus #2: exact %\n padding preserves line numbers 1-to-1!
    const passCall = harness.calls.find((c) => c.program === 'pdftex');
    expect(passCall?.args).toContain('--fmt=/custom.fmt');
    expect(passCall?.source).toBe(
      `%\n%\n%\n\\begin{document}\nUpdated \\cite{knuth1984}.\n\\bibliography{refs}\n\\bibliographystyle{plain}\n\\end{document}`,
    );
    expect(passCall?.source?.split('\n').length).toBe(mainV2.split('\n').length);

    // Editing an included preamble file MUST invalidate the preamble cache key.
    const preambleV2 = '\\usepackage{amsmath}\n\\usepackage{amssymb}\n';
    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: {
          'paper/preamble.tex': { content: preambleV2, hash: await sha256Hex(preambleV2) },
        },
        remove: [],
      },
    });

    const res3 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c3',
      request: {
        projectId: 'p1',
        mainFile: 'paper/main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'merkle-v3',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(res3.success).toBe(true);
    expect(res3.stats.formatCache).toBe('miss-warming');
  });

  it('self-heals when -ini fails by negatively caching the key and keeping compile green', async () => {
    const mainTex = '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}';
    let iniCalls = 0;

    const harness = createControllerHarness((_program, args, fakeFs) => {
      if (args.includes('-ini')) {
        iniCalls += 1;
        return { exitCode: 1, stdout: '', stderr: 'Fatal -ini error' };
      }
      fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fakeFs.fs.writeFile('/main.aux', '\\relax\n');
      fakeFs.fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const res1 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c1',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'm1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(res1.success).toBe(true);
    await harness.flushIdle();
    expect(iniCalls).toBe(1);
    expect((await harness.formatCache.getStats()).negativeKeys).toBe(1);

    const res2 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c2',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'm2',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(res2.success).toBe(true);
    expect(res2.stats.formatCache).toBe('bypassed');
    await harness.flushIdle();
    expect(iniCalls).toBe(1);
  });

  it('self-heals when a cached .fmt fails in TeXam by purging it, marking negative, and retrying with base pdflatex.fmt', async () => {
    const mainTex = '\\documentclass{article}\n\\begin{document}\nBody\n\\end{document}';
    const mainV2 = '\\documentclass{article}\n\\begin{document}\nBody 2\n\\end{document}';
    let customFmtAttempts = 0;

    const harness = createControllerHarness((_program, args, fakeFs) => {
      if (args.includes('-ini')) {
        fakeFs.fs.writeFile('/myformat.fmt', new Uint8Array([1, 2, 3, 4]));
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (args.some((a) => a === '--fmt=/custom.fmt')) {
        customFmtAttempts += 1;
        fakeFs.fs.writeFile('/main.log', "! Fatal format file error; I'm stymied\n");
        return { exitCode: 1, stdout: '', stderr: 'Fatal format file error' };
      }
      fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fakeFs.fs.writeFile('/main.aux', '\\relax\n');
      fakeFs.fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const res1 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c1',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'm1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(res1.success).toBe(true);
    await harness.flushIdle();
    expect((await harness.formatCache.getStats()).ramEntries).toBe(1);

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: { 'main.tex': { content: mainV2, hash: await sha256Hex(mainV2) } },
        remove: [],
      },
    });

    const res2 = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'c2',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'm2',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(customFmtAttempts).toBe(1);
    expect(res2.success).toBe(true);
    expect(res2.stats.formatCache).toBe('bypassed');
    const stats = await harness.formatCache.getStats();
    expect(stats.ramEntries).toBe(0);
    expect(stats.negativeKeys).toBe(1);
  });

  it('skips xdvipdfmx on non-final XeLaTeX passes and invokes it only on the final converged pass', async () => {
    const mainTex =
      '\\documentclass{article}\n\\usepackage{fontspec}\n\\begin{document}\n\\ref{sec:a}\n\\section{A}\\label{sec:a}\n\\end{document}';
    let xetexPass = 0;

    const harness = createControllerHarness((program, _args, fakeFs) => {
      if (program === 'xetex') {
        xetexPass += 1;
        fakeFs.fs.writeFile('/main.xdv', new Uint8Array([1, 2, 3]));
        if (xetexPass === 1) {
          fakeFs.fs.writeFile('/main.aux', '\\relax\n\\newlabel{sec:a}{{1}{1}}\n');
          fakeFs.fs.writeFile(
            '/main.log',
            'LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.\n',
          );
        } else {
          fakeFs.fs.writeFile('/main.aux', '\\relax\n\\newlabel{sec:a}{{1}{1}}\n');
          fakeFs.fs.writeFile('/main.log', 'Output written on main.xdv (1 page).\n');
        }
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      if (program === 'xdvipdfmx') {
        fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      return { exitCode: 1, stdout: '', stderr: 'unexpected command' };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'x1',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'xm1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    expect(result.stats.formatCache).toBe('not-applicable');
    expect(result.stats.passes).toBe(2);
    expect(harness.calls.filter((c) => c.program === 'xetex')).toHaveLength(2);
    expect(harness.calls.filter((c) => c.program === 'xdvipdfmx')).toHaveLength(1);
    expect(harness.calls[harness.calls.length - 1].program).toBe('xdvipdfmx');
  });

  it('serves Merkle PDF cache hit without invoking TeXam unless forceFullRebuild is set', async () => {
    const mainTex = '\\documentclass{article}\n\\begin{document}\nCached\n\\end{document}';
    const harness = createControllerHarness((_program, _args, fakeFs) => {
      fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70, 99]));
      fakeFs.fs.writeFile('/main.aux', '\\relax\n');
      fakeFs.fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const req = {
      type: 'compile' as const,
      requestId: 'm1',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex' as const,
        projectMerkleHash: 'same-merkle',
      },
      bundleNames: [],
      deferredBundleNames: [],
    };

    const res1 = await harness.controller.handleCompile(req);
    expect(res1.success).toBe(true);
    expect(res1.stats.pdfCacheHit).toBe(false);
    expect(harness.calls).toHaveLength(1);

    const res2 = await harness.controller.handleCompile({ ...req, requestId: 'm2' });
    expect(res2.success).toBe(true);
    expect(res2.stats.pdfCacheHit).toBe(true);
    expect(res2.stats.passes).toBe(0);
    expect(res2.pdf).toEqual(new Uint8Array([37, 80, 68, 70, 99]));
    expect(harness.calls).toHaveLength(1);

    const res3 = await harness.controller.handleCompile({
      ...req,
      requestId: 'm3',
      request: { ...req.request, forceFullRebuild: true },
    });
    expect(res3.success).toBe(true);
    expect(res3.stats.pdfCacheHit).toBe(false);
    expect(harness.calls).toHaveLength(2);
  });

  it('skips bibtex8 for manual \\thebibliography documents without \\bibdata', async () => {
    const mainTex = [
      '\\documentclass{article}',
      '\\begin{document}',
      'See \\cite{manual1}.',
      '\\begin{thebibliography}{1}',
      '\\bibitem{manual1} Manual entry.',
      '\\end{thebibliography}',
      '\\end{document}',
    ].join('\n');

    const harness = createControllerHarness((_program, _args, fakeFs) => {
      fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fakeFs.fs.writeFile('/main.aux', '\\relax\n\\citation{manual1}\n\\bibcite{manual1}{1}\n');
      fakeFs.fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'b1',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'bib-manual',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    expect(harness.calls.some((c) => c.program === 'bibtex8')).toBe(false);
  });

  it('mirrors project custom fonts inside fonts/ directory into texmf fontconfig tree and emits intermediate PDF even when bibtex8 runs', async () => {
    const mainTex = [
      '\\documentclass{article}',
      '\\begin{document}',
      '\\cite{k1}',
      '\\bibliography{refs}',
      '\\bibliographystyle{plain}',
      '\\end{document}',
    ].join('\n');
    let mirroredFontPresent = false;
    let pdflatexPass = 0;

    const harness = createControllerHarness((program, _args, fakeFs) => {
      if (program === 'bibtex8') {
        fakeFs.fs.writeFile(
          '/main.bbl',
          '\\begin{thebibliography}{1}\\bibitem{k1}K\\end{thebibliography}\n',
        );
        fakeFs.fs.writeFile('/main.blg', 'ok');
        return { exitCode: 0, stdout: '', stderr: '' };
      }
      pdflatexPass += 1;
      if (fakeFs.hasFile('/texlive/texmf-dist/fonts/truetype/custom/Custom.ttf')) {
        mirroredFontPresent = true;
      }
      fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70, pdflatexPass]));
      fakeFs.fs.writeFile('/main.aux', '\\citation{k1}\n\\bibdata{refs}\n\\bibstyle{plain}\n');
      fakeFs.fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p1',
      delta: {
        upsert: {
          'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) },
          'fonts/Custom.ttf': { content: new Uint8Array([0, 1, 0, 0]), hash: 'font-h1' },
          'refs.bib': { content: '@book{k1,title={K}}', hash: 'bib-h1' },
        },
        remove: [],
      },
    });

    const result = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'font-bib-1',
      request: {
        projectId: 'p1',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'fb1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    expect(mirroredFontPresent).toBe(true);
    const intermediate = harness.emitted.find((m) => m.type === 'compile-intermediate-pdf');
    expect(intermediate).toBeDefined();
    if (intermediate && intermediate.type === 'compile-intermediate-pdf') {
      expect(intermediate.pdf).toEqual(new Uint8Array([37, 80, 68, 70, 1]));
    }
  });

  it('emits compile-progress events before loading missing bundles and CTAN packages on retry', async () => {
    const mainTex = '\\documentclass{article}\\begin{document}Retry test\\end{document}\n';
    let attempt = 0;

    const harness = createControllerHarness((_program, _args, fakeFs) => {
      attempt += 1;
      if (attempt === 1) {
        const errLog = [
          "! LaTeX Error: File `extra-pkg.sty' not found.",
          "! LaTeX Error: File `customctan.sty' not found.",
        ].join('\n');
        fakeFs.fs.writeFile('/main.log', errLog);
        return { exitCode: 1, stdout: errLog, stderr: '' };
      }
      fakeFs.fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fakeFs.fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exitCode: 0, stdout: '', stderr: '' };
    });

    harness.controller.handleInit({
      type: 'init',
      texam: makeTestTexamAssets('https://example.test/texam'),
      bundlesUrl: 'https://example.test/bundles',
      runtimeKey: 'rt-retry-1',
      manifest: {},
      packageMapData: { 'extra-pkg': 'extra-bundle' },
      bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
      bundleRegistryData: ['extra-bundle'],
    });
    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-retry',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'retry-1',
      request: {
        projectId: 'p-retry',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mr1',
      },
      bundleNames: [],
      deferredBundleNames: [],
      enableCtan: true,
    });

    expect(result.success).toBe(true);
    const progressEvents = harness.emitted.filter(
      (m): m is Extract<WorkerOutboundMessage, { type: 'compile-progress' }> =>
        m.type === 'compile-progress',
    );
    expect(progressEvents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          requestId: 'retry-1',
          stage: 'loading',
          detail: 'Loading bundle extra-bundle...',
        }),
        expect.objectContaining({
          requestId: 'retry-1',
          stage: 'ctan',
          detail: 'Fetching packages (customctan)...',
        }),
      ]),
    );
  });

  it('sets TEXINPUTS to include !! /texlive/texmf-dist/tex// so XeLaTeX finds tex/xelatex and tex/xetex', () => {
    const env: Record<string, string> = {};
    configureTexEnvironment(env);
    expect(env.TEXINPUTS).toBe(
      '.:!!/texlive/texmf-dist/tex/latex//:!!/texlive/texmf-dist/tex/generic//:!!/texlive/texmf-dist/tex//',
    );
  });

  it('resolves lazy-mounted .otf markers before delegating MEMFS.stream_ops.mmap and ops_table.file.stream.mmap', () => {
    const otfBytes = new Uint8Array([0x4f, 0x54, 0x54, 0x4f, 0x00, 0x0b, 0x00, 0x80]);
    const bundleBuffer = new Uint8Array(16);
    bundleBuffer.set(otfBytes, 4);

    const observedContents: unknown[] = [];
    const origMmap = vi.fn(
      (
        stream: { node: { contents: unknown } },
        _length: number,
        _position: number,
        _prot: number,
        _flags: number,
      ) => {
        observedContents.push(stream.node.contents);
        return { mapped: stream.node.contents };
      },
    );

    const fakeFs = createFakeFS();
    type NodeLike = ReturnType<EmscriptenFS['lookupPath']>['node'];
    const nodes = new Map<string, NodeLike>();
    const getOrCreateNode = (path: string): NodeLike => {
      let n = nodes.get(path);
      if (!n) {
        n = { contents: {}, usedBytes: 0, path };
        nodes.set(path, n);
      }
      return n;
    };
    fakeFs.fs.lookupPath = (path: string) => {
      const parts = path.split('/').filter(Boolean);
      if (parts.length === 0) return { node: getOrCreateNode('/') };
      const parentPath = parts.length === 1 ? '/' : `/${parts.slice(0, -1).join('/')}`;
      const existingParent = nodes.get(parentPath);
      const name = parts[parts.length - 1];
      if (
        existingParent?.contents &&
        !ArrayBuffer.isView(existingParent.contents) &&
        !Array.isArray(existingParent.contents) &&
        !('__texys_lazy__' in existingParent.contents) &&
        !('__texys_deferred__' in existingParent.contents)
      ) {
        const dir = existingParent.contents as Record<string, NodeLike>;
        if (dir[name]) return { node: dir[name] };
      }
      return { node: getOrCreateNode(path) };
    };

    const memfs = fakeFs.fs.filesystems.MEMFS as typeof fakeFs.fs.filesystems.MEMFS & {
      ops_table?: {
        file?: {
          stream?: {
            read: typeof fakeFs.fs.filesystems.MEMFS.stream_ops.read;
            mmap?: typeof origMmap;
          };
        };
      };
    };
    memfs.stream_ops.mmap = origMmap;
    memfs.ops_table = { file: { stream: { read: memfs.stream_ops.read, mmap: origMmap } } };

    const vfs = new TexysVfs(fakeFs.fs, { lazyEnabled: true });
    vfs.patchForLazyLoading();
    const fontPath = '/texlive/texmf-dist/fonts/opentype/public/lm/lmroman10-regular.otf';
    vfs.mountBundle('fonts-lm-otf', bundleBuffer.buffer, {
      [fontPath]: { bundle: 'fonts-lm-otf', start: 4, end: 12 },
    });

    const node = fakeFs.fs.lookupPath(fontPath).node;
    expect(vfs.isLazyMarker(node.contents)).toBe(true);

    memfs.stream_ops.mmap({ node }, otfBytes.length, 0, 1, 1);
    expect(origMmap).toHaveBeenCalledTimes(1);
    expect(observedContents[0]).toBeInstanceOf(Uint8Array);
    expect(observedContents[0]).toEqual(otfBytes);
    expect(node.contents).toEqual(otfBytes);

    // Confirm ops_table.file.stream.mmap was mirrored as well.
    expect(memfs.ops_table.file?.stream?.mmap).toBe(memfs.stream_ops.mmap);
  });

  it('falls back to stderr when .log file exists as empty string', async () => {
    const mainTex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    const harness = createControllerHarness((_program, _args, fakeFs) => {
      fakeFs.fs.writeFile('/main.log', '');
      return {
        exitCode: 3,
        stdout: '',
        stderr: 'internal error; cannot read font names',
      };
    });

    harness.controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-empty-log',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await harness.controller.handleCompile({
      type: 'compile',
      requestId: 'empty-log-1',
      request: {
        projectId: 'p-empty-log',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mel1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(false);
    expect(result.log).toContain('internal error; cannot read font names');
  });

  it('reads Int8Array (HEAP8) and plain number[] MEMFS node contents accurately through lazyRead', () => {
    const fakeFs = createFakeFS();
    const vfs = new TexysVfs(fakeFs.fs, { lazyEnabled: true });
    vfs.patchForLazyLoading();

    // Simulate Emscripten write() storing a sliced HEAP8 Int8Array with negative signed bytes (-1 === 0xff).
    const int8Bytes = new Int8Array([0x01, 0x02, -1, -128, 0x7f, 0x10, 0x20, 0x30, 0x40, 0x50]);
    const int8Node = { contents: int8Bytes as unknown as Uint8Array, usedBytes: int8Bytes.length };
    const int8Out = new Uint8Array(int8Bytes.length);
    const int8Read = fakeFs.fs.filesystems.MEMFS.stream_ops.read(
      { node: int8Node },
      int8Out,
      0,
      int8Out.length,
      0,
    );
    expect(int8Read).toBe(int8Bytes.length);
    expect(Array.from(int8Out)).toEqual([
      0x01, 0x02, 0xff, 0x80, 0x7f, 0x10, 0x20, 0x30, 0x40, 0x50,
    ]);

    // Also test short read (<= 8 bytes) branch for Int8Array.
    const shortOut = new Uint8Array(4);
    const shortRead = fakeFs.fs.filesystems.MEMFS.stream_ops.read(
      { node: int8Node },
      shortOut,
      0,
      4,
      1,
    );
    expect(shortRead).toBe(4);
    expect(Array.from(shortOut)).toEqual([0x02, 0xff, 0x80, 0x7f]);

    // Simulate MEMFS.expandFileStorage() plain JS Array contents.
    const arrayBytes = [0x41, 0x42, 0xff, 0x80, 0x00];
    const arrayNode = {
      contents: arrayBytes as unknown as Uint8Array,
      usedBytes: arrayBytes.length,
    };
    const arrayOut = new Uint8Array(arrayBytes.length);
    const arrayRead = fakeFs.fs.filesystems.MEMFS.stream_ops.read(
      { node: arrayNode },
      arrayOut,
      0,
      arrayOut.length,
      0,
    );
    expect(arrayRead).toBe(arrayBytes.length);
    expect(Array.from(arrayOut)).toEqual(arrayBytes);
  });
});
