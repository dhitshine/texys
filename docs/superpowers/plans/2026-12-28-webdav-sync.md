# BYOS WebDAV Cloud Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add optional bring-your-own-storage WebDAV sync (Nextcloud-compatible) that mirrors IndexedDB projects to a user-configured remote folder with conflict-safe three-way file sync and project deletion tombstones.

**Architecture:** Pure planner compares local hashes, last-synced hashes, and remote manifest hashes; a fetch-based WebDAV client handles Basic Auth and WebDAV verbs; a sync engine orchestrates push/pull/index through the existing `ProjectStore`. EditorPage lazily wires a settings dialog, status snapshots, and debounced auto-sync. Compiler and landing-page bundles stay untouched.

**Tech Stack:** TypeScript, React 19, `idb` (already installed), WebDAV over `fetch`, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-28-webdav-sync.md`

## Global Constraints

- Local-first: IndexedDB (`texys-projects-v1`) remains source of truth; sync optional, off by default.
- BYOS WebDAV only; Basic Auth with username + app password. No OAuth, no backend, no secrets in build.
- No new dependencies. Use existing `idb` package.
- WebDAV URL must be `http:` or `https:`; reject embedded username/password, query, hash; trim whitespace and trailing `/`.
- Store config in `localStorage` under `texys-webdav-config-v1`; store sync state in IndexedDB `texys-sync-state-v1`.
- Remote layout: `texys-sync/index.json`, `texys-sync/<projectId>/manifest.json`, `texys-sync/<projectId>/files/<encoded path>`.
- Project ids must match `^[a-zA-Z0-9._-]+$` and not be `.` or `..`; path segments must reject `..`, `.`, empty, NUL before network calls.
- Sync modules imported only from lazy `EditorPage`/`SyncDialog`, never `App.tsx`/`LandingPage.tsx`; landing isolation tests stay green.
- UI uses semantic CSS tokens only, `@phosphor-icons/react`, explicit `aria-label` on icon-only buttons, no emojis/raw hex.
- Conventional Commits; no AI tool attribution trailers.
- After final edit run fresh: `pnpm typecheck`, `pnpm test:run`, `pnpm build`.

## Review Focus

- Both devices edit same file since last sync → original path gets remote content, local content preserved as `<stem>.conflict-<YYYYMMDDHHmmss><ext>`, conflict copy uploaded; no data loss.
- Local deletion while remote changed → remote version restored locally instead of deleting remote file.
- Remote manifest/index missing, malformed JSON, or downloaded file hash mismatch → per-project error surfaced, local project remains unchanged and intact.
- WebDAV URL/path with spaces/unicode or invalid/nested path segments → segments encoded, traversal rejected before any `fetch`.
- Offline/network failure mid-sync → local IndexedDB consistent, status `error`, next sync retries cleanly without corrupting sync state.

---

### Task 1: Sync Types and Config Storage

**Files:**
- Create: `apps/web/src/services/sync-types.ts`
- Create: `apps/web/src/services/sync-config.ts`
- Test: `apps/web/tests/sync-config.test.ts`

**Interfaces:**
- Consumes: `ProjectMeta` from `../store/project-db`
- Produces:
  - `sync-types.ts` exports:
    ```ts
    export interface WebDavConfig { url: string; username: string; password: string; autoSync: boolean; }
    export interface SyncFileHash { hash: string; isBinary: boolean; }
    export interface RemoteProjectManifest {
      schemaVersion: 1;
      meta: ProjectMeta;
      files: Record<string, SyncFileHash>;
    }
    export interface RemoteIndexEntry { name: string; updatedAt: number; deleted?: boolean; }
    export interface RemoteIndex { schemaVersion: 1; projects: Record<string, RemoteIndexEntry>; }
    export interface ProjectSyncState {
      projectId: string;
      syncedHashes: Record<string, string>;
      lastSyncedAt: number;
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
    ```
  - `sync-config.ts`:
    ```ts
    export const SYNC_CONFIG_STORAGE_KEY = 'texys-webdav-config-v1';
    export function normalizeWebDavUrl(raw: string): string | null;
    export function validateSyncConfig(input: {
      url: string; username: string; password: string; autoSync?: boolean;
    }): { config: WebDavConfig | null; error: string | null };
    export function loadSyncConfig(
      storage?: Pick<Storage, 'getItem'> | null,
    ): WebDavConfig | null;
    export function saveSyncConfig(
      config: WebDavConfig,
      storage?: Pick<Storage, 'setItem'> | null,
    ): void;
    export function clearSyncConfig(
      storage?: Pick<Storage, 'removeItem'> | null,
    ): void;
    ```
  - Exact validation errors: invalid URL → `'Enter a valid HTTP(S) WebDAV URL.'`; empty username → `'Username is required.'`; empty password → `'App password is required.'`.
  - Defaults: `autoSync` default `false`. `normalizeWebDavUrl` trims, rejects non-http(s), embedded credentials, query, hash; strips trailing `/` path slashes and preserves origin + path.
  - Storage defaults to `window.localStorage` when available, otherwise `null`; guard missing/throwing storage.

- [ ] **Step 1: Write failing tests in `apps/web/tests/sync-config.test.ts`**

```ts
import { describe, expect, it } from 'vitest';
import {
  clearSyncConfig,
  loadSyncConfig,
  normalizeWebDavUrl,
  saveSyncConfig,
  validateSyncConfig,
} from '../src/services/sync-config';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

describe('sync-config', () => {
  it('normalizes valid WebDAV URLs and rejects unsafe ones', () => {
    expect(normalizeWebDavUrl('  https://cloud.example/remote.php/dav/files/alice///  ')).toBe(
      'https://cloud.example/remote.php/dav/files/alice',
    );
    expect(normalizeWebDavUrl('http://localhost:8080')).toBe('http://localhost:8080');
    expect(normalizeWebDavUrl('ftp://cloud.example/x')).toBeNull();
    expect(normalizeWebDavUrl('https://user:pass@cloud.example/x')).toBeNull();
    expect(normalizeWebDavUrl('https://cloud.example/x?y=1')).toBeNull();
    expect(normalizeWebDavUrl('')).toBeNull();
  });

  it('validates required fields with exact messages', () => {
    expect(validateSyncConfig({ url: 'ftp://x', username: 'u', password: 'p' })).toEqual({
      config: null,
      error: 'Enter a valid HTTP(S) WebDAV URL.',
    });
    expect(
      validateSyncConfig({ url: 'https://cloud.example/x', username: ' ', password: 'p' }),
    ).toEqual({ config: null, error: 'Username is required.' });
    expect(
      validateSyncConfig({ url: 'https://cloud.example/x', username: 'u', password: '' }),
    ).toEqual({ config: null, error: 'App password is required.' });
    expect(
      validateSyncConfig({ url: 'https://cloud.example/x', username: 'u', password: 'p' }),
    ).toEqual({
      config: {
        url: 'https://cloud.example/x',
        username: 'u',
        password: 'p',
        autoSync: false,
      },
      error: null,
    });
  });

  it('saves, loads, and clears config; ignores corrupt stored data', () => {
    const storage = memoryStorage();
    saveSyncConfig({ url: 'https://cloud.example/x', username: 'alice', password: 'app-pass', autoSync: true }, storage);
    expect(loadSyncConfig(storage)).toEqual({
      url: 'https://cloud.example/x',
      username: 'alice',
      password: 'app-pass',
      autoSync: true,
    });

    storage.setItem('texys-webdav-config-v1', '{bad json');
    expect(loadSyncConfig(storage)).toBeNull();
    clearSyncConfig(storage);
    expect(loadSyncConfig(storage)).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-config.test.ts`
Expected: FAIL — module `../src/services/sync-config` not found.

- [ ] **Step 3: Implement `sync-types.ts` and `sync-config.ts`**

Use types from Interfaces block. `validateSyncConfig` trims url/username/password; password trimmed? Do not trim password; check `password.trim().length === 0` for required but preserve original password. Add comment on plaintext storage: `// ponytail: app password stored in localStorage; use OS credential vault if shared-device threat matters`.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-config.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/sync-types.ts apps/web/src/services/sync-config.ts apps/web/tests/sync-config.test.ts
git commit -m "feat(web): add webdav sync config and types"
```

---

### Task 2: Sync State Store

**Files:**
- Create: `apps/web/src/services/sync-state.ts`
- Test: `apps/web/tests/sync-state.test.ts`

**Interfaces:**
- Consumes: `ProjectSyncState` from `./sync-types`, `openDB`/`DBSchema` from `idb`
- Produces:
  ```ts
  export interface SyncStateStore {
    get(projectId: string): Promise<ProjectSyncState | null>;
    put(state: ProjectSyncState): Promise<void>;
    delete(projectId: string): Promise<void>;
    list(): Promise<ProjectSyncState[]>;
    clear(): Promise<void>;
  }
  export function createSyncStateStore(dbName?: string): SyncStateStore;
  ```
  - Default DB name: `'texys-sync-state-v1'`, object store `'projects'`, keyPath `'projectId'`.

- [ ] **Step 1: Write failing tests in `apps/web/tests/sync-state.test.ts`**

```ts
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createSyncStateStore } from '../src/services/sync-state';

let dbSeq = 0;
const nextDbName = () => `texys-sync-state-test-${Date.now()}-${++dbSeq}`;

describe('sync-state', () => {
  it('round-trips, overwrites, lists, deletes, and clears project sync state', async () => {
    const store = createSyncStateStore(nextDbName());
    const a = { projectId: 'p1', syncedHashes: { 'main.tex': 'h1' }, lastSyncedAt: 100 };
    const b = { projectId: 'p2', syncedHashes: {}, lastSyncedAt: 200 };

    expect(await store.get('p1')).toBeNull();
    await store.put(a);
    await store.put(b);
    expect(await store.get('p1')).toEqual(a);

    await store.put({ ...a, syncedHashes: { 'main.tex': 'h2' }, lastSyncedAt: 300 });
    expect(await store.get('p1')).toEqual({
      projectId: 'p1',
      syncedHashes: { 'main.tex': 'h2' },
      lastSyncedAt: 300,
    });
    expect((await store.list()).map((s) => s.projectId)).toEqual(['p1', 'p2']);

    await store.delete('p1');
    expect(await store.get('p1')).toBeNull();
    await store.clear();
    expect(await store.list()).toEqual([]);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-state.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `createSyncStateStore`**

Use existing `idb` pattern from `apps/web/src/store/project-db.ts`; lazy-open DB per store instance; `list` returns `db.getAll('projects')`; `clear` clears object store. Clamp/clone state? Store plain object; return shallow copies with cloned `syncedHashes` so callers cannot mutate stored state.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-state.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/sync-state.ts apps/web/tests/sync-state.test.ts
git commit -m "feat(web): add sync state store"
```

---

### Task 3: WebDAV Client

**Files:**
- Create: `apps/web/src/services/webdav-client.ts`
- Test: `apps/web/tests/webdav-client.test.ts`

**Interfaces:**
- Consumes: `WebDavConfig` shape (url/username/password only)
- Produces:
  ```ts
  export class WebDavHttpError extends Error {
    constructor(status: number, path: string);
    readonly status: number;
    readonly path: string;
  }
  export interface WebDavClient {
    testConnection(): Promise<void>;
    ensureDirectory(path: string): Promise<void>;
    getText(path: string): Promise<string | null>;
    getBytes(path: string): Promise<Uint8Array | null>;
    putFile(path: string, body: string | Uint8Array, contentType?: string): Promise<void>;
    deleteFile(path: string): Promise<void>;
  }
  export function createWebDavClient(options: {
    url: string;
    username: string;
    password: string;
    fetchImpl?: typeof fetch;
  }): WebDavClient;
  ```
  - `resolveWebDavUrl(path)` rejects empty/`.`/`..`/NUL segments and paths starting with `/`? Normalize leading slash by stripping; reject unsafe.
  - URL resolution: `${baseUrl}/${encodedSegments}`; encode each segment with `encodeURIComponent` (spaces → `%20`).
  - Every request sends `Authorization: Basic <base64(utf8(username:password))>`.
  - `ensureDirectory`: recursive `MKCOL` per segment in order; success statuses `200`, `201`, `204`, `405`; throw `WebDavHttpError` otherwise.
  - `testConnection`: `ensureDirectory('texys-sync')`.
  - `getText`/`getBytes`: `GET`; `404` → `null`; success read body; other non-2xx → throw.
  - `putFile`: `PUT` with default `Content-Type: application/octet-stream`; string body text/plain? Use caller `contentType` or `application/octet-stream`; statuses 200/201/204 ok.
  - `deleteFile`: `DELETE`; `404` ok; 2xx ok; else throw.

- [ ] **Step 1: Write failing tests in `apps/web/tests/webdav-client.test.ts`**

Test helper: fake `fetchImpl = vi.fn()` returning `{ ok, status, text: async () => ..., arrayBuffer: async () => ... }` as `Response`; inspect `calls` for `[url, init]`.

Test cases:
```ts
it('sends Basic Auth and encodes path segments', ...)
// createWebDavClient({url:'https://cloud.example/remote.php/dav/files/alice', username:'alice', password:'app-pass', fetchImpl})
// await client.putFile('texys-sync/p1/files/chapters/my file.tex', 'hello', 'text/plain; charset=utf-8')
// expect(fetchImpl).toHaveBeenCalledWith(
//   'https://cloud.example/remote.php/dav/files/alice/texys-sync/p1/files/chapters/my%20file.tex',
//   expect.objectContaining({ method: 'PUT', headers: expect.objectContaining({
//     Authorization: 'Basic YWxpY2U6YXBwLXBhc3M=',
//     'Content-Type': 'text/plain; charset=utf-8',
//   }), body: 'hello' })
// )
it('creates nested directories recursively and treats 405 as existing', ...)
// ensureDirectory('texys-sync/p1/files') issues MKCOL for texys-sync, texys-sync/p1, texys-sync/p1/files in order; 405 on second accepted.
it('handles 404 as null for getText/getBytes and ignores 404 on delete', ...)
it('throws WebDavHttpError on 401 and non-2xx writes; rejects traversal paths before fetch', ...)
// getText('../../etc') rejects toThrow('Invalid WebDAV path')
// putFile returns 401 response -> rejects.toMatchObject({status:401})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/webdav-client.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `createWebDavClient`**

Use `buildUrl(path)` helper; `ensureDirectory` split path segments and call `MKCOL` sequentially; set `headers.Authorization`; Content-Type only on `putFile`; for `Uint8Array` pass body directly; for string pass body; handle `status === 404` in get/delete. No XML parsing needed (only MKCOL/GET/PUT/DELETE).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web exec vitest run tests/webdav-client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/webdav-client.ts apps/web/tests/webdav-client.test.ts
git commit -m "feat(web): add webdav client"
```

---

### Task 4: Sync Planner

**Files:**
- Create: `apps/web/src/services/sync-planner.ts`
- Test: `apps/web/tests/sync-planner.test.ts`

**Interfaces:**
- Consumes: `RemoteProjectManifest`, `SyncFileHash` from `./sync-types`; `ProjectMeta` from `../store/project-db`
- Produces:
  ```ts
  export interface ConflictCopy { fromPath: string; toPath: string; }
  export interface SyncPlan {
    uploadFiles: string[];
    downloadFiles: string[];
    deleteRemoteFiles: string[];
    deleteLocalFiles: string[];
    conflictCopies: ConflictCopy[];
    nextMeta: ProjectMeta;
    nextSyncedHashes: Record<string, string>;
  }
  export function makeConflictPath(
    path: string,
    existingPaths: Iterable<string>,
    timestamp: number,
  ): string;
  export function planProjectSync(input: {
    local: { meta: ProjectMeta; files: Record<string, SyncFileHash> };
    remote: RemoteProjectManifest | null;
    baseHashes: Record<string, string>;
    now: number;
  }): SyncPlan;
  ```
  - `makeConflictPath`: UTC stamp from `new Date(timestamp).toISOString().replace(/\D/g, '').slice(0, 14)`; insert `.conflict-<stamp>` before final extension of basename (`main.tex` → `main.conflict-20261228010203.tex`; no extension → `Makefile.conflict-20261228010203`); if already in existingPaths append `-2`, `-3` before extension/end.
  - Planner rules exactly per `docs/superpowers/specs/2026-12-28-webdav-sync.md` "Three-Way File Sync Rules"; conflict adds copy, download original, upload conflict copy; `nextSyncedHashes` reflects final both-sides hashes; `uploadFiles` includes conflict copy target path (and does not duplicate original path except normal upload rules); arrays deterministic sorted by path.

- [ ] **Step 1: Write failing tests in `apps/web/tests/sync-planner.test.ts`**

Use helper:
```ts
const meta = (updatedAt = 100, id = 'p1'): ProjectMeta => ({
  id, name: 'Paper', engine: 'pdflatex', mainFile: 'main.tex',
  autoCompile: true, createdAt: 1, updatedAt,
});
const f = (hash: string, isBinary = false) => ({ hash, isBinary });
```
Test cases with exact expectations:
```ts
it('uploads all files when remote manifest is absent', () => {
  const plan = planProjectSync({
    local: { meta: meta(), files: { 'main.tex': f('h1'), 'note.bin': f('h2', true) } },
    remote: null, baseHashes: {}, now: 1000,
  });
  expect(plan).toEqual({
    uploadFiles: ['main.tex', 'note.bin'], downloadFiles: [], deleteRemoteFiles: [],
    deleteLocalFiles: [], conflictCopies: [], nextMeta: meta(),
    nextSyncedHashes: { 'main.tex': 'h1', 'note.bin': 'h2' },
  });
});
it('downloads remote-only file and uploads local-only file', ...)
// remote manifest has 'remote.tex': f('r1'); local has 'local.tex': f('l1'); base {}
it('keeps three-way decisions for local change, remote change, and unchanged', ...)
// local files: unchanged h1, local-change l2, remote-change base r0; remote: unchanged h1, local-change base l0, remote-change r2; base matches old
// expect uploadFiles ['local.tex'], downloadFiles ['remote.tex'], no conflicts, nextSyncedHashes all final
it('deletes remote on unchanged local deletion and restores remote when remote changed', ...)
// local misses 'deleted.tex' present remote with base hash same -> deleteRemoteFiles
// local misses 'restored.tex' present remote with base old != remote new -> downloadFiles
it('deletes local when remote deleted unchanged and re-uploads when local changed', ...)
it('creates conflict copy, downloads remote, uploads copy for diverged files', () => {
  const plan = planProjectSync({
    local: { meta: meta(200), files: { 'main.tex': f('local2'), 'other.tex': f('o1') } },
    remote: { schemaVersion: 1, meta: meta(100), files: { 'main.tex': f('remote2'), 'other.tex': f('o1') } },
    baseHashes: { 'main.tex': 'base1', 'other.tex': 'o1' }, now: 1700000000000,
  });
  expect(plan.conflictCopies).toEqual([{ fromPath: 'main.tex', toPath: 'main.conflict-20231114221320.tex' }]);
  expect(plan.downloadFiles).toEqual(['main.tex']);
  expect(plan.uploadFiles).toEqual(['main.conflict-20231114221320.tex']);
  expect(plan.nextSyncedHashes).toEqual({
    'main.tex': 'remote2',
    'main.conflict-20231114221320.tex': 'local2',
    'other.tex': 'o1',
  });
  expect(plan.nextMeta).toEqual(meta(200));
});
it('treats differing first-sync files as conflict and avoids conflict name collisions', ...)
// remote and local both have 'a.tex' different with base {}; timestamp known; conflict path a.conflict-...tex
// makeConflictPath('a.tex', ['a.tex', 'a.conflict-...tex'], ts) === 'a.conflict-...tex-2'? Note suffix position: before extension => a.conflict-...-2.tex? Define exact in implementation/tests; plan chooses append -2 before extension: a.conflict-20231114221320-2.tex. Use that.
it('picks newer metadata by updatedAt while keeping local id', ...)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-planner.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `makeConflictPath` and `planProjectSync`**

Iterate sorted union of local/remote paths. Implement matrix from spec. For conflict copy path call `makeConflictPath(path, [...localPaths, ...remotePaths, ...usedConflictPaths], now)`; track used conflict paths so multiple conflicts in one plan don't collide. `nextMeta`: if `remote === null` local; else `(local.meta.updatedAt >= remote.meta.updatedAt ? local.meta : remote.meta)` with `id: local.meta.id`. For remote downloaded file hash use remote hash; conflict copy hash local hash; upload local hash. Return sorted action arrays (except conflictCopies order path sorted).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-planner.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/sync-planner.ts apps/web/tests/sync-planner.test.ts
git commit -m "feat(web): add webdav sync planner"
```

---

### Task 5: WebDAV Sync Engine

**Files:**
- Create: `apps/web/src/services/webdav-sync.ts`
- Test: `apps/web/tests/webdav-sync.test.ts`

**Interfaces:**
- Consumes: `ProjectStore` from `../store/project-db`; `SyncStateStore` + `createSyncStateStore` from `./sync-state`; `WebDavClient` + `createWebDavClient` from `./webdav-client`; `planProjectSync` from `./sync-planner`; `sha256Hex` from `@texys/compiler-core`; types from `./sync-types`; `WebDavConfig` from `./sync-types`.
- Produces:
  ```ts
  export const SYNC_ROOT_FOLDER = 'texys-sync';
  export const SYNC_INDEX_PATH = 'texys-sync/index.json';
  export function projectManifestPath(projectId: string): string;
  export function projectFilePath(projectId: string, filePath: string): string;
  export interface WebDavSyncEngineOptions {
    store: ProjectStore;
    stateStore: SyncStateStore;
    client: WebDavClient;
    now?: () => number;
  }
  export interface WebDavSyncEngine {
    getSnapshot(): SyncSnapshot;
    subscribe(listener: () => void): () => void;
    syncAll(): Promise<SyncSummary>;
    dispose(): void;
  }
  export function createWebDavSyncEngine(options: WebDavSyncEngineOptions): WebDavSyncEngine;
  export function createConfiguredWebDavSyncEngine(
    store: ProjectStore,
    config: WebDavConfig,
  ): WebDavSyncEngine;
  export interface DebouncedSyncScheduler { schedule(): void; cancel(): void; }
  export function createDebouncedSyncScheduler(
    run: () => void | Promise<void>,
    delayMs?: number,
  ): DebouncedSyncScheduler;
  ```
  - `projectManifestPath('p1')` → `'texys-sync/p1/manifest.json'`; `projectFilePath('p1', 'chapters/a.tex')` → `'texys-sync/p1/files/chapters/a.tex'`; validate project id with `/^[a-zA-Z0-9._-]+$/` and not `.`/`..`, reject invalid path segments with `Invalid sync project id` / `Invalid sync file path`.
  - Engine snapshot starts `{state:'idle', message:'', lastSyncedAt:null, conflictCount:0}`; `syncAll` sets `syncing`, then `synced` or `error`; emits listeners; `syncAll` concurrent calls return same in-flight promise.
  - Remote download decode: `isBinary` true → `Uint8Array`, false → UTF-8 string; verify downloaded bytes `sha256Hex(content) === manifest.files[path].hash`; mismatch throws before saving local project.
  - Upload content types: binary `application/octet-stream`; text `text/plain; charset=utf-8`; JSON `application/json`.
  - Manifest PUT after file uploads/deletes; index PUT last; local `store.saveProject` only after all downloads/conflicts/deletes for project are prepared.
  - Per-project errors collected in `summary.errors`; malformed manifest/index JSON throws project/global error, leaves local untouched. `changedProjectIds` includes pulled, local-deleted-by-tombstone, and active-project pulled/conflict-change ids.

- [ ] **Step 1: Write failing tests in `apps/web/tests/webdav-sync.test.ts`**

Test double: in-memory `WebDavClient` backed by `Map<string, string | Uint8Array>`; `ensureDirectory` records paths; `getText` returns string/null; `getBytes` returns Uint8Array/null; `putFile` copies body; `deleteFile` deletes (404 ignored). Use `fake-indexeddb/auto`, `createProjectStore(nextDbName())`, `createSyncStateStore(nextDbName())`, fixed `now = () => 1700000000000`.

Test cases:
```ts
it('pushes local projects, manifest, index, and sync state on first sync', async () => { ... })
// local project p1 with main.tex; after syncAll: fake client has texys-sync/index.json, texys-sync/p1/manifest.json, texys-sync/p1/files/main.tex; state has main hash; summary.pushedProjects === 1; snapshot.state === 'synced'.
it('pulls a new remote project into local store after verifying file hashes', async () => { ... })
// fake client has active index p2 + manifest + file with correct sha256; syncAll -> store.getProject('p2') exists with content; state written; summary.pulledProjects === 1; changedProjectIds includes 'p2'.
it('creates conflict copy, downloads remote original, uploads copy, and updates state', async () => { ... })
// local p1 main local2, remote manifest main remote2, base state base1 -> after sync: local main content remote2; local conflict file main.conflict-20231114221320.tex content local2; remote has both; summary.conflictCount === 1; snapshot.conflictCount === 1; changedProjectIds includes 'p1'.
it('tombstones local deletion and removes local project on other device seeing tombstone', async () => { ... })
// state exists + remote active, local store empty -> syncAll marks index entry deleted true, deletes manifest/files, state deleted.
// then create new store copy with local project p1 + state; remote index tombstone updatedAt newer -> syncAll deletes local p1, state delete; changedProjectIds includes 'p1'.
it('keeps local project when tombstone older than local edit', async () => { ... })
// remote index tombstone updatedAt 100, local meta.updatedAt 200 -> sync uploads local active entry cleared deleted.
it('records per-project error and preserves local data on malformed manifest or hash mismatch', async () => { ... })
// malformed manifest JSON -> summary.errors[0].projectId === 'p1'; local project unchanged; snapshot.state === 'error'.
// downloaded file bytes mismatch manifest hash -> local project unchanged; error recorded.
it('debounced scheduler coalesces schedules and ignores overlap', async () => { ... })
// vi.useFakeTimers(); schedule twice within delay -> run once after 100ms; while run pending, schedule waits until resolved then runs once.
```

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/webdav-sync.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `webdav-sync.ts`**

Implement helpers and engine per Interfaces/spec:
  - `readRemoteIndex(client)`: `getText(SYNC_INDEX_PATH)`; null → `{schemaVersion:1, projects:{}}`; parse JSON; validate object/schemaVersion===1 and projects object else throw `Error('Invalid remote sync index')`.
  - `parseManifest(raw)`: parse JSON; require schemaVersion===1, meta object, files object; else throw `Error('Invalid remote project manifest')`.
  - `syncProject(id, remoteIndex, now)`: load local project; get state; fetch manifest; plan; apply conflict copies/deleteLocal/downloads/nextMeta into cloned `ProjectData`; verify download hashes; `store.saveProject`; ensure dirs `texys-sync`, `texys-sync/<id>`, `files`; upload files sorted, delete remote files sorted, put manifest if remote absent or actions/metadata changed; put state with `plan.nextSyncedHashes`; update index entry active.
  - `syncAll`: in-flight guard; snapshot syncing; ensure root; read index; local metas/state list; handle tombstones/local deletions/new remote project pull per spec; sync local projects; write index if changed; snapshot synced/error; summary with changedProjectIds sorted unique.
  - `createConfiguredWebDavSyncEngine`: wires `createSyncStateStore()` and `createWebDavClient({url: config.url, username: config.username, password: config.password})`.
  - `createDebouncedSyncScheduler`: `setTimeout`; coalesce repeated `schedule()` calls; if run returns Promise, do not start another until settled; `cancel()` clears timer. (Use `ponytail:` comment only if needed.)

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web exec vitest run tests/webdav-sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/webdav-sync.ts apps/web/tests/webdav-sync.test.ts
git commit -m "feat(web): add webdav sync engine"
```

---

### Task 6: Sync Dialog and Toolbar Entry Point

**Files:**
- Create: `apps/web/src/components/SyncDialog.tsx`
- Modify: `apps/web/src/components/Toolbar.tsx` (props + cloud button near theme button)
- Modify: `apps/web/tests/toolbar.test.tsx` (pass new optional props / add button test if helper needs update)
- Test: `apps/web/tests/sync-dialog.test.tsx`

**Interfaces:**
- Consumes: `WebDavConfig`, `SyncSnapshot` from `../services/sync-types`; `validateSyncConfig` from `../services/sync-config`; `@phosphor-icons/react` (`CloudArrowUp`, `X`, `Check`, `ArrowClockwise` etc. — pick existing exported icons; if `CloudArrowUp` absent use `CloudCheck`/`CloudSlash` already used).
- Produces:
  ```ts
  export interface SyncDialogProps {
    open: boolean;
    config: WebDavConfig | null;
    snapshot: SyncSnapshot;
    onClose: () => void;
    onSave: (config: WebDavConfig) => Promise<void> | void;
    onTestConnection: (config: WebDavConfig) => Promise<void> | void;
    onSyncNow: () => Promise<void> | void;
    onDisconnect: () => Promise<void> | void;
  }
  export function SyncDialog(props: SyncDialogProps): ReactElement | null;
  ```
  - Dialog renders only when `open`; overlay fixed; `role="dialog"`, `aria-modal="true"`, heading `WebDAV sync`; fields labels `WebDAV URL`, `Username`, `App password`, checkbox `Sync automatically after edits`; buttons `Test connection`, `Save`, `Sync now`, `Disconnect`, `Close`; warning text `Use a Nextcloud/WebDAV app password, not your main password.`; status text shows snapshot state/message; validation/con test errors in `role="alert"`.
- Toolbar props add optional:
  ```ts
  syncSnapshot?: SyncSnapshot;
  onOpenSync?: () => void;
  ```
  Render icon-only button `aria-label="Cloud sync"` with `title={\`Cloud sync: ${syncSnapshot?.state ?? 'disabled'}\`}` only when `onOpenSync` provided; call `onOpenSync` on click.

- [ ] **Step 1: Write failing tests in `apps/web/tests/sync-dialog.test.tsx`**

Tests (Testing Library, no real timers):
```ts
it('renders existing config, warning, status, and closes via Close', ...)
// open with config url/username/password, autoSync true; expect labels/values; warning text; click Close -> onClose called.
it('validates config before calling onSave and normalizes URL', async () => { ... })
// clear URL -> Save -> alert "Enter a valid HTTP(S) WebDAV URL."; onSave not called.
// enter valid URL with trailing slash, username, password; Save -> onSave called with normalized url, autoSync boolean.
it('calls onTestConnection with draft config and shows success or bridge error text', async () => { ... })
// onTestConnection resolves -> status "Connection OK"; rejects Error('Unauthorized') -> role alert contains 'Unauthorized'.
it('calls onSyncNow and onDisconnect', async () => { ... })
```
Add toolbar test: render Toolbar with `onOpenSync={vi.fn()}`, `syncSnapshot={...}`, expect button named `Cloud sync`; click calls hook.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-dialog.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `SyncDialog.tsx` and Toolbar button**

Use semantic classes matching existing modal/dialog patterns (`bg-card`, `border-border-subtle`, `text-foreground`, `focusRingClass` pattern); Escape/backdrop close if existing dialogs do; state resets draft from props when opened (`useEffect`). `Save` validates with `validateSyncConfig`; errors set alert; success awaits `onSave` and sets saved status. `Test connection` validates same and calls `onTestConnection` with normalized config; sets `Connection OK` or error. `Disconnect` calls `onDisconnect`. Buttons disabled appropriately while busy; no emoji; all icons `aria-hidden`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @texys/web exec vitest run tests/sync-dialog.test.tsx tests/toolbar.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/SyncDialog.tsx apps/web/src/components/Toolbar.tsx apps/web/tests/sync-dialog.test.tsx apps/web/tests/toolbar.test.tsx
git commit -m "feat(web): add webdav sync dialog and toolbar entry"
```

---

### Task 7: EditorPage Wiring and Auto-Sync

**Files:**
- Modify: `apps/web/src/pages/EditorPage.tsx`
- Modify: `apps/web/tests/editor-page.test.tsx` (add `fake-indexeddb/auto` if needed; memory localStorage helper)

**Interfaces:**
- Consumes: `loadSyncConfig`, `saveSyncConfig`, `clearSyncConfig`, `validateSyncConfig`; `createWebDavClient`; `createConfiguredWebDavSyncEngine`, `createDebouncedSyncScheduler`, `WebDavSyncEngine`, `DebouncedSyncScheduler`; `SyncDialog`; `SyncSnapshot`, `SyncSummary`, `WebDavConfig`; existing `ProjectStore`/`applyLoadedProject`.
- Produces EditorPage behavior:
  - Initial sync config from `loadSyncConfig()`; state `syncSnapshot` default `{state:'disabled', message:'', lastSyncedAt:null, conflictCount:0}` when config null.
  - Effect on `syncConfig`: if config exists create engine via `createConfiguredWebDavSyncEngine(storeRef.current!, config)`, scheduler via `createDebouncedSyncScheduler(() => { void runSync(); }, 1500)`, subscribe snapshot updates; cleanup `scheduler.cancel()`, `unsubscribe`, `engine.dispose()`, clear refs. If config null cancel/dispose and reset disabled snapshot.
  - `runSync()`: if no engine return; `const summary = await engine.syncAll();`; call `refreshAfterSync(summary)`; if errors toast `${summary.errors.length} sync error(s).` error variant else toast synced summary success; errors from throw caught toast.
  - `refreshAfterSync(summary)`: if `summary.changedProjectIds.length === 0` return; reload `store.listProjects()` into `projects`; if active id was deleted pick first remaining project (or create? if none leave); if active project changed reload `store.getProject(activeId)` and `applyLoadedProject(loaded, false)` (no compile); update active state.
  - Auto-sync effect: compute `projectSyncStamp` from `projects` metadata (`id:updatedAt`) + active project `updatedAt`; when `syncConfig?.autoSync` and scheduler exists, call `scheduler.schedule()`. Skip on initial mount? optional; document if syncing on open acceptable.
  - Handlers: `handleSaveSyncConfig(config)` → `saveSyncConfig(config); setSyncConfig(config); showToast('WebDAV sync settings saved.','success')`; `handleTestConnection(config)` → `await createWebDavClient({...config}).testConnection()`; `handleSyncNow()` → `await runSync()`; `handleDisconnect()` → `clearSyncConfig(); setSyncConfig(null); showToast('WebDAV sync disconnected.','success')`.
  - Toolbar receives `syncSnapshot`, `onOpenSync={() => setSyncDialogOpen(true)}`; render `<SyncDialog ...>` inside workspace root with open/config/snapshot and handlers.
- Tests in `apps/web/tests/editor-page.test.tsx`:
  - Set memory localStorage with config `{url:'https://cloud.example/dav', username:'alice', password:'app-pass', autoSync:false}`; render EditorPage; click button `Cloud sync`; expect dialog heading `WebDAV sync`, URL field value; click `Disconnect`; expect localStorage key null and dialog closed/disabled.
  - Auto-sync scheduling can be tested in `webdav-sync.test.ts` scheduler; if testing EditorPage auto pass, mock engine? Skip complex; add test that with config `autoSync:true` changing editor calls mocked `syncAll` after 1500ms via `vi.useFakeTimers` only if feasible; otherwise rely scheduler test + manual.

- [ ] **Step 1: Write failing test in `apps/web/tests/editor-page.test.tsx`**

Add `import 'fake-indexeddb/auto';` at top of test file and a memory localStorage helper (same pattern as existing test). Add:
```ts
it('loads stored WebDAV config, opens sync dialog, and disconnects', async () => {
  // install memory localStorage; set texys-webdav-config-v1 JSON config autoSync false
  // render EditorPage with existing mocked store/scheduler
  // await waitFor active project; click button Cloud sync; expect heading WebDAV sync and input WebDAV URL value
  // click Disconnect; await waitFor localStorage.getItem('texys-webdav-config-v1') === null
});
```
(Mock `sync-state`/`webdav-sync` if jsdom/network requires; existing test mocks blocks can add `vi.mock('../src/services/webdav-sync', ...)` returning engine with `getSnapshot`, `subscribe`, `syncAll`, `dispose`; `vi.mock('../src/services/sync-state', ...)` if needed. Keep mock state resettable.)

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web exec vitest run tests/editor-page.test.tsx`
Expected: FAIL — sync button/dialog not found or config key unchanged.

- [ ] **Step 3: Implement EditorPage wiring and auto-sync**

Add imports/state/effects/handlers as Interfaces. Ensure `applyLoadedProject` still works; if `store.listProjects()` empty after remote delete, keep `activeProject`? If no projects left, handle gracefully (maybe create blank? existing code can create fallback only on initial load; for now if no projects left set loadError? Use `setProjects([])` and leave active? Better create blank project? Keep simple: if no projects remain, create blank via existing `createBlankProject(1)` and save/apply; matches initial fallback). Ensure `syncConfig` state update triggers effect cleanup; avoid using `handleSyncRun` before definition via functions in effect using refs. Use `setSyncSnapshot` only when mounted; guard booleans.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web exec vitest run tests/editor-page.test.tsx tests/sync-dialog.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/pages/EditorPage.tsx apps/web/tests/editor-page.test.tsx
git commit -m "feat(web): wire webdav sync into editor"
```

---

### Task 8: Docs and Final Verification

**Files:**
- Modify: `README.md` (What it does add optional WebDAV sync bullet; Roadmap remove cloud sync from Milestone 2 unless daemon only)
- Modify: `docs/architecture.md` (add WebDAV sync section under services/extensibility; update Milestone 2 line)
- Modify: `docs/self-hosting.md` (note WebDAV server must allow browser CORS/WebDAV methods and HTTPS; app password; no TeXys backend)

**Interfaces:**
- Consumes: implemented feature behavior
- Produces: docs matching actual behavior; no new runtime interfaces.

- [ ] **Step 1: Update docs**

Keep concise:
  - README bullet: `- **Optional WebDAV sync.** Connect a Nextcloud/WebDAV folder to mirror projects across devices; sync is off by default and local IndexedDB stays primary.`
  - Architecture: mention `sync-config.ts`, `webdav-client.ts`, `sync-planner.ts`, `webdav-sync.ts`, conflict copies, tombstones, `SyncDialog`, localStorage app password tradeoff.
  - Self-hosting: WebDAV CORS/OPTIONS/PROPFIND/MKCOL/PUT/DELETE requirements; recommend Nextcloud app password; HTTPS.

- [ ] **Step 2: Run full verification**

Run:
```bash
pnpm typecheck
pnpm test:run
pnpm build
```
Expected: all zero errors; web tests include new sync suites; production build succeeds (`dist/sw.js` still emitted).

- [ ] **Step 3: Commit docs and any fixes**

```bash
git add README.md docs/architecture.md docs/self-hosting.md
git commit -m "docs: document optional webdav sync"
```

---

## Self-Review Notes

- Spec coverage: config/storage, client, planner, engine/index/tombstones, UI/dialog, auto-sync, docs all mapped. OAuth/hosted backend/CRDT deferred per spec.
- Type consistency: `SyncSummary.changedProjectIds` defined in Task 1 and used Task 5/7; `createConfiguredWebDavSyncEngine` defined Task 5 and consumed Task 7; `SyncDialogProps` matches Task 6/7.
- Review Focus tests assigned: conflict file (Task 4+5), local deletion/remote change (Task 4), malformed manifest/hash mismatch (Task 5), encoded/traversal path (Task 3), network failure/error status (Task 5), tombstone (Task 5).
- No new dependency; landing isolation guard remains because sync imports only in lazy EditorPage/SyncDialog.
