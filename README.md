<div align="center">

<h1>TeXys</h1>

<p>
  <strong>A local-first LaTeX IDE in your browser with TeX Live 2026 and WebAssembly.</strong>
</p>

<p>
  <a href="https://github.com/dhitshine/texys/actions/workflows/ci.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/dhitshine/texys/ci.yml?branch=main&style=flat-square&label=CI" alt="CI workflow status" />
  </a>
  <a href="https://github.com/dhitshine/texys/actions/workflows/fuzz.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/dhitshine/texys/fuzz.yml?branch=main&style=flat-square&label=UI%20Fuzzing" alt="UI Fuzzing workflow status" />
  </a>
  <a href="./LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-b8321a?style=flat-square" alt="MIT license" />
  </a>
  <img src="https://img.shields.io/badge/TeX%20Live-2026-171716?style=flat-square&logo=latex&logoColor=f5f4ef" alt="TeX Live 2026" />
  <img src="https://img.shields.io/badge/Engines-pdfLaTeX%20%7C%20XeLaTeX-2d2d2a?style=flat-square" alt="pdfLaTeX and XeLaTeX engines" />
</p>

<p>
  <img src="https://img.shields.io/badge/WebAssembly-Tail%20Calls-171716?style=flat-square&logo=webassembly&logoColor=654ff0" alt="WebAssembly tail calls" />
  <img src="https://img.shields.io/badge/TypeScript-5-171716?style=flat-square&logo=typescript&logoColor=3178c6" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/React-19-171716?style=flat-square&logo=react&logoColor=61dafb" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-6-171716?style=flat-square&logo=vite&logoColor=646cff" alt="Vite 6" />
  <img src="https://img.shields.io/badge/Tailwind%20CSS-v4-171716?style=flat-square&logo=tailwindcss&logoColor=06b6d4" alt="Tailwind CSS v4" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D22-171716?style=flat-square&logo=nodedotjs&logoColor=4ade80" alt="Node.js 22 or newer" />
</p>

<p>
  <a href="#what-it-does">What it does</a> &middot;
  <a href="#architecture">Architecture</a> &middot;
  <a href="#run-locally">Run locally</a> &middot;
  <a href="#checks">Checks</a> &middot;
  <a href="#deploy-and-self-host">Deploy</a> &middot;
  <a href="#documentation">Documentation</a>
</p>

</div>

---

TeXys compiles multi-file `pdfLaTeX` and `XeLaTeX` projects in your browser. It runs TeX Live 2026 inside a WebAssembly Web Worker, with no compile server, no build queue, and no timeout paywall. Your projects stay in your browser's IndexedDB.

> [!NOTE]
> TeXys runs in a plain ES module Web Worker. You need no `SharedArrayBuffer`, no COOP headers, and no COEP headers to host it.

## What it does

### Compilation and caching

TeXys compiles documents inside an isolated Web Worker and caches intermediate state across builds.

- **Compiles in the browser.** Both `pdfLaTeX` and `XeLaTeX` run inside a standard ES module Web Worker. TeXys downloads TeX Live 2026 macro and font bundles on demand.
- **Reuses preamble and auxiliary state.** For `pdfLaTeX`, the worker caches `.fmt` preamble snapshots in worker RAM and OPFS. For `XeLaTeX`, the worker reuses the in-memory filesystem, `.aux` and `.bbl` files, and the `fontconfig` cache.
- **Reloads offline.** A Service Worker caches the app shell, runtime scripts, and manifests. A visited project reloads and compiles after the network drops.

### Editor, preview, and SyncTeX

The editor pairs CodeMirror 6 with an offscreen PDF.js renderer and two-way SyncTeX.

