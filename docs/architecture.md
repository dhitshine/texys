# TeXys Architecture

**TeXys** is a local-first, zero-server browser LaTeX IDE built as a TypeScript monorepo (`pnpm` workspaces). All LaTeX compilation, package resolution, format caching, and PDF rendering execute directly in the user's browser with **no `SharedArrayBuffer` / COOP / COEP hosting requirements**.

Related documentation:
- Design system & UI specs: [`docs/design-system.md`](./design-system.md)
- Static deployment & self-hosting: [`docs/self-hosting.md`](./self-hosting.md)

---

## 1. System Overview

```mermaid
flowchart TB
  subgraph BrowserMain["Browser Main Thread — apps/web (Vite + React 19 + Tailwind v4)"]
    Router["router.tsx (/, /projects, /editor)"]
    Landing["LandingPage (isolated chunk, 0 IDE/WASM/sync imports)"]
    Dashboard["ProjectsPage (lazy chunk: dashboard, WebDAV & GitHub import/badges)"]
    IDE["EditorPage (lazy chunk: Toolbar, FileTree, CodeMirror 6, PDF.js, Sync/GitHub)"]
    Store["project-db.ts (IndexedDB: texys-projects-v1)"]
    Zip["zip-io.ts + project-detect.ts (fflate .zip & % !TEX detection)"]
    Sync["webdav-sync.ts & github-sync.ts (opt-in BYOS WebDAV & GitHub Git Data API)"]
    Sched["CompileScheduler (350ms debounce, coalesce, 20s timeout)"]

    Router --> Landing
    Router --> Dashboard
    Router --> IDE
    Dashboard <--> Store
    Dashboard <--> Sync
    IDE <--> Store
    IDE <--> Zip
    IDE <--> Sync
    IDE <--> Sched
  end

  subgraph Core["packages/compiler-core (Pure TypeScript, Engine-Agnostic)"]
    Contract["CompilerAdapter & Domain Types"]
    Hash["SHA-256 Hashing, FileDelta & Project Merkle Hash"]
    Preamble["Transitive Preamble Dep Graph & Line-Padding"]
    Parsers["TeX Log, BibTeX/Biber, Missing-Font & SyncTeX Parsers"]
  end

  subgraph Wasm["packages/engine-wasm (Web Worker + TeX Live 2026 WASM)"]
    Adapter["WasmCompilerAdapter"]
    Runtime["resolveTexysRuntime (VITE_TEXYS_* discovery/override)"]
    Worker["texys-worker.ts (TeXam Split WASM + MEMFS)"]
    Planner["pass-planner.ts (smart passes, max 3)"]
    FmtCache["FormatCacheStore (L1 RAM: 2, L2 OPFS/IDB: 250 MB)"]
    BundleCache["Lazy TL 2026 Bundles (OPFS: 250 MB) + CTAN Proxy"]

    Adapter --> Runtime
    Adapter <-->|"postMessage (FileDelta / Compile / Events)"| Worker
    Worker --> Planner
    Worker <--> FmtCache
    Worker <--> BundleCache
  end

  Sched --> Contract
  Adapter -. implements .-> Contract
  Sched --> Hash
  Worker --> Preamble
  Worker --> Parsers
```

### Core Architectural Goals

1. **Sub-second repeat compiles:** Freeze stable multi-file `pdfLaTeX` preambles into reusable `.fmt` snapshots and reuse warm VFS/`.aux`/`.bbl` state across edits (`18×–33×` faster than cold builds in Chromium E2E).
2. **Engine-agnostic frontend:** `apps/web` only talks to `CompilerAdapter` (`packages/compiler-core`). Future backends (e.g., a native local `texys-daemon` in Milestone 2) plug in behind the same interface with zero UI rewrites.
3. **Strict landing-page isolation:** Visiting `/` never loads CodeMirror 6, `pdfjs-dist`, `@siglum/engine`, or any `/texam/` binary/manifest.
4. **Universal static hosting:** Runs in a standard ES module Web Worker without `SharedArrayBuffer`, allowing deployment on Cloudflare Pages, Vercel, GitHub Pages, or Nginx with zero custom COOP/COEP headers.

---

## 2. Monorepo & Workspace Boundaries

