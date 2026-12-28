# Landing Page Overrides

> **PROJECT:** TeXys  
> **Updated:** 2026-12-28  
> **Page Type:** Marketing & Editorial Product Showcase (`/`)  
> **Implementation:** [`apps/web/src/pages/LandingPage.tsx`](../../../apps/web/src/pages/LandingPage.tsx)

> Rules in this file extend or override [`docs/design-system/MASTER.md`](../MASTER.md) specifically for the `/` landing route.

---

## Layout & Section Structure

- **Max Width:** `1280px` centered container (`max-w-[1280px]`) with generous editorial breathing room.
- **Sticky Navigation:** Static on page arrival (never animates/flashes on load), translucent `bg-background/85 backdrop-blur-md`, brand wordmark `TeXys`, section links (`Speed`, `Compare`, `Studio`, `Self-Host`), theme toggle, and `Open Editor` CTA.
- **Section Order:**
  1. **Centered Editorial Hero:** `Instrument Serif` display `h1` (*"TeXys — sexy, blindingly fast LaTeX in your browser."*), clear plain-language slogan subtitle, dual CTAs (`Start Writing` + `Import Overleaf .zip`), concise trust line, and the **Interactive Live Typesetting Stage** + **3-tile Warm Amber Metric Strip** (`0.6 s`, `2× crisp`, `0 timeouts`).
  2. **Asymmetric Speed Architecture (`#speed`):** 5/7 split pairing scroll-triggered `scaleX` benchmark bars (`13.9 s` cold vs `0.6 s` warm `.fmt` vs `< 50 ms` reopen) alongside 3 hairline-ruled architecture pillars (avoid generic equal-height 3-card grids and decorative numbered `01/02/03` markers).
  3. **Editorial Comparison Ledger (`#compare`):** Honest side-by-side table (`TeXys` vs `Overleaf Free` vs `Local TeX Live`) with subtle teal tint on the `TeXys` column and horizontal scroll container on mobile so viewport overflow stays zero.
  4. **Studio Highlights (`#studio`):** 3 hairline-topped capability summaries (Dual Engines, Crisp Zoom & Bidirectional SyncTeX, Overleaf `.zip` & Local-First Storage).
  5. **Self-Host & MIT Footer (`#self-host`):** Static-hosting callout with env-normalized repo/guide links (`resolveLandingLinks`) and MIT attributions.

---

## Interactive Centerpiece & Motion Choreography

- **Interactive Live Typesetting Stage (`LiveTypesettingStage`):**
  - 3 interactive tabs (`pdfLaTeX .fmt`, `XeLaTeX Fonts`, `SyncTeX Jump`) switching mock file tree, syntax-highlighted code, telemetry pill (`180 ms | cached .fmt`), and crisp white printed paper preview.
  - Gentle `4.8 s` auto-cycle that pauses immediately on pointer hover, keyboard focus, or tab click, and stays disabled under `prefers-reduced-motion: reduce`.
  - GPU `scaleX` compile sweep beam along the stage header bar on scenario switch.
- **Hero Load Choreography (shrinking non-uniform gaps, `--ease-out-expo`):**
  - `0 ms` (`620 ms`): Hero `h1` (`texys-anim-lead`, `translateY(18px) -> 0`)
  - `90 ms` (`520 ms`): Slogan subtitle (`texys-anim-sub`, `translateY(12px) -> 0`)
  - `160 ms` (`480 ms`): CTAs, trust row & metric strip (`texys-anim-cta`, `translateY(8px) -> 0`)
  - `210 ms` (`680 ms`): Interactive Stage (`texys-anim-stage`, `translateY(22px) scale(0.97) -> 1`)
- **Scroll Reveal:** Single `IntersectionObserver` reveal on the benchmark comparison bars (`texys-bar-track-fill`, `scaleX` only). Avoid scattered fade-up entrances on every section.

---

## Performance & Bundle Isolation

- **Zero heavy IDE imports on `/`:** `LandingPage.tsx` and `App.tsx` must never statically import `EditorPage`, `EditorPane`, `PdfPreviewPane`, `@codemirror/*`, `pdfjs-dist`, `@texys/engine-wasm`, `@siglum/engine`, `zip-io`, or `project-db`.
- **Prefetch on intent:** Preload the lazy `EditorPage` chunk on pointer hover / keyboard focus of primary editor CTAs (`Open Editor`, `Start Writing`, `Launch Editor`).
- **Dynamic ZIP import:** Load `zip-io` and `project-db` dynamically only when a user selects a `.zip` file from the hero.
