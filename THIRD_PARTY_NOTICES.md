# Third-Party Notices

**texys** is licensed under the MIT License (see [LICENSE](./LICENSE)). This project builds on and gratefully acknowledges the following open-source projects:

## Siglum (`SiglumProject/siglum` / `@siglum/engine`)

- **License:** MIT License
- **Repository:** https://github.com/SiglumProject/siglum
- **Usage:** `packages/engine-wasm` depends on `@siglum/engine` (MIT) for runtime discovery (`resolveRuntime`), lazy TeX Live bundle management, CTAN package fetching, and range-request coalescing. The custom **texys** Web Worker builds on Siglum's BusyTeX VFS and `fontconfig` initialization patterns while adding multi-file `.fmt` preamble caching, incremental file-delta sync, worker-resident L1/OPFS L2 caches, and smart multi-pass orchestration.

## BusyTeX (`busytex/busytex`)

- **License:** MIT License
- **Repository:** https://github.com/busytex/busytex
- **Usage:** Provides the WebAssembly compilation of TeX Live (`pdfLaTeX`, `XeLaTeX`, `bibtex8`, and `xdvipdfmx`) executed inside the **texys** Web Worker.

## Other Open-Source Components

Additional npm dependencies (including React, Vite, Tailwind CSS, CodeMirror 6, PDF.js, `@phosphor-icons/react`, `idb`, and `fflate`) and TeX Live runtime assets are distributed under their respective upstream open-source licenses.