```text
texys/
├── apps/web/                   # Vite 6 + React 19 + Tailwind v4 SPA
│   ├── src/pages/              # LandingPage (/), lazy ProjectsPage (/projects), and lazy EditorPage (/editor)
│   ├── src/components/         # Toolbar, FileTree, EditorPane, PdfPreviewPane, DiagnosticsDrawer, SplitWorkspace, SyncDialog, GitHub dialogs, ToastProvider
│   ├── src/services/           # CompileScheduler, project-detect, fflate ZIP I/O, optional BYOS WebDAV sync, optional GitHub repository integration
│   ├── src/store/              # IndexedDB multi-project store (idb)
│   ├── src/templates/          # Multi-file pdfLaTeX & XeLaTeX starter projects + bundled DejaVuSans.ttf subset
│   ├── e2e/                    # Live Playwright Chromium WASM E2E & .fmt benchmarks
│   └── fuzz/                   # Autonomous Bombadil browser UI property-based fuzzing spec & runner (`pnpm test:fuzz`)
├── packages/compiler-core/     # Zero-DOM shared compiler contract, hashing, preamble graph, log & SyncTeX parsers
├── packages/engine-wasm/       # @siglum/engine bundle integration, TeXam Web Worker, L1/L2 .fmt cache, pass planner
└── docs/                       # architecture.md, design-system.md, self-hosting.md
```

**Dependency direction (strict DAG):**

```text
apps/web  ──▶  packages/engine-wasm  ──▶  packages/compiler-core
apps/web  ─────────────────────────────▶  packages/compiler-core
```

- `packages/compiler-core` has zero browser DOM or WASM runtime dependencies and runs cleanly in Node/Vitest, browser main thread, and Web Workers.
- `packages/engine-wasm` isolates `@siglum/engine`, TeXam Emscripten MEMFS modules (`pdftex`, `xetex`, `xdvipdfmx`, `bibtex8`), OPFS/IndexedDB caching, and bundle/CTAN fetching behind `WasmCompilerAdapter`.

---

## 3. `packages/compiler-core` — Engine-Agnostic Core

| Module | Responsibility |
|--------|----------------|
| `src/types.ts` | Defines `CompilerAdapter`, `CompileRequest`, `CompileResult`, `CompileStats`, `CompileCallbacks`, `FileDelta`, `Diagnostic`, `CacheStats`, and `TexEngine` (`'pdflatex' \| 'xelatex'`). |
| `src/hash.ts` | Web Crypto SHA-256 (`sha256Hex`), minimal `computeFileDelta()` between previous/next project snapshots, `computePreambleCacheKey()`, and `computeProjectMerkleHash()` (used for unchanged-build cache hits). |
| `src/preamble-graph.ts` | Splits `main.tex` at `\begin{document}`, transitively walks `\input`, `\include`, `\documentclass`, and `\usepackage` references into local `.tex`/`.cls`/`.sty` files, detects unsafe preamble constructs, and implements `padStrippedPreambleLines()` — replacing stripped preamble lines with an identical count of `%\n` comment lines so TeX error lines and SyncTeX coordinates stay aligned **1-to-1** with the user's editor. |
| `src/log-parser.ts` | Parses `--file-line-error` TeX output into structured `Diagnostic[]`, detects rerun triggers (`detectRerunNeeded`), BibTeX citation signature changes (`extractAuxCitationSignature`), `biblatex`/Biber requirements (`detectBiberRequired`), and missing system fonts (`detectMissingFont`) with actionable upload hints. |
| `src/synctex.ts` | Parses uncompressed `--synctex=-1` records into a spatial index supporting forward (`syncTexForward`: source file + line → PDF page + bounding box) and inverse (`syncTexInverse`: PDF page + `(xPt, yPt)` → source file + line) jumps. |

---

## 4. `packages/engine-wasm` — Accelerated WebAssembly Engine

### 4.1 Runtime Resolution (`runtime-config.ts`)

