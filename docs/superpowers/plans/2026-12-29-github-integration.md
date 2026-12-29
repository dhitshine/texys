# GitHub Repository Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add per-project GitHub repository integration (Import, Link, Pull, Push, Switch/Create Branch, and passive remote-ahead status) to TeXys alongside `WebDAV Sync` with zero backend server.

**Architecture:** Pure TypeScript service layer in `apps/web/src/services/` (`project-detect`, `github-types`, `github-config`, `github-binding-store`, `github-client`, `github-sync`) persists a single workspace PAT in `localStorage` and per-project `Repository Binding` records in a dedicated IndexedDB database (`texys-github-bindings-v1`), talks directly to `api.github.com` (Git Data API) and `raw.githubusercontent.com` (unauthenticated public blobs), and keeps bound projects mutually exclusive with `WebDAV Sync`. Dedicated lazy-loaded React dialogs (`GitHubConnectionForm`, `ImportGitHubDialog`, `GitHubProjectDialog`) wire into `/editor` (`Toolbar` via `GitBranch` icon + `EditorPage`) and `/projects` (`ProjectsPage`) while keeping `/` strictly bundle-isolated.

**Tech Stack:** TypeScript, React 19, Vite, `idb`, `@phosphor-icons/react`, `@texys/compiler-core`, Vitest, Testing Library, `fake-indexeddb`, Biome.

**Spec:** [docs/superpowers/specs/2026-12-29-github-integration.md](../specs/2026-12-29-github-integration.md)
**ADR:** [docs/adr/0001-github-per-project-binding.md](../../adr/0001-github-per-project-binding.md)
**Glossary:** [GLOSSARY.md](../../../GLOSSARY.md)

## Global Constraints

- **No new runtime npm dependencies:** use browser `fetch`, `localStorage`, existing `idb`, `@phosphor-icons/react`, and `@texys/compiler-core`.
- **Canonical domain terminology (`GLOSSARY.md`):** `Project`, `Conflict Copy`, `WebDAV Sync`, `GitHub Connection`, `Repository Binding`, `Base Path`, `Pull`, `Push`. Display `TeXys` in user-facing copy; keep storage keys lowercase (`texys-github-config-v1`, `texys-github-bindings-v1`).
- **Bundle isolation:** `App.tsx` and `LandingPage.tsx` must never statically import any `github-*` service or component; landing page `/` copy is out of scope for this plan.
- **UI styling & accessibility:** semantic CSS variables from `apps/web/src/styles/tokens.css` only (zero raw hex literals, zero emojis); icons exclusively from `@phosphor-icons/react`; explicit `aria-label` on every icon-only button; accessible `role="alert"` / `role="status"` feedback.
- **Write-before-sync ordering:** always `await flushPendingWrites(projectId)` in `EditorPage` before running `Pull`, `Push`, `Link`, or `Switch Branch`.
- **Zero real network in tests:** all unit and component tests mock `fetch` and use `fake-indexeddb`.
- **Commits:** Conventional Commits (`<type>(<scope>): <summary>`), imperative lowercase summary, zero AI tool attribution trailers.
- **Completion checks:** `pnpm check`, `pnpm typecheck`, `pnpm test:run`, `pnpm build` must all pass fresh after the final edit.

## Review Focus

1. **Slash-containing branch names in URLs & API paths** (e.g. `feat/intro` in `https://github.com/org/repo/tree/feat/intro/paper` or `GET /git/ref/heads/feat/intro`): `parseGitHubTargetUrl` must preserve raw tail segments for branch resolution and `github-client` must encode each ref segment without encoding `/` separators (`feat/intro`, not `feat%2Fintro`). Pinned in Task 2 and Task 4.
2. **Base64 decoding with embedded newlines and multi-byte UTF-8 / binary payloads**: GitHub `GET /git/blobs/{sha}` inserts `\n` every 60 chars and binary/XeLaTeX UTF-8 files break naive `atob()` string decoding; decode stripped base64 directly to `Uint8Array`, then decode UTF-8 via `TextDecoder('utf-8', { fatal: true })`. Pinned in Task 4.
3. **WebDAV tombstone trap on newly bound projects**: If a project was previously synced via `WebDAV Sync` and then bound to GitHub, excluding it naively from `localById` in `webdav-sync.ts` would trigger `tombstoneRemoteProject()` and delete the user's old WebDAV backup; `webdav-sync.ts` must skip bound project IDs in active sync, remote-tombstone application, AND local-deletion tombstone emission. Pinned in Task 6.
4. **Concurrent Push `422` non-fast-forward vs branch-protection `422`/`403`**: If a collaborator pushes between `GET /git/ref` and `PATCH /git/refs/heads/{branch}` (`force: false`), GitHub returns `422` (`Update is not a fast forward`); client and engine must classify `non_fast_forward` separately from `protected_branch` and never overwrite local files or advance `lastCommitSha`. Pinned in Task 4 and Task 5.
5. **In-flight editor writes racing with Push or Branch Switch**: Clicking Push or Switch Branch immediately after typing in `EditorPage` must flush queued IndexedDB writes (`flushPendingWrites`) before reading `ProjectStore` so the diff/commit includes the latest edits and dirty guards see them. Pinned in Task 8.

---

### Task 1: Shared LaTeX Metadata Detection (`% !TEX` Magic Comments + Fallback)

**Files:**
- Create: `apps/web/src/services/project-detect.ts`
- Modify: `apps/web/src/services/zip-io.ts`
- Test: `apps/web/tests/project-detect.test.ts`

