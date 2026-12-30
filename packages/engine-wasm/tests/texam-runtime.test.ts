import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { ResolvedTexamAssets } from '../src/runtime-config.js';
import {
  createTexamModule,
  destroyTexamModule,
  formatWasmCompileError,
  runTexamProgram,
  TEXAM_PROGRAM_BIN_PATH,
  type TexamFactory,
  type TexamModule,
  TexamRuntimePool,
} from '../src/texam-runtime.js';
import type { EmscriptenFS } from '../src/worker-vfs.js';

const SAMPLE_ASSETS: ResolvedTexamAssets = {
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
      mountPath: '/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex.fmt',
    },
    xelatex: {
      url: 'https://example.test/texam/formats/xelatex.fmt',
      mountPath: '/texlive/texmf-dist/texmf-var/web2c/xetex/xelatex.fmt',
    },
  },
};

function createStubFs() {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(['/']);
  const unmounted: string[] = [];
  const lazyHolder = { vfs: { sentinel: true } as unknown };

  const fs = {
    filesystems: {
      MEMFS: {
        createNode: () => ({ contents: {}, usedBytes: 0 }),
        stream_ops: { read: () => 0 },
        _lazyVfs: lazyHolder,
      },
    },
    root: {
      mount: {
        mounts: [{ mountpoint: '/m1' }],
      },
    },
    unmount(mountpoint: string) {
      unmounted.push(mountpoint);
    },
    mkdir(path: string) {
      dirs.add(path);
    },
    stat(path: string) {
      if (!dirs.has(path) && !files.has(path)) throw new Error(`ENOENT: ${path}`);
      return { mode: 0 };
    },
    isDir: () => false,
    readdir: () => [],
    rmdir: () => {},
    unlink: (path: string) => files.delete(path),
    readFile: (path: string) => {
      const val = files.get(path);
      if (!val) throw new Error(`ENOENT: ${path}`);
      return val.slice();
    },
    writeFile(path: string, data: string | Uint8Array) {
      files.set(
        path,
        typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data),
      );
    },
    chdir() {},
    lookupPath: (path: string) => ({ node: { contents: {}, usedBytes: 0, path } }),
  } as unknown as EmscriptenFS;

  return { fs, files, dirs, unmounted, lazyHolder };
}

