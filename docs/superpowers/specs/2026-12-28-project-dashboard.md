# Sync-Aware Project Management Dashboard Specification

**Date:** 2026-12-28

## Goal

Provide a dedicated `/projects` project management dashboard in TeXys organized around the user's local and WebDAV-synced workspace. Users see their connected WebDAV account identity, per-project sync state (`Synced`, `Unsynced`, `Conflict`, `Local only`, `Sync error`), conflict files, and full project lifecycle controls (create, open, rename, duplicate, import/export `.zip`, delete, search, filter, and sort) without compromising `/` landing-page bundle isolation or local-first IndexedDB storage.

## Scope

- **Routing (`router.tsx`, `App.tsx`, `LandingPage.tsx`):**
  - Add `/projects` route to `AppRoutePath` (`'/' | '/projects' | '/editor'`).
  - Lazy-load `ProjectsPage` via `React.lazy` in `App.tsx` (keeping `/` landing bundle free of dashboard, editor, IndexedDB, ZIP, and sync code).
  - Warm Service Worker assets on `/projects` as well as `/editor`.
  - Add `Projects` navigation link on `LandingPage` and an `All projects` (`SquaresFour`) toolbar button inside `EditorPage`/`Toolbar` to navigate back to `/projects`.
- **Pure Sync Status & User Identity Model (`services/project-sync-status.ts`):**
  - `deriveSyncAccount(config)` extracts connected WebDAV `username`, `host`, `url`, and `autoSync`.
  - `isConflictFilePath(path)` detects three-way conflict copies (`.conflict-<YYYYMMDDHHmmss>` with optional `-N` collision suffix).
  - `deriveProjectSyncStatus(...)` computes per-project `ProjectDashboardItem` (`syncState`: `'error' | 'conflict' | 'local-only' | 'unsynced' | 'synced'`, `fileCount`, `conflictFiles`, `lastSyncedAt`, `syncError`).
  - `summarizeDashboardSync(items)` computes dashboard totals (`total`, `synced`, `unsynced`, `conflicts`, `errors`, `localOnly`).
  - `filterAndSortDashboardProjects(items, { query, filter, sort })` provides deterministic filtering and sorting.
- **Shared Project Actions (`services/project-actions.ts`):**
  - Shared `createProjectId`, `createBlankProject`, `duplicateProjectData`, `importZipAsProject`, and `exportProjectAsZip` helpers used by both `ProjectsPage` and `EditorPage`.
- **Dashboard UI (`pages/ProjectsPage.tsx`):**
  - Top header with `TeXys` home link, `Projects` title, connected WebDAV user identity pill (`username @ host` or `Local workspace`), `Sync now` button, and theme toggle.
  - Account & sync overview strip summarizing workspace state, counts, last synced time, and `Connect WebDAV` / `Sync settings` trigger (`SyncDialog`).
  - Search bar, status/engine filter pills, sort dropdown, `New project` dialog (name + `pdfLaTeX`/`XeLaTeX`), and `Import .zip`.
  - Responsive project card grid with per-project sync badge, conflict file listing (with open-in-editor or remove conflict copy action), sync error notice, timestamps, and per-card `Open`, `Rename`, `Duplicate`, `Export .zip`, and `Delete` (with `alertdialog` confirmation, disabled on last remaining project).
  - Integrates `createConfiguredWebDavSyncEngine`, `createDebouncedSyncScheduler`, and `SyncDialog`, refreshing both `ProjectStore` and `SyncStateStore` after sync runs and surfacing per-project errors.
  - Strict compliance with semantic CSS tokens (light/dark WCAG AA), `@phosphor-icons/react`, explicit `aria-label` on icon-only buttons, zero raw hex, zero emojis.