**Interfaces:**
- Consumes: `ProjectFileEntry` from `apps/web/src/store/project-db.ts`, `TexEngine` from `@texys/compiler-core`.
- Produces:
  - `decodeProjectFileBytes(path: string, bytes: Uint8Array): { isBinary: true; content: Uint8Array } | { isBinary: false; content: string }`
  - `parseTexMagicComments(source: string): { program?: TexEngine; root?: string }`
  - `detectProjectMainFile(files: Record<string, ProjectFileEntry>): string`
  - `detectProjectEngine(files: Record<string, ProjectFileEntry>, mainFile?: string): TexEngine`

- [ ] **Step 1: Write failing tests in `apps/web/tests/project-detect.test.ts`**

Write Vitest cases asserting:
1. `parseTexMagicComments` parses leading `% !TEX program = xelatex`, `% !TEX program = pdflatex` (case-insensitive, tolerant of spaces, ignores comments after non-comment lines), and `% !TEX root = ../main.tex` / `% !TEX root = paper.tex`.
2. `detectProjectMainFile` prioritizes a valid `% !TEX root` target resolved relative to the declaring `.tex` file (e.g., `chapters/intro.tex` declaring `% !TEX root = ../thesis.tex` resolves to `thesis.tex`), falling back to `\documentclass` + `\begin{document}` + `main.tex` heuristics when absent or pointing to a missing file.
3. `detectProjectEngine` honors `% !TEX program = xelatex` or `pdflatex` (preferring `mainFile` if specified), falling back to `fontspec`/`unicode-math`/`polyglossia`/`xeCJK`/`\setmainfont` detection.
4. `decodeProjectFileBytes` treats `.pdf`/`.png`/`.ttf`/NUL-byte payloads as binary (`Uint8Array`) and valid UTF-8 `.tex`/`.bib` (including multi-byte Unicode) as text (`string`).

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web test:run -- tests/project-detect.test.ts`
Expected: FAIL because `src/services/project-detect.ts` does not exist.

- [ ] **Step 3: Implement `apps/web/src/services/project-detect.ts` and refactor `apps/web/src/services/zip-io.ts`**

Implement the four exported functions in `project-detect.ts`, moving the extension sets (`BINARY_EXTENSIONS`, `TEXT_EXTENSIONS`), `stripTexComments`, `detectMainFile`, `detectEngine`, and `decodeIfText` logic out of `zip-io.ts`. Update `zip-io.ts` to import and call `decodeProjectFileBytes`, `detectProjectMainFile`, and `detectProjectEngine`.

Magic comment scanning rule: inspect only leading blank/comment lines at the top of a `.tex` file (first 20 lines, stopping at the first non-empty non-`%` line). Recognize `% !TEX program = <name>` (`pdflatex` or `xelatex`, case-insensitive) and `% !TEX root = <relPath>` (resolve relative to the `.tex` file's directory, normalize `..` safely without escaping project root, and accept only if the resolved path exists in `files`).

- [ ] **Step 4: Run tests to verify both `project-detect` and `zip-io` pass**

Run: `pnpm --filter @texys/web test:run -- tests/project-detect.test.ts tests/zip-io.test.ts`
Expected: PASS (all new and existing ZIP tests green).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/project-detect.ts apps/web/src/services/zip-io.ts apps/web/tests/project-detect.test.ts
git commit -m "refactor(web): extract shared project metadata detection with magic comments"
```

---

### Task 2: GitHub Types, Connection Config, URL/`Base Path` Parsing & Ignore-and-Preserve Filter

**Files:**
- Create: `apps/web/src/services/github-types.ts`
- Create: `apps/web/src/services/github-config.ts`
- Test: `apps/web/tests/github-config.test.ts`

**Interfaces:**
- Consumes: `ProjectMeta` from `apps/web/src/store/project-db.ts`.
- Produces:
  - From `github-types.ts`:
    - `GitHubConnectionConfig` (`token`, `username`, `avatarUrl?`, `validatedAt`)
    - `GitHubRepositoryBinding` (`projectId`, `owner`, `repo`, `branch`, `basePath`, `lastCommitSha: string | null`, `syncedHashes: Record<string, string>`, `lastSyncedAt: number | null`, `lastRefEtag?: string`, `lastCheckedRemoteSha?: string | null`)
    - `ParsedGitHubTarget` (`owner`, `repo`, `branch?: string`, `basePath?: string`, `rawTreeTail?: string`)
    - `GitHubRepoSummary`, `GitHubBranchSummary`, `GitHubTreeEntry`, `GitHubLocalDiff`, `GitHubRemoteStatus`, `GitHubSkippedFile` (`path`, `reason: 'lfs' | 'too-large' | 'ignored'`), `GitHubPullResult`, `GitHubPushResult`, `GitHubImportResult`, `GitHubLinkResult`, `GitHubApiErrorCode`, `GitHubApiError`
  - From `github-config.ts`:
    - `GITHUB_CONFIG_STORAGE_KEY = 'texys-github-config-v1'`
    - `MAX_GITHUB_FILE_BYTES = 10 * 1024 * 1024`
    - `MAX_GITHUB_TOTAL_BYTES = 100 * 1024 * 1024`
    - `MAX_GITHUB_FILE_COUNT = 500`
    - `loadGitHubConfig(storage?)`, `saveGitHubConfig(config, storage?)`, `clearGitHubConfig(storage?)`
    - `normalizeBasePath(raw: string): { basePath: string | null; error: string | null }`
    - `parseGitHubTargetUrl(raw: string): { target: ParsedGitHubTarget | null; error: string | null }`
    - `resolveTreeTailAgainstBranches(rawTreeTail: string, branches: readonly string[]): { branch: string; basePath: string } | null`
    - `bindingsOverlap(a: Pick<GitHubRepositoryBinding, 'owner' | 'repo' | 'branch' | 'basePath'>, b: Pick<GitHubRepositoryBinding, 'owner' | 'repo' | 'branch' | 'basePath'>): 'exact' | 'overlap' | 'none'`
    - `isIgnoredGitHubPath(relativePath: string): boolean`
    - `classifyGitHubTreeEntry(entry: { path: string; mode: string; type: string; size?: number }): 'sync' | 'ignored' | 'too-large'`
    - `isLfsPointerBytes(bytes: Uint8Array): boolean`
    - `scopeRepoPath(basePath: string, projectPath: string): string`
    - `unscopeRepoPath(basePath: string, repoPath: string): string | null`

