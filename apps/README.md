<div align="center">

<h1>Apps</h1>

<p>
  <strong>User-facing applications for TeXys, starting with the browser LaTeX IDE in <code>apps/web</code>.</strong>
</p>

<p>
  <img src="https://img.shields.io/badge/Package-%40texys%2Fweb-b8321a?style=flat-square" alt="Package @texys/web" />
  <img src="https://img.shields.io/badge/React-19-171716?style=flat-square&logo=react&logoColor=61dafb" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-6-171716?style=flat-square&logo=vite&logoColor=646cff" alt="Vite 6" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-v4-171716?style=flat-square&logo=tailwindcss&logoColor=06b6d4" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Routes-4-2d2d2a?style=flat-square" alt="Four application routes" />
</p>

<p>
  <a href="#pages-and-routes">Pages and routes</a> &middot;
  <a href="#capabilities">Capabilities</a> &middot;
  <a href="#directory-structure">Directory structure</a> &middot;
  <a href="#commands">Commands</a> &middot;
  <a href="#related-documentation">Related documentation</a>
</p>

</div>

---

This directory holds the user-facing applications for TeXys. It contains [`apps/web`](./web) (`@texys/web`), a single-page web application built with Vite 6, React 19, and Tailwind CSS v4.

`@texys/web` compiles `pdfLaTeX` and `XeLaTeX` projects inside a browser Web Worker. It needs no backend compile server, no `SharedArrayBuffer`, no COOP headers, and no COEP headers.

## Pages and routes

The History API router in [`apps/web/src/router.tsx`](./web/src/router.tsx) defines four routes and redirects legacy `/guide` paths to `/docs`.

| Route | Component | Behavior |
| --- | --- | --- |
| `/` | `LandingPage` | Renders the overview, interactive typesetting demo, comparison table, and `.zip` import entry. Keeps CodeMirror, PDF.js, WebAssembly, WebDAV, and GitHub modules out of the initial bundle. |
| `/projects` | `ProjectsPage` | Lazy-loaded dashboard to create, open, import, export, duplicate, and delete projects. Displays WebDAV and GitHub sync states and conflict copies. |
| `/editor` | `EditorPage` | Lazy-loaded three-pane LaTeX IDE with a file tree, CodeMirror 6 editor, double-buffered PDF.js preview, diagnostics drawer, and sync controls. |
| `/docs` | `DocsPage` | Lazy-loaded documentation for GitHub personal access tokens, repository import and linking, branch and pull request workflows, **Base Path** subfolders, conflict copies, and WebDAV sync. |

## Capabilities

### Editor and preview

The `/editor` route combines editing, compilation scheduling, and offscreen PDF rendering.

- **Edits LaTeX in CodeMirror 6.** The editor provides LaTeX syntax highlighting, inline lint diagnostics, and pane zoom with `Ctrl` or `Cmd` plus scroll, `+`, `-`, or `0`. Completions cover commands, `\begin` and `\end` blocks, `\label` targets, `.bib` citations, packages, and local file paths.
- **Draws PDF pages offscreen.** `PdfPreviewPane` sizes canvases with `computePageCanvasLayout()`, using `1.5x` physical supersampling below `1.5` DPR and native `1:1` pixels at `1.5` DPR or higher. Each finished page swaps atomically to prevent white flashes.
- **Navigates both ways with SyncTeX.** Press `Ctrl+J` on Windows and Linux, or `Cmd+J` on macOS, to jump from source to PDF. Double-click a PDF page to jump back to the source line.
- **Coalesces compiles in `CompileScheduler`.** The scheduler debounces edits by 350 ms, merges pending edits into one queued run, and cancels builds after a 20-second timeout.

### Local storage and `.zip` archives

TeXys stores project files in the browser before any optional sync runs.

- **Persists projects in IndexedDB.** `project-db.ts` stores source files, images, and `.ttf` or `.otf` fonts in the `texys-projects-v1` database. First visits seed multi-file `pdfLaTeX` and `XeLaTeX` starter templates.
- **Imports and exports `.zip` archives.** `zip-io.ts` uses `fflate` to unwrap a single root directory, drop `__MACOSX/`, and reject unsafe paths. `project-detect.ts` infers the main `.tex` file and engine from `% !TEX` comments or packages such as `fontspec`, `unicode-math`, `polyglossia`, `xeCJK`, and `\setmainfont`.

