import type { ResolvedTexamAssets, TexamBaseFormat, TexamProgram } from './runtime-config.js';
import { configureTexEnvironment, type EmscriptenFS, ensureDirectoryPath } from './worker-vfs.js';

export interface TexamModule {
  FS: EmscriptenFS;
  ENV?: Record<string, string>;
  thisProgram?: string;
  HEAPU8?: Uint8Array | null;
  wasmMemory?: WebAssembly.Memory | null;
  callMain(args: string[]): number;
  _flush_streams(): void;
  [key: string]: unknown;
}

export type TexamFactory = (config: Record<string, unknown>) => Promise<TexamModule>;

export interface TexamRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface TexamModuleHooks {
  onStdout?: (line: string) => void;
  onStderr?: (line: string) => void;
  onInitError?: (error: string) => void;
  verboseLogging?: () => boolean;
}

export const TEXAM_PROGRAM_BIN_PATH: Record<TexamProgram, string> = {
  pdftex: '/bin/pdflatex',
  xetex: '/bin/xelatex',
  xdvipdfmx: '/bin/xdvipdfmx',
  bibtex8: '/bin/bibtex8',
};

interface PrintSink {
  onStdout?: (line: string) => void;
  onStderr?: (line: string) => void;
}

interface PrintSinkHolder {
  active: PrintSink | null;
}

const modulePrintSinks = new WeakMap<TexamModule, PrintSinkHolder>();

const TAIL_CALL_OR_COMPILE_RE = /tail[- ]?call|return_call|CompileError|invalid opcode/i;

export function formatWasmCompileError(program: TexamProgram, error: unknown): Error {
  const err = error instanceof Error ? error : new Error(String(error));
  const isWasmCompileError =
    (typeof WebAssembly !== 'undefined' &&
      typeof WebAssembly.CompileError === 'function' &&
      error instanceof WebAssembly.CompileError) ||
    TAIL_CALL_OR_COMPILE_RE.test(err.message);

  if (!isWasmCompileError) {
    return err;
  }

  return new Error(
    `Failed to compile TeXam WebAssembly module "${program}". TeXys requires WebAssembly tail-call support (Chrome 112+, Firefox 121+, Edge 112+, or Safari 18.2+). Original error: ${err.message}`,
    { cause: error },
  );
}

async function defaultCompileWasm(
  program: TexamProgram,
  url: string,
  fetchImpl: typeof fetch,
): Promise<WebAssembly.Module> {
  if (typeof WebAssembly.compileStreaming === 'function') {
    const streamingResponse = await fetchImpl(url);
    if (!streamingResponse.ok) {
      throw new Error(
        `WASM fetch failed for "${program}": ${streamingResponse.status} ${streamingResponse.statusText} (${url})`,
      );
    }
    try {
      return await WebAssembly.compileStreaming(streamingResponse.clone());
    } catch (err) {
      if (
        typeof WebAssembly.CompileError === 'function' &&
        err instanceof WebAssembly.CompileError
      ) {
        void streamingResponse.body?.cancel();
        throw formatWasmCompileError(program, err);
      }
      // Fall back to arrayBuffer() when MIME headers or runtime don't support streaming compile.
      try {
        return await WebAssembly.compile(await streamingResponse.arrayBuffer());
      } catch (fallbackErr) {
        throw formatWasmCompileError(program, fallbackErr);
      }
    }
  }

  const response = await fetchImpl(url);
  if (!response.ok) {
    throw new Error(
      `WASM fetch failed for "${program}": ${response.status} ${response.statusText} (${url})`,
    );
  }
  try {
    return await WebAssembly.compile(await response.arrayBuffer());
  } catch (err) {
    throw formatWasmCompileError(program, err);
  }
}

function getBinDir(binPath: string): string {
  const slash = binPath.lastIndexOf('/');
  return slash > 0 ? binPath.slice(0, slash) : '/';
}

