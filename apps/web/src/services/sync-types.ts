import type { ProjectMeta } from '../store/project-db.js';

export interface WebDavConfig {
  url: string;
  username: string;
  password: string;
  autoSync: boolean;
}

export interface SyncFileHash {
  hash: string;
  isBinary: boolean;
}

export interface RemoteProjectManifest {
  schemaVersion: 1;
  meta: ProjectMeta;
  files: Record<string, SyncFileHash>;
}

export interface RemoteIndexEntry {
  name: string;
  updatedAt: number;
  deleted?: boolean;
}

export interface RemoteIndex {
  schemaVersion: 1;
  projects: Record<string, RemoteIndexEntry>;
}

export type SyncedProjectMeta = Pick<
  ProjectMeta,
  'name' | 'engine' | 'mainFile' | 'autoCompile'
>;

export interface ProjectSyncState {
  projectId: string;
  syncedHashes: Record<string, string>;
  lastSyncedAt: number;
  syncedMeta?: SyncedProjectMeta;
}

export type SyncEngineState = 'disabled' | 'idle' | 'syncing' | 'synced' | 'error';

export interface SyncSnapshot {
  state: SyncEngineState;
  message: string;
  lastSyncedAt: number | null;
  conflictCount: number;
}

export interface SyncSummary {
  pushedProjects: number;
  pulledProjects: number;
  conflictCount: number;
  errors: Array<{ projectId: string; message: string }>;
  changedProjectIds: string[];
  syncedAt: number;
}
