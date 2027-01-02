# TeXys

TeXys is a fast, local-first LaTeX IDE that runs in your browser. It compiles multi-file `pdfLaTeX` and `XeLaTeX` projects with TeX Live 2026 compiled to WebAssembly inside a Web Worker. There is no compile server, no queue, and no timeout paywall. Projects live in your browser's IndexedDB.

## What it does

- **Compiles in the browser.** Both engines run in a plain ES module Web Worker. You need no `SharedArrayBuffer` and no COOP or COEP headers.
- **Repeats compiles quickly.** `pdfLaTeX` preambles are cached as `.fmt` snapshots in worker RAM and OPFS. `XeLaTeX` reuses the warm worker VFS, `.aux` and `.bbl` state, and the `fontconfig` cache.
- **Reloads offline.** A Service Worker caches the app shell and runtime JS/manifests, so a previously visited project reloads and compiles after the network drops.
- **Handles multi-file projects.** The workspace has a file tree, main file selection, drag-and-drop uploads, and IndexedDB storage across multiple projects.
- **Optional GitHub repository integration.** Import public or private GitHub repos (root or subfolder `Base Path`), link existing local projects, switch or create branches for Pull Requests, and manually Pull/Push atomic multi-file commits directly from the browser using a GitHub PAT (with built-in step-by-step setup links) — zero backend server.
- **Optional WebDAV sync & project dashboard.** Connect a Nextcloud/WebDAV folder to mirror unbound projects across devices and manage local, WebDAV, or GitHub-bound projects, statuses, and conflict copies at `/projects`; sync is off by default and local IndexedDB stays primary.
- **Imports and exports `.zip` archives.** Import unwraps a single root folder, strips `__MACOSX/`, rejects unsafe paths, and detects the main `.tex` file and engine from `% !TEX` magic comments or project heuristics (`fontspec`, `unicode-math`, `polyglossia`, `xeCJK`, `\setmainfont`).
- **Reports diagnostics.** CodeMirror shows inline lint markers. The Problems list links to the failing line and explains missing fonts.
- **Completes LaTeX as you type.** CodeMirror suggests commands, `\begin`/`\end` snippets, project `\label` references, `.bib` citations, packages, and local file paths.
- **Syncs editor and PDF both ways.** Press `Ctrl/Cmd+J` to jump from the editor to the PDF. Double-click a PDF page to jump back to the source line.

## Architecture

TeXys is a `pnpm` workspace with three packages.

| Workspace | Role |
| --- | --- |
| `apps/web` | Vite, React 19, and Tailwind v4 frontend. Serves the landing page at `/`, project dashboard at `/projects`, and IDE at `/editor`. Owns IndexedDB storage, `.zip` archive I/O, and optional WebDAV/GitHub sync. |
| `packages/compiler-core` | Engine-agnostic `CompilerAdapter` contract, SHA-256 hashing, preamble dependency graph, TeX log parser, and SyncTeX parser. |
| `packages/engine-wasm` | `@siglum/engine` bundle integration, TeXam Web Worker, `.fmt` cache, and pass planner. |

`apps/web` depends on `packages/engine-wasm`, and both depend on `packages/compiler-core`. The landing page at `/` loads none of the editor, PDF.js, or WebAssembly bundles.

Read [docs/architecture.md](./docs/architecture.md) for the worker protocol, caching paths, and compile lifecycle. Read [docs/design-system.md](./docs/design-system.md) for the visual system and accessibility tokens.

## Run locally

You need Node.js 22 or newer and `pnpm`.

```bash
pnpm install
pnpm dev
```

Vite serves the landing page at `/`, the project dashboard at `/projects`, and the IDE at `/editor`. `predev` and `prebuild` automatically download and SHA-256-verify the pinned **TeXam** release assets into `apps/web/public/texam/` (gitignored). TeX Live 2026 macro and font bundles are fetched on demand from `https://packages.siglum.org` (pinned to TeXam's `macroSnapshotId`). Set the `VITE_TEXYS_*` variables to use custom endpoints. TeXam requires WebAssembly tail-call support (Chrome 112+, Firefox 121+, Edge 112+, or Safari 18.2+).

## Checks

Run these commands from the repository root.

```bash
pnpm check       # Biome lint, format, and import checks
pnpm typecheck   # TypeScript check across all workspaces
pnpm test:run    # Vitest unit, component, and fast-check property-based suites
pnpm build       # Static production build in apps/web/dist
pnpm test:e2e    # Playwright Chromium E2E and real WASM compile benchmarks
pnpm test:fuzz   # Bombadil autonomous Chromium UI property-based fuzzing
```

`pnpm test:run` runs `fast-check` property-based suites alongside unit and component tests across `compiler-core` (hashing, preamble line parity, log and SyncTeX parsers), `engine-wasm` (pass planner, stateful `.fmt` cache, VFS paths), and `web` (three-way sync convergence, GitHub Ignore-and-Preserve, ZIP round-trips).

`pnpm test:e2e` needs Playwright Chromium. Install it once with `pnpm --filter @texys/web exec playwright install chromium`. The suite also needs outbound access to the runtime endpoint, which defaults to `https://packages.siglum.org`.

`pnpm test:fuzz` serves the built app with `vite preview` and runs `@antithesishq/bombadil` against `apps/web/fuzz/texys.spec.ts`, automatically using system Chrome or Playwright's Chromium binary (override with `CHROME=/path/to/chrome`). Pass flags after `--` to customize runs—for example `pnpm test:fuzz -- --fuzz --time-limit=60s --route=/editor`—and inspect recorded traces under `apps/web/fuzz-results/` with `pnpm --filter @texys/web exec bombadil trace <trace.bin>`. A scheduled GitHub Actions workflow (`.github/workflows/fuzz.yml`) also runs this suite nightly and on manual dispatch.

## Deploy

`pnpm build` creates a static site in `apps/web/dist`. Deploy that folder to any static host and rewrite unknown paths to `/index.html` so `/projects` and `/editor` resolve. No COOP or COEP headers are needed.

See [docs/self-hosting.md](./docs/self-hosting.md) for host configs, all `VITE_TEXYS_*` variables, offline mode, and how to host the runtime archive and CTAN proxy.

## Roadmap

- **Milestone 2:** OAuth cloud sync adapters and a native `texys-daemon` behind `CompilerAdapter`.
- **Milestone 3:** real-time collaboration.

## License

MIT. See [LICENSE](./LICENSE).

TeXys builds on [`SiglumProject/siglum`](https://github.com/SiglumProject/siglum) and [`dhitshine/texam`](https://github.com/dhitshine/texam). The `XeLaTeX` starter template bundles a subset of `DejaVuSans.ttf`. See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for full attributions.