- [ ] **Step 1: Write failing tests in `apps/web/tests/github-config.test.ts`**

Write Vitest assertions covering:
1. `loadGitHubConfig` / `saveGitHubConfig` / `clearGitHubConfig` round-trip and corrupt-JSON resilience using `GITHUB_CONFIG_STORAGE_KEY = 'texys-github-config-v1'`.
2. `normalizeBasePath`: `""` and `"/"` → `""`; `"/paper/ch1/"` → `"paper/ch1"`; `"paper\\ch1"` → `"paper/ch1"`; rejects `"../secret"`, `"a/../b"`, `"."`, `"\0"`, `"C:/foo"`.
3. `parseGitHubTargetUrl`:
   - `https://github.com/lab-ai/icml-2026` and `https://github.com/lab-ai/icml-2026.git` → `{ owner: 'lab-ai', repo: 'icml-2026' }`
   - `lab-ai/icml-2026` shorthand → `{ owner: 'lab-ai', repo: 'icml-2026' }`
   - `https://github.com/lab-ai/icml-2026/tree/main/paper` → `{ owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper', rawTreeTail: 'main/paper' }`
   - **Review Focus #1:** `https://github.com/lab-ai/icml-2026/tree/feat/intro/paper` preserves `rawTreeTail: 'feat/intro/paper'`, and `resolveTreeTailAgainstBranches('feat/intro/paper', ['main', 'feat/intro'])` returns `{ branch: 'feat/intro', basePath: 'paper' }` (longest matching branch prefix wins).
   - Rejects non-GitHub hosts, `javascript:` URLs, missing repo, and traversal segments.
4. `bindingsOverlap`:
   - Same repo (case-insensitive `Lab-AI/ICML-2026` vs `lab-ai/icml-2026`), same branch, same `basePath` → `'exact'`.
   - `""` vs `"paper"` and `"paper"` vs `"paper/appendix"` on same branch → `'overlap'`.
   - `"cv"` vs `"cover-letter"` on same branch → `'none'`; `"paper"` vs `"paper-2"` → `'none'`; same `basePath` on `main` vs `rebuttal` → `'none'`.
5. `isIgnoredGitHubPath` & `classifyGitHubTreeEntry`:
   - Ignores `.gitignore`, `.github/workflows/ci.yml`, `sub/.vscode/settings.json`, `main.aux`, `main.log`, `main.out`, `main.fls`, `main.fdb_latexmk`, `main.synctex.gz`, `main.toc`, `main.nav`, `main.snm`.
   - Keeps `figures/arch.pdf`, `main.bbl`, `refs.bib`, `main.tex`, `README.md`, `fonts/Inter.ttf`.
   - Ignores submodule (`mode: '160000'`), symlink (`mode: '120000'`), tree (`type: 'tree'`).
   - Marks `size > 10 * 1024 * 1024` as `'too-large'`.
6. `isLfsPointerBytes`: returns `true` for small UTF-8 payload starting with `version https://git-lfs.github.com/spec/v1\n`, `false` for normal `.tex` or binary PNG bytes.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web test:run -- tests/github-config.test.ts`
Expected: FAIL because `github-config.ts` does not exist.

- [ ] **Step 3: Implement `apps/web/src/services/github-types.ts` and `apps/web/src/services/github-config.ts`**

Define all types in `github-types.ts` (including `class GitHubApiError extends Error` carrying `status: number`, `code: GitHubApiErrorCode`, and `rateLimitResetAt?: number`). Implement the config persistence, parsers, overlap detector, path scoping helpers, and Ignore-and-Preserve filters in `github-config.ts`, mirroring `sync-config.ts`'s defensive `localStorage` wrapper.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @texys/web test:run -- tests/github-config.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/github-types.ts apps/web/src/services/github-config.ts apps/web/tests/github-config.test.ts
git commit -m "feat(web): add github types, config storage, url parser, and file filters"
```

---

### Task 3: IndexedDB `GitHubBindingStore` with Duplicate & Overlap Guards

**Files:**
- Create: `apps/web/src/services/github-binding-store.ts`
- Test: `apps/web/tests/github-binding-store.test.ts`

**Interfaces:**
- Consumes: `GitHubRepositoryBinding` from `apps/web/src/services/github-types.ts`, `bindingsOverlap`, `normalizeBasePath` from `apps/web/src/services/github-config.ts`.
- Produces:
  - `GITHUB_BINDINGS_DB_NAME = 'texys-github-bindings-v1'`
  - `GitHubBindingConflict` (`kind: 'exact' | 'overlap'`, `existing: GitHubRepositoryBinding`)
  - `GitHubBindingStore` interface: `get(projectId)`, `put(binding)`, `delete(projectId)`, `list()`, `listBoundProjectIds(): Promise<Set<string>>`, `findConflict(target, excludeProjectId?): Promise<GitHubBindingConflict | null>`, `clear()`
  - `createGitHubBindingStore(dbName?: string): GitHubBindingStore`

- [ ] **Step 1: Write failing tests in `apps/web/tests/github-binding-store.test.ts`**

