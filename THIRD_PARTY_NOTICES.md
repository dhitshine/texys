# Third-Party Notices

**texys** is licensed under the MIT License (see [LICENSE](./LICENSE)). This project builds on and gratefully acknowledges the following open-source projects:

## Siglum (`SiglumProject/siglum` / `@siglum/engine`)

- **License:** MIT License
- **Repository:** https://github.com/SiglumProject/siglum
- **Usage:** `packages/engine-wasm` depends on `@siglum/engine` (MIT) for runtime metadata discovery (`resolveRuntime`), lazy TeX Live bundle management, CTAN package fetching, and range-request coalescing. The custom **TeXys** Web Worker builds on Siglum's VFS and `fontconfig` initialization patterns while adding multi-file `.fmt` preamble caching, incremental file-delta sync, worker-resident L1/OPFS L2 caches, and smart multi-pass orchestration.

## TeXam (`dhitshine/texam`)

- **License:** MIT License
- **Repository:** https://github.com/dhitshine/texam
- **Usage:** Provides the standalone split WebAssembly compilation of TeX Live 2026 (`pdftex`, `xetex`, `xdvipdfmx`, and `bibtex8`) and paired base formats (`pdflatex.fmt`, `xelatex.fmt`) executed inside the **TeXys** Web Worker. Linked upstream libraries include `zlib-ng` (Zlib license), `fontconfig` (MIT), and `expat` (MIT).

## DejaVu Fonts (`DejaVuSans.ttf` subset)

- **License:** Bitstream Vera Fonts License / Arev Fonts License / Public Domain (DejaVu changes)
- **Source:** `/usr/share/fonts/TTF/DejaVuSans.ttf` (subset generated with `fonttools`/`pyftsubset` for Basic Latin, Latin-1/Extended-A, Greek, Cyrillic, General Punctuation, Super/Subscripts, Currency, Letterlike, Arrows, Mathematical Operators, and standard ligatures, preserving embedded copyright/license name records)
- **Usage:** Bundled inside `apps/web/src/templates/assets/DejaVuSans.ttf` for the `XeLaTeX` custom-font starter template.
- **Notice:** Copyright (c) 2003 by Bitstream, Inc. All Rights Reserved. Bitstream Vera is a trademark of Bitstream, Inc. Glyphs imported from Arev fonts are Copyright (c) 2006 by Tavmjong Bah. All Rights Reserved. DejaVu changes are in the public domain. The Font Software may be redistributed and modified under the terms of the Bitstream Vera and Arev licenses; modified fonts must not use the reserved names "Bitstream", "Vera", "Tavmjong Bah", or "Arev".

## Other Open-Source Components

Additional npm dependencies (including React, Vite, Tailwind CSS, CodeMirror 6, PDF.js, `@phosphor-icons/react`, `idb`, and `fflate`) and TeX Live runtime assets are distributed under their respective upstream open-source licenses.
