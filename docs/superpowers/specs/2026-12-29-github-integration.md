# GitHub Repository Integration Specification

**Date:** 2026-12-29
**ADR:** [0001-github-per-project-binding.md](../../adr/0001-github-per-project-binding.md)
**Glossary:** [GLOSSARY.md](../../../GLOSSARY.md)

## Goal

Add optional per-project GitHub integration to TeXys as a collaboration-ready alternative alongside `WebDAV Sync`. Users can import public or private GitHub repositories, link existing local Projects to a repository (root or subfolder `Base Path`), switch or create branches for Pull Request workflows, and manually `Pull` / `Push` atomic multi-file commits directly from the browser with zero backend server.

## Scope (V1)

- Single workspace-level `GitHub Connection` (Personal Access Token stored in `localStorage`) plus read-only public repository import without a PAT.
- Per-project `Repository Binding` (`owner`, `repo`, `branch`, optional `Base Path`, `lastCommitSha`, file baseline) stored in IndexedDB.
- Mutual exclusivity per Project with `WebDAV Sync` (`WebDAV Sync` skips bound Projects without tombstoning prior WebDAV backups).
- Import from GitHub (paste URL auto-parse or searchable repo/branch picker) and Link local Project to existing repo (empty, non-empty, or non-existent `Base Path`).
- Switch existing branch (guarded when local changes/conflicts exist) and Create new branch (carries uncommitted local edits forward).
- Ignore-and-Preserve file filtering for Git/CI metadata, submodules, symlinks, Git LFS pointers, oversized files, and LaTeX build artifacts while preserving `.pdf` figures and `.bbl`.
- Explicit `Pull` (three-way reconciliation with `Conflict Copy`) and `Push` (atomic commit via Git Data API, change preview, commit message input, remote-ahead & conflict blocking).
- Local dirty count + lightweight ETag-based passive remote-ahead status check.
- IDE UI integration on `/projects` and `/editor` (landing page `/` stays untouched and bundle-isolated).

## Non-goals (Defer)

- Landing page / marketing website copy updates (handled separately).
- Creating new GitHub repositories via `POST /user/repos` (users get a `Create new repo on GitHub ↗` shortcut so PAT permissions remain minimal).
- Multi-profile PAT management (multiple tokens for separate Organizations in one browser).
- Backend OAuth / GitHub App authentication or GitHub Enterprise custom host URLs.
- In-editor three-way text merge UI (conflicts use `Conflict Copy` files).
- Git LFS binary object downloads, git submodule checkout, or real-time collaboration (CRDT/Yjs).
- Auto-commit on keystroke/debounce (all GitHub commits are explicit manual `Push` actions).

## Coexistence with WebDAV Sync

- `WebDAV Sync` and `Repository Binding` are **mutually exclusive per Project**:
  - `webdav-sync.ts` loads active `Repository Binding` project IDs and skips bound Projects during `syncAll()`.
  - Binding a Project that was previously synced via WebDAV stops local WebDAV syncing for that Project **without** writing a remote WebDAV tombstone (preserving older remote WebDAV backups).
  - Unlinking a Project removes its `Repository Binding` and makes it eligible for `WebDAV Sync` again if WebDAV is enabled.

## Storage and Credentials

### GitHub Connection (`localStorage`)

- Key: `texys-github-config-v1`
- Schema:
  ```ts
  export interface GitHubConnectionConfig {
    token: string;
    username: string;
    avatarUrl?: string;
    validatedAt: number;
  }
  ```
- Validated against `GET https://api.github.com/user` on save/test.
- UI warning mirrors `SyncDialog`: explain that the PAT is stored in browser `localStorage`, recommend a **Fine-grained PAT** with `Contents: Read and write` scoped to selected repositories, and note that Fine-grained PATs cover a single Resource Owner (personal account *or* one Organization), whereas a **Classic PAT** (`repo` scope) spans personal and Organization repositories.
- No secrets baked into the static bundle.

### Repository Binding (IndexedDB)