Using `fake-indexeddb/auto` and unique per-test DB names (matching `sync-state.test.ts`), assert:
1. `put`, `get`, `list`, `listBoundProjectIds`, `delete`, `clear` clone records defensively (mutating returned `syncedHashes` does not mutate stored data).
2. `findConflict` returns `{ kind: 'exact', existing }` on case-insensitive owner/repo duplicate, `{ kind: 'overlap', existing }` on root-vs-subfolder (`""` vs `"paper"`) on the same branch, and `null` when `excludeProjectId` matches the same project (re-saving/updating branch) or for disjoint sibling `Base Path`s (`"cv"` vs `"cover-letter"`).
3. `put` normalizes `basePath` and throws if `basePath` is invalid.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web test:run -- tests/github-binding-store.test.ts`
Expected: FAIL because `github-binding-store.ts` does not exist.

- [ ] **Step 3: Implement `apps/web/src/services/github-binding-store.ts`**

Follow the exact `openDB` lazy singleton pattern from `apps/web/src/services/sync-state.ts` with database `texys-github-bindings-v1`, version `1`, object store `bindings` (`keyPath: 'projectId'`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web test:run -- tests/github-binding-store.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/github-binding-store.ts apps/web/tests/github-binding-store.test.ts
git commit -m "feat(web): add indexeddb store for github repository bindings"
```

---

### Task 4: GitHub REST, Git Data API & `raw.githubusercontent.com` Client

**Files:**
- Create: `apps/web/src/services/github-client.ts`
- Test: `apps/web/tests/github-client.test.ts`

**Interfaces:**
- Consumes: `GitHubApiError`, `GitHubBranchSummary`, `GitHubRepoSummary`, `GitHubTreeEntry` from `apps/web/src/services/github-types.ts`.
- Produces:
  - `GitHubClientOptions` (`token?: string | null`, `fetchImpl?: typeof fetch`)
  - `GitHubRefResponse` (`sha: string`, `etag?: string`, `notModified?: boolean`)
  - `GitHubScopedTreeResult` (`entries: GitHubTreeEntry[]`, `basePathExists: boolean`, `truncated: boolean`)
  - `GitHubClient` interface:
    - `hasToken(): boolean`
    - `validateToken(): Promise<{ username: string; avatarUrl?: string }>`
    - `listUserRepos(): Promise<GitHubRepoSummary[]>`
    - `getRepo(owner: string, repo: string): Promise<GitHubRepoSummary>`
    - `listBranches(owner: string, repo: string): Promise<GitHubBranchSummary[]>`
    - `getBranchRef(owner: string, repo: string, branch: string, etag?: string): Promise<GitHubRefResponse>`
    - `createBranchRef(owner: string, repo: string, newBranch: string, fromSha: string): Promise<void>`
    - `updateBranchRef(owner: string, repo: string, branch: string, commitSha: string): Promise<void>`
    - `resolveScopedTree(owner: string, repo: string, commitSha: string, basePath: string): Promise<GitHubScopedTreeResult>`
    - `getFileBytes(input: { owner: string; repo: string; commitSha: string; repoPath: string; blobSha: string }): Promise<Uint8Array>`
    - `createBlob(owner: string, repo: string, content: string | Uint8Array): Promise<string>`
    - `createTree(owner: string, repo: string, baseTreeSha: string, entries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }>): Promise<string>`
    - `createCommit(owner: string, repo: string, message: string, treeSha: string, parentSha: string): Promise<string>`
    - `putContentsFile(owner: string, repo: string, branch: string, repoPath: string, content: string | Uint8Array, message: string): Promise<{ commitSha: string }>`
  - `createGitHubClient(options?: GitHubClientOptions): GitHubClient`

- [ ] **Step 1: Write failing tests in `apps/web/tests/github-client.test.ts`**

Using mocked `fetchImpl`, assert:
1. Authenticated requests send `Authorization: Bearer <token>`, `Accept: application/vnd.github+json`, and `X-GitHub-Api-Version: 2022-11-28`; unauthenticated requests omit `Authorization`.
2. **Review Focus #1:** `getBranchRef('org', 'repo', 'feat/intro')` hits `.../git/ref/heads/feat/intro` (slashes preserved, segments URI-encoded); passes `If-None-Match` when `etag` is supplied and returns `{ sha: '', notModified: true, etag }` on HTTP `304`.
3. `resolveScopedTree` with `basePath: 'paper/2026'`: fetches commit (`GET /git/commits/{sha}`) → walks non-recursive tree for `paper` → walks non-recursive tree for `2026` → calls `?recursive=1` **only** on the `2026` subtree SHA, returning entries with paths relative to `basePath`. Returns `{ basePathExists: false, entries: [], truncated: false }` if a segment is missing, and throws `GitHubApiError` with `code: 'truncated_tree'` if `truncated: true`.
4. **Review Focus #2:** `getFileBytes`:
   - With token: calls `GET /repos/{owner}/{repo}/git/blobs/{sha}` and decodes base64 with embedded `\n` newlines into exact `Uint8Array` bytes (test both multi-byte UTF-8 LaTeX like `café — 日本語` and raw binary bytes `[0, 255, 137, 80]`).
   - Without token: calls `GET https://raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{encodedPath}` with **zero custom headers** (`headers` omitted/empty so browser skips CORS preflight) and returns `arrayBuffer` bytes.
