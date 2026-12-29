import { type FormatCacheStatus, sha256Hex } from '@texys/compiler-core';

export const DEFAULT_MAX_RAM_ENTRIES = 2;
export const DEFAULT_MAX_DISK_BYTES = 250 * 1024 * 1024;
export const DEFAULT_MAX_NEGATIVE_KEYS = 64;

const OPFS_DIR_NAME = 'texys-fmt-cache-v1';
const OPFS_INDEX_FILE = 'index.json';
const IDB_NAME = 'texys-fmt-cache-v1';
const IDB_VERSION = 1;
const IDB_ENTRIES_STORE = 'entries';
const IDB_META_STORE = 'meta';
const FRAME_MAGIC = new Uint8Array([0x54, 0x46, 0x4d, 0x54]); // "TFMT"

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface CachedFormatEntry {
  key: string;
  runtimeKey: string;
  splitLine: number;
  fmtData: Uint8Array;
  sideEffectFiles: Record<string, Uint8Array>;
  byteSize: number;
  lastUsedAt: number;
}

export interface FormatDiskMeta {
  key: string;
  runtimeKey: string;
  byteSize: number;
  lastUsedAt: number;
}

export interface FormatDiskBackend {
  read(key: string): Promise<CachedFormatEntry | null>;
  write(entry: CachedFormatEntry): Promise<void>;
  delete(key: string): Promise<void>;
  listMeta(): Promise<FormatDiskMeta[]>;
  clear(): Promise<void>;
}

export interface FormatCacheHit {
  entry: CachedFormatEntry;
  status: Extract<FormatCacheStatus, 'hit-ram' | 'hit-disk'>;
}

export interface FormatCacheStats {
  ramEntries: number;
  ramBytes: number;
  diskEntries: number;
  diskBytes: number;
  negativeKeys: number;
}

export interface FormatCacheStoreOptions {
  disk?: FormatDiskBackend;
  maxRamEntries?: number;
  maxDiskBytes?: number;
  maxNegativeKeys?: number;
  now?: () => number;
}

function computeEntryByteSize(
  fmtData: Uint8Array,
  sideEffectFiles: Record<string, Uint8Array>,
): number {
  let total = fmtData.byteLength;
  for (const data of Object.values(sideEffectFiles)) {
    total += data.byteLength;
  }
  return total;
}

function isValidCachedEntry(entry: unknown, expectedKey: string): entry is CachedFormatEntry {
  if (!entry || typeof entry !== 'object') return false;
  const candidate = entry as Partial<CachedFormatEntry>;
  if (candidate.key !== expectedKey) return false;
  if (typeof candidate.runtimeKey !== 'string' || candidate.runtimeKey.length === 0) return false;
  if (typeof candidate.splitLine !== 'number' || !Number.isFinite(candidate.splitLine))
    return false;
  if (!(candidate.fmtData instanceof Uint8Array) || candidate.fmtData.byteLength === 0) {
    return false;
  }
  if (!candidate.sideEffectFiles || typeof candidate.sideEffectFiles !== 'object') return false;
  for (const value of Object.values(candidate.sideEffectFiles)) {
    if (!(value instanceof Uint8Array)) return false;
  }
  return true;
}

export class FormatCacheStore {
  private readonly disk?: FormatDiskBackend;
  private readonly maxRamEntries: number;
  private readonly maxDiskBytes: number;
  private readonly maxNegativeKeys: number;
  private readonly now: () => number;
  private readonly l1 = new Map<string, CachedFormatEntry>();
  private readonly negativeKeys = new Map<string, true>();
  private readonly accessTimes = new Map<string, number>();
  private lastTimestamp = 0;

  constructor(options: FormatCacheStoreOptions = {}) {
    this.disk = options.disk;
    this.maxRamEntries = options.maxRamEntries ?? DEFAULT_MAX_RAM_ENTRIES;
    this.maxDiskBytes = options.maxDiskBytes ?? DEFAULT_MAX_DISK_BYTES;
    this.maxNegativeKeys = options.maxNegativeKeys ?? DEFAULT_MAX_NEGATIVE_KEYS;
    this.now = options.now ?? (() => Date.now());
  }

  private nextTimestamp(): number {
    const current = this.now();
    this.lastTimestamp = Math.max(this.lastTimestamp + 1, current);
    return this.lastTimestamp;
  }

