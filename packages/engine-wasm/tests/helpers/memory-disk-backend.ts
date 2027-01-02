import { vi } from 'vitest';
import type { CachedFormatEntry, FormatDiskBackend } from '../../src/format-cache.js';

export function createMemoryDiskBackend(): FormatDiskBackend & {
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
