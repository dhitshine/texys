import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@texys/compiler-core';
import {
  TexysWorkerController,
  fetchBundleWithTimeout,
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
  requestBundleFetch?: (bundleName: string) => Promise<{
    success: boolean;
    bundleData?: ArrayBuffer;
  }>;
}) {
  const emitted: WorkerOutboundMessage[] = [];
  const { fs } = createMinimalControllerFs();

  const mod: BusyTeXModule = {
    FS: fs,
    callMain: () => 0,
    _flush_streams: () => {},
    setPrefix: () => {},
    callMainWithRedirects: () => {
      fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
      fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
      return { exit_code: 0, stdout: '', stderr: '' };
    },
  };

  const controller = new TexysWorkerController({
    createModule: async () => mod,
    destroyModule: () => {},
    loadBundle: overrides.loadBundle,
    requestBundleFetch:
      overrides.requestBundleFetch ?? (async () => ({ success: false })),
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

  return { controller, emitted };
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
});