  private setL1(entry: CachedFormatEntry): void {
    if (this.maxRamEntries <= 0) return;
    if (this.l1.has(entry.key)) {
      this.l1.delete(entry.key);
    }
    this.l1.set(entry.key, entry);
    while (this.l1.size > this.maxRamEntries) {
      const oldestKey = this.l1.keys().next().value;
      if (oldestKey === undefined) break;
      this.l1.delete(oldestKey);
    }
  }

  private async evictDiskIfNeeded(protectedKey?: string): Promise<void> {
    if (!this.disk) return;
    const metas = await this.disk.listMeta();
    let totalBytes = 0;
    for (const meta of metas) {
      totalBytes += meta.byteSize;
    }
    if (totalBytes <= this.maxDiskBytes) return;

    const ordered = metas
      .map((meta, index) => ({
        meta,
        index,
        effectiveLastUsedAt: Math.max(meta.lastUsedAt, this.accessTimes.get(meta.key) ?? 0),
      }))
      .sort((a, b) => a.effectiveLastUsedAt - b.effectiveLastUsedAt || a.index - b.index);

    for (const item of ordered) {
      if (totalBytes <= this.maxDiskBytes) break;
      if (protectedKey !== undefined && item.meta.key === protectedKey) continue;
      await this.disk.delete(item.meta.key);
      this.accessTimes.delete(item.meta.key);
      totalBytes -= item.meta.byteSize;
    }
  }

  async get(key: string, runtimeKey: string): Promise<FormatCacheHit | null> {
    if (this.isNegative(key)) return null;

    const ramEntry = this.l1.get(key);
    if (ramEntry) {
      if (!isValidCachedEntry(ramEntry, key) || ramEntry.runtimeKey !== runtimeKey) {
        await this.invalidate(key);
        return null;
      }
      const touched: CachedFormatEntry = {
        ...ramEntry,
        lastUsedAt: this.nextTimestamp(),
      };
      this.setL1(touched);
      this.accessTimes.set(key, touched.lastUsedAt);
      return { entry: touched, status: 'hit-ram' };
    }

    if (!this.disk) return null;
    const diskEntry = await this.disk.read(key);
    if (!diskEntry) return null;

    if (!isValidCachedEntry(diskEntry, key) || diskEntry.runtimeKey !== runtimeKey) {
      await this.invalidate(key);
      return null;
    }

    const promoted: CachedFormatEntry = {
      ...diskEntry,
      byteSize: computeEntryByteSize(diskEntry.fmtData, diskEntry.sideEffectFiles),
      lastUsedAt: this.nextTimestamp(),
    };
    this.setL1(promoted);
    this.accessTimes.set(key, promoted.lastUsedAt);
    return { entry: promoted, status: 'hit-disk' };
  }

  async put(entry: CachedFormatEntry): Promise<void> {
    const { key } = entry;
    if (this.isNegative(key)) return;
    if (!isValidCachedEntry(entry, key)) {
      await this.invalidate(key);
      return;
    }

    const byteSize = computeEntryByteSize(entry.fmtData, entry.sideEffectFiles);
    const nextTs = this.nextTimestamp();
    const hasExplicitTimestamp = Number.isFinite(entry.lastUsedAt) && entry.lastUsedAt > 0;
    const lastUsedAt = hasExplicitTimestamp ? Math.max(entry.lastUsedAt, nextTs) : nextTs;
    this.lastTimestamp = Math.max(this.lastTimestamp, lastUsedAt);

    const normalized: CachedFormatEntry = {
      ...entry,
      byteSize,
      lastUsedAt,
    };

    this.setL1(normalized);
    this.accessTimes.set(normalized.key, normalized.lastUsedAt);

    if (!this.disk) return;
    if (normalized.byteSize <= this.maxDiskBytes) {
      await this.disk.write(normalized);
      await this.evictDiskIfNeeded(normalized.key);
    } else {
      await this.disk.delete(normalized.key);
    }
  }

  async invalidate(key: string): Promise<void> {
    this.l1.delete(key);
    this.accessTimes.delete(key);
    if (this.disk) {
      await this.disk.delete(key);
    }
  }

  async markNegative(key: string): Promise<void> {
    if (this.maxNegativeKeys > 0) {
      if (this.negativeKeys.has(key)) {
        this.negativeKeys.delete(key);
      }
      this.negativeKeys.set(key, true);
      while (this.negativeKeys.size > this.maxNegativeKeys) {
        const oldestKey = this.negativeKeys.keys().next().value;
        if (oldestKey === undefined) break;
        this.negativeKeys.delete(oldestKey);
      }
    }
    await this.invalidate(key);
  }

