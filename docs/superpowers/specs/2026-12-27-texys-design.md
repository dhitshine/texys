# texys — Design Document

> **Status:** Approved (Vite + React + UI/UX Pro Max design system confirmed)
> **Date:** 2026-12-27
> **Workspace:** `/home/shine/Documents/ngoding/projects/texys`
> **Repo Spec Target (once approved):** `docs/superpowers/specs/2026-12-27-texys-design.md`

---

## 1. Intent & The Why

**texys** is an open-source, free, browser-based Overleaf alternative built around one core promise: **write real, large, multi-file LaTeX projects from any browser, for free, with extremely fast compilation and zero timeout paywalls.**

Overleaf's free tier aggressively caps compile times, forcing students and researchers into paid subscriptions right when documents grow large (theses, multi-chapter papers, custom templates, figures, and bibliographies). Meanwhile, existing browser-based LaTeX editors either force 100–400 MB upfront package downloads or disable precompiled-preamble (`.fmt`) caching on multi-file projects, making large projects feel sluggish on every edit.

**texys** solves both problems at once:
1. **Zero server compile bills & zero timeout paywalls:** Compilation runs client-side inside the user's browser via WebAssembly (TeX Live 2026) with lazy on-demand package fetching and local caching. The app deploys publicly on static hosting for ~$0.
2. **Extremely fast multi-file compilation:** Rather than falling back to cold compiles on multi-file projects, **texys** builds a custom-accelerated WASM compiler worker (`packages/engine-wasm`) with a content-addressed **multi-file preamble dependency graph** for `pdfLaTeX` `.fmt` caching, incremental file-delta sync to the worker, persistent warm `.aux`/`.bbl` state across edits, smart BibTeX/rerun pass skipping, and `XeLaTeX` warm-VFS / skip-intermediate-`xdvipdfmx` acceleration.
3. **Future-proof compiler boundary:** The editor talks exclusively through an engine-agnostic `CompilerAdapter` contract so an optional native local/self-hosted "Turbo" daemon can plug in cleanly in Milestone 2 without touching the IDE.

### Measurable Success Criteria (v1)
- Compiles real multi-file LaTeX projects (`.tex`, `.bib`, images, custom `.cls`/`.sty`, `.ttf`/`.otf` fonts) directly in the browser with **zero backend compile server**.
- Supports switching between **`pdfLaTeX`** and **`XeLaTeX`** per project.
- **Speed targets** (typical modern laptop, warm browser cache):
  - **Multi-file `pdfLaTeX` body edit** (e.g., editing a chapter in a 20+ page paper loading `amsmath`, `graphicx`, `hyperref`, `booktabs`, `tikz`): **< 500 ms** end-to-end compile (a **2–5x speedup** over uncached multi-file WASM compilation).
  - **Multi-file `XeLaTeX` body edit** (warm WASM/VFS/fontconfig + warm `.aux`/`.bbl` single pass): **2–3x faster** than cold multi-pass compilation.
  - **Unchanged multi-file project reopen:** **< 50 ms** (Merkle-hashed PDF cache).
  - **Zero white-flash PDF refreshes:** previous page remains visible until the new offscreen canvas finishes rendering.
- **Smooth Overleaf migration:** Dropping an exported Overleaf `.zip` imports the project, auto-detects the main `.tex` file and recommended engine (`pdfLaTeX` vs `XeLaTeX`), and compiles right away.

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals (v1)
- **Multi-file project workspace:** Folder/file tree, create/rename/delete, drag-and-drop asset uploads (images, `.cls`/`.sty`, `.bib`, `.ttf`/`.otf`), Overleaf `.zip` import, project `.zip` export, compiled `.pdf` download.
- **Per-project compiler controls:** Switch between `pdfLaTeX` and `XeLaTeX`, choose the main `.tex` file, toggle auto-compile, and trigger Force Full Rebuild.
- **Custom-accelerated browser WASM compiler (`packages/engine-wasm`):**
  - **Multi-file `.fmt` preamble cache (`pdfLaTeX`):** Dependency-hashed across the main preamble and all local `.cls`/`.sty`/preamble `.tex` files; kept hot in worker L1 RAM and persisted to worker-side OPFS L2 (IndexedDB fallback).
  - **Accelerated `XeLaTeX` pipeline:** Warm persistent WASM/VFS/`fontconfig`, incremental file-delta sync, warm `.aux`/`.bbl` single-pass edits, and skipping `xdvipdfmx` on intermediate non-final passes.
  - **Incremental file-delta sync:** Syncs only changed/added/deleted files to the Web Worker by content hash so large binary assets (images, PDFs, fonts) are never re-cloned on every edit.
  - **Persistent `.aux`/`.bbl` & smart pass orchestrator:** Runs `bibtex8` only when `.bib` files or `\citation` keys change; skips redundant TeX passes when references are already converged; emits intermediate Pass-1 PDFs when a 2nd pass is needed.
  - **Lazy TeX Live 2026 package fetching:** On-demand bundles & CTAN packages cached locally for in-session offline compilation; runtime/bundle/proxy URLs fully configurable for self-hosting.
  - **Bidirectional SyncTeX:** Code ↔ PDF navigation.
  - **Debounced auto-compile & "latest edit wins" cancellation.**
