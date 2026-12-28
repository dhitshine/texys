# TeXys

**TeXys** is a sexy, fast, open-source (MIT) browser LaTeX editor built with WebAssembly (TeX Live 2026), React, CodeMirror 6, and PDF.js. Write multi-file papers and theses with **`pdfLaTeX`** and **`XeLaTeX`** switching, local IndexedDB storage, Overleaf `.zip` import/export, and bidirectional SyncTeX—with no compile server queues or timeout paywalls.

## Why TeXys Is Fast

- **Multi-file `pdfLaTeX` `.fmt` caching:** Transitively hashes `preamble.tex`, `\input` chains, and local `.cls`/`.sty` files into reusable `.fmt` snapshots cached in worker **L1 RAM** (max 2 LRU entries) and worker-side **OPFS L2** with IndexedDB fallback (250 MB LRU cap). Stripped preamble lines are replaced with an equal count of `%\n` comment newlines so TeX error diagnostics and SyncTeX lines match the editor 1-to-1.
- **Warm VFS & `fontconfig` acceleration (`XeLaTeX`):** Skips `.fmt` dumping (avoiding `TU` OpenType dump aborts) and accelerates `XeLaTeX` via persistent worker VFS/`fontconfig`, warm `.aux`/`.bbl` reuse, and skipping `xdvipdfmx` on non-final passes.
- **Incremental file-delta sync:** Sends only added, changed, or deleted files across the worker boundary using SHA-256 hashes, so images and custom fonts are never re-cloned on every edit.
- **Smart multi-pass orchestration:** Runs `bibtex8` only when `.bib` files or `\citation` keys change, skips redundant TeX reruns (max 3 passes per compile), and caches unchanged builds by whole-project Merkle hash.
- **Zero-flash double-buffered PDF.js preview:** Renders pages offscreen and swaps atomically so the previous page stays visible while recompiling, with viewport-prioritized lazy page rendering.
- **No `SharedArrayBuffer` required:** Runs purely in a standard ES module Web Worker with zero COOP/COEP hosting lock-in.

## Features

- **Code-split landing page (`/`) & IDE (`/editor`):** Responsive landing page (`375px–1440px`) that never loads CodeMirror 6, `pdfjs-dist`, `@siglum/engine`, or `busytex.wasm`. `/editor` lazy-loads on navigation and prefetches on CTA hover/focus.
- **Multi-file project workspace:** Folder/file tree with create, rename, delete (with undo toast), drag-and-drop uploads, binary asset previews, and browser-local IndexedDB persistence across multiple projects.
- **Per-project engine & font support:** Switch between `pdfLaTeX` and `XeLaTeX`, pick the main `.tex` file, toggle auto-compile (`350 ms` debounce, coalesced latest-edit-wins, `20 s` cancel safeguard), and bundle `.ttf`/`.otf`/`.ttc`/`.pfb` fonts with actionable missing-font diagnostics.
- **Overleaf `.zip` compatibility:** Client-side import unwraps single root folders, strips `__MACOSX/` and unsafe `../` paths, preserves binary assets, and auto-detects the main `.tex` file and `XeLaTeX` (`fontspec`, `unicode-math`, `polyglossia`, `xeCJK`, `\setmainfont`). Export clean `.zip` archives or compiled PDFs anytime.
- **Diagnostics, Raw Log & Cache drawer:** Inline CodeMirror lint markers, clickable Problems list (with missing-font and Biber hints), `requestAnimationFrame`-batched raw TeX logs (5,000-line cap), and Engine Cache controls.
- **Bidirectional SyncTeX, isolated zoom & theming:** Jump editor → PDF (`Ctrl/Cmd+J` or **Jump to PDF**) and PDF → editor (double-click any page), zoom the LaTeX editor (`10–28px`) or `2×` supersampled PDF preview independently via `Ctrl/Cmd + scroll` or `Ctrl/Cmd +/-/0`, and switch between the default light **Warm Editorial Paper** theme and lifted warm charcoal dark mode. See [docs/design-system.md](./docs/design-system.md).

## Architecture

