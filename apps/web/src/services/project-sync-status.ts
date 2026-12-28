import type { ProjectData, ProjectMeta } from '../store/project-db.js';
import type { ProjectSyncState, WebDavConfig } from './sync-types.js';

export type ProjectSyncBadgeState =
  | 'local-only'
  | 'synced'
  | 'unsynced'
  | 'conflict'
  | 'error';

export interface SyncAccountIdentity {
  username: string;
  host: string;
  url: string;
  autoSync: boolean;
}

export interface ProjectDashboardItem {
  meta: ProjectMeta;
  fileCount: number;
  conflictFiles: string[];
  syncState: ProjectSyncBadgeState;
  lastSyncedAt: number | null;
  syncError: string | null;
}

export interface DashboardSyncSummaryCounts {
  total: number;
  synced: number;
  unsynced: number;
  conflicts: number;
  errors: number;
  localOnly: number;
}

export type DashboardFilter =
  | 'all'
  | 'synced'
  | 'unsynced'
  | 'conflict'
  | 'local-only'
  | 'error'
  | 'pdflatex'
  | 'xelatex';

export type DashboardSort = 'updated-desc' | 'name-asc' | 'synced-desc';

const CONFLICT_FILE_RE = /\.conflict-\d{14}(?:-\d+)?(?:\.[^/]+)?$/;

export function isConflictFilePath(path: string): boolean {
  const slashIdx = path.lastIndexOf('/');
  const basename = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  return CONFLICT_FILE_RE.test(basename);
}

export function deriveSyncAccount(config: WebDavConfig | null): SyncAccountIdentity | null {
  if (!config) return null;
  let host = config.url;
  try {
    host = new URL(config.url).host || config.url;
  } catch {
    host = config.url;
  }
  return {
    username: config.username,
    host,
    url: config.url,
    autoSync: config.autoSync,
  };
}

function filesMatchSyncedHashes(
  files: ProjectData['files'],
  syncedHashes: Record<string, string>,
): boolean {
  const localPaths = Object.keys(files);
  const syncedPaths = Object.keys(syncedHashes);
  if (localPaths.length !== syncedPaths.length) return false;
  for (const path of localPaths) {
    if (syncedHashes[path] !== files[path]?.hash) {
      return false;
    }
  }
  return true;
}

function metaMatchesSyncRecord(meta: ProjectMeta, syncRecord: ProjectSyncState): boolean {
  if (syncRecord.syncedMeta) {
    return (
      meta.name === syncRecord.syncedMeta.name &&
      meta.engine === syncRecord.syncedMeta.engine &&
      meta.mainFile === syncRecord.syncedMeta.mainFile &&
      meta.autoCompile === syncRecord.syncedMeta.autoCompile
    );
  }
  return meta.updatedAt <= syncRecord.lastSyncedAt;
}

export function deriveProjectSyncStatus(input: {
  project: ProjectData;
  syncConfig: WebDavConfig | null;
  syncRecord: ProjectSyncState | null;
  syncError?: string | null;
}): ProjectDashboardItem {
  const { project, syncConfig, syncRecord } = input;
  const syncError = input.syncError?.trim() ? input.syncError.trim() : null;
  const paths = Object.keys(project.files);
  const conflictFiles = paths.filter(isConflictFilePath).sort((a, b) => a.localeCompare(b));

  let syncState: ProjectSyncBadgeState;
  if (syncError) {
    syncState = 'error';
  } else if (conflictFiles.length > 0) {
    syncState = 'conflict';
  } else if (!syncConfig) {
    syncState = 'local-only';
  } else if (!syncRecord) {
    syncState = 'unsynced';
  } else if (
    filesMatchSyncedHashes(project.files, syncRecord.syncedHashes) &&
    metaMatchesSyncRecord(project.meta, syncRecord)
  ) {
    syncState = 'synced';
  } else {
    syncState = 'unsynced';
  }

  return {
    meta: { ...project.meta },
    fileCount: paths.length,
    conflictFiles,
    syncState,
    lastSyncedAt: syncRecord ? syncRecord.lastSyncedAt : null,
    syncError,
  };
}

export function summarizeDashboardSync(
  items: readonly ProjectDashboardItem[],
): DashboardSyncSummaryCounts {
  const counts: DashboardSyncSummaryCounts = {
    total: items.length,
    synced: 0,
    unsynced: 0,
    conflicts: 0,
    errors: 0,
    localOnly: 0,
  };

  for (const item of items) {
    switch (item.syncState) {
      case 'synced':
        counts.synced += 1;
        break;
      case 'unsynced':
        counts.unsynced += 1;
        break;
      case 'conflict':
        counts.conflicts += 1;
        break;
      case 'error':
        counts.errors += 1;
        break;
      case 'local-only':
        counts.localOnly += 1;
        break;
    }
  }

  return counts;
}

export function filterAndSortDashboardProjects(
  items: readonly ProjectDashboardItem[],
  options: {
    query: string;
    filter: DashboardFilter;
    sort: DashboardSort;
  },
): ProjectDashboardItem[] {
  const trimmedQuery = options.query.trim().toLowerCase();

  const filtered = items.filter((item) => {
    if (options.filter === 'pdflatex' || options.filter === 'xelatex') {
      if (item.meta.engine !== options.filter) return false;
    } else if (options.filter !== 'all') {
      if (item.syncState !== options.filter) return false;
    }

    if (!trimmedQuery) return true;
    const haystack = [
      item.meta.name,
      item.meta.mainFile,
      item.meta.engine,
      ...item.conflictFiles,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(trimmedQuery);
  });

  return [...filtered].sort((a, b) => {
    if (options.sort === 'name-asc') {
      const byName = a.meta.name.localeCompare(b.meta.name, undefined, { sensitivity: 'base' });
      if (byName !== 0) return byName;
      return b.meta.updatedAt - a.meta.updatedAt;
    }
    if (options.sort === 'synced-desc') {
      const aSynced = a.lastSyncedAt ?? -1;
      const bSynced = b.lastSyncedAt ?? -1;
      if (bSynced !== aSynced) return bSynced - aSynced;
      return b.meta.updatedAt - a.meta.updatedAt;
    }
    if (b.meta.updatedAt !== a.meta.updatedAt) {
      return b.meta.updatedAt - a.meta.updatedAt;
    }
    return a.meta.id.localeCompare(b.meta.id);
  });
}