- **Landing Page (`/`) & Code-Split IDE (`/editor`):** A fast, responsive (`375px–1440px`) developer landing page at `/` (Comparison Table Focus pattern: Hero + stylized IDE preview, factual comparison vs. Overleaf Free & local TeX Live, "How It's Fast" architecture strip, direct `"Start Writing"` & `"Import Overleaf .zip"` CTAs) that stays lightweight by lazy-loading the heavy CodeMirror/PDF.js/WASM IDE only on `/editor`.
- **Minimal, fast 3-pane IDE (`/editor`):** File Tree | CodeMirror 6 LaTeX Editor + Structured Diagnostics/Logs | Double-Buffered PDF.js Preview, with a live compile-time & cache telemetry pill (`180 ms · .fmt cached`).
- **Browser-local multi-project storage:** Multiple projects persisted in IndexedDB so work survives page reloads.

### Non-Goals (Deferred Beyond v1)
- **Full offline reload / installable PWA (Service Worker app-shell precaching):** v1 provides **in-session offline** compilation (survives Wi-Fi drops once the tab is open and packages are cached); full offline-reopen PWA is deferred to Milestone 2 *(confirmed by user)*.
- **Pre-bundled Overleaf OS/CJK font packs:** v1 supports all TeX Live 2026 fonts + project-uploaded `.ttf`/`.otf` fonts, with clear actionable diagnostics when an imported `XeLaTeX` template requests a missing OS font like Times New Roman *(confirmed by user)*.
- **iPadOS Safari / mobile editing layout & tight ~1 GB jetsam tuning:** The `/` landing page is fully responsive down to `375px` mobile; the `/editor` 3-pane IDE targets **desktop/laptop Chrome, Edge, and Firefox first** (`>= 1024px`), with desktop Safari best-effort *(confirmed by user)*.
- **User accounts, OAuth login, and cloud sync** (Milestone 2).
- **Optional native companion "Turbo" daemon (`texys-daemon`)** — `CompilerAdapter` is designed for it in v1; implementation is Milestone 2.
- **Standalone bundler-agnostic npm package publishing** — `packages/*` are internal `pnpm` workspaces in v1, cleanly separated for optional standalone publishing later.
- **Self-hosted CTAN proxy server code inside this repo** — v1 provides client-side URL configuration + static-only offline mode + docs pointing to Siglum's open-source runtime/proxy stack.
- **`LuaLaTeX` and `Biber` (BibLaTeX):** v1 focuses on `pdfLaTeX`, `XeLaTeX`, and `bibtex8` (surfacing a clear actionable diagnostic when a document requires Biber).
- **Real-time multiplayer collaboration / CRDT editing** (Milestone 3) and **WYSIWYG visual editor mode**.

### Anti-Goals (Failure Conditions Even If Technically Working)
- Requiring any server-side compilation compute or paid backend for public usage.
- Forcing a 100–400 MB upfront download before compiling a basic document.
- Disabling `.fmt` preamble caching on multi-file `pdfLaTeX` projects.
- Re-cloning multi-megabyte project images/fonts across `postMessage` on every keystroke.
- UI jank, dropped keystrokes, or white-flashing PDF refreshes while typing.
- Hard-coding a single unconfigurable third-party CDN.

---

## 3. Approaches Considered

