import type { ProjectData, ProjectMeta } from '../store/project-db.js';
import { computeLocalGitHubDiff } from './github-sync.js';
import type { GitHubRepositoryBinding } from './github-types.js';
import type { ProjectSyncState, WebDavConfig } from './sync-types.js';

export type ProjectSyncBadgeState = 'local-only' | 'synced' | 'unsynced' | 'conflict' | 'error';

export type ProjectSyncProvider = 'github' | 'webdav' | 'local';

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
  syncProvider: ProjectSyncProvider;
  githubBinding: GitHubRepositoryBinding | null;
  githubDirtyCount: number;
  githubRemoteAhead: boolean;
  githubReadOnly: boolean;
}

export interface DashboardSyncSummaryCounts {
  total: number;
  synced: number;
  unsynced: number;
  conflicts: number;
  errors: number;
  localOnly: number;
  githubBound: number;
}

export type DashboardFilter =
  | 'all'
  | 'synced'
  | 'unsynced'
  | 'conflict'
  | 'local-only'
  | 'error'
  | 'github'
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
  githubBinding?: GitHubRepositoryBinding | null;
  hasGitHubConnection?: boolean;
  githubError?: string | null;
}): ProjectDashboardItem {
  const { project, syncConfig, syncRecord } = input;
  const paths = Object.keys(project.files);
  const conflictFiles = paths.filter(isConflictFilePath).sort((a, b) => a.localeCompare(b));

  const githubBinding = input.githubBinding ?? null;
  if (githubBinding) {
    const githubError = input.githubError?.trim() ? input.githubError.trim() : null;
    const diff = computeLocalGitHubDiff(project, githubBinding);
    const githubRemoteAhead =
      githubBinding.lastCheckedRemoteSha != null &&
      githubBinding.lastCheckedRemoteSha !== githubBinding.lastCommitSha;

    let syncState: ProjectSyncBadgeState;
    if (githubError) {
      syncState = 'error';
    } else if (conflictFiles.length > 0) {
      syncState = 'conflict';
    } else if (diff.isDirty) {
      syncState = 'unsynced';
    } else {
      syncState = 'synced';
    }

    return {
      meta: { ...project.meta },
      fileCount: paths.length,
      conflictFiles,
      syncState,
      lastSyncedAt: githubBinding.lastSyncedAt,
      syncError: githubError,
      syncProvider: 'github',
      githubBinding: {
        ...githubBinding,
        syncedHashes: { ...githubBinding.syncedHashes },
      },
      githubDirtyCount: diff.dirtyCount,
      githubRemoteAhead,
      githubReadOnly: !input.hasGitHubConnection,
    };
  }

  const syncError = input.syncError?.trim() ? input.syncError.trim() : null;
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
    syncProvider: syncConfig ? 'webdav' : 'local',
    githubBinding: null,
    githubDirtyCount: 0,
    githubRemoteAhead: false,
    githubReadOnly: false,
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
    githubBound: 0,
  };

  for (const item of items) {
    if (item.syncProvider === 'github') {
      counts.githubBound += 1;
    }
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
    } else if (options.filter === 'github') {
      if (item.syncProvider !== 'github') return false;
    } else if (options.filter !== 'all') {
      if (item.syncState !== options.filter) return false;
    }

    if (!trimmedQuery) return true;
    const haystackParts = [
      item.meta.name,
      item.meta.mainFile,
      item.meta.engine,
      ...item.conflictFiles,
    ];
    if (item.githubBinding) {
      haystackParts.push(`${item.githubBinding.owner}/${item.githubBinding.repo}`);
      haystackParts.push(item.githubBinding.branch);
      if (item.githubBinding.basePath) {
        haystackParts.push(item.githubBinding.basePath);
      }
    }
    const haystack = haystackParts.join(' ').toLowerCase();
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