`resolveTexysRuntime()` fetches and validates `${VITE_TEXYS_TEXAM_URL}/manifest.json` (default `/texam/manifest.json`), resolving URLs for the 4 split TeXam modules (`pdftex`, `xetex`, `xdvipdfmx`, `bibtex8`), both paired base `.fmt` files (`pdflatex.fmt`, `xelatex.fmt`), and the pinned Siglum `macroSnapshotId` (`tl2026-0cc2592f50103429`):
- **Static direct override:** If `VITE_TEXYS_RUNTIME_URL` is unset and both `VITE_TEXYS_BUNDLES_URL` and `VITE_TEXYS_XZWASM_URL` are provided, Siglum discovery is skipped and a deterministic `runtimeKey` (`texam-<release>-custom-<12-char-sha256>`) is derived.
- **Discovery + pinned snapshot:** Otherwise, `@siglum/engine`'s `resolveRuntime()` fetches CTAN proxy and `xzwasm.js` metadata (default `https://packages.siglum.org`) while `bundlesUrl` defaults to `<runtimeBase>/releases/<macroSnapshotId>/bundles`.
- Every `.fmt` cache key incorporates `runtimeKey`, so upgrading TeXam or changing URLs automatically invalidates stale `.fmt` images.

### 4.2 Worker Communication & TeXam Multi-Module Pool (`wasm-adapter.ts`, `texam-runtime.ts`, `texys-worker.ts`, `worker-vfs.ts`)

- `WasmCompilerAdapter` owns a single dedicated ES module Web Worker (`texys-worker.ts`). No WASM is downloaded or compiled on the main thread; the worker initializes `TexamRuntimePool` lazily on demand and caches compiled `WebAssembly.Module` instances, ES6 factories, and base `.fmt` buffers per program.
- Each pass instantiates a fresh Emscripten module via `createTexamModule()` (matching Web2C non-reentrancy), configures POSIX `thisProgram: '/bin/<prog>'`, writes a dummy `/bin/<prog>` stub for kpathsea `lstat(argv[0])`, mutates `mod.ENV` in place inside `preRun` with `!!` kpathsea lookup prefixes and relative `./` `ls-R` databases, invokes `callMain(args)` with flags/filenames only, and calls `mod._flush_streams()` in `finally`.
- Instead of cloning the entire project on every save, `CompileScheduler` computes a SHA-256 `FileDelta` (`upserts` + `deletes`) and calls `syncProjectFiles(delta)`. Images, `.bib` files, and custom `.ttf`/`.otf` fonts remain resident in the worker's virtual filesystem (`TexysVfs`) across edits.
- Cancellation (`cancel()`) bumps the active compile generation and terminates + respawns the worker if an Emscripten WASM call is stuck in a tight loop, enforcing the `20 s` safeguard without blocking the UI thread.

### 4.3 Dual-Engine Acceleration Paths

#### `pdfLaTeX` — Multi-File `.fmt` Format Caching (`format-cache.ts`)

1. On a cold compile, `texys-worker.ts` compiles normally while tracking missing packages/files and persisting the initial build.
2. In the background (or on warm pass), the worker builds a reusable `.fmt` image for the transitive preamble dependency graph (whenever `shouldUseFormatCache()` permits it — no `\write18`, no uncacheable hooks) and captures side-effect files generated during preamble execution.
3. Cached formats are stored in `FormatCacheStore`:
   - **L1 RAM cache:** Max **2** LRU entries for instant in-session reuse.
   - **L2 persistent cache:** Worker-side **OPFS** (`texys-fmt-cache-v1`, `"TFMT"` binary framing) with automatic **IndexedDB** fallback, capped at **250 MB** LRU.
   - **Negative cache:** Up to **64** keys for preambles known to be un-dumpable, preventing repeated failed dump attempts.
4. On subsequent body edits, the preamble hash matches L1/L2 `.fmt`, the stripped body is padded with `%\n` lines (`padStrippedPreambleLines`), and TeXam `pdftex` loads the `.fmt` directly — skipping preamble parsing entirely.

#### `XeLaTeX` — Split-MEMFS `xetex -> xdvipdfmx` Handoff & `fontconfig` Cache