| Approach | Summary | Trade-offs | Decision |
|---|---|---|---|
| **1. Direct `@siglum/engine` (MIT)** | Wrap `@siglum/engine` straight into a worker behind `CompilerAdapter`; optimize only UI/PDF layer. | Fastest to ship, lowest maintenance. **Gap:** verified from source (`SiglumProject/siglum`) that it disables `.fmt` preamble caching whenever `additionalFiles` or nested `mainFile` are present — big multi-file projects re-parse all packages on every edit (~1.5–4 s). | Rejected |
| **2. Custom-Accelerated Browser WASM Engine** | Reuse `@siglum/engine`'s MIT runtime/bundle/CTAN primitives while building a custom **texys** accelerated Web Worker adding multi-file `.fmt` caching (`pdfLaTeX`), warm worker-resident L1/L2 caches, incremental file-delta sync, and smart `.aux`/`.bbl`/pass orchestration behind `CompilerAdapter`. | Makes the **zero-install browser experience itself** 2–5x faster on big multi-file projects everywhere at $0 server cost. Higher upfront worker engineering; cleanly leaves native daemon pluggable later. | **Chosen by user** |
| **3. Browser WASM + Companion Native Daemon** | Ship browser WASM + local/self-hosted native `pdflatex`/`xelatex` daemon in v1. | Fastest absolute native speed (~100–300 ms on 200-page theses), but doubles v1 backend work and only accelerates machines running the daemon. | Deferred native daemon to Milestone 2 behind `CompilerAdapter` |

*Ruled out early:* Building a TeX macro engine from scratch (multi-year compatibility trap), `SwiftLaTeX` (stalled on older TeX Live with unreliable public server), and `texlyre-busytex` (AGPL-3.0 copyleft + 90–400 MB upfront bundle downloads).

---

## 4. Constraints & Technical Ground Truth

