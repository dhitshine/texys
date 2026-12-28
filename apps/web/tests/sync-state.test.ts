import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createSyncStateStore } from '../src/services/sync-state';

let dbSeq = 0;
const nextDbName = () => `texys-sync-state-test-${Date.now()}-${++dbSeq}`;

describe('sync-state', () => {
  it('round-trips, overwrites, lists, deletes, and clears project sync state', async () => {
    const store = createSyncStateStore(nextDbName());
    const a = { projectId: 'p1', syncedHashes: { 'main.tex': 'h1' }, lastSyncedAt: 100 };
    const b = { projectId: 'p2', syncedHashes: {}, lastSyncedAt: 200 };

    expect(await store.get('p1')).toBeNull();
    await store.put(a);
    await store.put(b);
    expect(await store.get('p1')).toEqual(a);

    await store.put({ ...a, syncedHashes: { 'main.tex': 'h2' }, lastSyncedAt: 300 });
    expect(await store.get('p1')).toEqual({
      projectId: 'p1',
      syncedHashes: { 'main.tex': 'h2' },
      lastSyncedAt: 300,
    });
    expect((await store.list()).map((s) => s.projectId)).toEqual(['p1', 'p2']);

    await store.delete('p1');
    expect(await store.get('p1')).toBeNull();
    await store.clear();
    expect(await store.list()).toEqual([]);
  });
});