- `XeLaTeX` deliberately **skips `.fmt` dumping** (`shouldUseFormatCache()` returns `false`), because `xelatex -ini` aborts when dumping OpenType `TU`-encoded fonts.
- Acceleration and compatibility come from:
  1. Worker-level `bundleCache`, `finalizeCache` (keyed by program + bundle set), and `/tmp/fontconfig-cache` persistence across runs (invalidated via `computeFontFingerprint()` whenever bundles, CTAN fonts, or project fonts change; custom `.ttf`/`.otf`/`.ttc`/`.pfb` files mirror directly into fontconfig paths).
  2. Warm `.aux`/`.bbl` preservation between edits.
  3. Final-pass-only `xdvipdfmx` (`shouldRunXdvipdfmx()`): after `xetex` converges with `--no-pdf`, the worker reads `${docBase}.xdv` and `${docBase}.synctex` from `xetex.FS` before destroying `xetex`, mounts a fresh `xdvipdfmx` module with active bundles + project files + `${docBase}.xdv`, runs `xdvipdfmx -o <pdf> <xdv>`, and preserves SyncTeX in `CompileResult`.
  4. TeXam's `xetex.wasm` statically links Minimal ICU and patches Fontconfig for MEMFS — eliminating `ICU_DATA` and WASM memory scanning.

### 4.4 Smart Multi-Pass Planner & Whole-Project Merkle Cache (`pass-planner.ts`)

- **Whole-project Merkle PDF cache:** Up to **8** recent compiled PDFs + SyncTeX documents are cached in-worker keyed by `computeProjectMerkleHash()` + engine + main file. Reopening or triggering a compile with zero effective changes returns in `< 50 ms`.
- **Smart passes (max 3 per compile):**
  - `shouldRunBibtex()` compares `.bib` file hashes and `.aux` `\citation` signatures; skips `bibtex8` whenever citations and bibliography files are unchanged.
  - `shouldRunAnotherTexPass()` inspects TeX logs (`detectRerunNeeded`) and stops early as soon as cross-references and labels stabilize.
- **Lazy TeX Live 2026 Bundles:** Missing `.sty`/`.cls`/font files are resolved via manifest index (`buildManifestIndex`) from lazy TeX Live bundles cached in OPFS (`bundle-cache`, **250 MB** LRU) with byte-range coalescing and optional CTAN proxy fallback (`VITE_TEXYS_CTAN_PROXY_URL`).

---

## 5. End-to-End Compilation Lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant User
  participant Editor as CodeMirror 6 + CompileScheduler
  participant Adapter as WasmCompilerAdapter
  participant Worker as texys-worker.ts (TeXam Split WASM)
  participant Cache as L1 RAM / L2 OPFS (.fmt & Bundles)
  participant PDF as PdfPreviewPane (PDF.js)

  User->>Editor: Edit body in chapters/method.tex
  Editor->>Editor: Debounce 350 ms (coalesce rapid keystrokes)
  Editor->>Adapter: syncProjectFiles(SHA-256 FileDelta)
  Adapter->>Worker: postMessage(sync) — only changed file sent
  Editor->>Adapter: compile(request)
  Adapter->>Worker: postMessage(compile)
  Worker->>Cache: Check Merkle PDF cache -> miss; check .fmt key -> HIT (L1/L2)
  Worker->>Worker: Strip preamble + pad with exact %\n lines
  Worker->>Worker: Run pdflatex (&custom.fmt) + smart pass check (<= 3 passes)
  Worker-->>Adapter: CompileResult (PDF bytes, SyncTeX, Diagnostics, Stats)
  Adapter-->>Editor: Resolve snapshot
  Editor->>PDF: Pass new Uint8Array(pdfBytes)
  PDF->>PDF: Render offscreen (>= 2x supersampled), atomic swap (zero white flash)