  isNegative(key: string): boolean {
    if (!this.negativeKeys.has(key)) return false;
    this.negativeKeys.delete(key);
    this.negativeKeys.set(key, true);
    return true;
  }

  async clear(): Promise<void> {
    this.l1.clear();
    this.negativeKeys.clear();
    this.accessTimes.clear();
    if (this.disk) {
      await this.disk.clear();
    }
  }

  async getStats(): Promise<FormatCacheStats> {
    let ramBytes = 0;
    for (const entry of this.l1.values()) {
      ramBytes += entry.byteSize;
    }

    let diskEntries = 0;
    let diskBytes = 0;
    if (this.disk) {
      const metas = await this.disk.listMeta();
      diskEntries = metas.length;
      for (const meta of metas) {
        diskBytes += meta.byteSize;
      }
    }

    return {
      ramEntries: this.l1.size,
      ramBytes,
      diskEntries,
      diskBytes,
      negativeKeys: this.negativeKeys.size,
    };
  }
}

interface OpfsFrameHeader {
  key: string;
  runtimeKey: string;
  splitLine: number;
  lastUsedAt: number;
  fmtLength: number;
  sideEffects: Array<{ path: string; length: number }>;
}

interface OpfsIndexEntry extends FormatDiskMeta {
  fileName: string;
}

interface OpfsSyncAccessHandleLike {
  truncate(newSize: number): void;
  write(buffer: Uint8Array, options?: { at?: number }): number;
  flush(): void;
  close(): void;
}

interface OpfsWritableLike {
  write(data: Uint8Array | string): Promise<void>;
  close(): Promise<void>;
}

interface OpfsFileHandleLike {
  getFile(): Promise<{ arrayBuffer(): Promise<ArrayBuffer> }>;
  createSyncAccessHandle?: () => Promise<OpfsSyncAccessHandleLike>;
  createWritable?: () => Promise<OpfsWritableLike>;
}

interface OpfsDirectoryHandleLike {
  getDirectoryHandle(
    name: string,
    options?: { create?: boolean },
  ): Promise<OpfsDirectoryHandleLike>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandleLike>;
  removeEntry(name: string): Promise<void>;
}

function encodeFormatFrame(entry: CachedFormatEntry): Uint8Array {
  const sideEntries = Object.entries(entry.sideEffectFiles);
  const header: OpfsFrameHeader = {
    key: entry.key,
    runtimeKey: entry.runtimeKey,
    splitLine: entry.splitLine,
    lastUsedAt: entry.lastUsedAt,
    fmtLength: entry.fmtData.byteLength,
    sideEffects: sideEntries.map(([path, data]) => ({ path, length: data.byteLength })),
  };
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const payloadBytes = computeEntryByteSize(entry.fmtData, entry.sideEffectFiles);
  const frame = new Uint8Array(8 + headerBytes.byteLength + payloadBytes);
  frame.set(FRAME_MAGIC, 0);
  new DataView(frame.buffer).setUint32(4, headerBytes.byteLength, true);
  frame.set(headerBytes, 8);

  let offset = 8 + headerBytes.byteLength;
  frame.set(entry.fmtData, offset);
  offset += entry.fmtData.byteLength;
  for (const [, data] of sideEntries) {
    frame.set(data, offset);
    offset += data.byteLength;
  }
  return frame;
}

function decodeFormatFrame(frame: Uint8Array): CachedFormatEntry | null {
  if (frame.byteLength < 8) return null;
  for (let i = 0; i < FRAME_MAGIC.byteLength; i += 1) {
    if (frame[i] !== FRAME_MAGIC[i]) return null;
  }

  const headerLength = new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(
    4,
    true,
  );
  const headerEnd = 8 + headerLength;
  if (headerEnd > frame.byteLength) return null;

  let header: OpfsFrameHeader;
  try {
    header = JSON.parse(textDecoder.decode(frame.subarray(8, headerEnd))) as OpfsFrameHeader;
  } catch {
    return null;
  }

  if (
    !header ||
    typeof header.key !== 'string' ||
    typeof header.runtimeKey !== 'string' ||
    typeof header.splitLine !== 'number' ||
    !Number.isFinite(header.splitLine) ||
    typeof header.lastUsedAt !== 'number' ||
    !Number.isFinite(header.lastUsedAt) ||
    !Number.isSafeInteger(header.fmtLength) ||
    header.fmtLength < 0 ||
    !Array.isArray(header.sideEffects)
  ) {
    return null;
  }

  let expectedPayload = header.fmtLength;
  for (const side of header.sideEffects) {
    if (
      !side ||
      typeof side.path !== 'string' ||
      !Number.isSafeInteger(side.length) ||
      side.length < 0
    ) {
      return null;
    }
    expectedPayload += side.length;
  }
  if (headerEnd + expectedPayload !== frame.byteLength) return null;

  let offset = headerEnd;
  const fmtData = frame.slice(offset, offset + header.fmtLength);
  offset += header.fmtLength;

  const sideEffectFiles: Record<string, Uint8Array> = {};
  for (const side of header.sideEffects) {
    sideEffectFiles[side.path] = frame.slice(offset, offset + side.length);
    offset += side.length;
  }

  return {
    key: header.key,
    runtimeKey: header.runtimeKey,
    splitLine: header.splitLine,
    fmtData,
    sideEffectFiles,
    byteSize: expectedPayload,
    lastUsedAt: header.lastUsedAt,
  };
}

