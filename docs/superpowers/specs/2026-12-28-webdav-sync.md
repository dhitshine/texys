# BYOS WebDAV Cloud Sync Specification

**Date:** 2026-12-28

## Goal

Optional bring-your-own-storage (BYOS) cloud sync for TeXys. Users configure a WebDAV folder (e.g. Nextcloud) and TeXys mirrors IndexedDB projects to it, with conflict-safe three-way file sync. Local-only remains the default; compilation stays local in the browser WASM worker.

## Scope (V1)

- WebDAV over HTTP(S), Basic Auth with username + app password.
- Manual settings dialog: URL, username, app password, auto-sync toggle; test connection, save, sync now, disconnect.
- Push/pull all local projects and discover remote projects through a remote index file.
- Per-file three-way merge using local hash, last-synced base hash, and remote manifest hash.
- Conflict copies preserve both versions when both sides changed.
- Project deletion tombstones so a deleted project is not resurrected by another device.
- No new runtime dependency; use existing `idb`.

## Non-goals (defer)

- OAuth/OIDC providers, Google Drive/Dropbox/GitHub adapters, official hosted backend.
- Real-time collaboration (CRDT/Yjs).
- Per-file text merge UI; conflict resolution is via conflict copy files.
- Background Sync API/service-worker sync; sync runs in the page.
- Selective project sync/folder mapping; all local projects sync under one remote folder.
- Encryption at rest client-side; WebDAV server/transport protection is user's responsibility.

## User Flow

1. User opens editor → toolbar shows cloud sync button (disabled/idle state).
2. Click opens WebDAV sync dialog. User enters URL, username, app password, auto-sync toggle.
3. Test connection ensures `texys-sync` root folder exists. Save stores config in `localStorage` key `texys-webdav-config-v1`.
4. Sync now (or debounced auto-sync after edits) runs `syncAll`.
5. Status reflected in toolbar tooltip/dialog: `disabled` | `idle` | `syncing` | `synced` | `error`. Errors shown per sync summary/toast; local data preserved.
6. Disconnect removes config only; local projects and remote files untouched.

## Config and Security

- URL must be `http:`/`https:`, non-empty host, no embedded username/password, no query/hash; trim whitespace and trailing slashes.
- Username and app password required. Password stored in `localStorage` plaintext; UI warns "Use a Nextcloud/WebDAV app password, not your main password."
- Basic Auth header built from UTF-8 credentials (`Authorization: Basic ...`).
- No secrets baked into the static bundle. No new backend service.
- Project ids must match `^[a-zA-Z0-9._-]+$` and not be `.`/`..`; file path segments are URI-encoded; `..`, `.`, empty, NUL segments rejected before network calls.
- Sync modules are imported only from lazy `EditorPage`/`SyncDialog`, never `App.tsx`/`LandingPage.tsx`; landing isolation guard stays green.
- UI uses semantic tokens only, `@phosphor-icons/react` icons, explicit `aria-label` for icon-only buttons.

## Remote Layout

Root folder configurable URL + `texys-sync/`.

```text
texys-sync/
  index.json
  <projectId>/
    manifest.json
    files/<encoded project path, folders mirrored>
```

`index.json`:

```json
{
  "schemaVersion": 1,
  "projects": {
    "project-123": { "name": "Paper", "updatedAt": 1700000000000 }
  }
}
```

A deleted project entry keeps the key with `"deleted": true` and a newer `updatedAt`.

`manifest.json`:

```json
{
  "schemaVersion": 1,
  "meta": {
    "id": "project-123",
    "name": "Paper",
    "engine": "pdflatex",
    "mainFile": "main.tex",
    "autoCompile": true,
    "createdAt": 1690000000000,
    "updatedAt": 1700000000000
  },
  "files": {
    "main.tex": { "hash": "<sha256>", "isBinary": false },
    "fonts/DejaVuSans.ttf": { "hash": "<sha256>", "isBinary": true }
  }
}
```

## Three-Way File Sync Rules

For each path, `local` = current local file hash, `remote` = remote manifest hash, `base` = last-synced hash stored in local sync state.

- Remote manifest absent (404): upload all local files, create manifest.
- Both absent: no-op.
- Local only, no base: upload local.
- Remote only, no base: download remote.
- Both present, equal: already synced.
- Both present, base present:
  - `local === base` and `remote !== base`: remote changed → download remote.
  - `remote === base` and `local !== base`: local changed → upload local.
  - both changed and equal: no-op.
  - both changed and different: conflict.
- Both present, no base, different: conflict.
- Conflict: copy local file to `<stem>.conflict-<YYYYMMDDHHmmss><ext>` (UTC timestamp, `-2`, `-3` on collision); download remote version to original path; upload conflict copy; both files remain local and remote.
- Local file missing, remote present:
  - base exists and remote hash === base: local deletion → delete remote file.
  - base absent or remote changed: preserve remote → download remote to local.
- Remote file missing, local present:
  - base exists and local hash === base: remote deletion → delete local file.
  - base absent or local changed: upload local file (restore remote).
- `nextMeta`: whichever `meta.updatedAt` is newer wins (`local.meta.updatedAt >= remote.meta.updatedAt` → local), always keeping local project id. Metadata changes push/pull with manifest.

## Project-Level Sync

`syncAll()`:

1. Ensure `texys-sync` directory; GET `index.json` (404 → empty index).
2. Read local `ProjectStore` projects and sync states.
3. For each local project not tombstoned remotely: fetch remote manifest if any, plan, apply local snapshot changes, upload/download/delete files, PUT manifest, write sync state, update index entry active.
4. Local project missing but remote index active and sync state exists: local deletion → tombstone remote entry, delete remote manifest/files, delete state.
5. Remote index active and not local and no state: new remote project → download manifest/files (verify downloaded SHA-256 against manifest hash), save local project, write state.
6. Remote tombstone and local project exists: if local `meta.updatedAt` > tombstone `updatedAt` → local wins (clear tombstone, sync local); else delete local project and state.
7. PUT updated `index.json` last. Per-project errors are collected in summary; other projects continue. Local project is never wiped on malformed remote data/download hash mismatch.
8. Status snapshot transitions `idle`/`syncing` → `synced` or `error`; summary exposes `changedProjectIds` so EditorPage can refresh UI after remote changes.

## UI and Auto-Sync

- `SyncDialog` modal/settings panel with labels: `WebDAV URL`, `Username`, `App password`, checkbox `Sync automatically after edits`; buttons `Test connection`, `Save`, `Sync now`, `Disconnect`, `Close`; validation errors accessible (`role="alert"`); connection test result text.
- Toolbar cloud icon button `aria-label="Cloud sync"` (opens dialog); optional status title/tooltip.
- EditorPage creates engine from loaded config, subscribes to snapshots, handles save/test/sync-now/disconnect, and refreshes project list/active project if `summary.changedProjectIds` includes changes.
- Auto-sync: when config `autoSync` true, debounce 1500ms after project metadata/file timestamps change, then `engine.syncAll()`; in-flight guard prevents overlapping runs.

## Testing

- Unit tests: config validation/storage, IndexedDB sync state, WebDAV client request/error handling, planner matrix/conflicts, engine push/pull/conflict/tombstone/errors with in-memory fake WebDAV client + fake-indexeddb.
- Component tests: SyncDialog validation/actions, Toolbar sync button, EditorPage config/dialog wiring.
- No real network in tests. Completion: `pnpm typecheck`, `pnpm test:run`, `pnpm build`.
