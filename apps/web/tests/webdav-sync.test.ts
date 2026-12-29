import 'fake-indexeddb/auto';
import { sha256Hex } from '@texys/compiler-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSyncStateStore } from '../src/services/sync-state';
import { createWebDavClient, type WebDavClient } from '../src/services/webdav-client';
import {
  createDebouncedSyncScheduler,
  createWebDavSyncEngine,
  projectFilePath,
  projectManifestPath,
  SYNC_INDEX_PATH,
  SYNC_ROOT_FOLDER,
} from '../src/services/webdav-sync';
import type { ProjectData, ProjectMeta } from '../src/store/project-db';
import { createProjectStore } from '../src/store/project-db';

const NOW = 1700000000000;

let dbSeq = 0;
const nextDbName = () => `texys-webdav-sync-test-${Date.now()}-${++dbSeq}`;

class InMemoryWebDavClient implements WebDavClient {
  files = new Map<string, string | Uint8Array>();
  contentTypes = new Map<string, string | undefined>();
  dirs: string[] = [];
  deleted: string[] = [];

  async testConnection(): Promise<void> {
    await this.ensureDirectory(SYNC_ROOT_FOLDER);
  }

  async ensureDirectory(path: string): Promise<void> {
    this.dirs.push(path);
  }

  async getText(path: string): Promise<string | null> {
    const value = this.files.get(path);
    if (value === undefined) return null;
    return typeof value === 'string' ? value : new TextDecoder().decode(value);
  }

  async getBytes(path: string): Promise<Uint8Array | null> {
    const value = this.files.get(path);
    if (value === undefined) return null;
    return typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
  }

  async putFile(path: string, body: string | Uint8Array, contentType?: string): Promise<void> {
    this.files.set(path, body instanceof Uint8Array ? new Uint8Array(body) : body);
    this.contentTypes.set(path, contentType);
  }

  async deleteFile(path: string): Promise<void> {
    this.deleted.push(path);
    this.files.delete(path);
  }
}

const makeMeta = (overrides: Partial<ProjectMeta> = {}): ProjectMeta => ({
  id: 'p1',
  name: 'Paper',
  engine: 'pdflatex',
  mainFile: 'main.tex',
  autoCompile: true,
  createdAt: 1,
  updatedAt: 100,
  ...overrides,
});

async function makeProject(
  id: string,
  files: Record<string, string | Uint8Array>,
  metaOverrides: Partial<ProjectMeta> = {},
): Promise<ProjectData> {
  const entries: ProjectData['files'] = {};
  for (const [path, content] of Object.entries(files)) {
    entries[path] = {
      content,
      hash: await sha256Hex(content),
      isBinary: content instanceof Uint8Array,
    };
  }
  return { meta: makeMeta({ id, ...metaOverrides }), files: entries };
}

