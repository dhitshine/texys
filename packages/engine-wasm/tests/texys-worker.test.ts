import { gzipSync } from 'node:zlib';
import { sha256Hex } from '@texys/compiler-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  fetchBundleWithTimeout,
  maybeGunzipArrayBuffer,
  OpfsBundleDiskCache,
  type OpfsDirectoryHandleLike,
  sanitizeCachePrefix,
  TexysWorkerController,
  type WorkerOutboundMessage,
} from '../src/texys-worker.js';
import type { BusyTeXModule, EmscriptenFS } from '../src/worker-vfs.js';

function createMinimalControllerFs() {
  const files = new Map<string, Uint8Array>();
  const ensureDir = () => {};
  const fs = {
    filesystems: {
      MEMFS: {
        createNode() {
          return { contents: {}, usedBytes: 0 };
        },
        stream_ops: { read: () => 0 },
      },
    },
    mkdir() {},
    mkdirTree: ensureDir,
    rmdir() {},
    readdir() {
      return [];
    },
    stat() {
      return { mode: 0 };
    },
    isDir() {
      return false;
    },
    unlink(path: string) {
      files.delete(path);
    },
    readFile(path: string, opts?: { encoding?: 'utf8' | 'binary' }) {
      const data = files.get(path);
      if (!data) throw new Error(`ENOENT: ${path}`);
      return opts?.encoding === 'utf8' ? new TextDecoder().decode(data) : data.slice();
    },
    writeFile(path: string, data: string | Uint8Array) {
      files.set(
        path,
        typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data),
      );
    },
    chdir() {},
    lookupPath(path: string) {
      return { node: { contents: {}, usedBytes: 0, path } };
    },
  } as unknown as EmscriptenFS;
  return { fs, files };
}

function createController(overrides: {
  loadBundle?: (bundleName: string, bundlesUrl: string) => Promise<ArrayBuffer>;
  clearBundleDiskCache?: () => Promise<void>;
  requestBundleFetch?: (bundleName: string) => Promise<{
    success: boolean;
    bundleData?: ArrayBuffer;
  }>;
  onCompileCall?: (fs: EmscriptenFS) => void;
}) {
  const emitted: WorkerOutboundMessage[] = [];
  const { fs, files } = createMinimalControllerFs();

  const mod: BusyTeXModule = {
    FS: fs,
    callMain: () => 0,
    _flush_streams: () => {},
    setPrefix: () => {},
    callMainWithRedirects: () => {
      overrides.onCompileCall?.(fs);
      fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exit_code: 0, stdout: '', stderr: '' };
    },
  };

  const controller = new TexysWorkerController({
    createModule: async () => mod,
    destroyModule: () => {},
    loadBundle: overrides.loadBundle,
    clearBundleDiskCache: overrides.clearBundleDiskCache,
    requestBundleFetch: overrides.requestBundleFetch ?? (async () => ({ success: false })),
    requestRangeFetch: async () => ({ success: false }),
    requestCtanFetch: async () => ({ success: false }),
    emit: (msg) => emitted.push(msg),
  });

  controller.handleInit({
    type: 'init',
    wasmModule: {} as WebAssembly.Module,
    busytexJsUrl: 'https://example.test/busytex.js',
    bundlesUrl: 'https://example.test/bundles',
    runtimeKey: 'rt-bundles-1',
    manifest: {},
    packageMapData: {},
    bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
    bundleRegistryData: [],
  });

  return { controller, emitted, fs, files };
}

function createFakeOpfsRoot(): {
  root: OpfsDirectoryHandleLike;
  listBundleFiles: () => string[];
  hasBundleCacheDir: () => boolean;
} {
  interface FakeDir {
    dirs: Map<string, FakeDir>;
    files: Map<string, Uint8Array>;
  }
  const rootDir: FakeDir = { dirs: new Map(), files: new Map() };

  const makeDirHandle = (dir: FakeDir): OpfsDirectoryHandleLike => ({
    async getDirectoryHandle(name: string, options?: { create?: boolean }) {
      let child = dir.dirs.get(name);
      if (!child) {
        if (!options?.create) throw new Error(`NotFoundError: ${name}`);
        child = { dirs: new Map(), files: new Map() };
        dir.dirs.set(name, child);
      }
      return makeDirHandle(child);
    },
    async getFileHandle(name: string, options?: { create?: boolean }) {
      if (!dir.files.has(name)) {
        if (!options?.create) throw new Error(`NotFoundError: ${name}`);
        dir.files.set(name, new Uint8Array());
      }
      return {
        async getFile() {
          const data = dir.files.get(name) ?? new Uint8Array();
          return {
            async arrayBuffer() {
              return data.slice().buffer;
            },
            async text() {
              return new TextDecoder().decode(data);
            },
          };
        },
        async createWritable() {
          let pending = new Uint8Array();
          return {
            async write(data: BufferSource | string) {
              if (typeof data === 'string') {
                pending = new TextEncoder().encode(data);
              } else if (data instanceof ArrayBuffer) {
                pending = new Uint8Array(data.slice(0));
              } else {
                pending = new Uint8Array(
                  data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
                );
              }
            },
            async close() {
              dir.files.set(name, pending);
            },
          };
        },
      };
    },
    async removeEntry(name: string, options?: { recursive?: boolean }) {
      if (dir.files.delete(name)) return;
      if (dir.dirs.has(name)) {
        const sub = dir.dirs.get(name)!;
        if (!options?.recursive && (sub.files.size > 0 || sub.dirs.size > 0)) {
          throw new Error('InvalidModificationError');
        }
        dir.dirs.delete(name);
        return;
      }
      throw new Error(`NotFoundError: ${name}`);
    },
    async *keys() {
      for (const k of dir.dirs.keys()) yield k;
      for (const k of dir.files.keys()) yield k;
    },
  });

  return {
    root: makeDirHandle(rootDir),
    listBundleFiles: () => [
      ...(rootDir.dirs.get('bundle-cache')?.dirs.get('bundles')?.files.keys() ?? []),
    ],
    hasBundleCacheDir: () => rootDir.dirs.has('bundle-cache'),
  };
}

