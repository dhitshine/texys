import { sha256Hex } from '@texys/compiler-core';
import type { ProjectFileEntry, ProjectMeta, ProjectStore } from '../store/project-db.js';
import { createGitHubBindingStore } from './github-binding-store.js';
import { planProjectSync } from './sync-planner.js';
import { createSyncStateStore, type SyncStateStore } from './sync-state.js';
import type {
  RemoteIndex,
  RemoteIndexEntry,
  RemoteProjectManifest,
  SyncedProjectMeta,
  SyncFileHash,
  SyncSnapshot,
  SyncSummary,
  WebDavConfig,
} from './sync-types.js';
import { createWebDavClient, type WebDavClient } from './webdav-client.js';

export const SYNC_ROOT_FOLDER = 'texys-sync';
export const SYNC_INDEX_PATH = 'texys-sync/index.json';

const TEXT_CONTENT_TYPE = 'text/plain; charset=utf-8';
const BINARY_CONTENT_TYPE = 'application/octet-stream';
const JSON_CONTENT_TYPE = 'application/json';

const PROJECT_ID_PATTERN = /^[a-zA-Z0-9._-]+$/;

function validateProjectId(projectId: string): void {
  if (!PROJECT_ID_PATTERN.test(projectId) || projectId === '.' || projectId === '..') {
    throw new Error('Invalid sync project id');
  }
}

export function projectManifestPath(projectId: string): string {
  validateProjectId(projectId);
  return `${SYNC_ROOT_FOLDER}/${projectId}/manifest.json`;
}

export function projectFilePath(projectId: string, filePath: string): string {
  validateProjectId(projectId);
  const segments = filePath.split('/');
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..' || segment.includes('\0'),
    )
  ) {
    throw new Error('Invalid sync file path');
  }
  return `${SYNC_ROOT_FOLDER}/${projectId}/files/${segments.join('/')}`;
}

export interface WebDavSyncEngineOptions {
  store: ProjectStore;
  stateStore: SyncStateStore;
  client: WebDavClient;
  now?: () => number;
  getExcludedProjectIds?: () => Promise<Set<string>>;
}

export interface WebDavSyncEngine {
  getSnapshot(): SyncSnapshot;
  subscribe(listener: () => void): () => void;
  syncAll(): Promise<SyncSummary>;
  dispose(): void;
}

export interface DebouncedSyncScheduler {
  schedule(): void;
  cancel(): void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function pickSyncedMeta(meta: ProjectMeta): SyncedProjectMeta {
  return {
    name: meta.name,
    engine: meta.engine,
    mainFile: meta.mainFile,
    autoCompile: meta.autoCompile,
  };
}

function metaEquals(a: ProjectMeta, b: ProjectMeta): boolean {
  return (
    a.id === b.id &&
    a.name === b.name &&
    a.engine === b.engine &&
    a.mainFile === b.mainFile &&
    a.autoCompile === b.autoCompile &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt
  );
}

function decodeRemoteContent(bytes: Uint8Array, isBinary: boolean): string | Uint8Array {
  return isBinary ? bytes : new TextDecoder().decode(bytes);
}

function copyFileEntry(entry: ProjectFileEntry): ProjectFileEntry {
  return {
    content: typeof entry.content === 'string' ? entry.content : new Uint8Array(entry.content),
    hash: entry.hash,
    isBinary: entry.isBinary,
  };
}

async function readRemoteIndex(client: WebDavClient): Promise<RemoteIndex> {
  const raw = await client.getText(SYNC_INDEX_PATH);
  if (raw === null) {
    return { schemaVersion: 1, projects: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid remote sync index');
  }
  const candidate = parsed as { schemaVersion?: unknown; projects?: unknown } | null;
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    candidate.schemaVersion !== 1 ||
    !candidate.projects ||
    typeof candidate.projects !== 'object' ||
    Array.isArray(candidate.projects)
  ) {
    throw new Error('Invalid remote sync index');
  }
  return parsed as RemoteIndex;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseManifest(raw: string): RemoteProjectManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid remote project manifest');
  }
  const candidate = parsed as { schemaVersion?: unknown; meta?: unknown; files?: unknown } | null;
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    candidate.schemaVersion !== 1 ||
    !candidate.meta ||
    typeof candidate.meta !== 'object' ||
    Array.isArray(candidate.meta) ||
    !candidate.files ||
    typeof candidate.files !== 'object' ||
    Array.isArray(candidate.files)
  ) {
    throw new Error('Invalid remote project manifest');
  }
  const meta = candidate.meta as Record<string, unknown>;
  if (
    typeof meta.id !== 'string' ||
    typeof meta.name !== 'string' ||
    (meta.engine !== 'pdflatex' && meta.engine !== 'xelatex') ||
    typeof meta.mainFile !== 'string' ||
    typeof meta.autoCompile !== 'boolean' ||
    !isFiniteNumber(meta.createdAt) ||
    !isFiniteNumber(meta.updatedAt)
  ) {
    throw new Error('Invalid remote project manifest');
  }
  for (const entry of Object.values(candidate.files as Record<string, unknown>)) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry) ||
      typeof (entry as { hash?: unknown }).hash !== 'string' ||
      typeof (entry as { isBinary?: unknown }).isBinary !== 'boolean'
    ) {
      throw new Error('Invalid remote project manifest');
    }
  }
  return parsed as RemoteProjectManifest;
}

