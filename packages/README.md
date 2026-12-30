# Packages

This directory contains the shared internal TypeScript packages (`@texys/*`) that power **TeXys**'s LaTeX compilation pipeline. Separating these packages from [`apps/web`](../apps/web) keeps the compiler contract, parsing logic, and WebAssembly runtime cleanly isolated from the frontend UI.

## How the Packages Fit Together

The workspace follows a strict, acyclic dependency graph:

```text
apps/web  ──▶  packages/engine-wasm  ──▶  packages/compiler-core
apps/web  ─────────────────────────────▶  packages/compiler-core
```

`apps/web` interacts with compilation strictly through the `CompilerAdapter` interface defined in `@texys/compiler-core`. This adapter seam keeps the UI engine-agnostic so alternative backends (such as a future local native `texys-daemon`) can plug in without changing the editor or preview panes.

## What's Inside

### [`compiler-core/`](./compiler-core) (`@texys/compiler-core`)

**What it is:** The pure, engine-agnostic TypeScript core of **TeXys**. It has zero browser DOM and zero WebAssembly runtime dependencies, so it runs identically in Node/Vitest, the browser main thread, and Web Workers.

| Module | Purpose |
| --- | --- |
| `src/types.ts` | Defines `CompilerAdapter`, `CompileRequest`, `CompileResult`, `CompileStats`, `CompileCallbacks`, `FileDelta`, `Diagnostic`, `CacheStats`, and `TexEngine` (`'pdflatex' \| 'xelatex'`). |
| `src/hash.ts` | Web Crypto SHA-256 hashing (`sha256Hex`), minimal `FileDelta` diffing (`computeFileDelta`), preamble cache keys (`computePreambleCacheKey`), and whole-project Merkle hashes (`computeProjectMerkleHash`). |
| `src/preamble-graph.ts` | Extracts the transitive multi-file preamble dependency graph (`\input`, `\include`, `\documentclass`, `\usepackage`) and provides `padStrippedPreambleLines()` so stripped preambles keep exact 1-to-1 line parity for error locations and SyncTeX. |
| `src/log-parser.ts` | Parses `--file-line-error` TeX logs into structured diagnostics, detects rerun triggers and BibTeX/Biber needs, and identifies missing fonts with actionable hints. |
| `src/synctex.ts` | Parses uncompressed `--synctex=-1` records into an index for forward (`syncTexForward`) and inverse (`syncTexInverse`) editor-to-PDF navigation. |

### [`engine-wasm/`](./engine-wasm) (`@texys/engine-wasm`)

**What it is:** The browser WebAssembly compilation backend for **TeXys**. It implements `CompilerAdapter` using TeX Live 2026 (**TeXam** split WASM engines + `@siglum/engine` lazy bundles) inside a standard ES module Web Worker—requiring no `SharedArrayBuffer` and no COOP/COEP response headers.

| Module | Purpose |
| --- | --- |
| `src/wasm-adapter.ts` | `WasmCompilerAdapter` main-thread bridge that manages the dedicated Web Worker, streams incremental `FileDelta` updates, returns all TeXam + manifest warmup URLs, and handles compile cancellation/worker recovery. |
| `src/texam-runtime.ts` | Lazy 4-program TeXam loader/cache (`pdftex`, `xetex`, `xdvipdfmx`, `bibtex8`), paired `.fmt` loader, POSIX `thisProgram`/in-place `ENV` wiring, `_flush_streams()`, and Safari 18.2+ tail-call error mapping. |
| `src/texys-worker.ts` | Web Worker entry point coordinating fresh-module-per-pass TeXam execution, base `.fmt` overlay, split-MEMFS `xetex -> xdvipdfmx` handoff (preserving SyncTeX), whole-project Merkle PDF caching, lazy TeX Live 2026 bundle fetching, and optional CTAN proxy fallback. |
| `src/worker-vfs.ts` | Emscripten MEMFS virtual filesystem helpers, relative `./` `ls-R` generation, `!!` kpathsea environment, `fontconfig` font mirroring, and `/tmp/fontconfig-cache` persistence/fingerprinting. |
| `src/format-cache.ts` | Two-tier `.fmt` preamble snapshot cache for `pdfLaTeX` (L1 in-worker RAM LRU + L2 OPFS with IndexedDB fallback, 250 MB cap) plus a negative cache for un-dumpable preambles. |
| `src/pass-planner.ts` | Smart multi-pass planner (up to 3 passes) deciding `.fmt` eligibility (disabled for `XeLaTeX`), whether BibTeX or extra TeX passes are needed, and final-pass-only `xdvipdfmx` execution. |
| `src/runtime-config.ts` | Fetches and validates TeXam `manifest.json` (`VITE_TEXYS_TEXAM_URL`), pins Siglum's default `bundlesUrl` to `manifest.provenance.macroSnapshotId`, handles static overrides, and derives a deterministic `texam-` prefixed `runtimeKey`. |

## Development & Verification

Run from the repository root:

```bash
pnpm typecheck                                 # TypeScript check across all workspaces
pnpm --filter @texys/compiler-core test:run    # Run compiler-core unit tests
pnpm --filter @texys/engine-wasm test:run      # Run engine-wasm unit tests
pnpm check                                     # Biome lint, format, and import checks
```

## Related Documentation

- Repository overview: [`README.md`](../README.md)
- Frontend website: [`apps/README.md`](../apps/README.md)
- System architecture: [`docs/architecture.md`](../docs/architecture.md)
- Runtime configuration & self-hosting: [`docs/self-hosting.md`](../docs/self-hosting.md)
