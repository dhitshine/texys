import { describe, expect, it } from 'vitest';
import type { GitHubRepositoryBinding } from '../src/services/github-types';
import {
  deriveProjectSyncStatus,
  deriveSyncAccount,
  filterAndSortDashboardProjects,
  isConflictFilePath,
  summarizeDashboardSync,
} from '../src/services/project-sync-status';
import type { ProjectSyncState, WebDavConfig } from '../src/services/sync-types';
import type { ProjectData } from '../src/store/project-db';

const SYNC_CONFIG: WebDavConfig = {
  url: 'https://cloud.example/remote.php/dav/files/alice',
  username: 'alice',
  password: 'app-password',
  autoSync: true,
};

function makeProject(
  id: string,
  name: string,
  files: Record<string, string>,
  overrides: Partial<ProjectData['meta']> = {},
): ProjectData {
  const entries: ProjectData['files'] = {};
  for (const [path, hash] of Object.entries(files)) {
    entries[path] = { content: `content:${hash}`, hash, isBinary: false };
  }
  return {
    meta: {
      id,
      name,
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 1000,
      updatedAt: 2000,
      ...overrides,
    },
    files: entries,
  };
}

describe('project-sync-status', () => {
  it('derives sync account identity from WebDAV config', () => {
    expect(deriveSyncAccount(null)).toBeNull();
    expect(deriveSyncAccount(SYNC_CONFIG)).toEqual({
      username: 'alice',
      host: 'cloud.example',
      url: 'https://cloud.example/remote.php/dav/files/alice',
      autoSync: true,
    });
  });

  it('detects conflict copy filenames accurately', () => {
    expect(isConflictFilePath('main.conflict-20261228140000.tex')).toBe(true);
    expect(isConflictFilePath('chapters/intro.conflict-20261228140000-2.tex')).toBe(true);
    expect(isConflictFilePath('Makefile.conflict-20261228140000')).toBe(true);
    expect(isConflictFilePath('main.tex')).toBe(false);
    expect(isConflictFilePath('conflict-notes.tex')).toBe(false);
  });

  it('derives all five per-project sync states with correct priority', () => {
    const project = makeProject('p1', 'Paper', { 'main.tex': 'h1', 'refs.bib': 'h2' });
    const matchingRecord: ProjectSyncState = {
      projectId: 'p1',
      syncedHashes: { 'main.tex': 'h1', 'refs.bib': 'h2' },
      lastSyncedAt: 5000,
    };

    // Local-only when sync config absent
    expect(deriveProjectSyncStatus({ project, syncConfig: null, syncRecord: null }).syncState).toBe(
      'local-only',
    );

    // Unsynced when connected but never synced
    expect(
      deriveProjectSyncStatus({ project, syncConfig: SYNC_CONFIG, syncRecord: null }).syncState,
    ).toBe('unsynced');

    // Synced when hashes match exactly
    const synced = deriveProjectSyncStatus({
      project,
      syncConfig: SYNC_CONFIG,
      syncRecord: matchingRecord,
    });
    expect(synced.syncState).toBe('synced');
    expect(synced.lastSyncedAt).toBe(5000);
    expect(synced.fileCount).toBe(2);

    // Unsynced when a file hash changed or file added
    const edited = makeProject('p1', 'Paper', { 'main.tex': 'h1-edited', 'refs.bib': 'h2' });
    expect(
      deriveProjectSyncStatus({
        project: edited,
        syncConfig: SYNC_CONFIG,
        syncRecord: matchingRecord,
      }).syncState,
    ).toBe('unsynced');

    // Conflict takes precedence over synced/unsynced/local-only
    const conflicted = makeProject('p1', 'Paper', {
      'main.tex': 'h1',
      'main.conflict-20261228140000.tex': 'h-local',
    });
    const conflictStatus = deriveProjectSyncStatus({
      project: conflicted,
      syncConfig: SYNC_CONFIG,
      syncRecord: {
        projectId: 'p1',
        syncedHashes: { 'main.tex': 'h1', 'main.conflict-20261228140000.tex': 'h-local' },
        lastSyncedAt: 6000,
      },
    });
    expect(conflictStatus.syncState).toBe('conflict');
    expect(conflictStatus.conflictFiles).toEqual(['main.conflict-20261228140000.tex']);

    // Error takes highest precedence
    const errored = deriveProjectSyncStatus({
      project: conflicted,
      syncConfig: SYNC_CONFIG,
      syncRecord: matchingRecord,
      syncError: 'HTTP 401 Unauthorized',
    });
    expect(errored.syncState).toBe('error');
    expect(errored.syncError).toBe('HTTP 401 Unauthorized');

    // Metadata-only edits (rename or engine change) mark project unsynced
    const recordWithMeta: ProjectSyncState = {
      ...matchingRecord,
      syncedMeta: {
        name: 'Paper',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
      },
    };
    const renamed = makeProject('p1', 'Renamed Paper', { 'main.tex': 'h1', 'refs.bib': 'h2' });
    expect(
      deriveProjectSyncStatus({
        project: renamed,
        syncConfig: SYNC_CONFIG,
        syncRecord: recordWithMeta,
      }).syncState,
    ).toBe('unsynced');

    const engineChanged = makeProject(
      'p1',
      'Paper',
      { 'main.tex': 'h1', 'refs.bib': 'h2' },
      { engine: 'xelatex' },
    );
    expect(
      deriveProjectSyncStatus({
        project: engineChanged,
        syncConfig: SYNC_CONFIG,
        syncRecord: recordWithMeta,
      }).syncState,
    ).toBe('unsynced');

    // Legacy syncRecord without syncedMeta falls back to updatedAt > lastSyncedAt
    const touchedLater = makeProject(
      'p1',
      'Paper',
      { 'main.tex': 'h1', 'refs.bib': 'h2' },
      { updatedAt: 6000 },
    );
    expect(
      deriveProjectSyncStatus({
        project: touchedLater,
        syncConfig: SYNC_CONFIG,
        syncRecord: matchingRecord,
      }).syncState,
    ).toBe('unsynced');
  });

  it('summarizes, filters, and sorts dashboard project items', () => {
    const items = [
      deriveProjectSyncStatus({
        project: makeProject(
          'p1',
          'Beta Thesis',
          { 'main.tex': 'h1' },
          { updatedAt: 1000, engine: 'xelatex' },
        ),
        syncConfig: SYNC_CONFIG,
        syncRecord: { projectId: 'p1', syncedHashes: { 'main.tex': 'h1' }, lastSyncedAt: 9000 },
      }),
      deriveProjectSyncStatus({
        project: makeProject(
          'p2',
          'Alpha Paper',
          { 'main.tex': 'h2' },
          { updatedAt: 3000, engine: 'pdflatex' },
        ),
        syncConfig: SYNC_CONFIG,
        syncRecord: null,
      }),
      deriveProjectSyncStatus({
        project: makeProject(
          'p3',
          'Gamma Notes',
          { 'main.tex': 'h3', 'main.conflict-20261228140000.tex': 'h3b' },
          { updatedAt: 2000, engine: 'pdflatex' },
        ),
        syncConfig: SYNC_CONFIG,
        syncRecord: { projectId: 'p3', syncedHashes: { 'main.tex': 'h3' }, lastSyncedAt: 4000 },
      }),
    ];

    expect(summarizeDashboardSync(items)).toEqual({
      total: 3,
      synced: 1,
      unsynced: 1,
      conflicts: 1,
      errors: 0,
      localOnly: 0,
      githubBound: 0,
    });

    expect(
      filterAndSortDashboardProjects(items, { query: '', filter: 'all', sort: 'updated-desc' }).map(
        (i) => i.meta.id,
      ),
    ).toEqual(['p2', 'p3', 'p1']);

    expect(
      filterAndSortDashboardProjects(items, { query: '', filter: 'all', sort: 'name-asc' }).map(
        (i) => i.meta.id,
      ),
    ).toEqual(['p2', 'p1', 'p3']);

    expect(
      filterAndSortDashboardProjects(items, { query: '', filter: 'all', sort: 'synced-desc' }).map(
        (i) => i.meta.id,
      ),
    ).toEqual(['p1', 'p3', 'p2']);

    expect(
      filterAndSortDashboardProjects(items, {
        query: 'gamma',
        filter: 'conflict',
        sort: 'updated-desc',
      }).map((i) => i.meta.id),
    ).toEqual(['p3']);

    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'xelatex',
        sort: 'updated-desc',
      }).map((i) => i.meta.id),
    ).toEqual(['p1']);
  });

  it('derives GitHub provider status, dirty count, remote-ahead, read-only, and ignores WebDAV config', () => {
    const baseBinding: GitHubRepositoryBinding = {
      projectId: 'p-gh',
      owner: 'octo-lab',
      repo: 'thesis-src',
      branch: 'feat/intro',
      basePath: 'papers/icml',
      lastCommitSha: 'sha-1',
      syncedHashes: { 'main.tex': 'h1', 'refs.bib': 'h2' },
      lastSyncedAt: 7000,
      lastCheckedRemoteSha: 'sha-1',
    };

    // Clean bound project with connection (even when WebDAV is configured and has a WebDAV error)
    const clean = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', { 'main.tex': 'h1', 'refs.bib': 'h2' }),
      syncConfig: SYNC_CONFIG,
      syncRecord: null,
      syncError: 'WebDAV HTTP 500',
      githubBinding: baseBinding,
      hasGitHubConnection: true,
    });
    expect(clean.syncProvider).toBe('github');
    expect(clean.syncState).toBe('synced');
    expect(clean.githubBinding).toEqual(baseBinding);
    expect(clean.githubDirtyCount).toBe(0);
    expect(clean.githubRemoteAhead).toBe(false);
    expect(clean.githubReadOnly).toBe(false);
    expect(clean.lastSyncedAt).toBe(7000);
    expect(clean.syncError).toBeNull();

    // Dirty bound project counts added + modified + deleted, ignoring build artifacts
    const dirty = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', {
        'main.tex': 'h1-edited',
        'intro.tex': 'h3-new',
        'main.aux': 'h-ignored',
      }),
      syncConfig: SYNC_CONFIG,
      syncRecord: null,
      githubBinding: baseBinding,
      hasGitHubConnection: true,
    });
    expect(dirty.syncProvider).toBe('github');
    expect(dirty.syncState).toBe('unsynced');
    expect(dirty.githubDirtyCount).toBe(3);

    // Conflict Copy sets syncState to conflict
    const conflict = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', {
        'main.tex': 'h1',
        'refs.bib': 'h2',
        'main.conflict-20261229120000.tex': 'h-conflict',
      }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: baseBinding,
      hasGitHubConnection: true,
    });
    expect(conflict.syncProvider).toBe('github');
    expect(conflict.syncState).toBe('conflict');
    expect(conflict.conflictFiles).toEqual(['main.conflict-20261229120000.tex']);
    expect(conflict.githubDirtyCount).toBe(0);

    // githubError takes precedence over conflict and dirty
    const errored = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', {
        'main.tex': 'h1-edited',
        'main.conflict-20261229120000.tex': 'h-conflict',
      }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: baseBinding,
      hasGitHubConnection: true,
      githubError: 'GitHub rate limit exceeded',
    });
    expect(errored.syncState).toBe('error');
    expect(errored.syncError).toBe('GitHub rate limit exceeded');

    // Remote ahead and read-only without GitHub Connection (even when WebDAV is configured)
    const remoteAheadReadOnly = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', { 'main.tex': 'h1', 'refs.bib': 'h2' }),
      syncConfig: SYNC_CONFIG,
      syncRecord: null,
      githubBinding: { ...baseBinding, lastCheckedRemoteSha: 'sha-2' },
      hasGitHubConnection: false,
    });
    expect(remoteAheadReadOnly.syncProvider).toBe('github');
    expect(remoteAheadReadOnly.githubRemoteAhead).toBe(true);
    expect(remoteAheadReadOnly.githubReadOnly).toBe(true);

    // Missing or null lastCheckedRemoteSha is not remote-ahead
    const unchecked = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', { 'main.tex': 'h1', 'refs.bib': 'h2' }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: { ...baseBinding, lastCheckedRemoteSha: undefined },
    });
    expect(unchecked.githubRemoteAhead).toBe(false);
    expect(unchecked.githubReadOnly).toBe(true);

    const nullChecked = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Thesis', { 'main.tex': 'h1', 'refs.bib': 'h2' }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: { ...baseBinding, lastCheckedRemoteSha: null },
      hasGitHubConnection: true,
    });
    expect(nullChecked.githubRemoteAhead).toBe(false);

    // Unbound projects report webdav or local providers
    const localOnly = deriveProjectSyncStatus({
      project: makeProject('p-local', 'Local', { 'main.tex': 'h1' }),
      syncConfig: null,
      syncRecord: null,
    });
    expect(localOnly.syncProvider).toBe('local');
    expect(localOnly.githubBinding).toBeNull();
    expect(localOnly.githubDirtyCount).toBe(0);
    expect(localOnly.githubRemoteAhead).toBe(false);
    expect(localOnly.githubReadOnly).toBe(false);

    const webdavItem = deriveProjectSyncStatus({
      project: makeProject('p-dav', 'WebDAV', { 'main.tex': 'h1' }),
      syncConfig: SYNC_CONFIG,
      syncRecord: null,
    });
    expect(webdavItem.syncProvider).toBe('webdav');
    expect(webdavItem.githubBinding).toBeNull();
  });

  it('matches owner/repo, branch, and basePath in dashboard search', () => {
    const boundItem = deriveProjectSyncStatus({
      project: makeProject('p-gh', 'Quantum Paper', { 'main.tex': 'h1' }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: {
        projectId: 'p-gh',
        owner: 'octo-lab',
        repo: 'thesis-src',
        branch: 'feat/intro',
        basePath: 'papers/icml',
        lastCommitSha: 'sha-1',
        syncedHashes: { 'main.tex': 'h1' },
        lastSyncedAt: 7000,
      },
      hasGitHubConnection: true,
    });
    const localItem = deriveProjectSyncStatus({
      project: makeProject('p-local', 'Other Notes', { 'main.tex': 'h2' }),
      syncConfig: null,
      syncRecord: null,
    });
    const items = [boundItem, localItem];

    expect(
      filterAndSortDashboardProjects(items, {
        query: 'OCTO-LAB/THESIS-SRC',
        filter: 'all',
        sort: 'updated-desc',
      }).map((i) => i.meta.id),
    ).toEqual(['p-gh']);

    expect(
      filterAndSortDashboardProjects(items, {
        query: 'feat/intro',
        filter: 'all',
        sort: 'updated-desc',
      }).map((i) => i.meta.id),
    ).toEqual(['p-gh']);

    expect(
      filterAndSortDashboardProjects(items, {
        query: 'papers/icml',
        filter: 'all',
        sort: 'updated-desc',
      }).map((i) => i.meta.id),
    ).toEqual(['p-gh']);
  });

  it('counts githubBound projects and filters by the additive github bucket without altering existing filters', () => {
    const githubSynced = deriveProjectSyncStatus({
      project: makeProject('gh-synced', 'GH Synced', { 'main.tex': 'h1' }, { engine: 'xelatex' }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: {
        projectId: 'gh-synced',
        owner: 'octo-lab',
        repo: 'paper-a',
        branch: 'main',
        basePath: '',
        lastCommitSha: 'sha-1',
        syncedHashes: { 'main.tex': 'h1' },
        lastSyncedAt: 5000,
      },
      hasGitHubConnection: true,
    });
    const githubError = deriveProjectSyncStatus({
      project: makeProject('gh-err', 'GH Error', { 'main.tex': 'h2' }),
      syncConfig: null,
      syncRecord: null,
      githubBinding: {
        projectId: 'gh-err',
        owner: 'octo-lab',
        repo: 'paper-b',
        branch: 'main',
        basePath: '',
        lastCommitSha: 'sha-1',
        syncedHashes: { 'main.tex': 'h2' },
        lastSyncedAt: 4000,
      },
      hasGitHubConnection: true,
      githubError: 'HTTP 403',
    });
    const webdavSynced = deriveProjectSyncStatus({
      project: makeProject('dav-synced', 'DAV Synced', { 'main.tex': 'h3' }),
      syncConfig: SYNC_CONFIG,
      syncRecord: {
        projectId: 'dav-synced',
        syncedHashes: { 'main.tex': 'h3' },
        lastSyncedAt: 3000,
      },
    });
    const webdavUnsynced = deriveProjectSyncStatus({
      project: makeProject('dav-unsynced', 'DAV Unsynced', { 'main.tex': 'h4' }),
      syncConfig: SYNC_CONFIG,
      syncRecord: null,
    });
    const webdavConflict = deriveProjectSyncStatus({
      project: makeProject('dav-conflict', 'DAV Conflict', {
        'main.tex': 'h5',
        'main.conflict-20261229120000.tex': 'h5b',
      }),
      syncConfig: SYNC_CONFIG,
      syncRecord: null,
    });
    const localOnly = deriveProjectSyncStatus({
      project: makeProject('local', 'Local Paper', { 'main.tex': 'h6' }),
      syncConfig: null,
      syncRecord: null,
    });

    const items = [
      githubSynced,
      githubError,
      webdavSynced,
      webdavUnsynced,
      webdavConflict,
      localOnly,
    ];

    expect(summarizeDashboardSync(items)).toEqual({
      total: 6,
      synced: 2,
      unsynced: 1,
      conflicts: 1,
      errors: 1,
      localOnly: 1,
      githubBound: 2,
    });

    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'github',
        sort: 'updated-desc',
      }).map((i) => i.meta.id),
    ).toEqual(['gh-err', 'gh-synced']);
    expect(
      filterAndSortDashboardProjects(items, { query: '', filter: 'all', sort: 'name-asc' }).map(
        (i) => i.meta.id,
      ),
    ).toHaveLength(6);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'synced',
        sort: 'name-asc',
      }).map((i) => i.meta.id),
    ).toEqual(['dav-synced', 'gh-synced']);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'unsynced',
        sort: 'name-asc',
      }).map((i) => i.meta.id),
    ).toEqual(['dav-unsynced']);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'conflict',
        sort: 'name-asc',
      }).map((i) => i.meta.id),
    ).toEqual(['dav-conflict']);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'local-only',
        sort: 'name-asc',
      }).map((i) => i.meta.id),
    ).toEqual(['local']);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'error',
        sort: 'name-asc',
      }).map((i) => i.meta.id),
    ).toEqual(['gh-err']);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'xelatex',
        sort: 'name-asc',
      }).map((i) => i.meta.id),
    ).toEqual(['gh-synced']);
    expect(
      filterAndSortDashboardProjects(items, {
        query: '',
        filter: 'pdflatex',
        sort: 'name-asc',
      }),
    ).toHaveLength(5);
  });
});