5. `createBlob` sends `encoding: 'utf-8'` for `string` and `encoding: 'base64'` for `Uint8Array`; `updateBranchRef` always sends `force: false`.
6. **Review Focus #4:** Error classification into `GitHubApiError`:
   - `401` → `code: 'unauthorized'`
   - `409` (`Git Repository is empty`) → `code: 'empty_repo'`
   - `403` / `429` with `X-RateLimit-Remaining: 0` → `code: 'rate_limited'` with `rateLimitResetAt` parsed from `X-RateLimit-Reset`
   - `422` (`Update is not a fast forward`) → `code: 'non_fast_forward'`
   - `403` / `422` with protected branch message → `code: 'protected_branch'`
   - `404` → `code: 'not_found'`

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web test:run -- tests/github-client.test.ts`
Expected: FAIL because `github-client.ts` does not exist.

- [ ] **Step 3: Implement `apps/web/src/services/github-client.ts`**

Implement `createGitHubClient` using native `fetch`, chunked base64 encode/decode helpers (`bytesToBase64` / `base64ToBytes` safe for large `Uint8Array`s without call-stack overflow from `String.fromCharCode(...bytes)`), segment-wise path encoding, and structured `GitHubApiError` classification.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web test:run -- tests/github-client.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/github-client.ts apps/web/tests/github-client.test.ts
git commit -m "feat(web): implement github git data api and raw public blob client"
```

---

### Task 5: GitHub Sync Engine (Import, Link, Pull, Push, Branching & Status)

**Files:**
- Create: `apps/web/src/services/github-sync.ts`
- Test: `apps/web/tests/github-sync.test.ts`

**Interfaces:**
- Consumes: `ProjectStore`, `ProjectData` (`apps/web/src/store/project-db.ts`), `createProjectId` (`apps/web/src/services/project-actions.ts`), `makeConflictPath` (`apps/web/src/services/sync-planner.ts`), `isConflictFilePath` (`apps/web/src/services/project-sync-status.ts`), `decodeProjectFileBytes`, `detectProjectMainFile`, `detectProjectEngine` (Task 1), `github-types` & `github-config` (Task 2), `GitHubBindingStore` (Task 3), `GitHubClient` (Task 4).
- Produces:
  - `computeLocalGitHubDiff(project: ProjectData, binding: GitHubRepositoryBinding): GitHubLocalDiff`
  - `GitHubSyncService` interface:
    - `checkRemoteStatus(projectId: string): Promise<GitHubRemoteStatus>`
    - `importRepository(input: { owner: string; repo: string; branch: string; basePath?: string; projectName?: string }): Promise<GitHubImportResult>`
    - `linkProject(input: { projectId: string; owner: string; repo: string; branch: string; basePath?: string }): Promise<GitHubLinkResult>`
    - `pullProject(projectId: string): Promise<GitHubPullResult>`
    - `pushProject(projectId: string, commitMessage: string): Promise<GitHubPushResult>`
    - `createBranch(projectId: string, newBranch: string): Promise<GitHubRepositoryBinding>`
    - `switchBranch(projectId: string, targetBranch: string, options?: { discardLocalChanges?: boolean }): Promise<GitHubPullResult>`
    - `unlinkProject(projectId: string): Promise<void>`
  - `createGitHubSyncService(options: { store: ProjectStore; bindingStore: GitHubBindingStore; client: GitHubClient; now?: () => number }): GitHubSyncService`

- [ ] **Step 1: Write failing tests in `apps/web/tests/github-sync.test.ts`**

Using an in-memory fake `GitHubClient` (simulating commits, trees, blobs, branches, ETag, and error injection) + real `createProjectStore` / `createGitHubBindingStore` on `fake-indexeddb`, write tests asserting:
1. `computeLocalGitHubDiff` computes `added`, `modified`, `deleted`, `conflictFiles`, `isDirty`, and `suggestedCommitMessage` (`Update main.tex` for 1 file, `Update 3 files` for multiple) with zero network calls.
2. `importRepository`:
   - Imports scoped files from `basePath: 'paper'`, strips prefix into `ProjectStore`, ignores dotfiles/`.aux`/submodules/symlinks, warns on LFS pointers & files `> 10 MB`, honors `% !TEX program` / `% !TEX root` + fallback heuristics, persists `Repository Binding`.
   - Rejects duplicate or overlapping `Base Path`, missing `Base Path`, `> 500` files, `> 100 MB` total, and `truncated: true` tree.
3. `linkProject`:
   - **Empty repo (`empty_repo` `409`):** saves binding with `lastCommitSha: null`, `syncedHashes: {}`, local files intact.
   - **Non-empty repo, missing `Base Path`:** saves binding with `lastCommitSha: remoteHeadSha`, `syncedHashes: {}`, local files intact.
   - **Non-empty repo, existing `Base Path`:** runs safe 3-way Pull (`baseHashes = {}`), downloads remote-only files, keeps local-only files, creates `Conflict Copy` on colliding differing files (never silently overwrites).
4. `pullProject`:
   - Three-way rules: remote-only change downloads, local-only change stays dirty, both changed creates `Conflict Copy` at `<stem>.conflict-<YYYYMMDDHHmmss><ext>` and writes remote to original path, remote deletion of unchanged local file deletes locally, local deletion of unchanged remote stays deleted.
   - Re-detects `mainFile` when remote deletes/renames active `mainFile`.
   - **0-file resilience:** aborts with warning if remote deletions would leave 0 local files.
5. `pushProject`:
   - Blocks when `Conflict Copy` exists, when `!isDirty`, when `!client.hasToken()`, or when `remoteHeadSha !== binding.lastCommitSha`.
   - **Review Focus #4:** if `updateBranchRef` throws `non_fast_forward`, surfaces Pull-first error without updating `binding.lastCommitSha` or `syncedHashes`; if `protected_branch`, surfaces create-branch guidance with local data untouched.
   - **Ignore-and-Preserve on Push:** only passes Added/Modified/local-deleted scoped entries to `createTree(base_tree: remoteHeadSha)`; never passes `sha: null` for `.github/workflows/ci.yml`, `.gitignore`, LFS pointers, `> 10 MB` files, or files outside `Base Path`.
   - **Empty-repo bootstrap:** when `lastCommitSha === null`, calls `putContentsFile` for the first file and then creates 1 atomic Git Data API commit for remaining files (or stops after 1 commit if only 1 file).
