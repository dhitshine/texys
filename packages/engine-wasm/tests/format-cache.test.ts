import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type CachedFormatEntry,
  createOpfsOrIdbDiskBackend,
  DEFAULT_MAX_DISK_BYTES,
  FormatCacheStore,
  type FormatDiskBackend,
} from '../src/format-cache.js';

function createMemoryDiskBackend(): FormatDiskBackend & {
  store: Map<string, CachedFormatEntry>;
  deleteSpy: ReturnType<typeof vi.fn>;
} {
  const store = new Map<string, CachedFormatEntry>();
  const deleteSpy = vi.fn(async (key: string) => {
    store.delete(key);
  });

  return {
    store,
    deleteSpy,
    async read(key: string) {
      return store.get(key) ?? null;
    },
    async write(entry: CachedFormatEntry) {
      store.set(entry.key, entry);
    },
    delete: deleteSpy,
    async listMeta() {
      return Array.from(store.values()).map((entry) => ({
        key: entry.key,
        runtimeKey: entry.runtimeKey,
        byteSize: entry.byteSize,
        lastUsedAt: entry.lastUsedAt,
      }));
    },
    async clear() {
      store.clear();
    },
  };
}

function makeEntry(
  key: string,
  options: {
    runtimeKey?: string;
    fmtBytes?: number;
    sideEffects?: Record<string, Uint8Array>;
    splitLine?: number;
    lastUsedAt?: number;
  } = {},
): CachedFormatEntry {
  const fmtData = new Uint8Array(options.fmtBytes ?? 16);
  fmtData.fill(key.charCodeAt(0));
  const sideEffectFiles = options.sideEffects ?? {};
  const sideBytes = Object.values(sideEffectFiles).reduce((sum, buf) => sum + buf.byteLength, 0);

  return {
    key,
    runtimeKey: options.runtimeKey ?? 'rt-1',
    splitLine: options.splitLine ?? 12,
    fmtData,
    sideEffectFiles,
    byteSize: fmtData.byteLength + sideBytes,
    lastUsedAt: options.lastUsedAt ?? 1000,
  };
}

