import { describe, expect, it } from 'vitest';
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
});