6. `createBranch` & `switchBranch`:
   - `createBranch` creates remote ref at `lastCommitSha`, updates `binding.branch`, and **preserves uncommitted local edits** so user can Push immediately. Rejects when repo is empty (`lastCommitSha === null`).
   - `switchBranch` rejects when local dirty or `Conflict Copy` exists unless `discardLocalChanges: true`; when allowed, replaces local files with target branch's files and updates binding.
7. `checkRemoteStatus`: sends `lastRefEtag`; `304` keeps current status; different SHA sets `remoteAhead: true` and updates `lastCheckedRemoteSha`.
8. `unlinkProject`: removes binding only; local files untouched.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web test:run -- tests/github-sync.test.ts`
Expected: FAIL because `github-sync.ts` does not exist.

- [ ] **Step 3: Implement `apps/web/src/services/github-sync.ts`**

Implement `computeLocalGitHubDiff` and `createGitHubSyncService` with bounded concurrency (6) for blob downloads/uploads, full Ignore-and-Preserve scoping, LFS detection on fetched small text blobs (`<= 512` bytes), and strict three-way baseline tracking (excluding `Conflict Copy` paths from `syncedHashes`).

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web test:run -- tests/github-sync.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/github-sync.ts apps/web/tests/github-sync.test.ts
git commit -m "feat(web): implement github sync engine for import, link, pull, push, and branches"
```

---

### Task 6: WebDAV Mutual Exclusivity & Unified Dashboard Status

**Files:**
- Modify: `apps/web/src/services/webdav-sync.ts`
- Modify: `apps/web/src/services/project-sync-status.ts`
- Test: `apps/web/tests/webdav-sync.test.ts`
- Test: `apps/web/tests/project-sync-status.test.ts`

**Interfaces:**
- Consumes: `createGitHubBindingStore` (Task 3), `GitHubRepositoryBinding` (Task 2), `computeLocalGitHubDiff` (Task 5).
- Produces:
  - Updated `WebDavSyncEngineOptions`: adds optional `getExcludedProjectIds?: () => Promise<Set<string>>` (wired by default in `createConfiguredWebDavSyncEngine` to `() => createGitHubBindingStore().listBoundProjectIds()`).
  - Updated `ProjectDashboardItem` in `project-sync-status.ts`: adds `syncProvider: 'github' | 'webdav' | 'local'`, `githubBinding: GitHubRepositoryBinding | null`, `githubDirtyCount: number`, `githubRemoteAhead: boolean`, `githubReadOnly: boolean`, and supports `'remote-ahead'` / `'github'` badge presentation while preserving all existing WebDAV badge states.

- [ ] **Step 1: Write failing tests in `apps/web/tests/webdav-sync.test.ts` and `apps/web/tests/project-sync-status.test.ts`**

1. **Review Focus #3 (`webdav-sync.test.ts`):**
   - Given Project A (unbound) and Project B (in `getExcludedProjectIds()`), `syncAll()` syncs Project A to WebDAV and completely skips Project B (no upload, no download, no remote manifest write).
   - Given Project B was *previously* synced to WebDAV (has a WebDAV `SyncStateStore` record and active `remoteIndex` entry) and is now in `getExcludedProjectIds()`, `syncAll()` does **not** tombstone or delete Project B on WebDAV and does **not** apply a remote WebDAV tombstone to local Project B.
   - Once Project B is removed from `getExcludedProjectIds()` (unlinked), subsequent `syncAll()` resumes WebDAV sync normally.