- **Completes LaTeX as you type.** CodeMirror 6 suggests commands, `\begin` and `\end` blocks, `\label` targets, `.bib` citations, packages, and local file paths.
- **Pinpoints compile errors.** CodeMirror 6 marks failing lines inline. The **Problems** list jumps to the failing line and explains missing fonts.
- **Renders PDF pages without flicker.** The preview draws each page onto an offscreen canvas and swaps it atomically. Links stay clickable, and pane zoom works with `Ctrl` or `Cmd` plus scroll, `+`, `-`, or `0`.
- **Jumps both ways with SyncTeX.** Press `Ctrl+J` on Windows and Linux, or `Cmd+J` on macOS, to jump from source to PDF. Double-click a PDF page to jump back to the source line.

### Projects, archives, and sync

TeXys stores projects locally in IndexedDB and supports optional sync to GitHub or WebDAV with no backend server.

- **Manages multi-file workspaces.** Organize files in the file tree, choose a main `.tex` file, and upload images or `.ttf` and `.otf` fonts with drag and drop.
- **Imports and exports `.zip` archives.** Import unwraps a single root folder, drops `__MACOSX/`, and rejects unsafe paths. TeXys detects the main `.tex` file and engine from `% !TEX` comments or packages such as `fontspec`, `unicode-math`, `polyglossia`, `xeCJK`, and `\setmainfont`.
- **Syncs with GitHub repositories.** Import public or private repositories from the root or a **Base Path** subfolder. Link local projects, create or switch branches for pull requests, and run **Pull** and **Push** with a GitHub personal access token.
- **Mirrors unbound projects over WebDAV.** Connect a Nextcloud or WebDAV folder to mirror projects that are not bound to GitHub. Sync is off by default, and `/projects` shows sync status and conflict copies.

## Architecture

TeXys is a `pnpm` workspace with three packages in an acyclic dependency graph.

```mermaid
flowchart LR
	web["apps/web (@texys/web)"] --> engine["packages/engine-wasm (@texys/engine-wasm)"]
	web --> core["packages/compiler-core (@texys/compiler-core)"]
	engine --> core
```

All compiler calls from `apps/web` pass through the `CompilerAdapter` interface in `packages/compiler-core`.

| Workspace | Package | Role |
| --- | --- | --- |
| [`apps/web`](./apps/README.md) | `@texys/web` | Serves `/`, `/projects`, `/editor`, and `/docs` with Vite 6, React 19, and Tailwind CSS v4. Owns IndexedDB storage, `.zip` import and export, and optional WebDAV and GitHub sync. |
| [`packages/compiler-core`](./packages/README.md) | `@texys/compiler-core` | Provides the pure TypeScript `CompilerAdapter` contract, SHA-256 hashing, preamble dependency graph, TeX log parser, and SyncTeX parser. |
| [`packages/engine-wasm`](./packages/README.md) | `@texys/engine-wasm` | Integrates `@siglum/engine` bundles, the TeXam Web Worker, the two-tier `.fmt` cache, and the multi-pass planner. |

The landing page at `/` stays isolated from the IDE runtime. It loads none of the CodeMirror, PDF.js, WebAssembly, WebDAV, or GitHub bundles.

## Run locally

Install Node.js 22 or newer and `pnpm` before you run the app. Open the app in a browser that supports WebAssembly tail calls: Chrome 112+, Firefox 121+, Edge 112+, or Safari 18.2+.

Clone the repository, install dependencies, and start the development server.

```bash
git clone https://github.com/dhitshine/texys.git
cd texys
pnpm install
pnpm dev
```

The `predev` and `prebuild` scripts download the pinned TeXam release assets into `apps/web/public/texam/` and verify each SHA-256 checksum. Git ignores that directory. TeX Live 2026 macro and font bundles download on demand from `https://packages.siglum.org` at TeXam's pinned `macroSnapshotId`. Set `VITE_TEXYS_*` environment variables to use custom endpoints.

Vite serves four routes during development.

| Route | Page |
| --- | --- |
| `/` | Landing page with `.zip` import |
| `/projects` | Project list, sync status, and conflict copies |
| `/editor` | Three-pane LaTeX IDE with file tree, CodeMirror 6, and PDF.js preview |
| `/docs` | Guides for GitHub sync, WebDAV sync, and project workflows |