```

---

## 6. `apps/web` — Frontend, Storage & Preview Pipelines

### 6.1 Routing & Code Splitting (`router.tsx`, `App.tsx`)

- Lightweight History API router matching `/` (`LandingPage`), `/projects` (`React.lazy(() => import('./pages/ProjectsPage.js'))`), and `/editor` (`React.lazy(() => import('./pages/EditorPage.js'))`), with unknown paths falling back cleanly to `/`.
- Hovering or focusing primary CTAs on `/` opportunistically prefetches `EditorPage` and `ProjectsPage`.
- Static test guards (`apps/web/tests/landing-page.test.tsx`) and Playwright E2E network assertions ensure `/` never requests `EditorPage-*`, `/texam/`, or `pdf.worker`.

### 6.2 Scheduling & Coalescing (`services/compile-scheduler.ts`)

- **Auto-compile debounce:** `350 ms` after the last edit.
- **Single-slot coalescing:** While a compile is in flight, newer edits overwrite a single `pendingRequest` slot rather than queuing unbounded compiles (latest edit always wins).
- **Timeout safeguard:** `20_000 ms` watchdog triggers adapter cancellation and transitions cleanly to an actionable error state.

### 6.3 Persistence, Metadata Detection & `.zip` I/O (`store/project-db.ts`, `services/project-detect.ts`, `services/zip-io.ts`)

- **IndexedDB (`texys-projects-v1`):** Two object stores (`projects` indexed by `updatedAt`, `files` keyed by `[projectId, path]`), storing UTF-8 source files and binary `Uint8Array` assets with per-file SHA-256 hashes.
- **Starter seeding:** First launch seeds two curated multi-file starter projects (`pdfLaTeX` academic paper and `XeLaTeX` Unicode + custom font showcase using a bundled subset of `DejaVuSans.ttf`).
- **Shared metadata detection (`project-detect.ts`):** Shared by `.zip` import and GitHub import/pull. Decodes text vs. binary payloads, parses leading LaTeX magic comments (`% !TEX program = pdflatex|xelatex` and `% !TEX root = <path>`), and falls back to `\documentclass`/`\begin{document}` main-file ranking and `XeLaTeX` package/command heuristics (`fontspec`, `unicode-math`, `polyglossia`, `xeCJK`, `\setmainfont`).
- **`.zip` import/export (`zip-io.ts`):** Client-side `fflate` archive handling that unwraps single root directories, strips `__MACOSX/` metadata, rejects path traversal (`../`, absolute paths, NUL bytes), and delegates file decoding and `mainFile`/`engine` detection to `project-detect.ts`.

### 6.4 Editor & Crisp PDF Preview (`EditorPane.tsx`, `PdfPreviewPane.tsx`)

- **CodeMirror 6 (`EditorPane.tsx`):** Custom LaTeX syntax highlighter (`latex-language.ts`), context-aware LaTeX code completion (`latex-completion.ts` via `@codemirror/autocomplete` for commands, `\begin`/`\end` snippets, project `\label`s, `.bib`/`\bibitem` citations, packages, and local paths), inline lint diagnostics, external-sync annotation guards preventing feedback loops on project switch, and isolated `Ctrl/Cmd + scroll` / `Ctrl/Cmd +/-/0` zoom via `--editor-font-size` (`10–28px`, persisted in `localStorage`).
- **PDF.js (`PdfPreviewPane.tsx`):**
  - Renders each page into an offscreen canvas with a **`>= 2×` minimum supersampling floor** (`MIN_OUTPUT_SCALE = 2`, capped at `3×` DPR and `16_777_216` backing pixels), exact backing-pixel viewport transform, `imageSmoothingEnabled = false`, and `ring-1` wrapper framing (avoiding `border-box` 2px canvas shrinking).
  - Swaps rendered canvases atomically so recompiles never white-flash the preview.
  - Prioritizes visible pages plus ±1 buffer pages via `IntersectionObserver`, cancelling stale render tasks on zoom or document updates.
  - Supports non-passive `Ctrl/Cmd + scroll` / trackpad pinch with cursor-anchored scroll preservation (`useLayoutEffect`) and `Ctrl/Cmd +/-/0` (Fit Width) scoped to focus/hover.

### 6.5 Optional WebDAV Sync (`services/sync-*.ts`, `webdav-*.ts`, `SyncDialog.tsx`)

- **Local-first & opt-in:** Disabled by default; IndexedDB (`texys-projects-v1`) remains the primary source of truth. All sync modules are imported only from the lazy `EditorPage` and `ProjectsPage` chunks so `/` landing-page bundle isolation stays intact.
- **Configuration & state:** `sync-config.ts` validates HTTP(S) WebDAV URLs (rejecting embedded credentials, queries, and fragments) and stores settings in `localStorage` (`texys-webdav-config-v1`, with a UI warning to use a dedicated app password rather than a main account password). `sync-state.ts` persists last-synced per-file base hashes in IndexedDB (`texys-sync-state-v1`).
- **Client & three-way planner:** `webdav-client.ts` performs UTF-8 Basic Auth over `fetch` (`MKCOL`, `GET`, `PUT`, `DELETE`), URI-encoding path segments and rejecting invalid or traversal segments before any network call. `sync-planner.ts` runs a pure three-way comparison across local hashes, last-synced base hashes, and remote manifests, preserving diverged edits as `<stem>.conflict-<YYYYMMDDHHmmss><ext>` copies while downloading the remote original.
- **Sync engine & UI:** `webdav-sync.ts` coordinates project-level sync against `texys-sync/index.json` (with deletion tombstones to prevent resurrecting deleted projects), skips any project bound to GitHub across all four sync loops so pre-existing WebDAV backups are never tombstoned, verifies SHA-256 hashes of downloaded files before saving locally, and provides a `1500 ms` debounced auto-sync scheduler. `project-sync-status.ts` derives the connected WebDAV account identity and per-project sync state (`local-only`, `synced`, `unsynced`, `conflict`, `error`, plus GitHub binding status) for the lazy `/projects` dashboard (`ProjectsPage.tsx`), while `SyncDialog.tsx` and the `Toolbar` cloud sync / dashboard buttons connect the editor and dashboard views.

### 6.6 Optional GitHub Repository Integration (`services/github-*.ts`, `GitHub*Dialog.tsx`)

- **Per-project repository binding:** Each local project can bind 1-to-1 to `(owner, repo, branch, basePath)` in a dedicated IndexedDB store (`texys-github-bindings-v1`), supporting dedicated single-paper repos, monorepo subfolders (`paper/`), or multi-folder personal repos (`cv/`, `cover-letter/`). Duplicate bindings and parent/child overlapping `basePath`s on the same `(owner, repo, branch)` are blocked locally.
- **Zero-server authentication (`github-config.ts`, `GitHubConnectionForm.tsx`):** A single workspace-level GitHub PAT is validated against `GET /user` and stored in `localStorage` (`texys-github-config-v1`) alongside an inline step-by-step setup guide for Fine-grained (`Contents: Read and write`) and Classic (`repo`) tokens. Public repositories can also be imported read-only without a PAT.
- **Git Data API & CORS-safe public blobs (`github-client.ts`):**
  - Authenticated reads/writes use `api.github.com` Git Data API (`GET /git/ref`, non-recursive subtree walk to `basePath` followed by `?recursive=1`, chunked base64 `GET`/`POST /git/blobs`, `POST /git/trees` with `base_tree`, `POST /git/commits`, and `PATCH /git/refs/heads/{branch}` with `force: false`), plus a `PUT /contents/{path}` bootstrap path for empty repositories (`409`).
  - Unauthenticated public imports download file blobs via header-free simple CORS `GET https://raw.githubusercontent.com/{owner}/{repo}/{commitSha}/{path}` requests, avoiding `codeload.github.com` CORS blocks and conserving the 60 req/hr unauthenticated API quota.