async function readOpfsFile(
  dir: OpfsDirectoryHandleLike,
  fileName: string,
): Promise<Uint8Array | null> {
  try {
    const handle = await dir.getFileHandle(fileName);
    const file = await handle.getFile();
    return new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
}

async function writeOpfsFile(
  dir: OpfsDirectoryHandleLike,
  fileName: string,
  data: Uint8Array,
): Promise<void> {
  const handle = await dir.getFileHandle(fileName, { create: true });
  if (typeof handle.createSyncAccessHandle === 'function') {
    const access = await handle.createSyncAccessHandle();
    try {
      access.truncate(0);
      access.write(data, { at: 0 });
      access.flush();
    } finally {
      access.close();
    }
    return;
  }
  if (typeof handle.createWritable === 'function') {
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
    return;
  }
  throw new Error('OPFS file handle does not support write access');
}

async function removeOpfsEntry(dir: OpfsDirectoryHandleLike, fileName: string): Promise<void> {
  try {
    await dir.removeEntry(fileName);
  } catch {
    // Ignore missing entries.
  }
}

function createOpfsDiskBackend(dir: OpfsDirectoryHandleLike): FormatDiskBackend {
  let opChain: Promise<unknown> = Promise.resolve();

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = opChain.then(work, work);
    opChain = next.catch(() => undefined);
    return next;
  };

  const readIndex = async (): Promise<Record<string, OpfsIndexEntry>> => {
    const raw = await readOpfsFile(dir, OPFS_INDEX_FILE);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(textDecoder.decode(raw)) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
      return parsed as Record<string, OpfsIndexEntry>;
    } catch {
      return {};
    }
  };

  const writeIndex = async (index: Record<string, OpfsIndexEntry>): Promise<void> => {
    await writeOpfsFile(dir, OPFS_INDEX_FILE, textEncoder.encode(JSON.stringify(index)));
  };

  const removeUnlocked = async (key: string, fileName: string): Promise<void> => {
    await removeOpfsEntry(dir, fileName);
    const index = await readIndex();
    if (Object.hasOwn(index, key)) {
      delete index[key];
      await writeIndex(index);
    }
  };

  return {
    read(key: string): Promise<CachedFormatEntry | null> {
      return serialize(async () => {
        const fileName = `${await sha256Hex(key)}.tfmt`;
        const raw = await readOpfsFile(dir, fileName);
        if (!raw) return null;
        const decoded = decodeFormatFrame(raw);
        if (!decoded || decoded.key !== key) {
          await removeUnlocked(key, fileName);
          return null;
        }
        return decoded;
      });
    },

    write(entry: CachedFormatEntry): Promise<void> {
      return serialize(async () => {
        const fileName = `${await sha256Hex(entry.key)}.tfmt`;
        const frame = encodeFormatFrame(entry);
        await writeOpfsFile(dir, fileName, frame);
        const index = await readIndex();
        index[entry.key] = {
          key: entry.key,
          runtimeKey: entry.runtimeKey,
          byteSize: computeEntryByteSize(entry.fmtData, entry.sideEffectFiles),
          lastUsedAt: entry.lastUsedAt,
          fileName,
        };
        await writeIndex(index);
      });
    },

    delete(key: string): Promise<void> {
      return serialize(async () => {
        const fileName = `${await sha256Hex(key)}.tfmt`;
        await removeUnlocked(key, fileName);
      });
    },

    listMeta(): Promise<FormatDiskMeta[]> {
      return serialize(async () => {
        const index = await readIndex();
        return Object.values(index).map(({ key, runtimeKey, byteSize, lastUsedAt }) => ({
          key,
          runtimeKey,
          byteSize,
          lastUsedAt,
        }));
      });
    },

    clear(): Promise<void> {
      return serialize(async () => {
        const index = await readIndex();
        for (const item of Object.values(index)) {
          await removeOpfsEntry(dir, item.fileName);
        }
        await removeOpfsEntry(dir, OPFS_INDEX_FILE);
      });
    },
  };
}

function idbRequestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTxComplete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function openFormatIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, IDB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(IDB_ENTRIES_STORE)) {
        db.createObjectStore(IDB_ENTRIES_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(IDB_META_STORE)) {
        db.createObjectStore(IDB_META_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open format cache IDB'));
  });
}

function createIdbDiskBackend(db: IDBDatabase): FormatDiskBackend {
  return {
    async read(key: string): Promise<CachedFormatEntry | null> {
      const tx = db.transaction(IDB_ENTRIES_STORE, 'readonly');
      const result = (await idbRequestToPromise(
        tx.objectStore(IDB_ENTRIES_STORE).get(key),
      )) as unknown;
      if (result === undefined || result === null) return null;
      if (!isValidCachedEntry(result, key)) {
        const cleanupTx = db.transaction([IDB_ENTRIES_STORE, IDB_META_STORE], 'readwrite');
        cleanupTx.objectStore(IDB_ENTRIES_STORE).delete(key);
        cleanupTx.objectStore(IDB_META_STORE).delete(key);
        await idbTxComplete(cleanupTx);
        return null;
      }
      return result;
    },

    async write(entry: CachedFormatEntry): Promise<void> {
      const tx = db.transaction([IDB_ENTRIES_STORE, IDB_META_STORE], 'readwrite');
      const byteSize = computeEntryByteSize(entry.fmtData, entry.sideEffectFiles);
      const normalized: CachedFormatEntry = { ...entry, byteSize };
      const meta: FormatDiskMeta = {
        key: normalized.key,
        runtimeKey: normalized.runtimeKey,
        byteSize,
        lastUsedAt: normalized.lastUsedAt,
      };
      tx.objectStore(IDB_ENTRIES_STORE).put(normalized);
      tx.objectStore(IDB_META_STORE).put(meta);
      await idbTxComplete(tx);
    },

    async delete(key: string): Promise<void> {
      const tx = db.transaction([IDB_ENTRIES_STORE, IDB_META_STORE], 'readwrite');
      tx.objectStore(IDB_ENTRIES_STORE).delete(key);
      tx.objectStore(IDB_META_STORE).delete(key);
      await idbTxComplete(tx);
    },

    async listMeta(): Promise<FormatDiskMeta[]> {
      const tx = db.transaction(IDB_META_STORE, 'readonly');
      const metas = (await idbRequestToPromise(
        tx.objectStore(IDB_META_STORE).getAll(),
      )) as FormatDiskMeta[];
      return Array.isArray(metas) ? metas : [];
    },

    async clear(): Promise<void> {
      const tx = db.transaction([IDB_ENTRIES_STORE, IDB_META_STORE], 'readwrite');
      tx.objectStore(IDB_ENTRIES_STORE).clear();
      tx.objectStore(IDB_META_STORE).clear();
      await idbTxComplete(tx);
    },
  };
}

function createNoopDiskBackend(): FormatDiskBackend {
  return {
    async read() {
      return null;
    },
    async write() {
      // Persistent storage unavailable.
    },
    async delete() {
      // Persistent storage unavailable.
    },
    async listMeta() {
      return [];
    },
    async clear() {
      // Persistent storage unavailable.
    },
  };
}

export async function createOpfsOrIdbDiskBackend(): Promise<FormatDiskBackend> {
  if (typeof navigator !== 'undefined' && typeof navigator.storage?.getDirectory === 'function') {
    try {
      const root = (await navigator.storage.getDirectory()) as unknown as OpfsDirectoryHandleLike;
      const cacheDir = await root.getDirectoryHandle(OPFS_DIR_NAME, { create: true });
      return createOpfsDiskBackend(cacheDir);
    } catch {
      // Fall back to IndexedDB if OPFS is unavailable or restricted.
    }
  }

  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openFormatIdb();
      return createIdbDiskBackend(db);
    } catch {
      // Fall back to no-op backend if IndexedDB is unavailable or blocked.
    }
  }

  return createNoopDiskBackend();
}