function updateActiveIndexEntry(
  remoteIndex: RemoteIndex,
  projectId: string,
  meta: ProjectMeta,
): boolean {
  const previous = remoteIndex.projects[projectId];
  const next: RemoteIndexEntry = { name: meta.name, updatedAt: meta.updatedAt };
  if (
    previous &&
    !previous.deleted &&
    previous.name === next.name &&
    previous.updatedAt === next.updatedAt
  ) {
    return false;
  }
  remoteIndex.projects[projectId] = next;
  return true;
}

export function createWebDavSyncEngine(options: WebDavSyncEngineOptions): WebDavSyncEngine {
  const { store, stateStore, client } = options;
  const getNow = options.now ?? (() => Date.now());

  let snapshot: SyncSnapshot = {
    state: 'idle',
    message: '',
    lastSyncedAt: null,
    conflictCount: 0,
  };
  const listeners = new Set<() => void>();
  let inFlight: Promise<SyncSummary> | null = null;

  function setSnapshot(patch: Partial<SyncSnapshot>): void {
    snapshot = { ...snapshot, ...patch };
    for (const listener of [...listeners]) {
      listener();
    }
  }

  async function syncProject(
    projectId: string,
    remoteIndex: RemoteIndex,
    syncedAt: number,
  ): Promise<{
    pushed: boolean;
    pulled: boolean;
    conflictCount: number;
    changed: boolean;
    indexChanged: boolean;
  }> {
    const project = await store.getProject(projectId);
    if (!project) {
      return {
        pushed: false,
        pulled: false,
        conflictCount: 0,
        changed: false,
        indexChanged: false,
      };
    }

    const manifestPath = projectManifestPath(projectId);
    const state = await stateStore.get(projectId);
    const tombstoned = remoteIndex.projects[projectId]?.deleted === true;

    let remote: RemoteProjectManifest | null = null;
    if (!tombstoned) {
      const rawManifest = await client.getText(manifestPath);
      remote = rawManifest === null ? null : parseManifest(rawManifest);
    }

    const localFiles: Record<string, SyncFileHash> = {};
    for (const [path, entry] of Object.entries(project.files)) {
      localFiles[path] = { hash: entry.hash, isBinary: entry.isBinary };
    }
    const plan = planProjectSync({
      local: { meta: project.meta, files: localFiles },
      remote,
      baseHashes: state?.syncedHashes ?? {},
      now: syncedAt,
    });

    const remotePaths = new Map<string, string>();
    for (const path of [...plan.downloadFiles, ...plan.uploadFiles, ...plan.deleteRemoteFiles]) {
      if (!remotePaths.has(path)) {
        remotePaths.set(path, projectFilePath(projectId, path));
      }
    }

    const files: Record<string, ProjectFileEntry> = {};
    for (const [path, entry] of Object.entries(project.files)) {
      files[path] = copyFileEntry(entry);
    }

    for (const { fromPath, toPath } of plan.conflictCopies) {
      const source = files[fromPath];
      if (!source) {
        throw new Error(`Missing conflict source file: ${fromPath}`);
      }
      files[toPath] = copyFileEntry(source);
    }

    for (const path of plan.deleteLocalFiles) {
      delete files[path];
    }

    for (const path of plan.downloadFiles) {
      const remoteEntry = remote?.files[path];
      if (!remoteEntry) {
        throw new Error(`Remote manifest missing file: ${path}`);
      }
      const remotePath = remotePaths.get(path);
      if (!remotePath) {
        throw new Error(`Remote path missing for file: ${path}`);
      }
      const bytes = await client.getBytes(remotePath);
      if (bytes === null) {
        throw new Error(`Remote file missing: ${path}`);
      }
      const content = decodeRemoteContent(bytes, remoteEntry.isBinary);
      const hash = await sha256Hex(content);
      if (hash !== remoteEntry.hash) {
        throw new Error(`Remote file hash mismatch: ${path}`);
      }
      files[path] = { content, hash, isBinary: remoteEntry.isBinary };
    }

    await store.saveProject({ meta: plan.nextMeta, files });

    const projectDir = `${SYNC_ROOT_FOLDER}/${projectId}`;
    const filesDir = `${projectDir}/files`;
    await client.ensureDirectory(SYNC_ROOT_FOLDER);
    await client.ensureDirectory(projectDir);
    await client.ensureDirectory(filesDir);

    const uploadDirs = new Set<string>();
    for (const path of plan.uploadFiles) {
      const segments = path.split('/');
      for (let index = 1; index < segments.length; index += 1) {
        uploadDirs.add(`${filesDir}/${segments.slice(0, index).join('/')}`);
      }
    }
    const sortedUploadDirs = [...uploadDirs].sort((a, b) => {
      const depthDiff = a.split('/').length - b.split('/').length;
      return depthDiff !== 0 ? depthDiff : a < b ? -1 : a > b ? 1 : 0;
    });
    for (const dir of sortedUploadDirs) {
      await client.ensureDirectory(dir);
    }

    for (const path of plan.uploadFiles) {
      const entry = files[path];
      if (!entry) {
        throw new Error(`Missing local file for upload: ${path}`);
      }
      const remotePath = remotePaths.get(path);
      if (!remotePath) {
        throw new Error(`Missing remote path for upload: ${path}`);
      }
      if (entry.isBinary) {
        const body =
          typeof entry.content === 'string'
            ? new TextEncoder().encode(entry.content)
            : new Uint8Array(entry.content);
        await client.putFile(remotePath, body, BINARY_CONTENT_TYPE);
      } else {
        const body =
          typeof entry.content === 'string'
            ? entry.content
            : new TextDecoder().decode(entry.content);
        await client.putFile(remotePath, body, TEXT_CONTENT_TYPE);
      }
    }

    for (const path of plan.deleteRemoteFiles) {
      const remotePath = remotePaths.get(path);
      if (!remotePath) {
        throw new Error(`Missing remote path for delete: ${path}`);
      }
      await client.deleteFile(remotePath);
    }

    const manifestFiles: Record<string, SyncFileHash> = {};
    for (const path of Object.keys(plan.nextSyncedHashes).sort()) {
      const entry = files[path];
      manifestFiles[path] = {
        hash: plan.nextSyncedHashes[path],
        isBinary: entry?.isBinary ?? remote?.files[path]?.isBinary ?? false,
      };
    }
    const manifest: RemoteProjectManifest = {
      schemaVersion: 1,
      meta: plan.nextMeta,
      files: manifestFiles,
    };
    const remoteMetaChanged = remote === null ? true : !metaEquals(plan.nextMeta, remote.meta);
    const putManifest =
      remote === null ||
      plan.uploadFiles.length > 0 ||
      plan.deleteRemoteFiles.length > 0 ||
      remoteMetaChanged;
    if (putManifest) {
      await client.putFile(manifestPath, JSON.stringify(manifest), JSON_CONTENT_TYPE);
    }

    await stateStore.put({
      projectId,
      syncedHashes: { ...plan.nextSyncedHashes },
      lastSyncedAt: syncedAt,
      syncedMeta: pickSyncedMeta(plan.nextMeta),
    });

    const indexChanged = updateActiveIndexEntry(remoteIndex, projectId, plan.nextMeta);

    const localMetaChanged = !metaEquals(plan.nextMeta, project.meta);
    const pulled =
      plan.downloadFiles.length > 0 || plan.deleteLocalFiles.length > 0 || localMetaChanged;
    const pushed =
      remote === null ||
      plan.uploadFiles.length > 0 ||
      plan.deleteRemoteFiles.length > 0 ||
      (remote !== null && !metaEquals(plan.nextMeta, remote.meta));

    return {
      pushed,
      pulled,
      conflictCount: plan.conflictCopies.length,
      changed: pulled,
      indexChanged,
    };
  }

  async function pullRemoteProject(projectId: string, syncedAt: number): Promise<void> {
    const manifestPath = projectManifestPath(projectId);
    const raw = await client.getText(manifestPath);
    if (raw === null) {
      throw new Error('Remote project manifest missing');
    }
    const manifest = parseManifest(raw);
    const downloads = Object.keys(manifest.files)
      .sort()
      .map((path) => {
        const info = manifest.files[path];
        if (!info || typeof info.hash !== 'string') {
          throw new Error('Invalid remote project manifest');
        }
        return { path, info, remotePath: projectFilePath(projectId, path) };
      });

    const files: Record<string, ProjectFileEntry> = {};
    const syncedHashes: Record<string, string> = {};
    for (const { path, info, remotePath } of downloads) {
      const bytes = await client.getBytes(remotePath);
      if (bytes === null) {
        throw new Error(`Remote file missing: ${path}`);
      }
      const isBinary = Boolean(info.isBinary);
      const content = decodeRemoteContent(bytes, isBinary);
      const hash = await sha256Hex(content);
      if (hash !== info.hash) {
        throw new Error(`Remote file hash mismatch: ${path}`);
      }
      files[path] = { content, hash, isBinary };
      syncedHashes[path] = hash;
    }

    await store.saveProject({ meta: { ...manifest.meta, id: projectId }, files });
    await stateStore.put({
      projectId,
      syncedHashes,
      lastSyncedAt: syncedAt,
      syncedMeta: pickSyncedMeta(manifest.meta),
    });
  }

  async function tombstoneRemoteProject(
    projectId: string,
    remoteIndex: RemoteIndex,
    syncedAt: number,
  ): Promise<void> {
    const manifestPath = projectManifestPath(projectId);
    const raw = await client.getText(manifestPath);
    if (raw !== null) {
      const manifest = parseManifest(raw);
      const remotePaths = Object.keys(manifest.files)
        .sort()
        .map((path) => projectFilePath(projectId, path));
      for (const remotePath of remotePaths) {
        await client.deleteFile(remotePath);
      }
      await client.deleteFile(manifestPath);
    } else {
      await client.deleteFile(manifestPath);
    }
    await stateStore.delete(projectId);

    const previous = remoteIndex.projects[projectId];
    if (previous) {
      remoteIndex.projects[projectId] = {
        name: previous.name,
        updatedAt: Math.max(syncedAt, previous.updatedAt + 1),
        deleted: true,
      };
    }
  }

  async function runSync(): Promise<SyncSummary> {
    const syncedAt = getNow();
    setSnapshot({ state: 'syncing', message: '' });

    const summary: SyncSummary = {
      pushedProjects: 0,
      pulledProjects: 0,
      conflictCount: 0,
      errors: [],
      changedProjectIds: [],
      syncedAt,
    };
    const changed = new Set<string>();

    try {
      const excludedIds = options.getExcludedProjectIds
        ? await options.getExcludedProjectIds()
        : new Set<string>();
      await client.ensureDirectory(SYNC_ROOT_FOLDER);
      const remoteIndex = await readRemoteIndex(client);
      const localMetas = await store.listProjects();
      const localById = new Map(localMetas.map((meta) => [meta.id, meta]));
      const states = await stateStore.list();
      const stateById = new Map(states.map((state) => [state.projectId, state]));

      let indexDirty = false;
      const deletedLocalIds = new Set<string>();
      const sortedLocalIds = [...localById.keys()].sort();

      for (const projectId of sortedLocalIds) {
        if (excludedIds.has(projectId)) continue;
        const entry = remoteIndex.projects[projectId];
        if (!entry?.deleted) continue;
        const meta = localById.get(projectId);
        if (!meta) continue;
        try {
          if (meta.updatedAt > entry.updatedAt) {
            continue;
          }
          await store.deleteProject(projectId);
          await stateStore.delete(projectId);
          deletedLocalIds.add(projectId);
          changed.add(projectId);
          summary.pulledProjects += 1;
        } catch (error) {
          summary.errors.push({ projectId, message: errorMessage(error) });
        }
      }

      for (const projectId of sortedLocalIds) {
        if (excludedIds.has(projectId)) continue;
        if (deletedLocalIds.has(projectId)) continue;
        try {
          const result = await syncProject(projectId, remoteIndex, syncedAt);
          if (result.pushed) summary.pushedProjects += 1;
          if (result.pulled) summary.pulledProjects += 1;
          summary.conflictCount += result.conflictCount;
          if (result.changed) changed.add(projectId);
          if (result.indexChanged) indexDirty = true;
        } catch (error) {
          summary.errors.push({ projectId, message: errorMessage(error) });
        }
      }

      const sortedStates = [...states].sort((a, b) =>
        a.projectId < b.projectId ? -1 : a.projectId > b.projectId ? 1 : 0,
      );
      for (const state of sortedStates) {
        const projectId = state.projectId;
        if (excludedIds.has(projectId)) continue;
        if (localById.has(projectId)) continue;
        const entry = remoteIndex.projects[projectId];
        if (!entry || entry.deleted) continue;
        try {
          await tombstoneRemoteProject(projectId, remoteIndex, syncedAt);
          indexDirty = true;
          summary.pushedProjects += 1;
        } catch (error) {
          summary.errors.push({ projectId, message: errorMessage(error) });
        }
      }

      const sortedRemoteIds = Object.keys(remoteIndex.projects).sort();
      for (const projectId of sortedRemoteIds) {
        if (excludedIds.has(projectId)) continue;
        const entry = remoteIndex.projects[projectId];
        if (!entry || entry.deleted) continue;
        if (localById.has(projectId)) continue;
        if (stateById.has(projectId)) continue;
        try {
          await pullRemoteProject(projectId, syncedAt);
          summary.pulledProjects += 1;
          changed.add(projectId);
        } catch (error) {
          summary.errors.push({ projectId, message: errorMessage(error) });
        }
      }

      if (indexDirty) {
        await client.putFile(SYNC_INDEX_PATH, JSON.stringify(remoteIndex), JSON_CONTENT_TYPE);
      }

      summary.changedProjectIds = [...changed].sort();
      if (summary.errors.length > 0) {
        setSnapshot({
          state: 'error',
          message: summary.errors.map((error) => `${error.projectId}: ${error.message}`).join('; '),
          conflictCount: summary.conflictCount,
        });
      } else {
        setSnapshot({
          state: 'synced',
          message: '',
          lastSyncedAt: syncedAt,
          conflictCount: summary.conflictCount,
        });
      }
      return summary;
    } catch (error) {
      setSnapshot({ state: 'error', message: errorMessage(error) });
      throw error;
    }
  }

  function syncAll(): Promise<SyncSummary> {
    if (inFlight) return inFlight;
    inFlight = runSync().finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  function getSnapshot(): SyncSnapshot {
    return { ...snapshot };
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function dispose(): void {
    listeners.clear();
  }

  return { getSnapshot, subscribe, syncAll, dispose };
}

export function createConfiguredWebDavSyncEngine(
  store: ProjectStore,
  config: WebDavConfig,
): WebDavSyncEngine {
  const bindingStore = createGitHubBindingStore();
  return createWebDavSyncEngine({
    store,
    stateStore: createSyncStateStore(),
    client: createWebDavClient({
      url: config.url,
      username: config.username,
      password: config.password,
    }),
    getExcludedProjectIds: () => bindingStore.listBoundProjectIds(),
  });
}

export function createDebouncedSyncScheduler(
  run: () => void | Promise<void>,
  delayMs = 1500,
): DebouncedSyncScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let pending = false;

  function settle(): void {
    running = false;
    if (pending) {
      pending = false;
      execute();
    }
  }

  function execute(): void {
    running = true;
    let result: void | Promise<void>;
    try {
      result = run();
    } catch {
      settle();
      return;
    }
    if (result !== undefined && typeof (result as Promise<void>).then === 'function') {
      Promise.resolve(result).then(
        () => settle(),
        () => settle(),
      );
    } else {
      settle();
    }
  }

  function fire(): void {
    timer = null;
    if (running) {
      pending = true;
      return;
    }
    execute();
  }

  function schedule(): void {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(fire, delayMs);
  }

  function cancel(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pending = false;
  }

  return { schedule, cancel };
}
