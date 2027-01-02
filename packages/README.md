<div align="center">

<h1>Packages</h1>

<p>
  <strong>Internal TypeScript packages that implement the TeXys compiler contract, parsers, and WebAssembly backend.</strong>
</p>

<p>
  <img src="https://img.shields.io/badge/Core-%40texys%2Fcompiler--core-b8321a?style=flat-square" alt="Package @texys/compiler-core" />
  <img src="https://img.shields.io/badge/Engine-%40texys%2Fengine--wasm-171716?style=flat-square" alt="Package @texys/engine-wasm" />
  <img src="https://img.shields.io/badge/TypeScript-5-171716?style=flat-square&logo=typescript&logoColor=3178c6" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/TeX%20Live-2026%20WASM-2d2d2a?style=flat-square&logo=latex&logoColor=f5f4ef" alt="TeX Live 2026 WebAssembly" />
</p>

<p>
  <a href="#package-dependencies">Package dependencies</a> &middot;
  <a href="#compiler-core">compiler-core</a> &middot;
  <a href="#engine-wasm">engine-wasm</a> &middot;
  <a href="#commands">Commands</a> &middot;
  <a href="#related-documentation">Related documentation</a>
</p>

</div>

---

This directory holds the two shared `@texys/*` packages behind the LaTeX compilation pipeline. Keeping them separate from [`apps/web`](../apps/web) isolates the compiler contract, log and SyncTeX parsers, and WebAssembly worker from the frontend UI.

## Package dependencies

The workspace enforces an acyclic dependency graph across all three packages.

```mermaid
flowchart LR
	web["apps/web (@texys/web)"] --> engine["packages/engine-wasm (@texys/engine-wasm)"]
	web --> core["packages/compiler-core (@texys/compiler-core)"]
	engine --> core
```

`apps/web` calls the compiler only through the `CompilerAdapter` interface in `@texys/compiler-core`. Alternative backends, such as a local native `texys-daemon`, can implement `CompilerAdapter` without changing the editor or preview panes.

## `compiler-core`

[`packages/compiler-core`](./compiler-core) (`@texys/compiler-core`) is pure TypeScript with no browser DOM and no WebAssembly dependencies. It runs identically in Node, Vitest, the browser main thread, and Web Workers.

Run `ls -1 packages/compiler-core/src` from the repository root to list these six source files.

| Module | Purpose |
| --- | --- |
| `src/index.ts` | Re-exports the public types, hashing helpers, preamble graph, log parser, and SyncTeX functions. |
| `src/types.ts` | Defines `CompilerAdapter`, `CompileRequest`, `CompileResult`, `CompileStats`, `CompileCallbacks`, `FileDelta`, `Diagnostic`, `CacheStats`, and `TexEngine` (`'pdflatex' \| 'xelatex'`). |
| `src/hash.ts` | Computes Web Crypto SHA-256 hashes (`sha256Hex`), minimal file diffs (`computeFileDelta`), preamble cache keys (`computePreambleCacheKey`), and project Merkle hashes (`computeProjectMerkleHash`). |
| `src/preamble-graph.ts` | Extracts the transitive multi-file preamble graph from `\input`, `\include`, `\documentclass`, and `\usepackage`. Provides `padStrippedPreambleLines()` to preserve 1-to-1 line parity for error locations and SyncTeX. |
| `src/log-parser.ts` | Parses `--file-line-error` TeX logs into structured diagnostics, detects rerun triggers and BibTeX or Biber requirements, and flags missing fonts with hints. |
| `src/synctex.ts` | Parses uncompressed `--synctex=-1` records into an index for forward (`syncTexForward`) and inverse (`syncTexInverse`) editor-to-PDF navigation. |

## `engine-wasm`

[`packages/engine-wasm`](./engine-wasm) (`@texys/engine-wasm`) implements `CompilerAdapter` for the browser. It runs TeX Live 2026 via split TeXam WebAssembly binaries and lazy `@siglum/engine` bundles inside a standard ES module Web Worker. No `SharedArrayBuffer`, COOP headers, or COEP headers are required.

Run `ls -1 packages/engine-wasm/src` from the repository root to list these nine source files.

| Module | Purpose |
| --- | --- |
| `src/index.ts` | Exports `WasmCompilerAdapter`, runtime configuration helpers, pass planner, and `.fmt` cache utilities. |
| `src/wasm-adapter.ts` | Implements `WasmCompilerAdapter` on the main thread to manage the Web Worker, stream `FileDelta` updates, expose TeXam and manifest warmup URLs, and handle cancellation and worker recovery. |
| `src/texam-runtime.ts` | Loads and caches the four TeXam modules (`pdftex`, `xetex`, `xdvipdfmx`, and `bibtex8`) and base `.fmt` files. Configures POSIX `thisProgram`, in-place `ENV`, `_flush_streams()`, and Safari 18.2+ tail-call error mapping. |
| `src/texys-worker.ts` | Coordinates Web Worker compilation: fresh module per pass, base `.fmt` overlay, split-MEMFS `xetex` to `xdvipdfmx` handoff with SyncTeX preservation, Merkle PDF caching, lazy TeX Live 2026 bundles, and optional CTAN proxy fallback. |
| `src/worker-vfs.ts` | Manages Emscripten MEMFS helpers, relative `./` `ls-R` generation, `!!` kpathsea environment variables, `fontconfig` font mirroring, and `/tmp/fontconfig-cache` persistence. |
| `src/format-cache.ts` | Implements the two-tier `pdfLaTeX` `.fmt` cache: L1 in-worker RAM LRU (2 entries by default) and L2 OPFS with IndexedDB fallback (250 MB cap), plus a 64-entry negative cache for preambles that fail to dump. |
| `src/pass-planner.ts` | Plans up to three passes, disables `.fmt` caching for `XeLaTeX`, schedules BibTeX or rerun passes, and limits `xdvipdfmx` to the final pass. |
| `src/runtime-config.ts` | Fetches and validates TeXam `manifest.json` from `VITE_TEXYS_TEXAM_URL`, pins default Siglum bundles to `manifest.provenance.macroSnapshotId`, applies static overrides, and derives a deterministic `texam-` `runtimeKey`. |
| `src/blake3-disabled.ts` | Throws a guard error in Vite browser builds so Siglum falls back to its DJB2 hash instead of loading `blake3-wasm`. |

## Commands

Run these commands from the repository root.

| Command | What it runs |
| --- | --- |
| `pnpm typecheck` | Runs TypeScript checks across all workspaces. |
| `pnpm --filter @texys/compiler-core test:run` | Runs Vitest unit and property suites for `@texys/compiler-core`. |
| `pnpm --filter @texys/engine-wasm test:run` | Runs Vitest unit and property suites for `@texys/engine-wasm`. |
| `pnpm check` | Runs Biome lint, formatting, and import checks. |

## Related documentation

Read these documents for frontend integration and deployment details.

| Document | Topic |
| --- | --- |
| [Repository README](../README.md) | Project overview, prerequisites, and root commands |
| [Apps README](../apps/README.md) | Frontend routes, editor capabilities, and `apps/web` structure |
| [Architecture guide](../docs/architecture.md) | Worker protocol, `.fmt` caching, and pass planning details |
| [Self-hosting guide](../docs/self-hosting.md) | `VITE_TEXYS_*` environment variables and custom runtime hosting |