- Database: `texys-github-bindings-v1`, object store `bindings`, keyPath `projectId`.
- Schema:
  ```ts
  export interface GitHubRepositoryBinding {
    projectId: string;
    owner: string;
    repo: string;
    branch: string;
    basePath: string; // normalized relative path, "" for repo root
    lastCommitSha: string | null; // null only for newly linked empty repo before first Push
    syncedHashes: Record<string, string>; // project-relative path -> SHA-256 hex
    lastSyncedAt: number | null;
    lastRefEtag?: string;
    lastCheckedRemoteSha?: string | null;
  }
  ```

### Binding Consistency Rules

- Normalize `basePath`: convert `\` to `/`, strip leading/trailing `/`, reject `.`, `..`, NUL, and drive/absolute prefixes.
- Compare `owner` and `repo` case-insensitively; compare `branch` and `basePath` exact-case.
- **Reject exact duplicate** `(owner, repo, branch, basePath)` across local Projects and offer an "Open existing project" action.
- **Reject parent/child overlapping `Base Path`** on the same `(owner, repo, branch)` (e.g., `""` overlaps `"paper"`, and `"paper"` overlaps `"paper/appendix"`).
- **Allow** disjoint sibling `Base Path`s on the same `(owner, repo, branch)` (e.g., `"cv"` and `"cover-letter"`) and allow bindings to different branches of the same repository.

## URL Parsing and Discovery UX

Both **Import from GitHub** and **Link to GitHub** support two input modes:

1. **Paste GitHub URL** (auto-parses into form fields):
   - `https://github.com/<owner>/<repo>` (strips optional `.git` suffix)
   - `https://github.com/<owner>/<repo>/tree/<branch>`
   - `https://github.com/<owner>/<repo>/tree/<branch>/<basePath>`
   - Shorthand `<owner>/<repo>`
