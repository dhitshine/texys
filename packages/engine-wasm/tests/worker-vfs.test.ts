import { describe, expect, it, vi } from 'vitest';
import { type BusyTeXFactory, createBusyTeXModule } from '../src/texys-worker.js';
import {
  type BusyTeXModule,
  configureTexEnvironment,
  type EmscriptenFS,
  extractEmbeddedIcuCnvalias,
  ICU_DATA_ROOT,
  TexysVfs,
} from '../src/worker-vfs.js';

function buildSyntheticIcuBuffer(
  options: {
    prefix?: string | null;
    hdrSize?: number;
    tocCount?: number;
    sectionWordCounts?: number[];
    dataOffset?: number;
    truncateBytes?: number;
    bigEndian?: boolean;
    format?: [number, number, number, number];
  } = {},
): { buffer: ArrayBuffer; expectedBytes: Uint8Array } {
  const prefix = options.prefix === undefined ? 'icudt78l' : options.prefix;
  const hdrSize = options.hdrSize ?? 24;
  const sectionWordCounts = options.sectionWordCounts ?? [2, 3, 1, 2, 1, 1, 2, 1];
  const tocCount = options.tocCount ?? sectionWordCounts.length;
  const dataOffset = options.dataOffset ?? 64;
  const bigEndian = options.bigEndian ?? false;
  const format = options.format ?? [0x43, 0x76, 0x41, 0x6c]; // "CvAl"

  const sectionBytes = sectionWordCounts.reduce((acc, w) => acc + w * 2, 0);
  const tableBytes = (tocCount + 1) * 4;
  const totalBytes = hdrSize + tableBytes + sectionBytes;

  const suffix =
    prefix === null ? new Uint8Array(0) : new TextEncoder().encode(`${prefix}/cnvalias.icu\0`);
  const rawLength = dataOffset + totalBytes + 16 + suffix.length - (options.truncateBytes ?? 0);
  const buffer = new ArrayBuffer(Math.max(0, rawLength));
  const u8 = new Uint8Array(buffer);
  const dv = new DataView(buffer);

  if (dataOffset + totalBytes <= u8.length) {
    dv.setUint16(dataOffset, hdrSize, true);
    u8[dataOffset + 2] = 0xda;
    u8[dataOffset + 3] = 0x27;
    dv.setUint16(dataOffset + 4, 20, true);
    u8[dataOffset + 8] = bigEndian ? 1 : 0;
    u8[dataOffset + 12] = format[0];
    u8[dataOffset + 13] = format[1];
    u8[dataOffset + 14] = format[2];
    u8[dataOffset + 15] = format[3];

    const body = dataOffset + hdrSize;
    dv.setUint32(body, tocCount, true);
    for (let i = 0; i < sectionWordCounts.length; i += 1) {
      dv.setUint32(body + (i + 1) * 4, sectionWordCounts[i], true);
    }

    const payloadStart = body + tableBytes;
    for (let i = 0; i < sectionBytes; i += 1) {
      u8[payloadStart + i] = (i * 7 + 3) & 0xff;
    }
  }

  if (prefix !== null && dataOffset + totalBytes + 16 + suffix.length <= u8.length) {
    u8.set(suffix, dataOffset + totalBytes + 16);
  }

  const expectedBytes =
    dataOffset + totalBytes <= u8.length
      ? u8.slice(dataOffset, dataOffset + totalBytes)
      : new Uint8Array(0);
  return { buffer, expectedBytes };
}

function createMinimalFs() {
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
    mkdirTree(path: string) {
      ensureDir(path);
    },
    rmdir(path: string) {
      dirs.delete(path);
    },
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

  return { fs, files, dirs };
}

