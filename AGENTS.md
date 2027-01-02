# AGENTS.md

**TeXys** is an open-source (MIT), local-first browser LaTeX IDE powered by WebAssembly (TeX Live 2026 via TeXam). It compiles multi-file `pdfLaTeX` and `XeLaTeX` projects directly inside a browser Web Worker—using Vite + React 19, CodeMirror 6, PDF.js, IndexedDB, and `.zip` import/export—with no compile server or cloud timeout paywalls.

## Reference Pointers

Read the target document before modifying anything in its branch:

- **Architecture** ([`docs/architecture.md`](docs/architecture.md)) — worker protocol, `CompilerAdapter`, `.fmt` caching, pass planning, `CompileScheduler`, IndexedDB/ZIP persistence, WebDAV sync, and GitHub repository integration.
- **Design system** ([`docs/design-system.md`](docs/design-system.md)) — color tokens, light/dark themes, typography, landing sections, motion choreography, IDE pane chrome.
- **Self-hosting & runtime config** ([`docs/self-hosting.md`](docs/self-hosting.md)) — `VITE_TEXYS_*` env vars, runtime discovery/overrides, SPA fallbacks, offline/CTAN modes.

## Architectural Invariants

- **Package DAG & adapter seam:** Keep `packages/compiler-core` pure TypeScript (no DOM, no WASM). Route all compiler calls from `apps/web` through `CompilerAdapter` so alternative backends swap in cleanly.
- **Landing bundle isolation:** Keep `/` (`App.tsx`, `LandingPage.tsx`) isolated to lightweight UI. Lazy-load `/projects` and `/editor`, dynamically import `zip-io` and `project-db` on user action, and keep all `webdav-*`, `sync-*`, and `github-*` modules out of `/` (enforced by static import guards in `apps/web/tests/landing-page.test.tsx`).
- **Standard Web Worker compatibility:** Execute TeX compilation inside a plain ES module Web Worker so static hosts can deploy `apps/web/dist` without COOP/COEP headers or `SharedArrayBuffer`.
- **Brand vs. identifier casing:** Display **`TeXys`** in all user-facing copy and docs; keep npm scopes (`@texys/*`), storage keys (`texys-*`), and env prefixes (`VITE_TEXYS_*`) lowercase.

## Engine & Caching Gotchas

- **Preamble line parity (`pdfLaTeX`):** When stripping a cached preamble, pad with an exact count of `%\n` comment lines via `padStrippedPreambleLines()` so `--file-line-error` diagnostics and SyncTeX stay aligned 1-to-1 with editor lines.
- **`XeLaTeX` acceleration & split-MEMFS handoff:** Keep `shouldUseFormatCache()` false for `XeLaTeX` (`xelatex -ini` aborts dumping `TU` OpenType fonts). Accelerate `XeLaTeX` via worker-level `bundleCache`, `finalizeCache`, warm `.aux`/`.bbl`, `/tmp/fontconfig-cache` persistence (keyed by mounted font paths + content hashes), and final-pass-only `xdvipdfmx`. Always overlay TeXam's base `.fmt` bytes over Siglum bundle `.fmt` paths, and capture `${docBase}.synctex` from `xetex.FS` alongside `${docBase}.xdv` before destroying the `xetex` module to run `xdvipdfmx`.
- **TeXam ABI & browser floor:** Invoke `pdftex`, `xetex`, `xdvipdfmx`, and `bibtex8` using POSIX `thisProgram: '/bin/<prog>'`, a dummy `/bin/<prog>` stub for kpathsea `lstat(argv[0])`, in-place `mod.ENV` mutation inside `preRun`, flags/filenames only in `callMain(args)`, and `mod._flush_streams()` in `finally`. `xetex.wasm` statically links Minimal ICU (no `ICU_DATA` or `/texlive/icu`), and all modules require WebAssembly tail-call support (Safari 18.2+).
- **Cache keys & TeX sandboxing:** Key `.fmt` entries with `runtimeKey` (`texam-<release>-<snapshotIdOrHash>`) so changing TeXam or `VITE_TEXYS_*` URLs invalidates stale formats automatically. Keep TeX flags sandboxed (`--no-shell-escape`, `--interaction=nonstopmode`, `--file-line-error`, `--halt-on-error`, `--synctex=-1`).
- **Write-before-compile & sync ordering:** Await pending `ProjectStore` writes before invoking `CompileScheduler` or any mutating GitHub operation (`Link`, `Pull`, `Push`, `Create Branch`, `Switch Branch`) so `FileDelta` hashes and Git commits always match persisted file contents.
- **WebDAV ↔ GitHub mutual exclusivity & Ignore-and-Preserve:** Keep `WebDAV Sync` and per-project GitHub `Repository Binding` mutually exclusive per project (`webdav-sync.ts` skips bound project IDs across all four sync loops so prior WebDAV backups are never tombstoned). On GitHub `Push`, never emit `sha: null` for dotfiles/CI, submodules, symlinks, LFS pointers, files `> 10 MB`, `preservedRemotePaths`, or entries outside `Base Path`, and always block `Push` while `*.conflict-*` files exist.