1. **Relationship to `@siglum/engine` (Architect Call):**
   - Depend on `@siglum/engine` (MIT) as an npm dependency for its verified runtime discovery (`resolveRuntime`), `BundleManager`, `CTANFetcher`, range-request coalescing, and TeX Live 2026 lazy-bundle/CTAN format — avoiding fragile clean-room reimplementation of the bundle container and package resolver.
   - Author our own custom **texys** Web Worker inside `packages/engine-wasm` (derived with MIT attribution from Siglum's BusyTeX VFS/`fontconfig` core) to own multi-file `.fmt` generation/reuse, worker-resident L1/L2 caches, incremental file-delta sync, and smart pass orchestration.
2. **Browser Sandbox & Security:** All compilation runs inside a Web Worker using Emscripten MEMFS with `--no-shell-escape`. No host filesystem access.
3. **No `SharedArrayBuffer` Dependency:** Avoid `SharedArrayBuffer` so static hosting never requires brittle COOP/COEP headers and avoids V8 SAB memory leaks. Keep hot `.fmt`/`.aux` buffers and synced project files resident inside the worker to eliminate repeated cross-thread copying.
4. **Memory & Storage Budget:**
   - Desktop browser WASM heaps allow ~2–4 GB; keep at most **2 hot `.fmt` snapshots in worker L1 RAM** (LRU).
   - Persist L2 `.fmt` and bundle caches **from inside the Web Worker** using OPFS (`createSyncAccessHandle` / OPFS async handles, falling back to IndexedDB), capped at **250 MB** LRU — giving fast disk I/O and desktop Safari compatibility.
   - Recover cleanly from WASM OOM or hard cancellation by terminating and respawning the worker from the cached WASM module + OPFS caches.
5. **BusyTeX `.fmt` Binary Invariants (`pdfLaTeX`):**
   - `.fmt` binaries are tightly coupled to the exact `runtimeKey` (BusyTeX WASM + TeX Live release ID); all `.fmt` keys include `runtimeKey` and auto-invalidate on upgrade.
   - Preamble side-effect files created during `-ini` `\dump` (e.g., via `\openout`) are captured by diffing the VFS working tree before/after `\dump`, stored with the `.fmt`, and restored before each cached-format compile.
   - Stripped preamble lines are replaced by an equal count of `%\n` comment lines before `\begin{document}` so TeX error diagnostics and SyncTeX line numbers stay 100% aligned with zero offset math.
6. **`XeLaTeX` Acceleration Reality (Architect Call):**
   - Modern TeX Live `xelatex` initializes `TU` (OpenType) encoding by default, causing `xelatex -ini` to abort with `! Can't \dump a format with native fonts or font-mappings` even on `\documentclass`, and packages like `fontspec`, `unicode-math`, `polyglossia`, and `xeCJK` cannot be dumped into a `.fmt`.
   - Rather than injecting fragile `OT1`/`TU` encoding shims in v1, **texys** skips `.fmt` caching for `XeLaTeX` and accelerates `XeLaTeX` cleanly via:
     1. Keeping the BusyTeX WASM module, mounted VFS bundles, and `fontconfig` cache warm inside the worker.
     2. Incremental file-delta sync (zero repeated image/font transfers).
     3. Persistent warm `.aux`/`.bbl` + smart BibTeX/rerun skipping (1 pass on normal body edits instead of 2–3).
     4. **Skipping `xdvipdfmx` on intermediate non-final passes** (running `xelatex --no-pdf` only when another pass is needed, invoking `xdvipdfmx` only to produce the previewable PDF).
     5. Whole-project Merkle PDF cache (< 50 ms on reopen).
   - Project-uploaded `.ttf`/`.otf`/`.ttc`/`.pfb` files are automatically mirrored into the VFS `fontconfig` tree so `\setmainfont{Family Name}` resolves by internal font name table; missing OS fonts produce a clear actionable diagnostic.
7. **Runtime Asset Hosting & Zero Lock-In (Architect Call):**
   - Defaults to Siglum's documented MIT Public Package API (`https://packages.siglum.org`) for zero-config startup.
   - Configurable via environment variables (`VITE_TEXYS_RUNTIME_URL`, plus optional separate overrides `VITE_TEXYS_BUNDLES_URL`, `VITE_TEXYS_WASM_URL`, `VITE_TEXYS_CTAN_PROXY_URL`, and a static-only offline mode when `CTAN_PROXY_URL` is explicitly disabled).
   - v1 includes concise self-hosting docs pointing to Siglum's open-source runtime archive and standalone Bun CTAN proxy (no duplicate CTAN proxy server maintained inside `texys` in v1).
8. **Target Browsers:** Desktop/laptop Chromium (Chrome, Edge) and Firefox first, desktop Safari best-effort. Landing page (`/`) responsive across `375px–1440px`; IDE (`/editor`) targets desktop/tablet viewport `>= 1024px`.
9. **License (Architect Call):** MIT License across the repository (with proper MIT attribution to `SiglumProject/siglum` and `busytex/busytex`).

---

## 5. System Architecture

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ apps/web (Vite + React + Tailwind + CodeMirror 6 + PDF.js)                   │
│                                                                              │
│  [File Tree & ZIP I/O]   [CodeMirror 6 Editor]   [Double-Buffered PDF.js]    │
│           │                        │                         ▲               │
│           └──────────┬─────────────┴─────────────┬───────────┘               │
│                      ▼                           │ (PDF, SyncTeX, Diagnostics│
│          [IndexedDB Project Store]               │  & Telemetry Events)      │
│                      │                           │                           │
│                      ▼                           │                           │
│          [Compile Scheduler (Debounce 350ms + Coalesce + Latest-Edit-Wins)]  │
└──────────────────────┼───────────────────────────┴───────────────────────────┘
                       │  CompilerAdapter (engine-agnostic interface)
                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ packages/compiler-core (internal workspace)                                  │
│  - CompilerAdapter interface, FileDelta, CompileResult, Diagnostics          │
│  - Multi-File Preamble Dependency Graph Scanner (.cls/.sty/\input/\include)  │
│  - Content Hasher (per-file hash, Merkle project hash, preamble dep hash)    │
│  - TeX Log Diagnostic Parser (--file-line-error + missing-font + Biber hint) │
│  - SyncTeX Parser (bidirectional source line <-> PDF page/rect mapping)      │
└──────────────────────┬───────────────────────────────────────────────────────┘
                       │
                       ▼
┌──────────────────────────────────────────────────────────────────────────────┐
│ packages/engine-wasm (internal workspace; Main Controller <──> Web Worker)   │
│                                                                              │
│  Main Thread Controller:                 Texys Accelerated Web Worker:       │
│  - Runtime discovery (resolveRuntime)    - BusyTeX WASM instance (TL 2026)   │
│  - Range-coalesced Bundle & CTAN fetch   - Worker-resident Project File Cache│
│  - File-delta diffing (changed only)     - L1 RAM Cache (2 .fmt + .aux/.bbl) │
│  - Worker lifecycle & hard cancel        - Worker-side OPFS L2 Cache (250MB) │
│                                          - Multi-File pdfLaTeX -ini Builder  │
│                                          - Smart Pass, bibtex8 & xdvipdfmx   │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 5.1 Engine-Agnostic `CompilerAdapter` Contract (`packages/compiler-core`)
Every compiler backend (v1 Browser WASM, future Milestone 2 Native Daemon) implements:

- `init(onProgress?): Promise<void>` — pre-warms runtime/worker on app startup.
- `syncProjectFiles(projectId: string, delta: FileDelta): Promise<void>`
  - `FileDelta`: `{ upsert: Record<string, { content: string | Uint8Array; hash: string }>; remove: string[] }`
  - Syncs only added/changed/deleted files since the last sync so a 100 MB figure-heavy project doesn't re-clone unchanged binaries across `postMessage` on every keystroke.
- `compile(request: CompileRequest, callbacks?: CompileCallbacks): Promise<CompileResult>`
  - `CompileRequest`: `{ projectId, mainFile, engine: 'pdflatex' | 'xelatex', projectMerkleHash: string, forceFullRebuild?: boolean }`
  - `CompileCallbacks`: `{ onProgress(stage, detail), onLog(chunk), onIntermediatePdf?(pdf: Uint8Array, pass: number) }`
  - `CompileResult`: `{ success, pdf?, syncTexRaw?, log, diagnostics: Diagnostic[], stats: CompileStats, error? }`
    - `CompileStats`: `{ totalMs, texMs, bibtexMs, xdvipdfmxMs?, passes, formatCache: 'hit-ram' | 'hit-disk' | 'miss-warming' | 'not-applicable' | 'bypassed', pdfCacheHit: boolean, fetchedPackages: string[] }`
- `cancel(): Promise<void>` — aborts in-flight compile cleanly (respawning worker if stuck).
- `clearCache(scope?: 'formats' | 'all'): Promise<void>` — wipes `.fmt` cache or all cached bundles/packages/formats.
- `getCacheStats(): Promise<CacheStats>` — reports bundle/package/`.fmt` cache sizes and offline readiness.
- `dispose(): void`

### 5.2 Multi-File Acceleration Pipeline (`packages/engine-wasm`)

#### Step A: Multi-File Preamble Dependency Graph (`pdfLaTeX` `.fmt` Key)
1. Locate `\begin{document}` in `mainFile` (ignoring `%` line comments and `\iffalse...\fi` blocks). If absent, bypass `.fmt` caching.
2. Respect an optional explicit `\endofdump` marker if present; otherwise split immediately before `\begin{document}`.
3. Recursively scan the preamble slice and every local project file it pulls in:
   - `\documentclass[...]{name}` / `\LoadClass[...]{name}` → resolve `<name>.cls` relative to `mainFileDir` and project root.
   - `\usepackage[...]{a,b}` / `\RequirePackage[...]{a,b}` → resolve `<pkg>.sty` if present in project files.
   - `\input{path}`, `\include{path}`, `\InputIfFileExists{path}` → resolve `<path>` or `<path>.tex` relative to `mainFileDir` and project root.
   - **Safety rule for dynamic macro paths:** If the preamble contains an unresolvable dynamic input (e.g., `\input{\myvar}`), safely bypass `.fmt` caching for that document so stale formats are **never** served.
4. Compute deterministic `preambleCacheKey = sha256(runtimeKey, 'pdflatex', mainFileDir, splitLine, preambleSlice, sorted([[depPath, fileHash]...]))`.

#### Step B: Non-Blocking Format Warming (`pdfLaTeX`)
- **First compile of an uncached preamble:** Run the normal compile immediately without blocking on `-ini` so the user gets their first PDF as fast as possible.
- **Idle background warming:** Immediately after a successful compile whose `preambleCacheKey` is not yet cached (and not in the negative-cache LRU), schedule an idle worker task to run `pdflatex -ini -jobname=myformat` with all project files mounted and `FS.chdir(mainFileDir)`, capturing `/myformat.fmt` + any preamble `sideEffectFiles`.
- If a new user compile arrives while warming is in progress, the user compile takes priority immediately (canceling/deferring warming).
- Store `{ fmtData, sideEffectFiles, splitLine }` in the worker's **L1 RAM LRU** (max 2 entries, zero `postMessage` copy) and persist asynchronously to **worker-side OPFS L2** (fallback IndexedDB, 250 MB cap).
- **Universal fallback:** If `-ini` dump fails for any exotic macro/package, record `preambleCacheKey` in a session negative-cache LRU and compile normally with warm `.aux`/`.bbl` — correctness always wins over caching.

#### Step C: Persistent `.aux`/`.bbl` & Smart Multi-Pass Orchestrator (Both Engines)
- Maintain worker-resident `auxStateByProject[(projectId, mainFile, engine)] = { auxFiles, bibHash, citationsHash }`.
- On each compile:
  1. **Whole-project Merkle PDF cache:** If `projectMerkleHash` + `mainFile` + `engine` + `runtimeKey` matches the cached PDF (and `!forceFullRebuild`), return cached PDF + SyncTeX in **< 50 ms**.
  2. **Mount project files & restore warm `.aux`/`.bbl`** into Emscripten MEMFS at virtual root; mirror any custom `.ttf`/`.otf`/`.ttc`/`.pfb` files into the `fontconfig` tree; `FS.chdir(mainFileDir)`.
  3. **Pass 1:**
     - `pdfLaTeX`: run `pdflatex --no-shell-escape --interaction=nonstopmode --file-line-error --halt-on-error --synctex=-1 --fmt=<fmtPath> <sourcePath>` (using `/custom.fmt` + `%\n`-padded source + restored `sideEffectFiles` on cache hit).
     - `XeLaTeX`: run `xelatex --no-shell-escape --interaction=nonstopmode --file-line-error --halt-on-error --synctex=-1 --no-pdf --fmt=<xelatex.fmt> <sourcePath>`.
     - On missing bundle or CTAN package detected in log, fetch missing assets in parallel via the lazy-FS / CTAN retry loop (up to 15 retries) and resume.
  4. **Smart `bibtex8` check:** Inspect `.aux` for `\bibdata`, `\bibstyle`, `\citation`. Run `bibtex8 --8bit` **only if** `.bib` file hashes changed, citation/style keys changed, or citations exist without a `.bbl`. If `.bcf` (Biber-only) is detected without a `.bbl`, emit a clear actionable diagnostic recommending `backend=bibtex` or supplying a `.bbl`.
  5. **Smart Rerun check (capped at 3 passes total):** Re-run TeX only if `bibtex8` ran OR log matches convergence triggers (`Rerun to get cross-references right`, `Label(s) may have changed`, `Citation .* undefined`, `Table widths have changed`, `Rerun to get outlines right`) AND `.aux` hash actually changed.
     - **`pdfLaTeX` progressive feedback:** If Pass 1 succeeded with a PDF and Pass 2 is triggered, emit `onIntermediatePdf` right away so the user sees text updates immediately while references settle.
     - **`XeLaTeX` fast path:** Skip `xdvipdfmx` on intermediate passes that will immediately re-run; run `xdvipdfmx` only on the converged final pass (or on Pass 1 if a quick preview is needed after a long BibTeX pass).
  6. Persist updated `.aux`/`.bbl`/`.toc`/`.out` in worker RAM and return `{ pdf, syncTexRaw, log, diagnostics, stats }`.

#### Step D: Debounced Auto-Compile & Cancellation
- Debounce edits by **350 ms** when Auto-compile is on (`Ctrl/Cmd + Enter` or `Ctrl/Cmd + S` compiles immediately).
- **Latest-edit-wins coalescing:** Never build a queue backlog; while a compile is running, overwrite a single `pendingRequest` slot with the newest snapshot.
- **Hard Cancel:** Explicit Cancel button (plus a 20 s stuck-loop safeguard or engine/project switch abort) terminates the worker and respawns a fresh worker reusing the cached WASM module + OPFS caches.

---

## 6. User Experience & Interface Design (v1 Minimal IDE)

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ texys   [My Thesis ▾]   [pdfLaTeX ▾]  [main.tex ▾]  [Auto ✓] [▶ Compile]  │
├──────────────┬─────────────────────────────────┬───────────────────────────┤
│ FILES  + 📁 ↑│ main.tex ×  chapters/ch1.tex    │ [- 100% +] p.3/42 [↓PDF]  │
│ ▾ chapters/  │ 1  \section{Methodology}        │                           │
│   ch1.tex    │ 2  As shown in Fig.~\ref{fig1}, │   ┌───────────────────┐   │
│   ch2.tex    │ 3  the convergence rate is      │   │  3. Methodology   │   │
│ ▾ figures/   │ 4  $$E = mc^2$$                 │   │                   │   │
│   plot.png   │                                 │   │  As shown in Fig. │   │
│ main.tex     │                                 │   │  1, the conver... │   │
│ refs.bib     ├─────────────────────────────────┤   │     E = mc²       │   │
│ thesis.cls   │ ⚡ 180 ms (.fmt) · 0 err · 1 warn│   └───────────────────┘   │
│              │ [Problems] [Raw Log]  [Cache ⚙] │                           │
└──────────────┴─────────────────────────────────┴───────────────────────────┘
```

### Visual & Interaction System (`ui-ux-pro-max`)
- **Style & Mode:** Minimalism & Swiss Style, **Dark-First** ("Code dark + run green") with a paired high-contrast **Light Mode** toggle. Design dials: Variance 3/10 (focused minimal IDE), Motion 3/10 (subtle 150–200 ms transitions, `prefers-reduced-motion` respected), Density 8/10 (crisp 4px/8px IDE grid).
- **Semantic Color Tokens (zero raw hex in components):**
  - Dark default: `--color-background: #0F172A`, `--color-card: #1B2336`, `--color-primary: #1E293B`, `--color-secondary: #334155`, `--color-muted: #272F42`, `--color-foreground: #F8FAFC`, `--color-muted-foreground: #94A3B8`, `--color-border: #475569`, `--color-accent: #22C55E` (`--color-on-accent: #0F172A`), `--color-destructive: #EF4444`, `--color-warning: #F59E0B`, `--color-ring: #FFFFFF`.
  - Light paired: `--color-background: #F8FAFC`, `--color-card: #FFFFFF`, `--color-primary: #F1F5F9`, `--color-foreground: #0F172A`, `--color-muted-foreground: #475569`, `--color-border: #CBD5E1`, `--color-accent: #16A34A` (`--color-on-accent: #FFFFFF`).
- **Typography (`Developer Mono`):** `IBM Plex Sans` for UI controls/body + `JetBrains Mono` for CodeMirror editor, logs, file paths, and telemetry. `font-variant-numeric: tabular-nums` on timers, page counts, zoom %, and error counters to prevent layout shift.
- **Icons:** **Phosphor Icons (`@phosphor-icons/react`)** exclusively — **zero emojis** anywhere in UI chrome. Decorative icons carry `aria-hidden="true"`; icon-only buttons carry explicit `aria-label`.
- **Accessibility & Feedback:** Minimum 4.5:1 text contrast, keyboard-only `focus-visible:ring-2`, single contextual live region (`role="status" aria-atomic="true"`) for compile status/telemetry, keyboard alternatives to pane drag-resizing and drag-and-drop uploads, and icon+text pairing on every error/warning/success state.

### Landing Page (`/`) — Comparison Table Focus (`ui-ux-pro-max`)
- **Top Nav:** `texys` brand wordmark, anchor links (`Features`, `How It's Fast`, `Compare`, `Self-Host`), GitHub link, Dark/Light theme toggle, and primary Run-Green **`Open Editor`** CTA (prefetches `/editor` JS chunk on hover/focus).
- **Hero:** Clear problem-first headline (*"Write LaTeX anywhere. Compile in milliseconds. Never hit a timeout paywall."*), primary **`Start Writing — Free`** CTA (`/editor`), secondary **`Import Overleaf .zip`** CTA (imports directly into IndexedDB and opens `/editor`), and a theme-aware coded preview of the 3-pane IDE (zero WASM/PDF.js loaded on `/`).
- **Comparison Matrix:** Factual comparison of **texys** (highlighted column) vs. Overleaf Free vs. Local TeX Live (compile timeouts, multi-file `.fmt` speed, setup cost, `pdfLaTeX`/`XeLaTeX`, local privacy, MIT license).
- **How It's Fast Strip:** 3 concise technical cards explaining Multi-File `.fmt` Caching, Warm VFS & Smart Passes, and Lazy TeX Live 2026 Offline Caching.
- **Footer CTA:** Final `Launch Editor` + Self-Hosting guide + MIT open-source attribution and public roadmap note (OAuth cloud sync, native Turbo daemon).

### Core UI Components (`/editor`)
1. **Top Toolbar:**
   - **Project Switcher:** Create from starter templates or blank, switch/rename/delete projects, **Import Overleaf `.zip`**, **Export `.zip`**.
   - **Compiler Controls:** Engine dropdown (`pdfLaTeX` / `XeLaTeX`), Main File dropdown (auto-highlights `.tex` files containing `\documentclass`), Auto-compile toggle, Compile / Force Full Rebuild (`Ctrl/Cmd + Enter`), Cancel button while compiling.
   - **Live Telemetry Pill:** Displays stage (`Warming engine…`, `Fetching tikz…`, `Compiling pass 1…`) and timing (`⚡ 180 ms · .fmt` vs `1.4 s · cold · warming .fmt`).
2. **Left Sidebar (Multi-File Tree):**
   - Hierarchical folders/files, create/rename/delete, drag-and-drop upload for files & folders.
   - Preview pane for uploaded binary assets (images, PDFs, font filenames).
   - **Overleaf `.zip` Import:** Client-side unzip (auto-stripping single root wrapper folder), detects main `.tex` file, detects `fontspec`/`\setmainfont` to default engine to `XeLaTeX` (else `pdfLaTeX`), persists to IndexedDB.
3. **Center Pane (CodeMirror 6 Editor + Diagnostics Drawer):**
   - Multi-tab editor with LaTeX syntax highlighting, bracket matching, line numbers, search/replace, inline error/warning gutter markers.
   - **Problems Tab:** Structured list parsed from `--file-line-error` output (plus friendly missing-font & Biber hints); clicking jumps straight to `(file, line)` across chapters.
   - **Raw Log Tab:** Batched via `requestAnimationFrame` so large TeX logs never throttle compilation.
   - **Engine Cache Drawer (`Cache ⚙`):** Displays cached TeX Live & `.fmt` storage usage, in-session offline readiness status, and one-click "Clear `.fmt` cache" / "Clear all caches".
4. **Right Pane (Zero-Flash PDF.js Preview):**
   - Double-buffered offscreen canvas rendering (atomic swap, zero white flash).
   - Viewport-prioritized lazy page rendering (visible page + 1 neighbor above/below first so 150-page theses update the active page immediately).
   - Preserves scroll offset and zoom across recompiles; one-click Download PDF.
   - **Bidirectional SyncTeX:** Double-click PDF → jumps editor to exact `(file, line)`; `Ctrl+J` / "Jump to PDF" in editor → scrolls & briefly highlights target region in PDF.
5. **Built-in Starter Templates (First-Run Experience):**
   - **Multi-File Academic Paper (`pdfLaTeX`):** `main.tex`, `preamble.tex`, `chapters/intro.tex`, `chapters/method.tex`, `refs.bib`, `custom.sty` — demonstrates multi-file `.fmt` speedup immediately.
   - **Custom-Font Document (`XeLaTeX`):** `main.tex` + bundled open-source `.ttf` font + Unicode math/text — demonstrates `XeLaTeX` switching immediately.

---

## 7. Architect Decisions Summary

These implementation calls are recorded here so you can review or override any of them before we write the implementation plan:

| Decision | Choice | Reason |
|---|---|---|
| **Open-Source License** | MIT | Permissive, aligns with Siglum/BusyTeX MIT runtime. |
| **Engine Code Strategy** | Depend on `@siglum/engine` (MIT) for runtime/bundle/CTAN resolution + custom **texys** Web Worker | Avoids reverse-engineering TeX Live bundle formats while giving us full control over multi-file `.fmt`, file-delta sync, and pass orchestration. |
| **`XeLaTeX` Acceleration** | Warm VFS/fontconfig + incremental sync + warm `.aux` single-pass + skip intermediate `xdvipdfmx` (no `.fmt` hacks in v1) | Avoids fragile `OT1`/`TU` encoding shims that break on `fontspec`/`unicode-math` in modern TeX Live. |
| **Monorepo Boundary** | Internal `pnpm` workspaces (`apps/web`, `packages/compiler-core`, `packages/engine-wasm`) | Fast iteration with Vite worker bundling; cleanly separable for standalone npm publishing later. |
| **Frontend Stack** | Vite + React + Tailwind CSS + CodeMirror 6 + `pdfjs-dist` + `@phosphor-icons/react` | Approved by user: static $0 SPA hosting, clean Web Worker/WASM bundling, `ui-ux-pro-max` design system. |
| **Runtime Self-Hosting** | Configurable env URLs defaulting to Siglum's Public Package API + self-hosting docs | Zero-config dev & $0 public launch with zero vendor lock-in and no duplicate proxy server to maintain in v1. |
| **Format Warming Timing** | Compile immediately on first run; warm `.fmt` asynchronously after first success | Fastest first PDF preview + instant `.fmt` speed on edit #2+. |

---

## 8. Left to the Implementation Plan

Intentionally deferred to the implementation plan phase:
- Exact visual palette / dark & light theme tokens, icons, and resizable split-pane component.
- Exact CodeMirror 6 LaTeX language extension and keymap bindings.
- Exact IndexedDB wrapper (`idb` vs lightweight custom wrapper) and client-side ZIP library (`fflate` vs `jszip`).
- Exact SyncTeX parser implementation and highlight overlay styling.
- Automated verification & benchmark suite: Vitest unit tests (preamble dependency graph, cache invalidation, log/SyncTeX parsers) + Playwright browser E2E tests + real multi-file compile benchmark measuring cold vs `.fmt`-warmed latency across `pdfLaTeX` and `XeLaTeX`.