```mermaid
flowchart LR
  subgraph Web["apps/web (Vite + React 19 + Tailwind v4)"]
    Landing["/ LandingPage (isolated bundle)"]
    IDE["/editor Toolbar / FileTree / CodeMirror 6 / PDF.js"]
    Store["IndexedDB Store + fflate ZIP I/O"]
    Sched["CompileScheduler (350ms + coalesce)"]
    IDE <--> Store
    IDE <--> Sched
  end

  subgraph Core["packages/compiler-core"]
    Contract["CompilerAdapter & Types"]
    Graph["Preamble Dep Graph + SHA-256 Hasher"]
    Parsers["TeX Log & SyncTeX Parsers"]
  end

  subgraph Wasm["packages/engine-wasm"]
    Adapter["WasmCompilerAdapter (@siglum/engine)"]
    Worker["Texys BusyTeX Worker (TL 2026)"]
    Cache["L1 RAM (2 .fmt) & OPFS/IDB L2 (250 MB)"]
    Adapter <-- "FileDelta / Compile / Events" --> Worker
    Worker <--> Cache
  end

  Sched --> Contract
  Adapter --> Contract
  Adapter --> Graph
  Worker --> Parsers
```

| Workspace | Role |
| --- | --- |
| `apps/web` | Vite + React 19 frontend, landing page (`/`), 3-pane IDE (`/editor`), IndexedDB store, ZIP I/O, Playwright E2E suite |
| `packages/compiler-core` | Engine-agnostic `CompilerAdapter` contract, SHA-256 hashing, preamble dependency graph, TeX log & SyncTeX parsers |
| `packages/engine-wasm` | `@siglum/engine` runtime/bundle/CTAN integration, custom BusyTeX Web Worker, L1/L2 `.fmt` cache, smart pass planner |

*Note: `packages/compiler-core` and `packages/engine-wasm` are internal `pnpm` workspace packages in v1. For a deep dive into the worker protocol, `.fmt` caching, XeLaTeX acceleration, and frontend pipelines, see [docs/architecture.md](./docs/architecture.md).*

## Local Development

Prerequisites: Node.js 22+ and `pnpm`.

```bash
pnpm install
pnpm dev
```

Vite serves the landing page at `/` and the IDE at `/editor`. On first compile, TeX Live 2026 runtime assets and lazy package bundles are fetched from Siglum's Public Package API (`https://packages.siglum.org`) unless overridden via `VITE_TEXYS_*` variables.

## Testing & Verification

```bash
pnpm -r typecheck               # TypeScript check across all workspaces (including Playwright config & E2E spec)
pnpm -r test:run                # Vitest unit & component test suites
pnpm --filter @texys/web build  # Production static bundle in apps/web/dist
pnpm test:e2e                   # Playwright Chromium E2E + real WASM .fmt benchmark
```

`pnpm test:e2e` requires the Playwright Chromium browser and outbound access to the configured runtime endpoint (default `https://packages.siglum.org`) for real WASM compilation.

## Static Deployment

Build the static bundle:

```bash
pnpm build
```

Deploy `apps/web/dist` to any static host (Cloudflare Pages, Vercel, GitHub Pages, or Nginx) with SPA fallback rewriting unknown paths such as `/editor` to `/index.html`. No `SharedArrayBuffer` or COOP/COEP headers are needed.

See [docs/self-hosting.md](./docs/self-hosting.md) for SPA fallback configs, all `VITE_TEXYS_*` environment variables, static-only offline mode, and hosting your own TeX Live 2026 runtime archive and CTAN proxy.

## Roadmap

- **Milestone 2:** Optional OAuth cloud project sync, Service Worker PWA offline reload, and a native companion `texys-daemon` plugged cleanly behind `CompilerAdapter`.
- **Milestone 3:** Collaborative real-time editing.

## License & Attributions

Released under the [MIT License](./LICENSE).

Built with attribution to [`SiglumProject/siglum`](https://github.com/SiglumProject/siglum) (MIT), [`busytex/busytex`](https://github.com/busytex/busytex) (MIT), and the bundled `DejaVuSans.ttf` subset (Bitstream Vera / Arev / Public Domain). See [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md) for full details.