## Checks

Run these commands from the repository root.

| Command | What it runs |
| --- | --- |
| `pnpm check` | Biome lint, formatting, and import checks. Run `pnpm check:fix` to apply safe fixes. |
| `pnpm typecheck` | TypeScript checks across all workspaces, the Playwright config, and the Bombadil fuzz spec. |
| `pnpm test:run` | Vitest unit, component, WCAG contrast, bundle isolation, and `fast-check` property suites. |
| `pnpm build` | Static production build written to `apps/web/dist`. |
| `pnpm test:e2e` | Playwright Chromium end-to-end tests and WebAssembly compile benchmarks. |
| `pnpm test:fuzz` | Bombadil Chromium UI property fuzzing. |

<details>
<summary><strong>Notes on property tests, Playwright E2E, and Bombadil fuzzing</strong></summary>

Use these notes when you run the extended test suites.

- **Property tests (`pnpm test:run`).** Vitest runs `fast-check` suites across all three workspaces. They cover hashing, preamble line parity, log parsing, and SyncTeX parsing in `compiler-core`. They also cover pass planning, `.fmt` caching, and VFS paths in `engine-wasm`, plus sync convergence, GitHub Ignore-and-Preserve, and `.zip` round-trips in `web`.
- **Playwright E2E (`pnpm test:e2e`).** Install Playwright Chromium once with `pnpm --filter @texys/web exec playwright install chromium`. The suite needs outbound network access to the runtime endpoint. That endpoint defaults to `https://packages.siglum.org`.
- **Bombadil UI fuzzing (`pnpm test:fuzz`).** The runner serves `apps/web/dist` with `vite preview` and runs `@antithesishq/bombadil` against the [Bombadil fuzz spec](./apps/web/fuzz/texys.spec.ts). It detects system Chrome or Playwright Chromium, or you can set `CHROME=/path/to/chrome`. Pass extra flags after `--`, such as `pnpm test:fuzz -- --fuzz --time-limit=60s --route=/editor`. Inspect saved traces under `apps/web/fuzz-results/` with `pnpm --filter @texys/web exec bombadil trace <trace.bin>`. The [nightly fuzz workflow](./.github/workflows/fuzz.yml) runs the fuzz suite on a schedule and on manual dispatch.

</details>

## Deploy and self-host

Build the static site into `apps/web/dist`.

```bash
pnpm build
```

Upload `apps/web/dist` to any static host. Rewrite unknown paths to `/index.html` so `/projects`, `/editor`, and `/docs` resolve. You need no COOP or COEP headers.

Read the [self-hosting guide](./docs/self-hosting.md) for host configs, `VITE_TEXYS_*` variables, offline mode, and hosting your own runtime archive or CTAN proxy.

## Documentation

Read these guides for deeper technical details.

| Guide | Topic |
| --- | --- |
| [Architecture guide](./docs/architecture.md) | Worker protocol, `CompilerAdapter`, `.fmt` caching, pass planning, IndexedDB, `.zip` import and export, WebDAV sync, and GitHub sync |
| [Design system](./docs/design-system.md) | Color tokens, light and dark themes, typography, motion, and IDE layout |
| [Self-hosting guide](./docs/self-hosting.md) | `VITE_TEXYS_*` environment variables, runtime discovery, SPA rewrites, offline mode, and CTAN proxies |

## License and acknowledgments

TeXys uses the [MIT license](./LICENSE).

TeXys builds on [SiglumProject/siglum](https://github.com/SiglumProject/siglum) and [dhitshine/texam](https://github.com/dhitshine/texam). The `XeLaTeX` starter template bundles a subset of `DejaVuSans.ttf`. Read the [third-party notices](./THIRD_PARTY_NOTICES.md) for full attributions.
