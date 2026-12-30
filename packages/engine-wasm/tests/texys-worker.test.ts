import { gzipSync } from 'node:zlib';
import { sha256Hex } from '@texys/compiler-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedTexamAssets, TexamBaseFormat, TexamProgram } from '../src/runtime-config.js';
import { createTexamModule, type TexamModule } from '../src/texam-runtime.js';
import {
  fetchBundleWithTimeout,
  maybeGunzipArrayBuffer,
  OpfsBundleDiskCache,
  type OpfsDirectoryHandleLike,
  sanitizeCachePrefix,
  TexysWorkerController,
  type WorkerOutboundMessage,
} from '../src/texys-worker.js';
import {
  DEFAULT_PDFLATEX_FMT,
  DEFAULT_XELATEX_FMT,
  type EmscriptenFS,
  FONTCONFIG_CACHE_DIR,
} from '../src/worker-vfs.js';

const TEST_TEXAM_ASSETS: ResolvedTexamAssets = {
  baseUrl: 'https://example.test/texam',
  manifestUrl: 'https://example.test/texam/manifest.json',
  release: 'v0.2.0-tl2026.20260301',
  macroSnapshotId: 'tl2026-0cc2592f50103429',
  modules: {
    pdftex: {
      wasmUrl: 'https://example.test/texam/pdftex.wasm',
      jsUrl: 'https://example.test/texam/pdftex.mjs',
    },
    xetex: {
      wasmUrl: 'https://example.test/texam/xetex.wasm',
      jsUrl: 'https://example.test/texam/xetex.mjs',
    },
    xdvipdfmx: {
      wasmUrl: 'https://example.test/texam/xdvipdfmx.wasm',
      jsUrl: 'https://example.test/texam/xdvipdfmx.mjs',
    },
    bibtex8: {
      wasmUrl: 'https://example.test/texam/bibtex8.wasm',
      jsUrl: 'https://example.test/texam/bibtex8.mjs',
    },
  },
  formats: {
    pdflatex: {
      url: 'https://example.test/texam/formats/pdflatex.fmt',
      mountPath: DEFAULT_PDFLATEX_FMT,
    },
    xelatex: {
      url: 'https://example.test/texam/formats/xelatex.fmt',
      mountPath: DEFAULT_XELATEX_FMT,
    },
  },
};