export async function createTexamModule(options: {
  program: TexamProgram;
  wasmModule: WebAssembly.Module;
  factory: TexamFactory;
  hooks?: TexamModuleHooks;
  instantiateWasmImpl?: typeof WebAssembly.instantiate;
}): Promise<TexamModule> {
  const binPath = TEXAM_PROGRAM_BIN_PATH[options.program];
  const instantiateImpl = options.instantiateWasmImpl ?? WebAssembly.instantiate.bind(WebAssembly);
  const sinkHolder: PrintSinkHolder = { active: null };

  let rejectInstantiate!: (err: Error) => void;
  const instantiateFailed = new Promise<never>((_, reject) => {
    rejectInstantiate = reject;
  });

  const moduleConfig: Record<string, unknown> = {
    thisProgram: binPath,
    noInitialRun: true,
    noExitRuntime: true,
    locateFile: (file: string) => file,
    instantiateWasm: (
      imports: WebAssembly.Imports,
      successCallback: (instance: WebAssembly.Instance) => void,
    ) => {
      instantiateImpl(options.wasmModule, imports).then(
        (instance) => {
          successCallback(instance);
        },
        (err: unknown) => {
          const msg = `WebAssembly.instantiate failed: ${err instanceof Error ? err.message : String(err)}`;
          options.hooks?.onInitError?.(msg);
          rejectInstantiate(new Error(msg, { cause: err }));
        },
      );
      return {};
    },
    print: (line: string) => {
      if (sinkHolder.active?.onStdout) {
        sinkHolder.active.onStdout(line);
      } else if (options.hooks?.verboseLogging?.()) {
        options.hooks.onStdout?.(line);
      }
    },
    printErr: (line: string) => {
      if (sinkHolder.active?.onStderr) {
        sinkHolder.active.onStderr(line);
      } else if (options.hooks?.verboseLogging?.()) {
        options.hooks.onStderr?.(line);
      }
    },
    preRun: [
      (mod: TexamModule) => {
        // Mutate Emscripten's internal ENV in place (ENV is not in INCOMING_MODULE_JS_API).
        if (mod?.ENV) {
          configureTexEnvironment(mod.ENV);
        }
      },
    ],
  };

  const factoryPromise = options.factory(moduleConfig);
  factoryPromise.catch(() => undefined);
  const mod = await Promise.race([factoryPromise, instantiateFailed]);
  modulePrintSinks.set(mod, sinkHolder);

  // kpathsea calls lstat(argv[0]) to resolve SELFAUTOLOC.
  ensureDirectoryPath(mod.FS, getBinDir(binPath));
  mod.FS.writeFile(binPath, new Uint8Array());
  return mod;
}

function isExitStatusError(err: unknown): err is { name: string; status: number } {
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name: unknown }).name === 'ExitStatus' &&
    'status' in err &&
    typeof (err as { status: unknown }).status === 'number'
  );
}

export function runTexamProgram(
  mod: TexamModule,
  args: string[],
  options: { onStdout?: (line: string) => void; onStderr?: (line: string) => void } = {},
): TexamRunResult {
  const stdoutLines: string[] = [];
  const stderrLines: string[] = [];
  const sinkHolder = modulePrintSinks.get(mod);
  const previousSink = sinkHolder?.active ?? null;

  if (sinkHolder) {
    sinkHolder.active = {
      onStdout: (line: string) => {
        stdoutLines.push(line);
        options.onStdout?.(line);
      },
      onStderr: (line: string) => {
        stderrLines.push(line);
        options.onStderr?.(line);
      },
    };
  }

  let exitCode = 0;
  try {
    // Copy args because Emscripten's callMain mutates the array via args.unshift(thisProgram).
    exitCode = mod.callMain([...args]);
  } catch (err) {
    if (isExitStatusError(err)) {
      exitCode = err.status;
    } else {
      throw err;
    }
  } finally {
    try {
      mod._flush_streams();
    } catch {
      // Best-effort stream flush even when callMain exits abnormally.
    }
    if (sinkHolder) {
      sinkHolder.active = previousSink;
    }
  }

  return {
    exitCode,
    stdout: stdoutLines.join('\n'),
    stderr: stderrLines.join('\n'),
  };
}

export function destroyTexamModule(module: TexamModule | null): void {
  if (!module) return;

  modulePrintSinks.delete(module);

  try {
    const mounts = module.FS?.root?.mount?.mounts;
    if (mounts) {
      for (const mount of [...mounts]) {
        try {
          module.FS.unmount?.(mount.mountpoint);
        } catch {
          // Ignore unmount errors.
        }
      }
    }
  } catch {
    // Ignore FS teardown errors.
  }

  try {
    const lazyVfs = module.FS?.filesystems?.MEMFS?._lazyVfs;
    if (lazyVfs) lazyVfs.vfs = null;
  } catch {
    // Ignore holder cleanup errors.
  }

  const heapKeys = [
    'HEAPU8',
    'HEAPU16',
    'HEAPU32',
    'HEAP8',
    'HEAP16',
    'HEAP32',
    'HEAPF32',
    'HEAPF64',
    'buffer',
    'wasmMemory',
    'wasmExports',
    'asm',
  ];
  for (const key of heapKeys) {
    try {
      module[key] = null;
    } catch {
      // Ignore readonly properties.
    }
  }

  for (const key of Object.keys(module)) {
    try {
      module[key] = null;
      delete module[key];
    } catch {
      // Ignore non-configurable properties.
    }
  }

  try {
    Object.setPrototypeOf(module, null);
  } catch {
    // Ignore prototype cleanup errors.
  }
}