describe('FormatCacheStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults disk cap to 250 MB', () => {
    expect(DEFAULT_MAX_DISK_BYTES).toBe(250 * 1024 * 1024);
  });

  it('keeps at most 2 entries in L1 RAM LRU and promotes evicted entries back from L2 disk', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk });

    await cache.put(makeEntry('a', { fmtBytes: 100, lastUsedAt: 100 }));
    await cache.put(makeEntry('b', { fmtBytes: 100, lastUsedAt: 200 }));
    expect((await cache.getStats()).ramEntries).toBe(2);

    // Touch 'a' so 'b' becomes least-recently-used in L1
    const hitA = await cache.get('a', 'rt-1');
    expect(hitA?.status).toBe('hit-ram');

    // Putting 'c' evicts 'b' from L1 while retaining it in L2 disk
    await cache.put(makeEntry('c', { fmtBytes: 100, lastUsedAt: 300 }));
    const statsAfterThird = await cache.getStats();
    expect(statsAfterThird.ramEntries).toBe(2);
    expect(statsAfterThird.diskEntries).toBe(3);

    // Reading 'b' is a disk hit and promotes 'b' back into L1 (evicting 'a')
    const hitB = await cache.get('b', 'rt-1');
    expect(hitB?.status).toBe('hit-disk');
    expect(hitB?.entry.key).toBe('b');

    const hitAAfter = await cache.get('a', 'rt-1');
    expect(hitAAfter?.status).toBe('hit-disk');
  });

  it('evicts oldest entries from L2 disk when total bytes exceed maxDiskBytes', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk, maxDiskBytes: 250 });

    await cache.put(makeEntry('a', { fmtBytes: 100, lastUsedAt: 10 }));
    await cache.put(makeEntry('b', { fmtBytes: 100, lastUsedAt: 20 }));

    // Access 'a' so 'b' is older in LRU order when 'c' triggers disk eviction
    expect((await cache.get('a', 'rt-1'))?.status).toBe('hit-ram');

    await cache.put(makeEntry('c', { fmtBytes: 100, lastUsedAt: 30 }));

    expect(disk.store.has('b')).toBe(false);
    expect(disk.store.has('a')).toBe(true);
    expect(disk.store.has('c')).toBe(true);

    const stats = await cache.getStats();
    expect(stats.diskBytes).toBe(200);
  });

  it('computes disk byte usage from actual fmtData and sideEffectFiles buffers', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk, maxDiskBytes: 180 });

    const side = new Uint8Array(60);
    // Dishonest byteSize of 1 must not bypass maxDiskBytes
    const entryA = {
      ...makeEntry('a', { fmtBytes: 60, sideEffects: { 'a.def': side }, lastUsedAt: 10 }),
      byteSize: 1,
    };
    const entryB = { ...makeEntry('b', { fmtBytes: 100, lastUsedAt: 20 }), byteSize: 1 };

    await cache.put(entryA);
    await cache.put(entryB);

    expect(disk.store.has('a')).toBe(false);
    expect(disk.store.has('b')).toBe(true);
    expect((await cache.getStats()).diskBytes).toBe(100);
  });

  it('skips persisting a single entry larger than maxDiskBytes and removes any stale copy', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk, maxDiskBytes: 150 });

    await cache.put(makeEntry('keep', { fmtBytes: 80, lastUsedAt: 10 }));
    await cache.put(makeEntry('big', { fmtBytes: 60, lastUsedAt: 20 }));
    await cache.put(makeEntry('big', { fmtBytes: 200, lastUsedAt: 30 }));

    expect(disk.store.has('keep')).toBe(true);
    expect(disk.store.has('big')).toBe(false);
    expect((await cache.getStats()).diskBytes).toBe(80);
  });

  it('auto-evicts and deletes stale entries when runtimeKey mismatches (Review Focus #3)', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk });

    await cache.put(makeEntry('fmt-1', { runtimeKey: 'tl2026-old', fmtBytes: 64 }));
    const result = await cache.get('fmt-1', 'tl2026-new');

    expect(result).toBeNull();
    expect(disk.deleteSpy).toHaveBeenCalledWith('fmt-1');
    expect(disk.store.has('fmt-1')).toBe(false);
    expect((await cache.getStats()).ramEntries).toBe(0);
  });

  it('purges corrupt disk entries and returns null (Review Focus #3)', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk });

    disk.store.set('corrupt', {
      key: 'corrupt',
      runtimeKey: 'rt-1',
      splitLine: 5,
      fmtData: new Uint8Array(0),
      sideEffectFiles: {},
      byteSize: 0,
      lastUsedAt: 10,
    });

    const result = await cache.get('corrupt', 'rt-1');
    expect(result).toBeNull();
    expect(disk.store.has('corrupt')).toBe(false);
  });

  it('markNegative purges existing entries and blocks reuse for the session (Review Focus #3)', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk });

    await cache.put(makeEntry('bad-macro', { fmtBytes: 64 }));
    await cache.markNegative('bad-macro');

    expect(cache.isNegative('bad-macro')).toBe(true);
    expect(disk.store.has('bad-macro')).toBe(false);
    expect(await cache.get('bad-macro', 'rt-1')).toBeNull();

    // Subsequent put for negatively cached key is ignored
    await cache.put(makeEntry('bad-macro', { fmtBytes: 64 }));
    expect(disk.store.has('bad-macro')).toBe(false);
    expect(await cache.get('bad-macro', 'rt-1')).toBeNull();
  });

  it('caps session negative-cache LRU at 64 keys', async () => {
    const cache = new FormatCacheStore();

    for (let i = 0; i < 65; i += 1) {
      await cache.markNegative(`k-${i}`);
    }

    expect(cache.isNegative('k-0')).toBe(false);
    expect(cache.isNegative('k-1')).toBe(true);
    expect(cache.isNegative('k-64')).toBe(true);
    expect((await cache.getStats()).negativeKeys).toBe(64);
  });

  it('clears RAM, disk, and negative cache state on clear()', async () => {
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk });

    await cache.put(makeEntry('a', { fmtBytes: 32 }));
    await cache.markNegative('neg');

    await cache.clear();

    expect(cache.isNegative('neg')).toBe(false);
    expect(await cache.get('a', 'rt-1')).toBeNull();
    expect(await cache.getStats()).toEqual({
      ramEntries: 0,
      ramBytes: 0,
      diskEntries: 0,
      diskBytes: 0,
      negativeKeys: 0,
    });
  });

  it('round-trips entries through OPFS binary framing via createOpfsOrIdbDiskBackend', async () => {
    const files = new Map<string, Uint8Array>();

    const makeFileHandle = (name: string) => ({
      async getFile() {
        const data = files.get(name);
        if (!data) {
          throw new Error(`Missing file: ${name}`);
        }
        return {
          async arrayBuffer() {
            return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
          },
        };
      },
      async createWritable() {
        let written = new Uint8Array(0);
        return {
          async write(chunk: Uint8Array | string) {
            written =
              typeof chunk === 'string' ? new TextEncoder().encode(chunk) : new Uint8Array(chunk);
          },
          async close() {
            files.set(name, written);
          },
        };
      },
    });

    const dirHandle = {
      async getFileHandle(name: string, options?: { create?: boolean }) {
        if (!files.has(name) && !options?.create) {
          throw new DOMException('Not found', 'NotFoundError');
        }
        if (!files.has(name)) {
          files.set(name, new Uint8Array(0));
        }
        return makeFileHandle(name);
      },
      async removeEntry(name: string) {
        files.delete(name);
      },
    };

    const rootHandle = {
      async getDirectoryHandle() {
        return dirHandle;
      },
    };

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => rootHandle,
      },
    });

    const backend = await createOpfsOrIdbDiskBackend();
    const fmtData = new Uint8Array([1, 2, 3, 4, 5]);
    const sideFile = new Uint8Array([10, 20, 30]);
    await backend.write({
      key: 'abc/123',
      runtimeKey: 'tl2026-xyz',
      splitLine: 42,
      fmtData,
      sideEffectFiles: { 'sub/macros.def': sideFile },
      byteSize: 8,
      lastUsedAt: 999,
    });

    const meta = await backend.listMeta();
    expect(meta).toEqual([
      {
        key: 'abc/123',
        runtimeKey: 'tl2026-xyz',
        byteSize: 8,
        lastUsedAt: 999,
      },
    ]);

    const readBack = await backend.read('abc/123');
    expect(readBack).not.toBeNull();
    expect(readBack?.key).toBe('abc/123');
    expect(readBack?.runtimeKey).toBe('tl2026-xyz');
    expect(readBack?.splitLine).toBe(42);
    expect(Array.from(readBack!.fmtData)).toEqual([1, 2, 3, 4, 5]);
    expect(Array.from(readBack!.sideEffectFiles['sub/macros.def'])).toEqual([10, 20, 30]);

    await backend.delete('abc/123');
    expect(await backend.read('abc/123')).toBeNull();
    expect(await backend.listMeta()).toEqual([]);
  });

  it('self-heals corrupt OPFS frames by returning null and removing the entry', async () => {
    const files = new Map<string, Uint8Array>();

    const dirHandle = {
      async getFileHandle(name: string, options?: { create?: boolean }) {
        if (!files.has(name) && !options?.create) {
          throw new DOMException('Not found', 'NotFoundError');
        }
        if (!files.has(name)) {
          files.set(name, new Uint8Array(0));
        }
        return {
          async getFile() {
            const data = files.get(name)!;
            return {
              async arrayBuffer() {
                return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
              },
            };
          },
          async createWritable() {
            let written = new Uint8Array(0);
            return {
              async write(chunk: Uint8Array | string) {
                written =
                  typeof chunk === 'string'
                    ? new TextEncoder().encode(chunk)
                    : new Uint8Array(chunk);
              },
              async close() {
                files.set(name, written);
              },
            };
          },
        };
      },
      async removeEntry(name: string) {
        files.delete(name);
      },
    };

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => ({
          async getDirectoryHandle() {
            return dirHandle;
          },
        }),
      },
    });

    const backend = await createOpfsOrIdbDiskBackend();
    const cache = new FormatCacheStore({ disk: backend });
    await cache.put(makeEntry('bad-frame', { fmtBytes: 16 }));
    // Force read from OPFS disk by using a fresh FormatCacheStore over the same backend
    const freshCache = new FormatCacheStore({ disk: backend });
    const fmtFileName = Array.from(files.keys()).find((name) => name.endsWith('.tfmt'))!;
    files.set(fmtFileName, new Uint8Array([0x00, 0x01, 0x02, 0x03]));

    expect(await freshCache.get('bad-frame', 'rt-1')).toBeNull();
    expect(files.has(fmtFileName)).toBe(false);
    expect(await backend.listMeta()).toEqual([]);
  });

  it('falls back to IndexedDB with raw Uint8Array storage when OPFS is unavailable', async () => {
    const stores = new Map<string, Map<string, unknown>>();
    const ensureStore = (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return stores.get(name)!;
    };

    const makeRequest = <T>(run: () => T) => {
      const req: Record<string, unknown> = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        req.result = run();
        (req.onsuccess as (() => void) | null)?.();
      });
      return req;
    };

    const fakeDb = {
      objectStoreNames: { contains: (name: string) => stores.has(name) },
      createObjectStore: (name: string) => ensureStore(name),
      transaction: () => {
        const tx: Record<string, unknown> = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: (name: string) => {
            const store = ensureStore(name);
            return {
              get: (key: string) => makeRequest(() => store.get(key)),
              getAll: () => makeRequest(() => Array.from(store.values())),
              put: (value: { key: string }) => {
                store.set(value.key, value);
              },
              delete: (key: string) => {
                store.delete(key);
              },
              clear: () => {
                store.clear();
              },
            };
          },
        };
        queueMicrotask(() => {
          (tx.oncomplete as (() => void) | null)?.();
        });
        return tx;
      },
    };

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => {
          throw new Error('OPFS disabled');
        },
      },
    });
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: Record<string, unknown> = {
          result: fakeDb,
          error: null,
          onupgradeneeded: null,
          onsuccess: null,
          onerror: null,
        };
        queueMicrotask(() => {
          (req.onupgradeneeded as (() => void) | null)?.();
          (req.onsuccess as (() => void) | null)?.();
        });
        return req;
      },
    });

    const backend = await createOpfsOrIdbDiskBackend();
    const entry = makeEntry('idb-key', {
      fmtBytes: 12,
      sideEffects: { 's.aux': new Uint8Array([7, 8]) },
    });
    await backend.write(entry);

    const stored = ensureStore('entries').get('idb-key') as CachedFormatEntry;
    expect(stored.fmtData).toBeInstanceOf(Uint8Array);
    expect(stored.sideEffectFiles['s.aux']).toBeInstanceOf(Uint8Array);
    expect((await backend.listMeta()).map((m) => m.key)).toEqual(['idb-key']);
    expect((await backend.read('idb-key'))?.fmtData).toBeInstanceOf(Uint8Array);

    await backend.delete('idb-key');
    expect(await backend.read('idb-key')).toBeNull();
    expect(await backend.listMeta()).toEqual([]);
  });

  it('never inverts LRU timestamps when get(a) and put(c) occur in the same millisecond', async () => {
    const fixedNow = 1_700_000_000_000;
    const disk = createMemoryDiskBackend();
    const cache = new FormatCacheStore({ disk, maxDiskBytes: 250, now: () => fixedNow });

    await cache.put(makeEntry('a', { fmtBytes: 100, lastUsedAt: fixedNow }));
    await cache.put(makeEntry('b', { fmtBytes: 100, lastUsedAt: fixedNow }));

    // Touch 'b' then 'a' in the same ms (advances internal timestamps ahead of fixedNow)
    expect((await cache.get('b', 'rt-1'))?.status).toBe('hit-ram');
    expect((await cache.get('a', 'rt-1'))?.status).toBe('hit-ram');

    // Write 'c' in the same ms with raw Date.now()/fixedNow timestamp
    await cache.put(makeEntry('c', { fmtBytes: 100, lastUsedAt: fixedNow }));

    expect(disk.store.has('b')).toBe(false);
    expect(disk.store.has('a')).toBe(true);
    expect(disk.store.has('c')).toBe(true);
    expect((await cache.getStats()).diskBytes).toBe(200);
  });

  it('serializes OPFS listMeta() behind in-flight write() so it never sees a torn index.json', async () => {
    const files = new Map<string, Uint8Array>();
    let releaseIndexWrite!: () => void;
    const indexWriteGate = new Promise<void>((resolve) => {
      releaseIndexWrite = resolve;
    });
    let indexWriteStarted!: () => void;
    const indexWriteStartedPromise = new Promise<void>((resolve) => {
      indexWriteStarted = resolve;
    });

    const dirHandle = {
      async getFileHandle(name: string, options?: { create?: boolean }) {
        if (!files.has(name) && !options?.create) {
          throw new DOMException('Not found', 'NotFoundError');
        }
        if (!files.has(name)) {
          files.set(name, new Uint8Array(0));
        }
        return {
          async getFile() {
            const data = files.get(name)!;
            return {
              async arrayBuffer() {
                return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
              },
            };
          },
          async createWritable() {
            let written = new Uint8Array(0);
            return {
              async write(chunk: Uint8Array | string) {
                if (name === 'index.json') {
                  // Simulate truncate(0) before committing the new JSON bytes
                  files.set(name, new Uint8Array(0));
                  indexWriteStarted();
                  await indexWriteGate;
                }
                written =
                  typeof chunk === 'string'
                    ? new TextEncoder().encode(chunk)
                    : new Uint8Array(chunk);
              },
              async close() {
                files.set(name, written);
              },
            };
          },
        };
      },
      async removeEntry(name: string) {
        files.delete(name);
      },
    };

    vi.stubGlobal('navigator', {
      storage: {
        getDirectory: async () => ({
          async getDirectoryHandle() {
            return dirHandle;
          },
        }),
      },
    });

    const backend = await createOpfsOrIdbDiskBackend();
    const entry = makeEntry('concurrent-key', { fmtBytes: 16, lastUsedAt: 555 });

    const writePromise = backend.write(entry);
    await indexWriteStartedPromise;

    // Issue listMeta() while index.json is truncated mid-write
    const metaPromise = backend.listMeta();
    await Promise.resolve();
    releaseIndexWrite();

    const [, metas] = await Promise.all([writePromise, metaPromise]);
    expect(metas).toEqual([
      {
        key: 'concurrent-key',
        runtimeKey: 'rt-1',
        byteSize: 16,
        lastUsedAt: 555,
      },
    ]);
  });
});
