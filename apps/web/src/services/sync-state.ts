import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ProjectSyncState } from './sync-types.js';

export interface SyncStateStore {
  get(projectId: string): Promise<ProjectSyncState | null>;
  put(state: ProjectSyncState): Promise<void>;
  delete(projectId: string): Promise<void>;
  list(): Promise<ProjectSyncState[]>;
  clear(): Promise<void>;
}

interface SyncStateDBSchema extends DBSchema {
  projects: {
    key: string;
    value: ProjectSyncState;
  };
}

const DEFAULT_DB_NAME = 'texys-sync-state-v1';
const DB_VERSION = 1;

function cloneState(state: ProjectSyncState): ProjectSyncState {
  return {
    projectId: state.projectId,
    syncedHashes: { ...state.syncedHashes },
    lastSyncedAt: state.lastSyncedAt,
    ...(state.syncedMeta ? { syncedMeta: { ...state.syncedMeta } } : {}),
  };
}

export function createSyncStateStore(dbName: string = DEFAULT_DB_NAME): SyncStateStore {
  let dbPromise: Promise<IDBPDatabase<SyncStateDBSchema>> | null = null;

  function getDb(): Promise<IDBPDatabase<SyncStateDBSchema>> {
    if (!dbPromise) {
      dbPromise = openDB<SyncStateDBSchema>(dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('projects')) {
            db.createObjectStore('projects', { keyPath: 'projectId' });
          }
        },
      });
    }
    return dbPromise;
  }

  async function get(projectId: string): Promise<ProjectSyncState | null> {
    const db = await getDb();
    const record = await db.get('projects', projectId);
    return record ? cloneState(record) : null;
  }

  async function put(state: ProjectSyncState): Promise<void> {
    const db = await getDb();
    await db.put('projects', cloneState(state));
  }

  async function remove(projectId: string): Promise<void> {
    const db = await getDb();
    await db.delete('projects', projectId);
  }

  async function list(): Promise<ProjectSyncState[]> {
    const db = await getDb();
    const all = await db.getAll('projects');
    return all.map(cloneState);
  }

  async function clear(): Promise<void> {
    const db = await getDb();
    await db.clear('projects');
  }

  return { get, put, delete: remove, list, clear };
}