async function maybeDecompressGzipFormat(bytes: Uint8Array, url: string): Promise<Uint8Array> {
  const pathname = url.split('?')[0]?.split('#')[0] ?? url;
  if (!pathname.toLowerCase().endsWith('.gz')) {
    return bytes;
  }
  // Skip decompression if a proxy/CDN already decoded Content-Encoding: gzip transparently.
  if (bytes.byteLength < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes;
  }
  if (typeof DecompressionStream !== 'function') {
    throw new Error(`Browser lacks DecompressionStream support required to load "${url}".`);
  }
  const stream = new Blob([new Uint8Array(bytes)])
    .stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export class TexamRuntimePool {
  private readonly assets: ResolvedTexamAssets;
  private readonly fetchImpl: typeof fetch;
  private readonly importModule: (url: string) => Promise<{ default?: unknown }>;
  private readonly compileWasm: (
    url: string,
    fetchImpl: typeof fetch,
    program: TexamProgram,
  ) => Promise<WebAssembly.Module>;

  private readonly wasmCache = new Map<TexamProgram, Promise<WebAssembly.Module>>();
  private readonly factoryCache = new Map<TexamProgram, Promise<TexamFactory>>();
  private readonly formatCache = new Map<TexamBaseFormat, Promise<Uint8Array>>();

  constructor(
    assets: ResolvedTexamAssets,
    deps: {
      fetchImpl?: typeof fetch;
      importModule?: (url: string) => Promise<{ default?: unknown }>;
      compileWasm?: (url: string, fetchImpl: typeof fetch) => Promise<WebAssembly.Module>;
    } = {},
  ) {
    this.assets = assets;
    this.fetchImpl = deps.fetchImpl ?? ((input, init) => fetch(input, init));
    this.importModule =
      deps.importModule ??
      ((url: string) => import(/* @vite-ignore */ url) as Promise<{ default?: unknown }>);
    const customCompile = deps.compileWasm;
    this.compileWasm = customCompile
      ? (url, fetchImpl) => customCompile(url, fetchImpl)
      : (url, fetchImpl, program) => defaultCompileWasm(program, url, fetchImpl);
  }

  loadWasmModule(program: TexamProgram): Promise<WebAssembly.Module> {
    const existing = this.wasmCache.get(program);
    if (existing) return existing;

    const url = this.assets.modules[program].wasmUrl;
    const pending = this.compileWasm(url, this.fetchImpl, program).catch((err) => {
      this.wasmCache.delete(program);
      throw formatWasmCompileError(program, err);
    });
    this.wasmCache.set(program, pending);
    return pending;
  }

  loadFactory(program: TexamProgram): Promise<TexamFactory> {
    const existing = this.factoryCache.get(program);
    if (existing) return existing;

    const url = this.assets.modules[program].jsUrl;
    const pending = this.importModule(url)
      .then((modNs) => {
        if (typeof modNs?.default !== 'function') {
          throw new Error(
            `TeXam ES6 module "${program}" (${url}) did not export a default factory function`,
          );
        }
        return modNs.default as TexamFactory;
      })
      .catch((err) => {
        this.factoryCache.delete(program);
        throw err;
      });
    this.factoryCache.set(program, pending);
    return pending;
  }

  loadBaseFormat(format: TexamBaseFormat): Promise<Uint8Array> {
    const existing = this.formatCache.get(format);
    if (existing) return existing;

    const url = this.assets.formats[format].url;
    const pending = this.fetchImpl(url)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(
            `Failed to fetch TeXam base format "${format}": ${res.status} ${res.statusText} (${url})`,
          );
        }
        const raw = new Uint8Array(await res.arrayBuffer());
        return maybeDecompressGzipFormat(raw, url);
      })
      .catch((err) => {
        this.formatCache.delete(format);
        throw err;
      });
    this.formatCache.set(format, pending);
    return pending;
  }

  async createModule(program: TexamProgram, hooks?: TexamModuleHooks): Promise<TexamModule> {
    const [wasmModule, factory] = await Promise.all([
      this.loadWasmModule(program),
      this.loadFactory(program),
    ]);
    return createTexamModule({ program, wasmModule, factory, hooks });
  }

  clear(): void {
    this.wasmCache.clear();
    this.factoryCache.clear();
    this.formatCache.clear();
  }
}
