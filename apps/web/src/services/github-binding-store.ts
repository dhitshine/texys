import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import { bindingsOverlap, normalizeBasePath } from './github-config.js';
import type { GitHubRepositoryBinding } from './github-types.js';

export const GITHUB_BINDINGS_DB_NAME = 'texys-github-bindings-v1';

export interface GitHubBindingConflict {
  kind: 'exact' | 'overlap';
  existing: GitHubRepositoryBinding;
}

export interface GitHubBindingStore {
  get(projectId: string): Promise<GitHubRepositoryBinding | null>;
  put(binding: GitHubRepositoryBinding): Promise<void>;
  delete(projectId: string): Promise<void>;
  list(): Promise<GitHubRepositoryBinding[]>;
  listBoundProjectIds(): Promise<Set<string>>;
  findConflict(
    target: Pick<GitHubRepositoryBinding, 'owner' | 'repo' | 'branch' | 'basePath'>,
    excludeProjectId?: string,
  ): Promise<GitHubBindingConflict | null>;
  clear(): Promise<void>;
}

interface GitHubBindingsDBSchema extends DBSchema {
  bindings: {
    key: string;
    value: GitHubRepositoryBinding;
  };
}

const DB_VERSION = 1;
const STORE_NAME = 'bindings';

function cloneBinding(binding: GitHubRepositoryBinding): GitHubRepositoryBinding {
  return {
    projectId: binding.projectId,
    owner: binding.owner,
    repo: binding.repo,
    branch: binding.branch,
    basePath: binding.basePath,
    lastCommitSha: binding.lastCommitSha,
    syncedHashes: { ...binding.syncedHashes },
    lastSyncedAt: binding.lastSyncedAt,
    ...(binding.lastRefEtag !== undefined ? { lastRefEtag: binding.lastRefEtag } : {}),
    ...(binding.lastCheckedRemoteSha !== undefined
      ? { lastCheckedRemoteSha: binding.lastCheckedRemoteSha }
      : {}),
    ...(binding.preservedRemotePaths !== undefined && binding.preservedRemotePaths.length > 0
      ? { preservedRemotePaths: [...binding.preservedRemotePaths] }
      : {}),
  };
}

export function createGitHubBindingStore(
  dbName: string = GITHUB_BINDINGS_DB_NAME,
): GitHubBindingStore {
  let dbPromise: Promise<IDBPDatabase<GitHubBindingsDBSchema>> | null = null;

  function getDb(): Promise<IDBPDatabase<GitHubBindingsDBSchema>> {
    if (!dbPromise) {
      dbPromise = openDB<GitHubBindingsDBSchema>(dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'projectId' });
          }
        },
      });
    }
    return dbPromise;
  }

  async function get(projectId: string): Promise<GitHubRepositoryBinding | null> {
    const db = await getDb();
    const record = await db.get(STORE_NAME, projectId);
    return record ? cloneBinding(record) : null;
  }

  async function put(binding: GitHubRepositoryBinding): Promise<void> {
    const normalized = normalizeBasePath(binding.basePath);
    if (normalized.basePath === null) {
      throw new Error(normalized.error ?? 'Invalid Base Path.');
    }
    const db = await getDb();
    const record = cloneBinding(binding);
    record.basePath = normalized.basePath;
    await db.put(STORE_NAME, record);
  }

  async function remove(projectId: string): Promise<void> {
    const db = await getDb();
    await db.delete(STORE_NAME, projectId);
  }

  async function list(): Promise<GitHubRepositoryBinding[]> {
    const db = await getDb();
    const all = await db.getAll(STORE_NAME);
    return all.map(cloneBinding);
  }

  async function listBoundProjectIds(): Promise<Set<string>> {
    const db = await getDb();
    const keys = await db.getAllKeys(STORE_NAME);
    return new Set(keys);
  }

  async function findConflict(
    target: Pick<GitHubRepositoryBinding, 'owner' | 'repo' | 'branch' | 'basePath'>,
    excludeProjectId?: string,
  ): Promise<GitHubBindingConflict | null> {
    const db = await getDb();
    const all = await db.getAll(STORE_NAME);
    let firstOverlap: GitHubBindingConflict | null = null;

    for (const existing of all) {
      if (excludeProjectId !== undefined && existing.projectId === excludeProjectId) {
        continue;
      }
      const overlap = bindingsOverlap(target, existing);
      if (overlap === 'exact') {
        return { kind: 'exact', existing: cloneBinding(existing) };
      }
      if (overlap === 'overlap' && !firstOverlap) {
        firstOverlap = { kind: 'overlap', existing: cloneBinding(existing) };
      }
    }

    return firstOverlap;
  }

  async function clear(): Promise<void> {
    const db = await getDb();
    await db.clear(STORE_NAME);
  }

  return {
    get,
    put,
    delete: remove,
    list,
    listBoundProjectIds,
    findConflict,
    clear,
  };
}
