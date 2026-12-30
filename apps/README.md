# Apps

This directory contains the user-facing applications for **TeXys**. Currently it houses [`web/`](./web) (`@texys/web`), the browser-based LaTeX IDE website.

## About the Website (`apps/web`)

`@texys/web` is the **TeXys** single-page web application built with **Vite 6**, **React 19**, and **Tailwind CSS v4**. It delivers a complete local-first LaTeX writing, compilation, and PDF preview studio directly in the browser—with no backend compile server, no queue, and no `SharedArrayBuffer` / COOP / COEP hosting requirements.

### Pages & Routes

The website uses a lightweight History API router (`src/router.tsx`) with strict route-level code splitting:

| Route | Page | Description |
| --- | --- | --- |
| `/` | `LandingPage` | Overview of **TeXys**, interactive Live Typesetting Stage, comparison table, and quick `.zip` import entry. Kept strictly isolated from CodeMirror, PDF.js, WebAssembly, WebDAV, and GitHub bundles for fast first load. |
| `/projects` | `ProjectsPage` | Lazy-loaded project dashboard to create, open, import (`.zip` or GitHub), export, duplicate, and delete local projects, and monitor WebDAV/GitHub sync states and conflict copies. |
| `/editor` | `EditorPage` | Lazy-loaded 3-pane LaTeX IDE featuring a multi-file tree, CodeMirror 6 editor, crisp double-buffered PDF.js preview, diagnostics/logs drawer, and sync controls. |
| `/guide` | `GuidePage` | Lazy-loaded guide for GitHub collaboration workflows: Personal Access Token (PAT) setup, repository import/linking, branch & Pull Request workflows, `Base Path` monorepos, conflict copies, and WebDAV safety. |

### Key Website Capabilities

- **3-Pane LaTeX IDE (`/editor`):**
  - **CodeMirror 6 editor** with custom LaTeX syntax highlighting, context-aware completion (commands, `\begin`/`\end` snippets, `\label` references, `.bib` citations, packages, and local file paths), inline lint diagnostics, and independent pane zoom (`Ctrl/Cmd + scroll` or `Ctrl/Cmd +/-/0`).
  - **PDF.js preview** rendered offscreen at `>= 2×` minimum supersampling with atomic canvas swaps (zero white flash on recompile), cursor-anchored zoom, and bidirectional SyncTeX (`Ctrl/Cmd+J` forward jump; double-click PDF for inverse jump).
  - **Compile scheduler** with 350 ms debouncing, single-slot edit coalescing, and a 20-second timeout safeguard.
- **Local-First Storage & `.zip` I/O:**
  - Projects and binary assets (images, custom `.ttf`/`.otf` fonts) are persisted locally in IndexedDB (`texys-projects-v1`), seeded on first visit with curated multi-file `pdfLaTeX` and `XeLaTeX` starter templates.
  - Client-side `.zip` import/export (`fflate`) unwraps single root directories, strips `__MACOSX/` clutter, rejects unsafe paths, and auto-detects the main `.tex` file and engine from `% !TEX` magic comments or package heuristics (`fontspec`, `unicode-math`, `polyglossia`, `xeCJK`, `\setmainfont`).
- **Optional Zero-Server Sync:**
  - **GitHub integration:** Import public or private repositories (root or subfolder `Base Path`), link existing local projects, create/switch branches for PRs, and manually Pull/Push atomic commits directly from the browser via the GitHub Git Data API.
  - **WebDAV sync:** Opt-in mirror for unbound projects to a Nextcloud/WebDAV server with three-way diffing and conflict-copy preservation.
- **Offline Reload & Visual Design:**
  - Production builds generate a Service Worker (`/sw.js`) that precaches the app shell and warms built editor assets for offline reloads.
  - Styled with the *Warm Editorial Paper* design system (light-first default with lifted warm charcoal dark mode, WCAG AA semantic color tokens, and `@phosphor-icons/react` icons).

### Directory Structure (`apps/web/`)

```text
apps/web/
├── index.html          # HTML shell & typography imports (Instrument Serif, Plus Jakarta Sans, JetBrains Mono)
├── sw.template.js      # Service Worker template for offline reload
├── src/
│   ├── App.tsx         # Route dispatch, lazy boundaries, theme persistence
│   ├── router.tsx      # History API router (/, /projects, /editor, /guide)
│   ├── pages/          # LandingPage, ProjectsPage, EditorPage, GuidePage
│   ├── components/     # Toolbar, FileTree, EditorPane, PdfPreviewPane, DiagnosticsDrawer, Sync & GitHub dialogs
│   ├── services/       # CompileScheduler, zip-io, project-detect, WebDAV sync, GitHub client/sync, Service Worker
│   ├── store/          # IndexedDB multi-project store (project-db.ts)
│   ├── styles/         # Semantic light/dark design tokens (tokens.css)
│   ├── templates/      # Multi-file pdfLaTeX & XeLaTeX starter projects + bundled DejaVuSans.ttf subset
│   └── config/         # Configurable repository & self-hosting links (links.ts)
├── tests/              # Vitest unit, component, contrast, and landing bundle-isolation tests
└── e2e/                # Playwright Chromium E2E and real WASM compilation benchmarks
```

## Development & Build Commands

Run from the repository root:

```bash
pnpm dev                          # Start Vite dev server for apps/web
pnpm build                        # Build static production site into apps/web/dist
pnpm --filter @texys/web typecheck # TypeScript check (including Playwright specs)
pnpm --filter @texys/web test:run  # Run Vitest unit & component suites
pnpm test:e2e                     # Run Playwright Chromium E2E tests
```

## Related Documentation

- Repository overview: [`README.md`](../README.md)
- Shared compiler & engine packages: [`packages/README.md`](../packages/README.md)
- System architecture: [`docs/architecture.md`](../docs/architecture.md)
- Design system & tokens: [`docs/design-system.md`](../docs/design-system.md)
- Deployment & self-hosting (`VITE_TEXYS_*`): [`docs/self-hosting.md`](../docs/self-hosting.md)