- **Ignore-and-Preserve & three-way sync (`github-sync.ts`):**
  - Dotfiles/CI (`.github/**`, `.gitignore`, `.vscode/**`), submodules (`160000`), symlinks (`120000`), Git LFS pointers, files `> 10 MB`, and temporary LaTeX build artifacts (`.aux`, `.log`, `.out`, `.fls`, `.fdb_latexmk`, `.synctex.gz`, `.toc`, `.nav`, `.snm`) are ignored on Pull/Import and preserved untouched on Push (including `preservedRemotePaths` tracking so deleting a local file whose remote counterpart became LFS / `> 10 MB` never emits `sha: null`). Vector `.pdf` figures and `.bbl` files stay synced.
  - Enforces 500-file / 100 MB per-`basePath` caps, aborts safely on `truncated: true` trees, rolls back `ProjectStore` writes if IndexedDB binding persistence fails, guards against 0-file remote deletions, and re-detects `mainFile` if removed remotely.
  - `Pull` reconciles via three-way hashing (preserving diverged local edits as `<stem>.conflict-<YYYYMMDDHHmmss><ext>`); `Push` is explicit and manual (diff preview + commit message), rejects remote-ahead branches (requiring Pull first), and blocks whenever `*.conflict-*` files exist locally.
  - Supports **Create Branch** (preserves uncommitted local edits for PR workflows), **Switch Branch** (guarded when local edits or conflicts exist), passive `If-None-Match` ETag (`304`) remote-ahead checks, and write-before-sync flushing in `EditorPage.tsx`.