2. **`project-sync-status.test.ts`:**
   - Bound project derives `syncProvider: 'github'`, accurate `githubDirtyCount`, `conflict` when `Conflict Copy` exists, `unsynced` when dirty, `synced` when clean, `githubRemoteAhead: true` when `binding.lastCheckedRemoteSha !== binding.lastCommitSha`, and `githubReadOnly: true` when no `GitHub Connection` is configured — even when `WebDAV Sync` is also configured.
   - Search query on dashboard matches `owner/repo` and `branch` for bound projects.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @texys/web test:run -- tests/webdav-sync.test.ts tests/project-sync-status.test.ts`
Expected: FAIL on new assertions.

- [ ] **Step 3: Update `apps/web/src/services/webdav-sync.ts` and `apps/web/src/services/project-sync-status.ts`**

- In `webdav-sync.ts`: resolve `const excludedIds = options.getExcludedProjectIds ? await options.getExcludedProjectIds() : new Set<string>()` at the start of `runSync()`. Skip `excludedIds.has(projectId)` in: (a) remote-tombstone-to-local loop, (b) local `syncProject` loop, (c) missing-local-to-remote-tombstone loop, and (d) remote-only pull loop. Wire `createConfiguredWebDavSyncEngine` to pass `getExcludedProjectIds: () => createGitHubBindingStore().listBoundProjectIds()`.
- In `project-sync-status.ts`: extend `deriveProjectSyncStatus` with optional `githubBinding`, `hasGitHubConnection`, and `githubError` inputs while keeping existing callers backwards-compatible.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @texys/web test:run -- tests/webdav-sync.test.ts tests/project-sync-status.test.ts`
Expected: PASS (all new and existing tests green).

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/services/webdav-sync.ts apps/web/src/services/project-sync-status.ts apps/web/tests/webdav-sync.test.ts apps/web/tests/project-sync-status.test.ts
git commit -m "feat(web): exclude github-bound projects from webdav sync and derive github status"
```

---

### Task 7: GitHub UI Dialogs (`GitHubConnectionForm`, `ImportGitHubDialog`, `GitHubProjectDialog`)

**Files:**
- Create: `apps/web/src/components/GitHubConnectionForm.tsx`
- Create: `apps/web/src/components/ImportGitHubDialog.tsx`
- Create: `apps/web/src/components/GitHubProjectDialog.tsx`
- Test: `apps/web/tests/github-dialogs.test.tsx`

**Interfaces:**
- Consumes: `github-types`, `github-config` (Task 2), `GitHubClient` (Task 4), `computeLocalGitHubDiff`, `GitHubSyncService` (Task 5), `@phosphor-icons/react`, semantic tokens from `apps/web/src/styles/tokens.css`.
- Produces:
  - `GitHubConnectionForm({ config, onSave, onTestToken, onDisconnect })`
  - `ImportGitHubDialog({ open, connection, onClose, onSaveConnection, onDisconnectConnection, onTestToken, onListRepos, onListBranches, onImport, onOpenExistingProject })`
  - `GitHubProjectDialog({ open, project, binding, connection, remoteAhead, onClose, onSaveConnection, onDisconnectConnection, onTestToken, onListRepos, onListBranches, onLink, onUnlink, onPull, onPush, onRefreshStatus, onCreateBranch, onSwitchBranch, onOpenExistingProject })`

- [ ] **Step 1: Write failing component tests in `apps/web/tests/github-dialogs.test.tsx`**

Assert:
1. `GitHubConnectionForm`: displays `localStorage` security warning (mentioning Fine-grained PAT `Contents: Read and write` and single-resource-owner limitation vs Classic PAT `repo`), validates non-empty PAT with `role="alert"`, calls `onTestToken` / `onSave` / `onDisconnect`.
2. `ImportGitHubDialog`:
   - Pasting `https://github.com/lab-ai/icml-2026/tree/main/paper` auto-fills `owner`, `repo`, `branch`, and `Base Path` and allows importing public repo even when `connection === null`.
   - When `connection` is present, shows searchable repo picker and branch dropdown; displays skipped LFS / `> 10 MB` warnings cleanly; shows "Open existing project" button on duplicate binding conflict.
3. `GitHubProjectDialog`:
   - **Unbound state:** shows Link form (URL paste + repo/branch picker + `Base Path`), `Create new repo on GitHub` external link (`https://github.com/new`), and Connection tab.
   - **Bound state:** shows `owner/repo@branch` + `Base Path`, `Remote ahead` banner when `remoteAhead === true`, Pull button, Push section listing Added/Modified/Deleted files + editable pre-filled Commit Message input (disabled when clean, blocked with alert when `Conflict Copy` exists or when read-only without PAT), Branch switcher & Create Branch flow (prompts Push / Create branch / Discard confirmation when switching with local dirty changes), and Unlink button.
4. Accessibility & design-system check: zero raw hex literals in the 3 component files, zero emojis in rendered DOM, every icon-only button has explicit `aria-label`, Escape closes dialogs.

- [ ] **Step 2: Run test to verify it fails**

Run: `pnpm --filter @texys/web test:run -- tests/github-dialogs.test.tsx`
Expected: FAIL because component files do not exist.

- [ ] **Step 3: Implement the three dialog components**

Match the exact modal styling, focus management, Escape handling, semantic Tailwind token classes (`bg-card`, `border-border-subtle`, `bg-primary`, `bg-accent`, `text-on-accent`, `text-destructive-foreground`, `text-warning-foreground`), and Phosphor icons (`GitBranch`, `ArrowsClockwise`, `CloudArrowUp`, `ArrowDown`, `ArrowUp`, `LinkSimple`, `LinkBreak`, `Plus`, `WarningCircle`, `Key`, `X`) used in `SyncDialog.tsx`. When a pasted URL carries `rawTreeTail` and `onListBranches` resolves, call `resolveTreeTailAgainstBranches` from `github-config.ts` so slash-containing branch names (e.g. `feat/intro`) populate `branch` and `Base Path` accurately.

- [ ] **Step 4: Run test to verify it passes**

Run: `pnpm --filter @texys/web test:run -- tests/github-dialogs.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/GitHubConnectionForm.tsx apps/web/src/components/ImportGitHubDialog.tsx apps/web/src/components/GitHubProjectDialog.tsx apps/web/tests/github-dialogs.test.tsx
git commit -m "feat(web): add github connection, import, and project sync dialogs"
```

---

### Task 8: Editor Toolbar & `EditorPage` GitHub Integration

**Files:**
- Modify: `apps/web/src/components/Toolbar.tsx`
- Modify: `apps/web/src/pages/EditorPage.tsx`
- Test: `apps/web/tests/toolbar.test.tsx`
- Test: `apps/web/tests/editor-page.test.tsx`

**Interfaces:**
- Consumes: `GitHubProjectDialog` (Task 7), `createGitHubBindingStore` (Task 3), `loadGitHubConfig`, `saveGitHubConfig`, `clearGitHubConfig` (Task 2), `createGitHubClient` (Task 4), `createGitHubSyncService`, `computeLocalGitHubDiff` (Task 5).
- Produces:
  - New optional `ToolbarProps`: `githubBinding?: GitHubRepositoryBinding | null`, `githubStatusTone?: 'idle' | 'dirty' | 'remote-ahead' | 'conflict'`, `onOpenGitHub?: () => void`.

- [ ] **Step 1: Write failing tests in `apps/web/tests/toolbar.test.tsx` and `apps/web/tests/editor-page.test.tsx`**