### Optional sync, offline reload, and theming

Sync features stay off until you configure them, and local IndexedDB remains primary.

- **Syncs with GitHub from the browser.** Import public or private repositories from the root or a **Base Path** subfolder. Link local projects, create or switch branches, and run **Pull** and **Push** through the GitHub Git Data API.
- **Mirrors unbound projects over WebDAV.** Connect a Nextcloud or WebDAV folder to mirror projects not bound to GitHub. Three-way diffing preserves conflicting edits in conflict copies.
- **Caches production builds offline.** Production builds emit `/sw.js` from `sw.template.js` to cache the app shell and warm editor assets for offline reloads.
- **Applies semantic color tokens.** `apps/web/src/styles/tokens.css` defines Carbon and Vermilion tokens for `[data-theme='dark']` and Cotton White tokens for `:root`, paired with `lucide-react` icons.

## Directory structure

Run `ls -1 apps/web apps/web/src` from the repository root to regenerate this top-level layout.

```text
apps/web/
├── components.json     # shadcn component configuration
├── e2e/                # Playwright Chromium E2E tests and WASM compile benchmarks
├── fuzz/               # Bombadil browser UI property-based fuzzing runner and spec
├── index.html          # HTML shell and font imports (Literata, Inter, Cascadia Code)
├── package.json        # Workspace dependencies and scripts for @texys/web
├── playwright.config.ts
├── public/             # Static assets and gitignored texam/ runtime artifacts
├── src/
│   ├── App.tsx         # Route dispatch, lazy boundaries, and theme persistence
│   ├── components/     # Toolbar, FileTree, EditorPane, PdfPreviewPane, DiagnosticsDrawer, sync dialogs
│   ├── config/         # Repository and self-hosting URL resolvers (links.ts)
│   ├── hooks/          # React hooks for navigation and editor state
│   ├── index.css       # Tailwind CSS v4 entry and base styles
│   ├── lib/            # Motion presets and utility helpers
│   ├── main.tsx        # React 19 mount entry point
│   ├── pages/          # LandingPage, ProjectsPage, EditorPage, DocsPage, GuidePage alias
│   ├── router.tsx      # History API router for /, /projects, /editor, and /docs
│   ├── services/       # CompileScheduler, zip-io, project-detect, WebDAV, GitHub, Service Worker
│   ├── store/          # IndexedDB multi-project store (project-db.ts)
│   ├── styles/         # Semantic light and dark tokens (tokens.css)
│   └── templates/      # Multi-file pdfLaTeX and XeLaTeX templates and DejaVuSans.ttf subset
├── sw.template.js      # Service Worker template for offline reload
├── tests/              # Vitest unit, component, contrast, and bundle-isolation tests
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```

## Commands

Run these commands from the repository root.

| Command | What it runs |
| --- | --- |
| `pnpm dev` | Starts the Vite development server for `apps/web`. |
| `pnpm build` | Builds the static production bundle into `apps/web/dist`. |
| `pnpm --filter @texys/web typecheck` | Runs TypeScript checks for `apps/web`, Playwright specs, and Bombadil fuzz specs. |
| `pnpm --filter @texys/web test:run` | Runs Vitest unit, component, contrast, and bundle-isolation suites. |
| `pnpm test:e2e` | Runs Playwright Chromium E2E tests and WASM compile benchmarks. |
| `pnpm test:fuzz` | Runs Bombadil browser UI fuzzing against `vite preview`. |

## Related documentation

Read these documents for repository-wide context and compiler internals.

| Document | Topic |
| --- | --- |
| [Repository README](../README.md) | Project overview, prerequisites, and root commands |
| [Packages README](../packages/README.md) | Module reference for `@texys/compiler-core` and `@texys/engine-wasm` |
| [Architecture guide](../docs/architecture.md) | Worker protocol, caching, and sync lifecycles |
| [Design system](../docs/design-system.md) | Color tokens, typography, motion, and IDE layout |
| [Self-hosting guide](../docs/self-hosting.md) | `VITE_TEXYS_*` variables, static hosting, and offline mode |