- **IDE touchpoints:** Dedicated `GitBranch` toolbar action (`Toolbar.tsx`, separate from the `GithubLogo` OSS source link) opens `GitHubProjectDialog.tsx` on `/editor`, while `ProjectsPage.tsx` adds `Import from GitHub` (`ImportGitHubDialog.tsx`), header `GitHub Connection` access, and per-project GitHub badges. All GitHub modules stay strictly isolated from `/`.

---

## 7. Security, Sandboxing & Resource Limits

| Boundary | Enforcement |
|----------|-------------|
| **TeX Execution Flags** | `--no-shell-escape`, `--interaction=nonstopmode`, `--file-line-error`, `--halt-on-error`, `--synctex=-1` inside isolated Web Worker MEMFS. |
| **Path Safety** | `project-db.ts`, `zip-io.ts`, `FileTree.tsx`, and `worker-vfs.ts` reject leading `/`, Windows drive prefixes, `..` traversal segments, and NUL bytes. |
| **WebDAV Sync Safety** | `sync-config.ts`, `webdav-client.ts`, and `webdav-sync.ts` restrict URLs to `http:`/`https:` without embedded credentials/query/hash, validate project IDs and path segments before `fetch`, skip GitHub-bound project IDs without tombstoning, and verify downloaded file SHA-256 hashes against the remote manifest before writing locally. |
| **GitHub Integration Safety** | `github-config.ts`, `github-client.ts`, and `github-sync.ts` reject traversal/UNC/drive paths, preserve ignored/LFS/`> 10 MB`/outside-`basePath` entries (never emitting `sha: null`), enforce 10 MB/file + 100 MB & 500-file caps and `truncated: true` aborts, block `Push` on conflict copies or remote-ahead refs (`force: false`), and never delete remote repositories when deleting local projects. |
| **External Link Hygiene** | `resolveLandingLinks()` validates `VITE_TEXYS_REPO_URL` / `VITE_TEXYS_SELF_HOST_URL` strictly to `http:` / `https:` URLs (blocking `javascript:` / `data:`). |
| **L1 `.fmt` RAM Cap** | Max **2** LRU entries (`DEFAULT_MAX_RAM_ENTRIES`). |
| **L2 `.fmt` Disk Cap** | Max **250 MB** LRU in OPFS / IDB (`DEFAULT_MAX_DISK_BYTES`). |
| **Bundle Disk Cap** | Max **250 MB** LRU in OPFS (`DEFAULT_MAX_BUNDLE_DISK_BYTES`). |
| **Merkle PDF Cache** | Max **8** entries (`MAX_MERKLE_PDF_ENTRIES`). |
| **Compile Budgets** | `350 ms` debounce, max **3** TeX passes, max **15** missing-package fetch retries, `20 s` compile timeout safeguard, `5,000`-line raw log cap. |

---

## 8. Extensibility & Roadmap

- **Milestone 2 — Native Companion Daemon (`texys-daemon`):** Because `apps/web` depends strictly on `CompilerAdapter`, a local native TeX Live / Tectonic WebSocket daemon can be implemented as a sibling package (`packages/engine-daemon`) without modifying editor, scheduler, or preview components.
- **Service Worker Offline Reload (`sw.template.js`, `services/service-worker.ts`, Vite plugin):** Production builds emit `/sw.js` with an injected precache list, full build-asset list, `TEXAM_BASE_PATH`, and runtime origins (`SW_VERSION` hashes `public/texam/manifest.json` when present). The worker precaches the app shell, caches all built assets when `/editor` is opened, serves navigation requests from cached `index.html`, and warms all 4 TeXam engine modules + both base `.fmt` files + `manifest.json` + Siglum JSON manifests in `texys-runtime-v1` (evicting stale same-origin `/texam/*` entries on `activate`), while leaving Siglum `.data.gz` bundles and CTAN packages on-demand in OPFS / IndexedDB. Cache matches ignore `Vary: Origin` so `crossorigin` module scripts resolve from precached entries.
- **Milestone 2 — OAuth Sync:** Plug cloud sync adapters alongside `ProjectStore` (`project-db.ts`).
- **Milestone 3 — Real-Time Collaboration:** Attach CRDT document bindings (e.g., Yjs) to `EditorPane` while keeping local browser WASM compilation instant for every collaborator.
