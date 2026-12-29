import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import {
  createGitHubBindingStore,
  GITHUB_BINDINGS_DB_NAME,
} from '../src/services/github-binding-store';
import type { GitHubRepositoryBinding } from '../src/services/github-types';

let dbSeq = 0;
const nextDbName = () => `texys-github-bindings-test-${Date.now()}-${++dbSeq}`;

function makeBinding(overrides: Partial<GitHubRepositoryBinding> = {}): GitHubRepositoryBinding {
  return {
    projectId: 'p1',
    owner: 'octocat',
    repo: 'thesis',
    branch: 'main',
    basePath: '',
    lastCommitSha: 'abc123',
    syncedHashes: { 'main.tex': 'h1' },
    lastSyncedAt: 1000,
    ...overrides,
  };
}

describe('github-binding-store', () => {
  it('uses texys-github-bindings-v1 as the default database name', () => {
    expect(GITHUB_BINDINGS_DB_NAME).toBe('texys-github-bindings-v1');
  });

  it('round-trips, lists, lists bound IDs, deletes, clears, and defensively clones records', async () => {
    const store = createGitHubBindingStore(nextDbName());
    const inputA = makeBinding({
      projectId: 'p1',
      syncedHashes: { 'main.tex': 'h1' },
      lastRefEtag: '"etag-1"',
      lastCheckedRemoteSha: 'abc123',
    });
    const inputB = makeBinding({
      projectId: 'p2',
      repo: 'slides',
      basePath: 'deck',
      lastCommitSha: null,
      syncedHashes: {},
      lastSyncedAt: null,
    });

    expect(await store.get('p1')).toBeNull();
    expect(await store.listBoundProjectIds()).toEqual(new Set());

    await store.put(inputA);
    await store.put(inputB);

    // Mutating caller-owned input after put must not affect stored state
    inputA.syncedHashes['main.tex'] = 'mutated-after-put';

    const fetchedA = await store.get('p1');
    expect(fetchedA).toEqual({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'abc123',
      syncedHashes: { 'main.tex': 'h1' },
      lastSyncedAt: 1000,
      lastRefEtag: '"etag-1"',
      lastCheckedRemoteSha: 'abc123',
    });

    // Mutating returned record from get must not affect stored state
    if (fetchedA) {
      fetchedA.syncedHashes['main.tex'] = 'mutated-after-get';
    }
    expect((await store.get('p1'))?.syncedHashes).toEqual({ 'main.tex': 'h1' });

    // Mutating returned record from list must not affect stored state
    const listed = await store.list();
    expect(listed.map((b) => b.projectId)).toEqual(['p1', 'p2']);
    listed[0].syncedHashes['main.tex'] = 'mutated-after-list';
    expect((await store.get('p1'))?.syncedHashes).toEqual({ 'main.tex': 'h1' });

    expect(await store.listBoundProjectIds()).toEqual(new Set(['p1', 'p2']));

    await store.delete('p1');
    expect(await store.get('p1')).toBeNull();
    expect(await store.listBoundProjectIds()).toEqual(new Set(['p2']));

    await store.clear();
    expect(await store.list()).toEqual([]);
    expect(await store.listBoundProjectIds()).toEqual(new Set());
  });

  it('detects exact duplicates, overlapping Base Paths, and allows excluded/disjoint/different-branch targets', async () => {
    const store = createGitHubBindingStore(nextDbName());
    await store.put(
      makeBinding({
        projectId: 'p-root',
        owner: 'OctoCat',
        repo: 'Papers',
        branch: 'main',
        basePath: '',
      }),
    );
    await store.put(
      makeBinding({
        projectId: 'p-cv',
        owner: 'octocat',
        repo: 'portfolio',
        branch: 'main',
        basePath: 'cv',
      }),
    );

    // Case-insensitive exact duplicate on owner/repo
    const exact = await store.findConflict({
      owner: 'octocat',
      repo: 'papers',
      branch: 'main',
      basePath: '/',
    });
    expect(exact?.kind).toBe('exact');
    expect(exact?.existing.projectId).toBe('p-root');

    // Returned existing record is defensively cloned
    if (exact) {
      exact.existing.syncedHashes['main.tex'] = 'tampered';
    }
    expect((await store.get('p-root'))?.syncedHashes).toEqual({ 'main.tex': 'h1' });

    // Root vs subfolder overlap on same branch
    const overlap = await store.findConflict({
      owner: 'OCTOCAT',
      repo: 'PAPERS',
      branch: 'main',
      basePath: 'paper',
    });
    expect(overlap?.kind).toBe('overlap');
    expect(overlap?.existing.projectId).toBe('p-root');

    // Excluded projectId ignores self when updating
    expect(
      await store.findConflict(
        {
          owner: 'octocat',
          repo: 'papers',
          branch: 'main',
          basePath: '',
        },
        'p-root',
      ),
    ).toBeNull();

    // Disjoint sibling Base Paths do not conflict
    expect(
      await store.findConflict({
        owner: 'octocat',
        repo: 'portfolio',
        branch: 'main',
        basePath: 'cover-letter',
      }),
    ).toBeNull();

    // Different branch does not conflict
    expect(
      await store.findConflict({
        owner: 'octocat',
        repo: 'papers',
        branch: 'draft',
        basePath: '',
      }),
    ).toBeNull();
  });

  it('normalizes basePath on put and throws on invalid basePath', async () => {
    const store = createGitHubBindingStore(nextDbName());

    await store.put(
      makeBinding({
        projectId: 'p-norm',
        basePath: ' /docs\\paper/ ',
      }),
    );
    expect((await store.get('p-norm'))?.basePath).toBe('docs/paper');

    await expect(
      store.put(makeBinding({ projectId: 'p-bad-dotdot', basePath: '../secret' })),
    ).rejects.toThrow();

    await expect(
      store.put(makeBinding({ projectId: 'p-bad-dot', basePath: './paper' })),
    ).rejects.toThrow();

    await expect(
      store.put(makeBinding({ projectId: 'p-bad-drive', basePath: 'C:/paper' })),
    ).rejects.toThrow();

    await expect(
      store.put(makeBinding({ projectId: 'p-bad-nul', basePath: 'paper\0file' })),
    ).rejects.toThrow();
  });
});