describe('ICU cnvalias extraction & VFS injection', () => {
  it('extracts exact header + TOC + section bytes and dynamic icudtXXl prefix into an independent buffer', () => {
    const { buffer, expectedBytes } = buildSyntheticIcuBuffer({ prefix: 'icudt78l' });
    const extracted = extractEmbeddedIcuCnvalias(buffer);

    expect(extracted).not.toBeNull();
    expect(extracted!.prefix).toBe('icudt78l');
    expect(extracted!.bytes).toEqual(expectedBytes);
    expect(extracted!.bytes.buffer).not.toBe(buffer);

    // Mutating the source WASM linear memory must not affect the extracted copy.
    new Uint8Array(buffer).fill(0);
    expect(extracted!.bytes).toEqual(expectedBytes);
  });

  it('supports other ICU package versions and endianness markers in prefix', () => {
    const { buffer, expectedBytes } = buildSyntheticIcuBuffer({
      prefix: 'icudt81b',
      dataOffset: 128,
    });
    const extracted = extractEmbeddedIcuCnvalias(buffer);
    expect(extracted).not.toBeNull();
    expect(extracted!.prefix).toBe('icudt81b');
    expect(extracted!.bytes).toEqual(expectedBytes);
  });

  it('returns null when CvAl header, prefix, or bounds are missing or malformed', () => {
    expect(extractEmbeddedIcuCnvalias(new ArrayBuffer(64))).toBeNull();
    expect(extractEmbeddedIcuCnvalias(buildSyntheticIcuBuffer({ prefix: null }).buffer)).toBeNull();
    expect(
      extractEmbeddedIcuCnvalias(buildSyntheticIcuBuffer({ prefix: 'noticu12' }).buffer),
    ).toBeNull();
    expect(
      extractEmbeddedIcuCnvalias(buildSyntheticIcuBuffer({ truncateBytes: 1 }).buffer),
    ).toBeNull();
    expect(extractEmbeddedIcuCnvalias(buildSyntheticIcuBuffer({ hdrSize: 16 }).buffer)).toBeNull();
    expect(
      extractEmbeddedIcuCnvalias(
        buildSyntheticIcuBuffer({ tocCount: 4, sectionWordCounts: [1, 1, 1, 1] }).buffer,
      ),
    ).toBeNull();
    expect(
      extractEmbeddedIcuCnvalias(buildSyntheticIcuBuffer({ bigEndian: true }).buffer),
    ).toBeNull();
    expect(
      extractEmbeddedIcuCnvalias(
        buildSyntheticIcuBuffer({ format: [0x43, 0x6e, 0x76, 0x74] }).buffer,
      ),
    ).toBeNull();
  });

  it('sets ICU_DATA=/texlive/icu in configureTexEnvironment', () => {
    const env: Record<string, string> = {};
    configureTexEnvironment(env);
    expect(env.ICU_DATA).toBe(ICU_DATA_ROOT);
    expect(env.ICU_DATA).toBe('/texlive/icu');
  });

  it('writes /texlive/icu/<prefix>/cnvalias.icu during both finalize() and applyFinalizeOutput()', () => {
    const sampleBytes = new Uint8Array([1, 2, 3, 4, 5]);
    const icuCnvalias = { prefix: 'icudt78l', bytes: sampleBytes };

    const first = createMinimalFs();
    const vfs1 = new TexysVfs(first.fs, { icuCnvalias });
    vfs1.finalize();
    expect(first.files.get('/texlive/icu/icudt78l/cnvalias.icu')).toEqual(sampleBytes);

    const cached = vfs1.captureFinalizeOutput();
    const second = createMinimalFs();
    const vfs2 = new TexysVfs(second.fs, { icuCnvalias });
    vfs2.applyFinalizeOutput(cached);
    expect(second.files.get('/texlive/icu/icudt78l/cnvalias.icu')).toEqual(sampleBytes);
  });

  it('caches extracted icuCnvalias per WebAssembly.Module in createBusyTeXModule and attaches it to mod.icuCnvalias', async () => {
    const { buffer, expectedBytes } = buildSyntheticIcuBuffer({ prefix: 'icudt78l' });
    const memory = new WebAssembly.Memory({ initial: 1 });
    new Uint8Array(memory.buffer).set(new Uint8Array(buffer), 0);

    const emptyMemory = new WebAssembly.Memory({ initial: 1 });
    const wasmModule = {} as WebAssembly.Module;
    let callCount = 0;

    const busytexFactory: BusyTeXFactory = async (config) => {
      const instantiateWasm = config.instantiateWasm as (
        imports: WebAssembly.Imports,
        cb: (instance: WebAssembly.Instance) => void,
      ) => unknown;
      await new Promise<void>((resolve) => {
        instantiateWasm({}, () => resolve());
      });
      const fakeFs = createMinimalFs().fs;
      return {
        FS: fakeFs,
        callMain: () => 0,
        _flush_streams: () => {},
        setPrefix: () => {},
        callMainWithRedirects: () => ({ exit_code: 0, stdout: '', stderr: '' }),
      } as BusyTeXModule;
    };

    const instantiateWasmImpl = vi.fn(async () => {
      callCount += 1;
      return {
        exports: { memory: callCount === 1 ? memory : emptyMemory },
      } as unknown as WebAssembly.Instance;
    }) as unknown as typeof WebAssembly.instantiate;

    const mod1 = await createBusyTeXModule({
      wasmModule,
      busytexFactory,
      instantiateWasmImpl,
    });
    expect(mod1.icuCnvalias).toEqual({ prefix: 'icudt78l', bytes: expectedBytes });

    // Second call with the same WebAssembly.Module must hit the WeakMap cache
    // even though the second instance exposes empty memory.
    const mod2 = await createBusyTeXModule({
      wasmModule,
      busytexFactory,
      instantiateWasmImpl,
    });
    expect(mod2.icuCnvalias).toEqual({ prefix: 'icudt78l', bytes: expectedBytes });
  });
});