1. **`toolbar.test.tsx`:** renders dedicated `GitBranch` button with `aria-label="GitHub repository"` alongside (and distinct from) the `View source on GitHub` OSS link; shows `owner/repo@branch` in tooltip when bound and invokes `onOpenGitHub` on click.
2. **`editor-page.test.tsx`:**
   - Opening a bound project triggers passive ETag status check and opens `GitHubProjectDialog` when clicking `GitHub repository`.
   - **Review Focus #5:** typing in the editor triggers a pending IndexedDB write; clicking Push inside `GitHubProjectDialog` awaits `flushPendingWrites(projectId)` before pushing so the pushed content includes the latest keystroke.
   - Pulling remote changes updates `activeProject`, `openTabs`, `activePath`, and triggers auto-compile (when `autoCompile` is enabled).
   - Deleting a bound local project in Editor removes its `Repository Binding` from `GitHubBindingStore` without calling any GitHub delete endpoint.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @texys/web test:run -- tests/toolbar.test.tsx tests/editor-page.test.tsx`
Expected: FAIL on new assertions.

- [ ] **Step 3: Update `apps/web/src/components/Toolbar.tsx` and `apps/web/src/pages/EditorPage.tsx`**

- In `Toolbar.tsx`: render the `GitBranch` button when `onOpenGitHub` is provided, with a compact semantic status dot (`bg-ring` for dirty/remote-ahead, `bg-warning-foreground` for conflict) and informative `title`. Keep `GithubLogo` OSS link untouched.
- In `EditorPage.tsx`: hold `githubConfig`, `githubBinding`, `githubRemoteAhead`, and `githubDialogOpen` state; run passive `checkRemoteStatus` when opening/switching to a bound project; `await flushPendingWrites(activeProject.meta.id)` prior to `linkProject`, `pullProject`, `pushProject`, and `switchBranch`; reload `activeProject` and project list after Pull/Link/Switch; delete binding in `handleDeleteProject`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `pnpm --filter @texys/web test:run -- tests/toolbar.test.tsx tests/editor-page.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add apps/web/src/components/Toolbar.tsx apps/web/src/pages/EditorPage.tsx apps/web/tests/toolbar.test.tsx apps/web/tests/editor-page.test.tsx
git commit -m "feat(web): wire github toolbar action and project dialog into editor page"
```

---

### Task 9: `ProjectsPage` Integration, Bundle Isolation Guard & Full Verification

**Files:**
- Modify: `apps/web/src/pages/ProjectsPage.tsx`
- Modify: `apps/web/tests/projects-page.test.tsx`
- Modify: `apps/web/tests/landing-page.test.tsx`

**Interfaces:**
- Consumes: `ImportGitHubDialog`, `GitHubConnectionForm` (Task 7), `createGitHubBindingStore` (Task 3), `loadGitHubConfig`, `saveGitHubConfig`, `clearGitHubConfig` (Task 2), `createGitHubClient` (Task 4), `createGitHubSyncService` (Task 5), updated `deriveProjectSyncStatus` (Task 6).
- Produces: Complete `/projects` GitHub import, badge display, connection access, and static landing-bundle isolation assertions.

- [ ] **Step 1: Write failing tests in `apps/web/tests/projects-page.test.tsx` and `apps/web/tests/landing-page.test.tsx`**

1. **`projects-page.test.tsx`:**
   - Renders `Import from GitHub` button next to `Import .zip` and `New project`; completing import saves Project + `Repository Binding`, refreshes dashboard, and shows the GitHub badge (`owner/repo@branch`) distinct from WebDAV badges.
   - Header provides access to `GitHub` connection settings (`GitHub Connection` modal) alongside WebDAV `Connect sync`.
   - Duplicating a GitHub-bound project creates an unbound local copy; deleting a bound project removes its `Repository Binding` locally.
2. **`landing-page.test.tsx`:**
   - Extend `forbiddenStaticImports` to forbid `github-config`, `github-client`, `github-sync`, `github-binding-store`, `GitHubProjectDialog`, `ImportGitHubDialog`, and `GitHubConnectionForm` in both `App.tsx` and `LandingPage.tsx`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pnpm --filter @texys/web test:run -- tests/projects-page.test.tsx tests/landing-page.test.tsx`
Expected: FAIL on new `projects-page` assertions.

- [ ] **Step 3: Update `apps/web/src/pages/ProjectsPage.tsx`**

- Load `GitHubBindingStore.list()` during `refreshWorkspace` alongside `SyncStateStore.list()`.
- Pass each project's `githubBinding` and `hasGitHubConnection` into `deriveProjectSyncStatus`.
- Render `Import from GitHub` button (opening `ImportGitHubDialog`), a `GitHub` connection button in the header (opening a lightweight modal hosting `GitHubConnectionForm`), and distinct GitHub badges (`GitBranch` icon + `owner/repo@branch` + state) on bound project cards.
- Clean up `bindingStore.delete(target.meta.id)` in `handleConfirmDelete` (never touches remote GitHub); duplicate project naturally gets a new `projectId` with no binding.

- [ ] **Step 4: Run targeted tests**

Run: `pnpm --filter @texys/web test:run -- tests/projects-page.test.tsx tests/landing-page.test.tsx`
Expected: PASS.

- [ ] **Step 5: Run full repository completion checks**

Run: `pnpm check && pnpm typecheck && pnpm test:run && pnpm build`
Expected: All four commands exit 0 with zero lint/format errors, zero TypeScript errors, all Vitest suites passing across all workspaces, and a clean static production build.

- [ ] **Step 6: Commit**

```bash
git add apps/web/src/pages/ProjectsPage.tsx apps/web/tests/projects-page.test.tsx apps/web/tests/landing-page.test.tsx
git commit -m "feat(web): add github import, badges, and bundle isolation guard on projects page"
```