describe('TexysWorkerController bundle loading resilience', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('emits incremental compile-progress events as TeX bundles finish loading', async () => {
    const loadBundle = vi.fn(async (name: string) => {
      if (name === 'b') await new Promise((r) => setTimeout(r, 10));
      if (name === 'c') await new Promise((r) => setTimeout(r, 20));
      return new ArrayBuffer(8);
    });

    const { controller, emitted } = createController({ loadBundle });
    const mainTex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-prog',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await controller.handleCompile({
      type: 'compile',
      requestId: 'prog-1',
      request: {
        projectId: 'p-prog',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mp1',
      },
      bundleNames: ['a', 'b', 'c'],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    const loadingDetails = emitted
      .filter(
        (m): m is Extract<WorkerOutboundMessage, { type: 'compile-progress' }> =>
          m.type === 'compile-progress' && m.stage === 'loading',
      )
      .map((m) => m.detail);

    expect(loadingDetails).toEqual([
      'Loading TeX bundles (0/3)...',
      'Loading TeX bundles (1/3)...',
      'Loading TeX bundles (2/3)...',
      'Loading TeX bundles (3/3)...',
    ]);
  });

  it('falls back to requestBundleFetch when loadBundle rejects or aborts on timeout', async () => {
    const loadBundle = vi.fn(async () => {
      throw new Error('Bundle fetch timed out after 12000ms');
    });
    const requestBundleFetch = vi.fn(async () => ({
      success: true,
      bundleData: new ArrayBuffer(16),
    }));

    const { controller } = createController({ loadBundle, requestBundleFetch });
    const mainTex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-fallback',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await controller.handleCompile({
      type: 'compile',
      requestId: 'fb-1',
      request: {
        projectId: 'p-fallback',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mf1',
      },
      bundleNames: ['extra-maps'],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    expect(loadBundle).toHaveBeenCalledWith('extra-maps', 'https://example.test/bundles');
    expect(requestBundleFetch).toHaveBeenCalledWith('extra-maps');
  });

  it('aborts stalled fetch streams cleanly after timeoutMs in fetchBundleWithTimeout', async () => {
    vi.useFakeTimers();
    let observedSignal: AbortSignal | undefined;

    const stalledFetch = vi.fn((_url: string | URL | Request, init?: RequestInit) => {
      observedSignal = init?.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
        });
      });
    }) as unknown as typeof fetch;

    const promise = fetchBundleWithTimeout('https://example.test/bundles/extra-maps.data.gz', {
      fetchImpl: stalledFetch,
      timeoutMs: 12_000,
    });
    const assertion = expect(promise).rejects.toThrow(/timed out/i);

    await vi.advanceTimersByTimeAsync(11_999);
    expect(observedSignal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(observedSignal?.aborted).toBe(true);
    await assertion;
  });

  it('clears persisted bundle disk cache on clearCache("all") but not clearCache("formats")', async () => {
    const clearBundleDiskCache = vi.fn(async () => {});
    const { controller } = createController({ clearBundleDiskCache });

    await controller.handleClearCache('formats');
    expect(clearBundleDiskCache).not.toHaveBeenCalled();

    await controller.handleClearCache('all');
    expect(clearBundleDiskCache).toHaveBeenCalledTimes(1);
  });

  it('derives collision-free OPFS cache prefixes for custom runtimeKey and bundlesUrl values', () => {
    const p1 = sanitizeCachePrefix('custom-release-a', 'https://selfhost.example/bundles');
    const p2 = sanitizeCachePrefix('custom-release-b', 'https://selfhost.example/bundles');
    const p3 = sanitizeCachePrefix('team/v1', 'https://selfhost.example/bundles');
    const p4 = sanitizeCachePrefix('team:v1', 'https://selfhost.example/bundles');
    const u1 = sanitizeCachePrefix('', 'https://cdn-a.example/bundles');
    const u2 = sanitizeCachePrefix('', 'https://cdn-b.example/bundles');

    expect(p1).not.toBe(p2);
    expect(p3).not.toBe(p4);
    expect(u1).not.toBe(u2);
    expect(p1).not.toBe('tl2026-r1-');
    expect(u1).not.toBe('tl2026-r1-');
    expect(u2).not.toBe('tl2026-r1-');
  });

  it('enforces LRU byte cap in OpfsBundleDiskCache and clears bundle-cache directory', async () => {
    const opfs = createFakeOpfsRoot();
    let tick = 100;
    const cache = new OpfsBundleDiskCache({
      getRootDirectory: async () => opfs.root,
      maxBytes: 10,
      now: () => ++tick,
    });

    await cache.put('a.data', new Uint8Array([1, 2, 3, 4]).buffer);
    await cache.put('b.data', new Uint8Array([5, 6, 7, 8]).buffer);
    // Touch a.data so b.data becomes least-recently-used.
    const hitA = await cache.get('a.data');
    expect(hitA ? [...new Uint8Array(hitA)] : null).toEqual([1, 2, 3, 4]);

    // Inserting c.data (4 bytes) requires total <= 10, so b.data (4 bytes) must be evicted.
    await cache.put('c.data', new Uint8Array([9, 10, 11, 12]).buffer);
    expect(await cache.get('b.data')).toBeNull();
    expect(await cache.get('a.data')).not.toBeNull();
    expect(await cache.get('c.data')).not.toBeNull();
    expect(opfs.listBundleFiles().sort()).toEqual(['a.data', 'c.data']);

    await cache.clear();
    expect(opfs.hasBundleCacheDir()).toBe(false);
    expect(await cache.get('a.data')).toBeNull();
  });

  it('preserves user-edited project .bbl and -blx.bib over cached passAuxFiles in mountFreshPass', async () => {
    const observedBbl: string[] = [];
    const observedBlx: string[] = [];
    let recordingSecondCompile = false;

    const { controller } = createController({
      onCompileCall: (fs) => {
        if (!recordingSecondCompile) {
          fs.writeFile('/main.bbl', '% OLD CACHED BBL');
          fs.writeFile('/main-blx.bib', '% OLD CACHED BLX');
        } else {
          observedBbl.push(fs.readFile('/main.bbl', { encoding: 'utf8' }));
          observedBlx.push(fs.readFile('/main-blx.bib', { encoding: 'utf8' }));
        }
      },
    });

    const mainTex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-bbl',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const first = await controller.handleCompile({
      type: 'compile',
      requestId: 'bbl-1',
      request: {
        projectId: 'p-bbl',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mb1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(first.success).toBe(true);

    const userBbl = '% USER UPLOADED BBL\n\\begin{thebibliography}{1}\\end{thebibliography}\n';
    const userBlx = '% USER UPLOADED BLX\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-bbl',
      delta: {
        upsert: {
          'main.bbl': { content: userBbl, hash: await sha256Hex(userBbl) },
          'main-blx.bib': { content: userBlx, hash: await sha256Hex(userBlx) },
        },
        remove: [],
      },
    });

    recordingSecondCompile = true;
    const second = await controller.handleCompile({
      type: 'compile',
      requestId: 'bbl-2',
      request: {
        projectId: 'p-bbl',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mb2',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(second.success).toBe(true);
    expect(observedBbl.length).toBeGreaterThanOrEqual(1);
    expect(observedBbl.every((content) => content === userBbl)).toBe(true);
    expect(observedBlx.length).toBeGreaterThanOrEqual(1);
    expect(observedBlx.every((content) => content === userBlx)).toBe(true);
  });

  it('decompresses gzipped bytes and passes non-gzipped bytes through untouched in maybeGunzipArrayBuffer', async () => {
    const plain = new TextEncoder().encode('texys bundle payload 12345');
    const gzipped = gzipSync(plain);
    const gzippedBuf = gzipped.buffer.slice(
      gzipped.byteOffset,
      gzipped.byteOffset + gzipped.byteLength,
    );

    const inflated = await maybeGunzipArrayBuffer(gzippedBuf);
    expect(new TextDecoder().decode(inflated)).toBe('texys bundle payload 12345');

    const rawBuf = plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength);
    const passthrough = await maybeGunzipArrayBuffer(rawBuf);
    expect(passthrough).toBe(rawBuf);

    const emptyBuf = new ArrayBuffer(0);
    expect(await maybeGunzipArrayBuffer(emptyBuf)).toBe(emptyBuf);

    const oneByteBuf = new Uint8Array([0x1f]).buffer;
    expect(await maybeGunzipArrayBuffer(oneByteBuf)).toBe(oneByteBuf);
  });
});