2. **Repo & Branch Picker** (when `GitHub Connection` is configured):
   - Searchable repository dropdown via `GET /user/repos?sort=updated&per_page=100` (includes personal and accessible Organization repos).
   - Branch dropdown via `GET /repos/{owner}/{repo}/branches?per_page=100` (defaults to repository's `default_branch`).
   - Optional `Base Path` text input.
   - Link dialog includes a shortcut anchor to `https://github.com/new` (`Create new repo on GitHub ↗`).

## File Scope, Filtering & Ignore-and-Preserve

All operations are strictly scoped to `Base Path`:
- On `Pull` / Import: strip `${basePath}/` prefix so files appear at the Project root in `ProjectStore`.
- On `Push`: re-apply `${basePath}/` prefix when constructing the Git tree. Files outside `Base Path` are never read into `ProjectStore` and never modified or deleted on `Push`.

### Ignore-and-Preserve Rules

The following entries inside `Base Path` are **ignored on Pull/Import** (not written to `ProjectStore`) and **preserved untouched on Push** (never deleted via `sha: null`):

1. **Hidden / dot-prefixed paths:** Any entry where any path segment starts with `.` (e.g., `.github/**`, `.gitignore`, `.gitattributes`, `.vscode/**`, `.DS_Store`).
2. **Non-blob Git entries:** Submodules (`mode: 160000`), symlinks (`mode: 120000`), and directory tree entries (`mode: 040000`).
3. **Git LFS pointers:** Text blobs whose content begins with `version https://git-lfs.github.com/spec/v1`.
4. **Oversized files:** Individual blobs exceeding **10 MB** (`10 * 1024 * 1024` bytes).
5. **Temporary LaTeX build artifacts:** `.aux`, `.log`, `.out`, `.fls`, `.fdb_latexmk`, `.synctex.gz`, `.toc`, `.nav`, `.snm`.

All other files within `Base Path` are synced in full, including vector `.pdf` figures (e.g., `figures/arch.pdf`), `.bbl`, `.bib`, `.tex`, `.sty`, `.cls`, fonts, images, and `README.md`.

When LFS pointers or files `> 10 MB` are skipped, TeXys surfaces an explicit warning listing the skipped paths.

### Size, Count & Truncated-Tree Guardrails

- **Monorepo subtree resolution:** When `Base Path` is non-empty, walk non-recursive Git trees (`GET /repos/{owner}/{repo}/git/trees/{sha}`) segment-by-segment from the commit root tree to locate the `Base Path` subtree SHA, then call `?recursive=1` **only** on that subtree SHA.
- **Truncated tree fail-safe:** If the scoped tree response still has `truncated: true`, abort `Pull` / `Push` with an explicit error rather than risking silent omissions or remote deletions.
- **Total Import/Pull caps:** Abort with an actionable error (advising the user to specify a narrower `Base Path`) if the scoped files exceed **500 files** or **100 MB** total size.

## Project Metadata Detection

TeXys never commits a proprietary `.texys.json` file into Git. On Import, initial Link, or when a `Pull` removes/renames the active `mainFile`:

1. Parse standard LaTeX magic comments in leading lines of `.tex` files:
   - `% !TEX program = pdflatex | xelatex`
   - `% !TEX root = <relative-path>`
2. Fallback to shared `detectMainFile` and `detectEngine` heuristics (extracted from `apps/web/src/services/zip-io.ts`).
3. Subsequent user changes to `engine`, `mainFile`, `name`, or `autoCompile` stay local in `ProjectStore`.

## Operations and Edge Cases

### Import (Clone)

1. Resolve repo metadata (`GET /repos/{owner}/{repo}`) and target branch ref (`GET /repos/{owner}/{repo}/git/ref/heads/{branch}`).
2. Resolve scoped tree (error if `Base Path` does not exist on the target branch or if 0 syncable files exist).
3. Enforce 500-file / 100 MB caps and Ignore-and-Preserve filtering.
4. Download blobs:
   - **Public repo without PAT:** Simple CORS `GET https://raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{encodedPath}` (no custom headers; avoids `codeload.github.com` CORS failures and does not consume the 60 req/hr unauthenticated API quota).
   - **Authenticated (with PAT):** `GET /repos/{owner}/{repo}/git/blobs/{sha}` (base64 decoded) with bounded concurrency (e.g., 6 in-flight requests).
5. Decode text vs binary using shared helpers from `zip-io.ts`, compute SHA-256 hashes, detect `mainFile` & `engine`, save Project in `ProjectStore`, and persist `Repository Binding`.

### Link Existing Local Project

1. Validate no duplicate or overlapping `Repository Binding`.
2. Inspect target repo & branch:
   - **Empty repository (0 commits / `409 Git Repository is empty`):** Save binding with `lastCommitSha: null` and `syncedHashes: {}`. All local files show as ready to Push.
   - **Non-empty repo, `Base Path` does not exist yet:** Save binding with `lastCommitSha: remoteHeadSha` and `syncedHashes: {}`. Local files remain ready to Push and create the `Base Path` subtree on first Push without touching other folders.
   - **Non-empty repo, `Base Path` already exists:** Save binding and immediately run a safe three-way `Pull` with `baseHashes = {}`: remote-only files download locally, local-only files remain ready to Push, and colliding files with differing content preserve local changes in a `Conflict Copy` (zero silent overwrite).

### Pull

1. Fetch remote ref (`GET /repos/{owner}/{repo}/git/ref/heads/{branch}`). If `remoteHeadSha === binding.lastCommitSha`, report already up to date.
2. Fetch scoped remote tree and compare against local `ProjectStore` + `binding.syncedHashes` using three-way rules:
   - Local unchanged (`local === base`) & remote changed → download remote.
   - Remote unchanged (`remote === base`) & local changed → keep local (stays dirty for next Push).
   - Both changed differently (or both exist with no base and differ) → preserve local content at `<stem>.conflict-<YYYYMMDDHHmmss><ext>` (via `makeConflictPath` from `sync-planner.ts`), write remote content to original path.
   - Remote deleted & local unchanged (`local === base`) → delete local file.
   - Remote deleted & local changed → keep local file (re-added on next Push).
   - Local deleted & remote unchanged (`remote === base`) → keep deleted locally (deleted on next Push).
   - Local deleted & remote changed → restore remote file locally.
3. **0-file resilience:** If reconciling remote deletions would leave the Project with 0 files, warn the user and abort applying the destructive deletion rather than leaving an invalid empty Project.
4. **Deleted `mainFile` resilience:** If `meta.mainFile` no longer exists after Pull, automatically re-detect `mainFile`.
5. Persist updated Project files and update `binding.lastCommitSha`, `binding.syncedHashes` (recording reconciled base hashes; excluding `Conflict Copy` paths), `lastSyncedAt`, and `lastRefEtag`.

### Push

1. **Pre-flight local guards:**
   - Block if any `Conflict Copy` (`isConflictFilePath`) exists in the Project ("Resolve and remove conflict copies before pushing").
   - Block if no local file changes exist relative to `binding.syncedHashes` ("No local changes to push").
   - Block if no `GitHub Connection` (PAT) is configured ("Connect a GitHub PAT to push").
2. **Push review UI:** Display Added / Modified / Deleted file list + required Commit Message input (pre-filled with a smart editable default such as `Update main.tex` or `Update 3 files`). Commit author is left unset so GitHub attributes commits to the authenticated PAT user automatically.
3. **Empty repo bootstrap (`lastCommitSha === null`):**
   - Upload the first file via `PUT /repos/{owner}/{repo}/contents/{scopedPath}` to initialize the default branch and obtain the initial commit SHA.
   - If additional files remain, immediately publish them in one atomic Git Data API commit parented to that initial commit.
4. **Standard atomic Push (Git Data API):**
   - Check `GET /repos/{owner}/{repo}/git/ref/heads/{branch}`. If `remoteHeadSha !== binding.lastCommitSha`, **reject Push** ("Remote branch has new commits — Pull first").
   - Upload blobs (`POST /repos/{owner}/{repo}/git/blobs`, `utf-8` for text, `base64` for binary) for Added and Modified files only.
   - Build tree (`POST /repos/{owner}/{repo}/git/trees`) with `base_tree: remoteHeadSha`, sending entries for Added/Modified files and `sha: null` **only** for files deleted locally that were previously in `binding.syncedHashes` (never touching ignored files or files outside `Base Path`).
   - Create commit (`POST /repos/{owner}/{repo}/git/commits`) with `parents: [remoteHeadSha]`, `tree: newTreeSha`, and user commit message.
   - Update ref (`PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}`) with `force: false`.
   - Persist updated `lastCommitSha`, `syncedHashes`, and `lastSyncedAt`.

### Branch Workflows

- **Create New Branch:**
  - Calls `POST /repos/{owner}/{repo}/git/refs` creating `refs/heads/<newBranch>` at `binding.lastCommitSha`.
  - Updates `binding.branch = newBranch` while **keeping all uncommitted local edits** intact so the user can immediately Push to the new branch and open a PR on GitHub.
  - Rejects if the repo is empty (`lastCommitSha === null`) or if the branch name already exists / is invalid.
- **Switch Existing Branch:**
  - Blocked if there are uncommitted local changes or any `Conflict Copy`. Dialog offers three explicit choices: *Push first*, *Create new branch to keep changes*, or *Discard local changes & switch*.
  - Once clean (or Discard explicitly confirmed), downloads the target branch's scoped files, replaces local files in `ProjectStore`, re-detects `mainFile` if needed, and updates `binding.branch`, `lastCommitSha`, and `syncedHashes`.

### Local Status & Passive Remote-Ahead Check

- **Local dirty status (0 network requests):** Computed immediately by diffing `ProjectStore` file hashes against `binding.syncedHashes` (plus `Conflict Copy` detection).
- **Passive remote-ahead check:** Triggered on opening a bound Project in `/editor` and on manual refresh. Sends `GET /repos/{owner}/{repo}/git/ref/heads/{branch}` with `If-None-Match: <lastRefEtag>`. `304 Not Modified` consumes 0 GitHub API rate-limit quota; if `remoteHeadSha !== binding.lastCommitSha`, surfaces a `Remote ahead — Pull recommended` indicator.

### Project Lifecycle & Error Guardrails

- **Delete local Project:** Deletes local files and `Repository Binding` in IndexedDB only; never deletes the remote GitHub repository or branch.
- **Duplicate local Project:** Duplicated Project starts local-only (unbound).
- **Unlink from GitHub:** Deletes only the `Repository Binding`; local files and GitHub repository remain untouched.
- **API Errors (`401`, `403`, `404`, `422`, `429`):** Never delete or overwrite local files or remove the `Repository Binding`. Surface actionable messages:
  - `401`: PAT expired or revoked → prompt to update `GitHub Connection`.
  - `403` / `422` on Push: branch protection or insufficient PAT permissions → suggest creating a new branch or verifying PAT `Contents: Read and write` scope.
  - `403` / `429` with `X-RateLimit-Remaining: 0`: show formatted reset time from `X-RateLimit-Reset`.
  - `404`: repository, branch, or `Base Path` not found or inaccessible with current PAT.

## IDE UI Integration

All GitHub modules are lazy-loaded only from `/editor` and `/projects` (never imported from `App.tsx` or `LandingPage.tsx`), styled strictly with semantic tokens from `apps/web/src/styles/tokens.css`, using `@phosphor-icons/react` icons with explicit `aria-label` on icon-only buttons.

- **`/editor` (`Toolbar.tsx` + `EditorPage.tsx`):**
  - Add a dedicated **`GitBranch`** icon button (distinct from the existing `GithubLogo` link to the TeXys open-source repository) with a compact status indicator (dirty / remote-ahead / conflict) and tooltip showing `owner/repo@branch` (or `Connect to GitHub`).
  - Clicking opens `GitHubProjectDialog` for the active Project: Link/Unlink, status summary, Pull, Push (with Added/Modified/Deleted preview + commit message), Branch switcher & creator, and a tab/link to configure `GitHub Connection`.
- **`/projects` (`ProjectsPage.tsx`):**
  - Add **`Import from GitHub`** button alongside `Import .zip` and `New project`, opening `ImportGitHubDialog`.
  - Show a distinct **GitHub badge** (`owner/repo@branch` + state: `Up to date` / `Unsynced` / `Remote ahead` / `Conflict` / `Read-only`) on bound Project cards, separate from `WebDAV Sync` badges.
  - Provide access to `GitHub Connection` settings alongside `WebDAV Sync` in the header/sync controls.

## Testing & Verification

- **Unit tests** (Vitest, mocked `fetch` + `fake-indexeddb`, zero real network calls):
  - GitHub URL & `Base Path` normalization/validation.
  - `GitHub Connection` config storage/validation & `Repository Binding` IndexedDB store + duplicate/overlap validation.
  - Ignore-and-Preserve path/mode/LFS/size/artifact filter & subtree walk + `truncated: true` fail-safe.
  - `% !TEX` magic comment parser + `mainFile`/`engine` fallback detection.
  - Three-way `Pull` & `Push` engine (empty-repo bootstrap, non-empty Link safe Pull, remote-ahead rejection, conflict blocking, public `raw.githubusercontent.com` fetch, branch create/switch guards, 0-file & deleted-`mainFile` resilience, 401/403/422/429 error preservation).
  - `WebDAV Sync` exclusion of bound Projects (without tombstoning).
- **Component tests:** `GitHubProjectDialog`, `ImportGitHubDialog`, `Toolbar` (`GitBranch` button vs `GithubLogo`), `ProjectsPage` (GitHub import & badges), plus existing `landing-page.test.tsx` isolation guard.
- **Completion checks:** `pnpm check`, `pnpm typecheck`, `pnpm test:run`, `pnpm build`.