function setupEngine(now = () => NOW) {
  const store = createProjectStore(nextDbName());
  const stateStore = createSyncStateStore(nextDbName());
  const client = new InMemoryWebDavClient();
  const engine = createWebDavSyncEngine({ store, stateStore, client, now });
  return { store, stateStore, client, engine };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('webdav sync path helpers', () => {
  it('builds manifest and file paths and rejects invalid ids and segments', () => {
    expect(projectManifestPath('p1')).toBe('texys-sync/p1/manifest.json');
    expect(projectFilePath('p1', 'chapters/a.tex')).toBe('texys-sync/p1/files/chapters/a.tex');
    expect(projectFilePath('p1', 'chapters/a b.tex')).toBe('texys-sync/p1/files/chapters/a b.tex');
    expect(projectFilePath('p1', 'a%b.tex')).toBe('texys-sync/p1/files/a%b.tex');

    for (const id of ['', '.', '..', 'a/b', 'a b', 'a\\b']) {
      expect(() => projectManifestPath(id)).toThrow('Invalid sync project id');
    }
    for (const filePath of [
      '',
      '.',
      '..',
      'a//b',
      '/a.tex',
      'a/',
      '../a.tex',
      'a/../b.tex',
      'a\0b.tex',
    ]) {
      expect(() => projectFilePath('p1', filePath)).toThrow('Invalid sync file path');
    }
  });
});

describe('webdav sync engine', () => {
  it('pushes local projects, manifest, index, and sync state on first sync', async () => {
    const { store, stateStore, client, engine } = setupEngine();
    expect(engine.getSnapshot()).toEqual({
      state: 'idle',
      message: '',
      lastSyncedAt: null,
      conflictCount: 0,
    });

    await store.saveProject(await makeProject('p1', { 'main.tex': 'hello' }));
    const snapshots: string[] = [];
    const unsubscribe = engine.subscribe(() => snapshots.push(engine.getSnapshot().state));

    const summary = await engine.syncAll();
    unsubscribe();

    const mainHash = await sha256Hex('hello');
    expect(client.files.has(SYNC_INDEX_PATH)).toBe(true);
    expect(client.files.has('texys-sync/p1/manifest.json')).toBe(true);
    expect(client.files.has('texys-sync/p1/files/main.tex')).toBe(true);
    expect(client.files.get('texys-sync/p1/files/main.tex')).toBe('hello');
    expect(client.contentTypes.get(SYNC_INDEX_PATH)).toBe('application/json');
    expect(client.contentTypes.get('texys-sync/p1/manifest.json')).toBe('application/json');
    expect(client.contentTypes.get('texys-sync/p1/files/main.tex')).toBe(
      'text/plain; charset=utf-8',
    );

    const manifest = JSON.parse(client.files.get(projectManifestPath('p1')) as string);
    expect(manifest).toEqual({
      schemaVersion: 1,
      meta: makeMeta({ id: 'p1' }),
      files: { 'main.tex': { hash: mainHash, isBinary: false } },
    });
    expect(JSON.parse(client.files.get(SYNC_INDEX_PATH) as string)).toEqual({
      schemaVersion: 1,
      projects: { p1: { name: 'Paper', updatedAt: 100 } },
    });
    expect(await stateStore.get('p1')).toEqual({
      projectId: 'p1',
      syncedHashes: { 'main.tex': mainHash },
      lastSyncedAt: NOW,
      syncedMeta: {
        name: 'Paper',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
      },
    });
    expect(summary.pushedProjects).toBe(1);
    expect(summary.pulledProjects).toBe(0);
    expect(summary.conflictCount).toBe(0);
    expect(summary.errors).toEqual([]);
    expect(summary.changedProjectIds).toEqual([]);
    expect(summary.syncedAt).toBe(NOW);
    expect(snapshots).toEqual(['syncing', 'synced']);
    expect(engine.getSnapshot()).toEqual({
      state: 'synced',
      message: '',
      lastSyncedAt: NOW,
      conflictCount: 0,
    });
    expect(client.dirs).toContain(SYNC_ROOT_FOLDER);
    expect(client.dirs).toContain('texys-sync/p1');
    expect(client.dirs).toContain('texys-sync/p1/files');
  });

  it('uploads binary files with octet-stream content type', async () => {
    const { store, client, engine } = setupEngine();
    const binary = new Uint8Array([0, 1, 2, 255]);
    await store.saveProject(await makeProject('p1', { 'main.tex': 'hello', 'font.bin': binary }));

    const summary = await engine.syncAll();
    expect(summary.errors).toEqual([]);
    expect(client.files.has('texys-sync/p1/files/font.bin')).toBe(true);
    expect(client.contentTypes.get('texys-sync/p1/files/font.bin')).toBe(
      'application/octet-stream',
    );
    expect(Array.from(client.files.get('texys-sync/p1/files/font.bin') as Uint8Array)).toEqual([
      0, 1, 2, 255,
    ]);
  });

  it('creates parent collections for nested upload paths before PUT', async () => {
    class StrictParentWebDavClient extends InMemoryWebDavClient {
      createdDirs = new Set<string>();

      override async ensureDirectory(path: string): Promise<void> {
        await super.ensureDirectory(path);
        this.createdDirs.add(path);
      }

      override async putFile(
        path: string,
        body: string | Uint8Array,
        contentType?: string,
      ): Promise<void> {
        const parent = path.slice(0, path.lastIndexOf('/'));
        if (!this.createdDirs.has(parent)) {
          throw new Error(`Missing parent collection: ${parent}`);
        }
        await super.putFile(path, body, contentType);
      }
    }

    const store = createProjectStore(nextDbName());
    const stateStore = createSyncStateStore(nextDbName());
    const client = new StrictParentWebDavClient();
    const engine = createWebDavSyncEngine({ store, stateStore, client, now: () => NOW });
    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'root',
        'chapters/a.tex': 'chapter a',
        'chapters/sub/b.tex': 'chapter b',
      }),
    );

    const summary = await engine.syncAll();
    expect(summary.errors).toEqual([]);
    expect(client.createdDirs.has('texys-sync/p1/files/chapters')).toBe(true);
    expect(client.createdDirs.has('texys-sync/p1/files/chapters/sub')).toBe(true);
    expect(client.files.get('texys-sync/p1/files/chapters/a.tex')).toBe('chapter a');
    expect(client.files.get('texys-sync/p1/files/chapters/sub/b.tex')).toBe('chapter b');
  });

  it('encodes nested file paths exactly once through the real WebDAV client', async () => {
    const response = (status: number): Response =>
      ({
        ok: status >= 200 && status < 300,
        status,
        text: async () => '',
        arrayBuffer: async () => new ArrayBuffer(0),
      }) as unknown as Response;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      return method === 'GET' ? response(404) : response(201);
    });
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'app-password',
      fetchImpl,
    });
    const store = createProjectStore(nextDbName());
    const stateStore = createSyncStateStore(nextDbName());
    const engine = createWebDavSyncEngine({ store, stateStore, client, now: () => NOW });
    await store.saveProject(await makeProject('p1', { 'chapters/a b.tex': 'spaced' }));

    const summary = await engine.syncAll();
    expect(summary.errors).toEqual([]);
    const putUrls = fetchImpl.mock.calls
      .filter(([, init]) => init?.method === 'PUT')
      .map(([input]) => String(input));
    expect(putUrls).toContain('https://cloud.example/dav/texys-sync/p1/files/chapters/a%20b.tex');
    expect(putUrls.some((url) => url.includes('%2520'))).toBe(false);
  });

  it('pulls a new remote project into local store after verifying file hashes', async () => {
    const { store, stateStore, client, engine } = setupEngine();
    const text = 'remote text';
    const binary = new Uint8Array([9, 8, 7]);
    const textHash = await sha256Hex(text);
    const binaryHash = await sha256Hex(binary);
    const remoteMeta = makeMeta({ id: 'p2', name: 'Remote Paper', updatedAt: 500 });

    client.files.set(
      SYNC_INDEX_PATH,
      JSON.stringify({
        schemaVersion: 1,
        projects: { p2: { name: 'Remote Paper', updatedAt: 500 } },
      }),
    );
    client.files.set(
      projectManifestPath('p2'),
      JSON.stringify({
        schemaVersion: 1,
        meta: remoteMeta,
        files: {
          'main.tex': { hash: textHash, isBinary: false },
          'font.bin': { hash: binaryHash, isBinary: true },
        },
      }),
    );
    client.files.set(projectFilePath('p2', 'main.tex'), text);
    client.files.set(projectFilePath('p2', 'font.bin'), binary);

    const summary = await engine.syncAll();
    const pulled = await store.getProject('p2');
    expect(pulled).not.toBeNull();
    expect(pulled!.meta).toEqual(remoteMeta);
    expect(pulled!.files['main.tex'].content).toBe(text);
    expect(pulled!.files['main.tex'].hash).toBe(textHash);
    expect(pulled!.files['main.tex'].isBinary).toBe(false);
    expect(Array.from(pulled!.files['font.bin'].content as Uint8Array)).toEqual([9, 8, 7]);
    expect(pulled!.files['font.bin'].hash).toBe(binaryHash);
    expect(pulled!.files['font.bin'].isBinary).toBe(true);
    expect(await stateStore.get('p2')).toEqual({
      projectId: 'p2',
      syncedHashes: { 'main.tex': textHash, 'font.bin': binaryHash },
      lastSyncedAt: NOW,
      syncedMeta: {
        name: 'Remote Paper',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
      },
    });
    expect(summary.pulledProjects).toBe(1);
    expect(summary.pushedProjects).toBe(0);
    expect(summary.errors).toEqual([]);
    expect(summary.changedProjectIds).toEqual(['p2']);
    expect(engine.getSnapshot().state).toBe('synced');
  });

  it('creates conflict copy, downloads remote original, uploads copy, and updates state', async () => {
    const { store, stateStore, client, engine } = setupEngine();
    const localHash = await sha256Hex('local2');
    const remoteHash = await sha256Hex('remote2');
    const baseHash = await sha256Hex('base1');

    await store.saveProject(await makeProject('p1', { 'main.tex': 'local2' }, { updatedAt: 200 }));
    await stateStore.put({
      projectId: 'p1',
      syncedHashes: { 'main.tex': baseHash },
      lastSyncedAt: 50,
    });
    client.files.set(
      SYNC_INDEX_PATH,
      JSON.stringify({ schemaVersion: 1, projects: { p1: { name: 'Paper', updatedAt: 100 } } }),
    );
    client.files.set(
      projectManifestPath('p1'),
      JSON.stringify({
        schemaVersion: 1,
        meta: makeMeta({ id: 'p1', updatedAt: 100 }),
        files: { 'main.tex': { hash: remoteHash, isBinary: false } },
      }),
    );
    client.files.set(projectFilePath('p1', 'main.tex'), 'remote2');

    const summary = await engine.syncAll();
    const conflictPath = 'main.conflict-20231114221320.tex';

    const local = await store.getProject('p1');
    expect(local!.files['main.tex'].content).toBe('remote2');
    expect(local!.files['main.tex'].hash).toBe(remoteHash);
    expect(local!.files[conflictPath].content).toBe('local2');
    expect(local!.files[conflictPath].hash).toBe(localHash);

    expect(client.files.get(projectFilePath('p1', 'main.tex'))).toBe('remote2');
    expect(client.files.get(projectFilePath('p1', conflictPath))).toBe('local2');
    const manifest = JSON.parse(client.files.get(projectManifestPath('p1')) as string);
    expect(manifest.files['main.tex'].hash).toBe(remoteHash);
    expect(manifest.files[conflictPath].hash).toBe(localHash);
    expect(manifest.meta.updatedAt).toBe(200);

    expect(await stateStore.get('p1')).toEqual({
      projectId: 'p1',
      syncedHashes: {
        'main.tex': remoteHash,
        [conflictPath]: localHash,
      },
      lastSyncedAt: NOW,
      syncedMeta: {
        name: 'Paper',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
      },
    });
    expect(summary.conflictCount).toBe(1);
    expect(engine.getSnapshot().conflictCount).toBe(1);
    expect(summary.changedProjectIds).toContain('p1');
    expect(summary.errors).toEqual([]);
  });

  it('tombstones local deletion and removes local project on other device seeing tombstone', async () => {
    const store = createProjectStore(nextDbName());
    const stateStore = createSyncStateStore(nextDbName());
    const client = new InMemoryWebDavClient();
    const engine = createWebDavSyncEngine({ store, stateStore, client, now: () => NOW });

    const mainHash = await sha256Hex('content');
    client.files.set(
      SYNC_INDEX_PATH,
      JSON.stringify({ schemaVersion: 1, projects: { p1: { name: 'Paper', updatedAt: 100 } } }),
    );
    client.files.set(
      projectManifestPath('p1'),
      JSON.stringify({
        schemaVersion: 1,
        meta: makeMeta({ id: 'p1', updatedAt: 100 }),
        files: { 'main.tex': { hash: mainHash, isBinary: false } },
      }),
    );
    client.files.set(projectFilePath('p1', 'main.tex'), 'content');
    await stateStore.put({
      projectId: 'p1',
      syncedHashes: { 'main.tex': mainHash },
      lastSyncedAt: 100,
    });

    const firstSummary = await engine.syncAll();
    expect(firstSummary.errors).toEqual([]);
    const index = JSON.parse(client.files.get(SYNC_INDEX_PATH) as string);
    expect(index.projects.p1.deleted).toBe(true);
    expect(index.projects.p1.updatedAt).toBe(NOW);
    expect(client.files.has(projectManifestPath('p1'))).toBe(false);
    expect(client.files.has(projectFilePath('p1', 'main.tex'))).toBe(false);
    expect(await stateStore.get('p1')).toBeNull();

    const store2 = createProjectStore(nextDbName());
    const stateStore2 = createSyncStateStore(nextDbName());
    await store2.saveProject(await makeProject('p1', { 'main.tex': 'old' }, { updatedAt: 200 }));
    await stateStore2.put({
      projectId: 'p1',
      syncedHashes: { 'main.tex': await sha256Hex('old') },
      lastSyncedAt: 100,
    });
    const engine2 = createWebDavSyncEngine({
      store: store2,
      stateStore: stateStore2,
      client,
      now: () => NOW,
    });

    const secondSummary = await engine2.syncAll();
    expect(secondSummary.errors).toEqual([]);
    expect(await store2.getProject('p1')).toBeNull();
    expect(await stateStore2.get('p1')).toBeNull();
    expect(secondSummary.changedProjectIds).toContain('p1');
  });

  it('keeps local project when tombstone older than local edit', async () => {
    const { store, client, engine } = setupEngine();
    const localHash = await sha256Hex('new edit');
    await store.saveProject(
      await makeProject('p1', { 'main.tex': 'new edit' }, { updatedAt: 200 }),
    );
    client.files.set(
      SYNC_INDEX_PATH,
      JSON.stringify({
        schemaVersion: 1,
        projects: { p1: { name: 'Paper', updatedAt: 100, deleted: true } },
      }),
    );

    const summary = await engine.syncAll();
    expect(summary.errors).toEqual([]);
    const index = JSON.parse(client.files.get(SYNC_INDEX_PATH) as string);
    expect(index.projects.p1).toEqual({ name: 'Paper', updatedAt: 200 });
    expect(index.projects.p1.deleted).toBeUndefined();
    expect(client.files.has(projectFilePath('p1', 'main.tex'))).toBe(true);
    expect(client.files.get(projectFilePath('p1', 'main.tex'))).toBe('new edit');
    const manifest = JSON.parse(client.files.get(projectManifestPath('p1')) as string);
    expect(manifest.files['main.tex'].hash).toBe(localHash);
    expect(manifest.meta.updatedAt).toBe(200);
    expect(summary.pushedProjects).toBe(1);
  });

  it('records per-project error and preserves local data on malformed manifest or hash mismatch', async () => {
    const { store, stateStore, client, engine } = setupEngine();
    await store.saveProject(await makeProject('p1', { 'main.tex': 'local' }));
    client.files.set(projectManifestPath('p1'), '{not json');

    const summary = await engine.syncAll();
    expect(summary.errors[0].projectId).toBe('p1');
    expect(engine.getSnapshot().state).toBe('error');
    const local = await store.getProject('p1');
    expect(local!.files['main.tex'].content).toBe('local');
    expect(local!.meta).toEqual(makeMeta({ id: 'p1' }));
    expect(await stateStore.get('p1')).toBeNull();
    expect(client.files.has(projectFilePath('p1', 'main.tex'))).toBe(false);

    const hashSetup = setupEngine();
    const localHash = await sha256Hex('local');
    await hashSetup.store.saveProject(await makeProject('p1', { 'main.tex': 'local' }));
    await hashSetup.stateStore.put({
      projectId: 'p1',
      syncedHashes: { 'main.tex': localHash },
      lastSyncedAt: 50,
    });
    hashSetup.client.files.set(
      projectManifestPath('p1'),
      JSON.stringify({
        schemaVersion: 1,
        meta: makeMeta({ id: 'p1', updatedAt: 200 }),
        files: { 'main.tex': { hash: await sha256Hex('expected'), isBinary: false } },
      }),
    );
    hashSetup.client.files.set(projectFilePath('p1', 'main.tex'), 'tampered');

    const hashSummary = await hashSetup.engine.syncAll();
    expect(hashSummary.errors[0].projectId).toBe('p1');
    expect(hashSetup.engine.getSnapshot().state).toBe('error');
    const unchanged = await hashSetup.store.getProject('p1');
    expect(unchanged!.files['main.tex'].content).toBe('local');
    expect(Object.keys(unchanged!.files)).toEqual(['main.tex']);
    expect(await hashSetup.stateStore.get('p1')).toEqual({
      projectId: 'p1',
      syncedHashes: { 'main.tex': localHash },
      lastSyncedAt: 50,
    });
    expect(hashSetup.client.files.get(projectFilePath('p1', 'main.tex'))).toBe('tampered');
    expect(hashSetup.client.files.has(projectManifestPath('p1'))).toBe(true);
  });

  it('rejects malformed manifest meta fields and file entries without touching local project', async () => {
    const { store, client, engine } = setupEngine();
    await store.saveProject(await makeProject('p1', { 'main.tex': 'local' }));
    client.files.set(
      projectManifestPath('p1'),
      JSON.stringify({
        schemaVersion: 1,
        meta: { mainFile: 'main.tex', updatedAt: 999 },
        files: {},
      }),
    );

    const summary = await engine.syncAll();
    expect(summary.errors[0].projectId).toBe('p1');
    expect(summary.errors[0].message).toBe('Invalid remote project manifest');
    expect(engine.getSnapshot().state).toBe('error');
    const local = await store.getProject('p1');
    expect(local!.meta).toEqual(makeMeta({ id: 'p1' }));
    expect(local!.files['main.tex'].content).toBe('local');

    const invalidFiles = setupEngine();
    await invalidFiles.store.saveProject(await makeProject('p1', { 'main.tex': 'local' }));
    invalidFiles.client.files.set(
      projectManifestPath('p1'),
      JSON.stringify({
        schemaVersion: 1,
        meta: makeMeta({ id: 'p1', updatedAt: 999 }),
        files: { 'main.tex': { hash: 123, isBinary: 'no' } },
      }),
    );
    const invalidSummary = await invalidFiles.engine.syncAll();
    expect(invalidSummary.errors[0].projectId).toBe('p1');
    expect(invalidSummary.errors[0].message).toBe('Invalid remote project manifest');
    const unchanged = await invalidFiles.store.getProject('p1');
    expect(unchanged!.meta).toEqual(makeMeta({ id: 'p1' }));
    expect(unchanged!.files['main.tex'].content).toBe('local');
  });

  it('throws on malformed remote index and leaves local projects untouched', async () => {
    const { store, client, engine } = setupEngine();
    await store.saveProject(await makeProject('p1', { 'main.tex': 'local' }));
    client.files.set(SYNC_INDEX_PATH, '[]');

    await expect(engine.syncAll()).rejects.toThrow('Invalid remote sync index');
    expect(engine.getSnapshot().state).toBe('error');
    const local = await store.getProject('p1');
    expect(local!.files['main.tex'].content).toBe('local');
  });

  it('returns the same in-flight promise for concurrent syncAll calls', async () => {
    const { store, engine } = setupEngine();
    await store.saveProject(await makeProject('p1', { 'main.tex': 'hello' }));

    const first = engine.syncAll();
    const second = engine.syncAll();
    expect(second).toBe(first);
    await first;
  });
});

describe('debounced sync scheduler', () => {
  it('coalesces schedules and ignores overlap', async () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const scheduler = createDebouncedSyncScheduler(run, 100);
    scheduler.schedule();
    scheduler.schedule();
    vi.advanceTimersByTime(99);
    expect(run).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);

    scheduler.cancel();
    scheduler.schedule();
    scheduler.cancel();
    vi.advanceTimersByTime(100);
    expect(run).toHaveBeenCalledTimes(1);

    let resolveRun!: () => void;
    let calls = 0;
    const overlapRun = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return new Promise<void>((resolve) => {
          resolveRun = resolve;
        });
      }
      return Promise.resolve();
    });
    const scheduler2 = createDebouncedSyncScheduler(overlapRun, 100);
    scheduler2.schedule();
    await vi.advanceTimersByTimeAsync(100);
    expect(overlapRun).toHaveBeenCalledTimes(1);

    scheduler2.schedule();
    scheduler2.schedule();
    await vi.advanceTimersByTimeAsync(100);
    expect(overlapRun).toHaveBeenCalledTimes(1);

    resolveRun();
    await Promise.resolve();
    await Promise.resolve();
    expect(overlapRun).toHaveBeenCalledTimes(2);
  });
});