function createMinimalControllerFs() {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(['/']);

  const ensureDir = (raw: string) => {
    let cur = '';
    for (const part of raw.split('/').filter(Boolean)) {
      cur += `/${part}`;
      dirs.add(cur);
    }
  };

  const fs = {
    filesystems: {
      MEMFS: {
        createNode() {
          return { contents: {}, usedBytes: 0 };
        },
        stream_ops: { read: () => 0 },
      },
    },
    mkdir(path: string) {
      dirs.add(path);
    },
    mkdirTree: ensureDir,
    rmdir(path: string) {
      dirs.delete(path);
    },
    readdir(dir: string) {
      if (!dirs.has(dir)) throw new Error(`ENOENT: ${dir}`);
      const prefix = dir === '/' ? '/' : `${dir}/`;
      const names = new Set<string>();
      for (const filePath of files.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        const slash = rest.indexOf('/');
        names.add(slash >= 0 ? rest.slice(0, slash) : rest);
      }
      for (const d of dirs) {
        if (!d.startsWith(prefix) || d === dir) continue;
        const rest = d.slice(prefix.length);
        const slash = rest.indexOf('/');
        names.add(slash >= 0 ? rest.slice(0, slash) : rest);
      }
      return [...names];
    },
    stat(path: string) {
      if (dirs.has(path)) return { mode: 0o040755 };
      const data = files.get(path);
      if (data) return { mode: 0o100644, size: data.byteLength };
      throw new Error(`ENOENT: ${path}`);
    },
    isDir(mode: number) {
      return (mode & 0o170000) === 0o040000;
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
      const slash = path.lastIndexOf('/');
      if (slash > 0) ensureDir(path.slice(0, slash));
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
  requestCtanFetch?: (
    packageName: string,
    fileName: string,
    tlYear?: number | null,
  ) => Promise<{ success: boolean; files?: Record<string, Uint8Array> }>;
  loadBaseFormat?: (format: TexamBaseFormat) => Promise<Uint8Array>;
  manifest?: Record<string, { bundle?: string; start: number; end: number }>;
  bundleRegistryData?: string[];
  onProgramCall?: (
    program: TexamProgram,
    args: string[],
    fs: EmscriptenFS,
    files: Map<string, Uint8Array>,
  ) => number | undefined;
  onCompileCall?: (fs: EmscriptenFS) => void;
  destroyModule?: (mod: TexamModule | null) => void;
  scheduleIdle?: (fn: () => void) => () => void;
}) {
  const emitted: WorkerOutboundMessage[] = [];
  const programCalls: Array<{ program: TexamProgram; args: string[] }> = [];

  const controller = new TexysWorkerController({
    createProgramModule: async (program) => {
      const { fs, files } = createMinimalControllerFs();
      const mod: TexamModule = {
        FS: fs,
        callMain: (args: string[]) => {
          programCalls.push({ program, args: [...args] });
          if (overrides.onProgramCall) {
            const rc = overrides.onProgramCall(program, args, fs, files);
            return typeof rc === 'number' ? rc : 0;
          }
          overrides.onCompileCall?.(fs);
          if (program === 'pdftex') {
            fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
            fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
          }
          return 0;
        },
        _flush_streams: () => {},
      };
      return mod;
    },
    loadBaseFormat:
      overrides.loadBaseFormat ??
      (async (format) => new TextEncoder().encode(`TEXAM-BASE-${format}`)),
    destroyModule: overrides.destroyModule ?? (() => {}),
    loadBundle: overrides.loadBundle,
    clearBundleDiskCache: overrides.clearBundleDiskCache,
    requestBundleFetch: overrides.requestBundleFetch ?? (async () => ({ success: false })),
    requestRangeFetch: async () => ({ success: false }),
    requestCtanFetch: overrides.requestCtanFetch ?? (async () => ({ success: false })),
    scheduleIdle: overrides.scheduleIdle,
    emit: (msg) => emitted.push(msg),
  });

  controller.handleInit({
    type: 'init',
    texam: TEST_TEXAM_ASSETS,
    bundlesUrl: 'https://example.test/bundles',
    runtimeKey: 'texam-v0.2.0-tl2026.20260301-tl2026-0cc2592f50103429',
    manifest: overrides.manifest ?? {},
    packageMapData: {},
    bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
    bundleRegistryData: overrides.bundleRegistryData ?? [],
  });

  return { controller, emitted, programCalls };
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

describe('TexysWorkerController TeXam orchestration', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('overlays TeXam base .fmt over Siglum bundle .fmt and invokes POSIX flags without argv[0]', async () => {
    const busytexFmt = new TextEncoder().encode('BUSYTEX-STALE-FMT');
    const texamFmt = new TextEncoder().encode('TEXAM-FRESH-PDFLATEX-FMT');
    let observedFmt: Uint8Array | null = null;

    const { controller, programCalls } = createController({
      manifest: {
        [DEFAULT_PDFLATEX_FMT]: { bundle: 'core', start: 0, end: busytexFmt.byteLength },
      },
      loadBundle: async () => busytexFmt.slice().buffer,
      loadBaseFormat: async (fmt) => (fmt === 'pdflatex' ? texamFmt : new Uint8Array([9])),
      onProgramCall: (program, _args, fs) => {
        if (program === 'pdftex') {
          observedFmt = fs.readFile(DEFAULT_PDFLATEX_FMT);
          fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
          fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
        }
        return 0;
      },
    });

    const mainTex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-fmt',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const result = await controller.handleCompile({
      type: 'compile',
      requestId: 'fmt-1',
      request: {
        projectId: 'p-fmt',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mfmt1',
      },
      bundleNames: ['core'],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    expect(observedFmt).toEqual(texamFmt);
    expect(programCalls[0].program).toBe('pdftex');
    expect(programCalls[0].args[0]).toBe('--no-shell-escape');
    expect(programCalls[0].args).not.toContain('pdflatex');
  });

  it('overlays TeXam base pdflatex.fmt during idle warmFormat and calls -ini with POSIX flags', async () => {
    const idleTasks: Array<() => void> = [];
    const texamFmt = new TextEncoder().encode('TEXAM-WARM-BASE-FMT');
    let warmObservedFmt: Uint8Array | null = null;
    let warmArgs: string[] = [];

    const { controller } = createController({
      loadBaseFormat: async () => texamFmt,
      scheduleIdle: (fn) => {
        idleTasks.push(fn);
        return () => {};
      },
      onProgramCall: (program, args, fs) => {
        if (program === 'pdftex' && args.includes('-ini')) {
          warmArgs = [...args];
          warmObservedFmt = fs.readFile(DEFAULT_PDFLATEX_FMT);
          fs.writeFile('/myformat.fmt', new Uint8Array([1, 2, 3, 4]));
          return 0;
        }
        fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
        fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
        return 0;
      },
    });

    const mainTex =
      '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{document}\nHi\n\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-warm',
      delta: {
        upsert: { 'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) } },
        remove: [],
      },
    });

    const first = await controller.handleCompile({
      type: 'compile',
      requestId: 'warm-1',
      request: {
        projectId: 'p-warm',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mwarm1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(first.success).toBe(true);

    while (idleTasks.length > 0) {
      idleTasks.shift()?.();
      await controller.waitForIdleTasks();
    }

    expect(warmObservedFmt).toEqual(texamFmt);
    expect(warmArgs[0]).toBe('-ini');
    expect(warmArgs).toContain('&/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex');
    expect(warmArgs).not.toContain('pdflatex');

    const edited = mainTex.replace('Hi', 'Updated');
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-warm',
      delta: {
        upsert: { 'main.tex': { content: edited, hash: await sha256Hex(edited) } },
        remove: [],
      },
    });

    const second = await controller.handleCompile({
      type: 'compile',
      requestId: 'warm-2',
      request: {
        projectId: 'p-warm',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mwarm2',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(second.success).toBe(true);
    expect(second.stats.formatCache).toBe('hit-ram');
  });

  it('hands off .xdv from xetex to xdvipdfmx across split MEMFS heaps and preserves SyncTeX and custom fonts', async () => {
    const xdvBytes = new Uint8Array([0xf7, 0x07, 0x01, 0x02]);
    const pdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    const synctexContent = 'SyncTeX Version:1\nInput:1:/main.tex\n';
    const fontBytes = new Uint8Array([0, 1, 0, 0, 42]);
    const destroyedCount = { count: 0 };
    let dpxSawXdv: Uint8Array | null = null;
    let dpxSawFont: Uint8Array | null = null;
    let xetexObservedFmt: Uint8Array | null = null;
    const texamXeFmt = new TextEncoder().encode('TEXAM-XELATEX-FMT');

    const { controller, programCalls } = createController({
      loadBaseFormat: async (fmt) => (fmt === 'xelatex' ? texamXeFmt : new Uint8Array([1])),
      destroyModule: () => {
        destroyedCount.count += 1;
      },
      onProgramCall: (program, _args, fs) => {
        if (program === 'xetex') {
          xetexObservedFmt = fs.readFile(DEFAULT_XELATEX_FMT);
          fs.writeFile('/main.xdv', xdvBytes);
          fs.writeFile('/main.synctex', synctexContent);
          fs.writeFile('/main.log', 'Output written on main.xdv (1 page).\n');
          return 0;
        }
        if (program === 'xdvipdfmx') {
          dpxSawXdv = fs.readFile('/main.xdv');
          dpxSawFont = fs.readFile('/fonts/DejaVuSans.ttf');
          fs.writeFile('/main.pdf', pdfBytes);
          return 0;
        }
        return 0;
      },
    });

    const mainTex =
      '\\documentclass{article}\\usepackage{fontspec}\\begin{document}Xe\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-xe',
      delta: {
        upsert: {
          'main.tex': { content: mainTex, hash: await sha256Hex(mainTex) },
          'fonts/DejaVuSans.ttf': { content: fontBytes, hash: 'font-h1' },
        },
        remove: [],
      },
    });

    const result = await controller.handleCompile({
      type: 'compile',
      requestId: 'xe-1',
      request: {
        projectId: 'p-xe',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mxe1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(result.success).toBe(true);
    expect(result.pdf).toEqual(pdfBytes);
    expect(result.syncTexRaw).toBe(synctexContent);
    expect(xetexObservedFmt).toEqual(texamXeFmt);
    expect(dpxSawXdv).toEqual(xdvBytes);
    expect(dpxSawFont).toEqual(fontBytes);
    expect(destroyedCount.count).toBeGreaterThanOrEqual(1);
    expect(programCalls.map((c) => c.program)).toEqual(['xetex', 'xdvipdfmx']);
    expect(programCalls[0].args).toContain('--no-pdf');
    expect(programCalls[0].args).not.toContain('xelatex');
    expect(programCalls[1].args).toEqual(['-o', '/main.pdf', '/main.xdv']);
  });

  it('persists /tmp/fontconfig-cache across matching XeLaTeX runs and invalidates when project fonts change', async () => {
    const cacheFile = `${FONTCONFIG_CACHE_DIR}/abc.cache-9`;
    const cacheData = new Uint8Array([9, 8, 7, 6]);
    const sawCacheOnRun: boolean[] = [];

    const { controller } = createController({
      onProgramCall: (program, _args, fs, files) => {
        if (program === 'xetex') {
          sawCacheOnRun.push(files.has(cacheFile));
          if (sawCacheOnRun.length === 1) {
            fs.writeFile(cacheFile, cacheData);
          }
          fs.writeFile('/main.xdv', new Uint8Array([1, 2]));
          fs.writeFile('/main.log', 'Output written on main.xdv (1 page).\n');
          return 0;
        }
        if (program === 'xdvipdfmx') {
          fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
          return 0;
        }
        return 0;
      },
    });

    const tex1 = '\\documentclass{article}\\begin{document}Run 1\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-fc',
      delta: {
        upsert: {
          'main.tex': { content: tex1, hash: await sha256Hex(tex1) },
          'fonts/DejaVuSans.ttf': { content: new Uint8Array([1, 2, 3]), hash: 'f1' },
        },
        remove: [],
      },
    });
    await controller.handleCompile({
      type: 'compile',
      requestId: 'fc-1',
      request: {
        projectId: 'p-fc',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mfc1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    const tex2 = '\\documentclass{article}\\begin{document}Run 2\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-fc',
      delta: {
        upsert: { 'main.tex': { content: tex2, hash: await sha256Hex(tex2) } },
        remove: [],
      },
    });
    await controller.handleCompile({
      type: 'compile',
      requestId: 'fc-2',
      request: {
        projectId: 'p-fc',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mfc2',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-fc',
      delta: {
        upsert: { 'fonts/Custom.ttf': { content: new Uint8Array([4, 5, 6]), hash: 'f2' } },
        remove: [],
      },
    });
    await controller.handleCompile({
      type: 'compile',
      requestId: 'fc-3',
      request: {
        projectId: 'p-fc',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mfc3',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(sawCacheOnRun).toEqual([false, true, false]);
  });

  it('invalidates /tmp/fontconfig-cache when a deferred bundle is promoted to loaded', async () => {
    const cacheFile = `${FONTCONFIG_CACHE_DIR}/deferred.cache-9`;
    const sawCacheOnRun: boolean[] = [];

    const { controller } = createController({
      loadBundle: async () => new ArrayBuffer(8),
      requestBundleFetch: async () => ({ success: false }),
      onProgramCall: (program, _args, fs, files) => {
        if (program === 'xetex') {
          sawCacheOnRun.push(files.has(cacheFile));
          if (sawCacheOnRun.length === 1) {
            fs.writeFile(cacheFile, new Uint8Array([1, 2, 3]));
          }
          fs.writeFile('/main.xdv', new Uint8Array([1, 2]));
          fs.writeFile('/main.log', 'Output written on main.xdv (1 page).\n');
          return 0;
        }
        if (program === 'xdvipdfmx') {
          fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
          return 0;
        }
        return 0;
      },
    });

    const tex = '\\documentclass{article}\\begin{document}Deferred\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-fc-def',
      delta: {
        upsert: { 'main.tex': { content: tex, hash: await sha256Hex(tex) } },
        remove: [],
      },
    });

    await controller.handleCompile({
      type: 'compile',
      requestId: 'fc-def-1',
      request: {
        projectId: 'p-fc-def',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mfcd1',
      },
      bundleNames: [],
      deferredBundleNames: ['fonts-lm-otf'],
    });

    await controller.handleCompile({
      type: 'compile',
      requestId: 'fc-def-2',
      request: {
        projectId: 'p-fc-def',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mfcd2',
      },
      bundleNames: ['fonts-lm-otf'],
      deferredBundleNames: [],
    });

    expect(sawCacheOnRun).toEqual([false, false]);
  });

  it('uses msg.texam.formats.*.mountPath for base .fmt overlay, --fmt, and -ini &base', async () => {
    const customPdfMount = '/custom/web2c/pdftex/pdflatex.fmt';
    const customXeMount = '/custom/web2c/xetex/xelatex.fmt';
    const customPdfBytes = new TextEncoder().encode('CUSTOM-PDF-FMT');
    const customXeBytes = new TextEncoder().encode('CUSTOM-XE-FMT');
    const idleTasks: Array<() => void> = [];
    const seenArgs: Array<{ program: TexamProgram; args: string[] }> = [];
    const seenMounts: string[] = [];

    const { controller } = createController({
      scheduleIdle: (fn) => {
        idleTasks.push(fn);
        return () => {};
      },
      loadBaseFormat: async (fmt) => (fmt === 'pdflatex' ? customPdfBytes : customXeBytes),
      onProgramCall: (program, args, fs, files) => {
        seenArgs.push({ program, args: [...args] });
        if (program === 'pdftex' && files.has(customPdfMount)) seenMounts.push(customPdfMount);
        if (program === 'xetex' && files.has(customXeMount)) seenMounts.push(customXeMount);
        if (program === 'pdftex' && args.includes('-ini')) {
          fs.writeFile('/myformat.fmt', new Uint8Array([1, 2, 3]));
          return 0;
        }
        if (program === 'xetex') {
          fs.writeFile('/main.xdv', new Uint8Array([1, 2]));
          fs.writeFile('/main.log', 'Output written on main.xdv (1 page).\n');
          return 0;
        }
        fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
        fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
        return 0;
      },
    });

    controller.handleInit({
      type: 'init',
      texam: {
        ...TEST_TEXAM_ASSETS,
        formats: {
          pdflatex: {
            url: TEST_TEXAM_ASSETS.formats.pdflatex.url,
            mountPath: customPdfMount,
          },
          xelatex: {
            url: TEST_TEXAM_ASSETS.formats.xelatex.url,
            mountPath: customXeMount,
          },
        },
      },
      bundlesUrl: 'https://example.test/bundles',
      runtimeKey: 'texam-custom-mount',
      manifest: {},
      packageMapData: {},
      bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
      bundleRegistryData: [],
    });

    const tex = '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-mount',
      delta: {
        upsert: { 'main.tex': { content: tex, hash: await sha256Hex(tex) } },
        remove: [],
      },
    });

    const pdfRes = await controller.handleCompile({
      type: 'compile',
      requestId: 'm-pdf',
      request: {
        projectId: 'p-mount',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mp-m1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(pdfRes.success).toBe(true);
    while (idleTasks.length > 0) {
      idleTasks.shift()?.();
      await controller.waitForIdleTasks();
    }

    const xeRes = await controller.handleCompile({
      type: 'compile',
      requestId: 'm-xe',
      request: {
        projectId: 'p-mount',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mx-m1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });
    expect(xeRes.success).toBe(true);

    expect(seenMounts).toContain(customPdfMount);
    expect(seenMounts).toContain(customXeMount);
    expect(seenArgs[0].args).toContain(`--fmt=${customPdfMount}`);
    expect(seenArgs.find((c) => c.args.includes('-ini'))?.args).toContain(
      '&/custom/web2c/pdftex/pdflatex',
    );
    expect(seenArgs.find((c) => c.program === 'xetex')?.args).toContain(`--fmt=${customXeMount}`);
  });

  it('runs bibtex8 in its own split module with POSIX args and feeds .bbl to follow-up pdftex pass', async () => {
    let followUpSawBbl = false;
    let pdftexRuns = 0;

    const { controller, programCalls } = createController({
      onProgramCall: (program, _args, fs, files) => {
        if (program === 'pdftex') {
          pdftexRuns += 1;
          if (pdftexRuns === 1) {
            fs.writeFile('/main.aux', '\\bibdata{refs}\n\\bibstyle{plain}\n\\citation{a}\n');
            fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
          } else {
            followUpSawBbl = files.has('/main.bbl');
            fs.writeFile('/main.log', 'Output written on main.pdf (1 page).\n');
          }
          fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
          return 0;
        }
        if (program === 'bibtex8') {
          fs.writeFile('/main.bbl', '\\begin{thebibliography}{1}\\end{thebibliography}\n');
          fs.writeFile('/main.blg', '0 error messages\n');
          return 0;
        }
        return 0;
      },
    });

    const tex =
      '\\documentclass{article}\\begin{document}\\cite{a}\\bibliography{refs}\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-bib',
      delta: {
        upsert: {
          'main.tex': { content: tex, hash: await sha256Hex(tex) },
          'refs.bib': { content: '@book{a,title={A}}', hash: 'bib-1' },
        },
        remove: [],
      },
    });

    const res = await controller.handleCompile({
      type: 'compile',
      requestId: 'bib-1',
      request: {
        projectId: 'p-bib',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mbib1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(res.success).toBe(true);
    expect(followUpSawBbl).toBe(true);
    const bibCall = programCalls.find((c) => c.program === 'bibtex8');
    expect(bibCall?.args).toEqual(['--8bit', 'main']);
  });

  it('retries XeLaTeX compilation when xdvipdfmx fails on a missing TFM/PFB resource', async () => {
    let dpxCalls = 0;
    const requestBundleFetch = vi.fn(async () => ({
      success: true,
      bundleData: new ArrayBuffer(8),
    }));

    const emitted: WorkerOutboundMessage[] = [];
    const controller = new TexysWorkerController({
      createProgramModule: async (program, hooks) => {
        const { fs } = createMinimalControllerFs();
        return createTexamModule({
          program,
          wasmModule: {} as WebAssembly.Module,
          hooks,
          factory: async (config) => {
            const printErr = config.printErr as (line: string) => void;
            return {
              FS: fs,
              ENV: {},
              callMain: () => {
                if (program === 'xetex') {
                  fs.writeFile('/main.xdv', new Uint8Array([1, 2, 3]));
                  fs.writeFile('/main.log', 'Output written on main.xdv (1 page).\n');
                  return 0;
                }
                if (program === 'xdvipdfmx') {
                  dpxCalls += 1;
                  if (dpxCalls === 1) {
                    printErr(
                      'xdvipdfmx:warning: Could not locate a virtual/physical font for TFM "missingfont".',
                    );
                    return 1;
                  }
                  fs.writeFile('/main.pdf', new Uint8Array([37, 80, 68, 70]));
                  return 0;
                }
                return 0;
              },
              _flush_streams: () => {},
            };
          },
        });
      },
      loadBaseFormat: async () => new Uint8Array([1]),
      destroyModule: () => {},
      requestBundleFetch,
      requestRangeFetch: async () => ({ success: false }),
      requestCtanFetch: async () => ({ success: false }),
      emit: (msg) => emitted.push(msg),
    });

    controller.handleInit({
      type: 'init',
      texam: TEST_TEXAM_ASSETS,
      bundlesUrl: 'https://example.test/bundles',
      runtimeKey: 'texam-v0.2.0-tl2026.20260301-tl2026-0cc2592f50103429',
      manifest: {
        '/texlive/texmf-dist/fonts/tfm/foo/missingfont.tfm': {
          bundle: 'extra-fonts',
          start: 0,
          end: 4,
        },
      },
      packageMapData: {},
      bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
      bundleRegistryData: ['extra-fonts'],
    });

    const tex = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-dpx-retry',
      delta: {
        upsert: { 'main.tex': { content: tex, hash: await sha256Hex(tex) } },
        remove: [],
      },
    });

    const res = await controller.handleCompile({
      type: 'compile',
      requestId: 'dpx-r1',
      request: {
        projectId: 'p-dpx-retry',
        mainFile: 'main.tex',
        engine: 'xelatex',
        projectMerkleHash: 'mdpxr1',
      },
      bundleNames: [],
      deferredBundleNames: [],
    });

    expect(res.success).toBe(true);
    expect(dpxCalls).toBe(2);
    expect(requestBundleFetch).toHaveBeenCalledWith('extra-fonts');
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
    const hitA = await cache.get('a.data');
    expect(hitA ? [...new Uint8Array(hitA)] : null).toEqual([1, 2, 3, 4]);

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

  it('skips fetching Siglum format bundles overlaid by TeXam in worker ensureBundleLoaded', async () => {
    const requestedBundles: string[] = [];
    const controller = new TexysWorkerController({
      createProgramModule: async (program, hooks) => {
        const { fs } = createMinimalControllerFs();
        return createTexamModule({
          program,
          wasmModule: {} as WebAssembly.Module,
          hooks,
          factory: async (config) => {
            const mod: TexamModule = {
              FS: fs,
              ENV: {},
              callMain: () => {
                fs.writeFile('/main.pdf', new TextEncoder().encode('%PDF-1.4'));
                return 0;
              },
              _flush_streams: () => {},
            };
            for (const fn of config.preRun as Array<(m: TexamModule) => void>) fn(mod);
            return mod;
          },
        });
      },
      loadBaseFormat: async () => new Uint8Array([1, 2, 3]),
      emit: () => {},
      requestBundleFetch: async (bundleName) => {
        requestedBundles.push(bundleName);
        return { success: false, error: 'unexpected fetch' };
      },
      requestRangeFetch: async () => ({ success: false }),
      requestCtanFetch: async () => ({ success: false }),
    });

    controller.handleInit({
      type: 'init',
      texam: TEST_TEXAM_ASSETS,
      bundlesUrl: 'https://example.test/bundles',
      runtimeKey: 'rt-skip-fmt',
      manifest: {
        [DEFAULT_PDFLATEX_FMT]: { bundle: 'fmt-pdflatex', start: 0, end: 10 },
        [DEFAULT_XELATEX_FMT]: { bundle: 'fmt-xelatex', start: 0, end: 10 },
      },
      packageMapData: {},
      bundleDepsData: { engines: {}, bundles: {}, deferred: [] },
      bundleRegistryData: ['fmt-pdflatex', 'fmt-xelatex'],
    });
    const src = '\\documentclass{article}\\begin{document}Hi\\end{document}\n';
    controller.handleSyncFiles({
      type: 'sync-files',
      projectId: 'p-skip-fmt',
      delta: { upsert: { 'main.tex': { content: src, hash: await sha256Hex(src) } }, remove: [] },
    });

    const result = await controller.handleCompile({
      type: 'compile',
      requestId: 'skip-fmt-1',
      request: {
        projectId: 'p-skip-fmt',
        mainFile: 'main.tex',
        engine: 'pdflatex',
        projectMerkleHash: 'mh-skip-1',
      },
      bundleNames: ['fmt-pdflatex', 'fmt-xelatex'],
      deferredBundleNames: [],
    });
    expect(result.success).toBe(true);
    expect(requestedBundles).toEqual([]);
  });
});