## UI, Preview & Zoom Gotchas

- **Semantic tokens & iconography:** Style components strictly through semantic CSS variables defined in `apps/web/src/styles/tokens.css` (dark-first Carbon & Vermilion on `[data-theme='dark']`, Cotton White light mode on `:root`). Render UI icons with `lucide-react` (plus the local `GitHubIcon` brand mark) and give every icon-only button an explicit `aria-label` (unit tests reject raw hex literals in landing/app code and emojis in rendered UI).
- **Crisp double-buffered PDF preview:** Keep `PdfPreviewPane` sizing canvases via `computePageCanvasLayout()` (`1.5×` physical supersampling when `dpr < 1.5` and native `1:1` on `>= 1.5×` HiDPI across `0.5×–3×` DPR, including Firefox `60/67` zoom ratios without coarse-fraction distortion, using a strictly uniform `transform` matrix and capped at `16M` pixels — avoiding both `1×` fractional-offset blur and `2×+` Computer Modern `e`/`a`/`t` hairline loss), passing `enableHWA: true` to `getDocument()`, swapping atomically onto an `{ alpha: false }` canvas to eliminate white flashes, and framing pages with `ring-1` (a `border-box` `border` shrinks the inner canvas by 2px and blurs serifs). Always pass a copied `new Uint8Array(pdfBytes)` into `pdfjs-dist` because its worker transfers and detaches the backing `ArrayBuffer`.
- **Isolated pane zoom:** Keep `Ctrl/Cmd + scroll` and `Ctrl/Cmd +/-/0` scoped to `EditorPane` (`--editor-font-size`, `10–28px`, persisted in `localStorage`) and `PdfPreviewPane` (non-passive `wheel` + cursor-anchored `useLayoutEffect`) without zooming `window.visualViewport` or stealing focus between panes.
- **CodeMirror lint markers:** Preserve the `content: none` CSS overrides on `.cm-lint-marker-*` in `EditorPane.tsx` so token-colored dots replace `@codemirror/lint`'s hardcoded SVG icons.
- **Repository links:** Route all GitHub and self-hosting URLs through `resolveTeXysLinks()` in `apps/web/src/config/links.ts` so forks and private deployments can override or disable them via `VITE_TEXYS_REPO_URL`.

## Commit & Pull Request Conventions

- **Conventional Commits titles:** Title every commit and pull request in Conventional Commits form: `<type>(<scope>): <summary>`. Use types such as `feat`, `fix`, `docs`, `refactor`, `test`, and `chore`. Keep the summary in the imperative mood and lowercase. Example: `fix(engine-wasm): invalidate .fmt cache on runtime URL change`.
- **Tools are not authors:** Do not add `Co-authored-by` or any similar trailer that names an AI tool in commit messages. Do not add tool attribution lines to pull request bodies. The human author is the only author.

## Completion Criteria

Every applicable check must pass fresh after the final edit before reporting work complete:

1. `pnpm check` — zero Biome lint, format, and import-order errors across all workspaces (`pnpm check:fix` auto-fixes safe issues).
2. `pnpm typecheck` — zero TypeScript errors across all workspaces (including Playwright config, E2E spec, and `apps/web/fuzz/` Bombadil spec).
3. `pnpm test:run` — all Vitest suites green across `compiler-core`, `engine-wasm`, and `web` (including `fast-check` property-based suites, all 34 Light/Dark WCAG AA `>= 4.5:1` token contrast pairs, and `/` bundle isolation).
4. `pnpm build` — clean static production build for any frontend, routing, token, or bundling change.
5. `pnpm test:e2e` — required for compiler, worker, `.fmt` cache, PDF preview, zoom, routing, or responsive layout changes. Needs Playwright Chromium and outbound network access to `https://packages.siglum.org` (or a configured `VITE_TEXYS_RUNTIME_URL`).
6. `pnpm test:fuzz` — autonomous `@antithesishq/bombadil` browser UI fuzzing against `vite preview` (`apps/web/fuzz/texys.spec.ts`, auto-detects system Chrome or Playwright Chromium; also runs nightly via `.github/workflows/fuzz.yml`). Recommended for UI interaction, routing, editor, or compile-state changes.