describe('TexamRuntimePool', () => {
  it('lazily caches compiled wasm, factory, and base format with concurrent deduplication and failure eviction', async () => {
    let wasmCalls = 0;
    let factoryCalls = 0;
    let fmtCalls = 0;
    let shouldFailFmtOnce = true;

    const fakeWasm = { id: 'pdftex-wasm' } as unknown as WebAssembly.Module;
    const fakeFactory: TexamFactory = async () => {
      throw new Error('not instantiated in this test');
    };

    const compileWasm = vi.fn(async () => {
      wasmCalls += 1;
      await Promise.resolve();
      return fakeWasm;
    });
    const importModule = vi.fn(async () => {
      factoryCalls += 1;
      await Promise.resolve();
      return { default: fakeFactory };
    });
    const fetchImpl = vi.fn(async () => {
      fmtCalls += 1;
      if (shouldFailFmtOnce) {
        shouldFailFmtOnce = false;
        return { ok: false, status: 503, statusText: 'Service Unavailable' };
      }
      return {
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
      };
    }) as unknown as typeof fetch;

    const pool = new TexamRuntimePool(SAMPLE_ASSETS, {
      compileWasm,
      importModule,
      fetchImpl,
    });

    const [w1, w2] = await Promise.all([
      pool.loadWasmModule('pdftex'),
      pool.loadWasmModule('pdftex'),
    ]);
    expect(w1).toBe(fakeWasm);
    expect(w2).toBe(fakeWasm);
    expect(wasmCalls).toBe(1);

    const [f1, f2] = await Promise.all([pool.loadFactory('pdftex'), pool.loadFactory('pdftex')]);
    expect(f1).toBe(fakeFactory);
    expect(f2).toBe(fakeFactory);
    expect(factoryCalls).toBe(1);

    await expect(pool.loadBaseFormat('pdflatex')).rejects.toThrow(/503/);
    const [fmt1, fmt2] = await Promise.all([
      pool.loadBaseFormat('pdflatex'),
      pool.loadBaseFormat('pdflatex'),
    ]);
    expect([...fmt1]).toEqual([1, 2, 3, 4]);
    expect(fmt2).toEqual(fmt1);
    expect(fmtCalls).toBe(2);

    pool.clear();
    await pool.loadWasmModule('pdftex');
    expect(wasmCalls).toBe(2);
  });

  it('invokes default global fetch without binding the pool instance as `this` (avoids WorkerGlobalScope Illegal invocation)', async () => {
    const strictFetch = function (this: unknown) {
      if (this instanceof TexamRuntimePool) {
        return Promise.reject(
          new TypeError("Failed to execute 'fetch' on 'WorkerGlobalScope': Illegal invocation"),
        );
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: async () => new Uint8Array([7, 8, 9]).buffer,
      });
    } as unknown as typeof fetch;

    vi.stubGlobal('fetch', strictFetch);
    try {
      const pool = new TexamRuntimePool(SAMPLE_ASSETS);
      const fmt = await pool.loadBaseFormat('pdflatex');
      expect([...fmt]).toEqual([7, 8, 9]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('decompresses gzipped .fmt.gz base formats and passes already-decoded bytes through safely', async () => {
    const raw = new Uint8Array([10, 20, 30, 40, 50, 60]);
    const gz = gzipSync(raw);
    let returnAlreadyDecoded = false;

    const assets: ResolvedTexamAssets = {
      ...SAMPLE_ASSETS,
      formats: {
        pdflatex: {
          url: 'https://example.test/texam/formats/pdflatex.fmt.gz',
          mountPath: SAMPLE_ASSETS.formats.pdflatex.mountPath,
        },
        xelatex: {
          url: 'https://example.test/texam/formats/xelatex.fmt.gz?v=1',
          mountPath: SAMPLE_ASSETS.formats.xelatex.mountPath,
        },
      },
    };

    const fetchImpl = vi.fn(async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => (returnAlreadyDecoded ? raw : new Uint8Array(gz)).slice().buffer,
    })) as unknown as typeof fetch;

    const pool = new TexamRuntimePool(assets, { fetchImpl });
    const decoded = await pool.loadBaseFormat('pdflatex');
    expect([...decoded]).toEqual([...raw]);

    returnAlreadyDecoded = true;
    const passthrough = await pool.loadBaseFormat('xelatex');
    expect([...passthrough]).toEqual([...raw]);
  });
});

describe('createTexamModule', () => {
  it('passes POSIX thisProgram, mutates mod.ENV in preRun, and creates dummy /bin/<prog>', async () => {
    for (const [program, expectedBin] of Object.entries(TEXAM_PROGRAM_BIN_PATH)) {
      const stub = createStubFs();
      const env: Record<string, string> = {};
      let capturedConfig: Record<string, unknown> | undefined;

      const factory: TexamFactory = async (config) => {
        capturedConfig = config;
        const mod: TexamModule = {
          FS: stub.fs,
          ENV: env,
          callMain: () => 0,
          _flush_streams: () => {},
        };
        const preRuns = config.preRun as Array<(m: TexamModule) => void>;
        for (const fn of preRuns) fn(mod);
        return mod;
      };

      const mod = await createTexamModule({
        program: program as keyof typeof TEXAM_PROGRAM_BIN_PATH,
        wasmModule: {} as WebAssembly.Module,
        factory,
      });

      expect(capturedConfig?.thisProgram).toBe(expectedBin);
      expect(capturedConfig?.noInitialRun).toBe(true);
      expect(capturedConfig?.noExitRuntime).toBe(true);
      expect(mod.ENV?.TEXMFCNF).toBe('/texlive/texmf-dist/web2c');
      expect(stub.files.has(expectedBin)).toBe(true);
      expect(stub.files.get(expectedBin)?.byteLength).toBe(0);
    }
  });

  it('rejects cleanly and invokes onInitError when WebAssembly.instantiate fails', async () => {
    const onInitError = vi.fn();
    const factory: TexamFactory = async (config) => {
      const instantiateWasm = config.instantiateWasm as (
        imports: WebAssembly.Imports,
        cb: (instance: WebAssembly.Instance) => void,
      ) => unknown;
      instantiateWasm({}, () => {});
      return new Promise<TexamModule>(() => {});
    };

    await expect(
      createTexamModule({
        program: 'pdftex',
        wasmModule: {} as WebAssembly.Module,
        factory,
        hooks: { onInitError },
        instantiateWasmImpl: (async () => {
          throw new Error('CompileError: invalid opcode');
        }) as unknown as typeof WebAssembly.instantiate,
      }),
    ).rejects.toThrow(/WebAssembly\.instantiate failed.*invalid opcode/i);

    expect(onInitError).toHaveBeenCalledWith(expect.stringMatching(/WebAssembly\.instantiate/i));
  });
});

describe('runTexamProgram', () => {
  it('passes POSIX flags only, collects stdout/stderr, normalizes ExitStatus, and always calls _flush_streams', async () => {
    const stub = createStubFs();
    const flushSpy = vi.fn();
    const seenArgs: string[][] = [];
    let callMode: 'ok' | 'exit-status' | 'throw' = 'ok';

    const factory: TexamFactory = async (config) => {
      const print = config.print as (line: string) => void;
      const printErr = config.printErr as (line: string) => void;
      return {
        FS: stub.fs,
        ENV: {},
        callMain: (args: string[]) => {
          seenArgs.push([...args]);
          print('stdout line');
          printErr('stderr line');
          if (callMode === 'exit-status') {
            throw { name: 'ExitStatus', status: 2 };
          }
          if (callMode === 'throw') {
            throw new Error('boom');
          }
          return 0;
        },
        _flush_streams: flushSpy,
      };
    };

    const mod = await createTexamModule({
      program: 'pdftex',
      wasmModule: {} as WebAssembly.Module,
      factory,
    });

    const okRes = runTexamProgram(mod, ['--no-shell-escape', 'main.tex']);
    expect(seenArgs[0]).toEqual(['--no-shell-escape', 'main.tex']);
    expect(okRes).toEqual({ exitCode: 0, stdout: 'stdout line', stderr: 'stderr line' });
    expect(flushSpy).toHaveBeenCalledTimes(1);

    callMode = 'exit-status';
    const exitRes = runTexamProgram(mod, ['bad.tex']);
    expect(exitRes).toEqual({ exitCode: 2, stdout: 'stdout line', stderr: 'stderr line' });
    expect(flushSpy).toHaveBeenCalledTimes(2);

    callMode = 'throw';
    expect(() => runTexamProgram(mod, ['crash.tex'])).toThrow('boom');
    expect(flushSpy).toHaveBeenCalledTimes(3);
  });

  it('does not mutate caller args array when Emscripten callMain unshifts thisProgram', async () => {
    const stub = createStubFs();
    const factory: TexamFactory = async () => ({
      FS: stub.fs,
      ENV: {},
      callMain: (args: string[]) => {
        args.unshift('/bin/pdflatex');
        return 0;
      },
      _flush_streams: () => {},
    });

    const mod = await createTexamModule({
      program: 'pdftex',
      wasmModule: {} as WebAssembly.Module,
      factory,
    });

    const callerArgs = ['--no-shell-escape', 'main.tex'];
    runTexamProgram(mod, callerArgs);
    expect(callerArgs).toEqual(['--no-shell-escape', 'main.tex']);
  });
});

describe('formatWasmCompileError', () => {
  it('maps WebAssembly.CompileError and tail-call failures to Safari 18.2+ guidance', () => {
    const compileErr = new WebAssembly.CompileError('illegal opcode return_call');
    const wrapped = formatWasmCompileError('xetex', compileErr);
    expect(wrapped.message).toMatch(/tail-?call/i);
    expect(wrapped.message).toMatch(/Safari 18\.2\+/i);

    const genericTailCall = new Error('CompileError: invalid tail call instruction');
    expect(formatWasmCompileError('pdftex', genericTailCall).message).toMatch(/Safari 18\.2\+/i);

    const networkErr = new Error('Failed to fetch pdftex.wasm: 404 Not Found');
    expect(formatWasmCompileError('pdftex', networkErr)).toBe(networkErr);
  });
});

describe('destroyTexamModule', () => {
  it('unmounts MEMFS mountpoints, detaches lazy VFS holder, and clears heap refs', () => {
    const stub = createStubFs();
    const mod: TexamModule = {
      FS: stub.fs,
      HEAPU8: new Uint8Array([1, 2, 3]),
      wasmMemory: {} as WebAssembly.Memory,
      callMain: () => 0,
      _flush_streams: () => {},
    };

    destroyTexamModule(mod);
    expect(stub.unmounted).toEqual(['/m1']);
    expect(stub.lazyHolder.vfs).toBeNull();
    expect(mod.HEAPU8).toBeUndefined();
    expect(mod.wasmMemory).toBeUndefined();
  });
});
