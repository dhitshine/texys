# TeXys Design System — Warm Editorial Paper

Single source of truth for **TeXys** visual design, color tokens, typography, motion choreography, component patterns, and accessibility guardrails across the marketing landing page (`/`), project dashboard (`/projects`), and 3-pane LaTeX IDE (`/editor`).

**Code & documentation links:**
- System architecture: [`docs/architecture.md`](./architecture.md)
- Design tokens & keyframes: [`apps/web/src/styles/tokens.css`](../apps/web/src/styles/tokens.css)
- Tailwind v4 `@theme inline` bridge: [`apps/web/src/index.css`](../apps/web/src/index.css)
- Font loading: [`apps/web/index.html`](../apps/web/index.html)
- Automated WCAG AA & static guard tests: [`apps/web/tests/toolbar.test.tsx`](../apps/web/tests/toolbar.test.tsx), [`apps/web/tests/landing-page.test.tsx`](../apps/web/tests/landing-page.test.tsx)

---

## 1. Aesthetic Direction & Principles

**Identity:** *Warm Editorial Paper* — a calm, craft-oriented academic writing and typesetting studio that pairs print-inspired editorial typography with fast, crisp IDE ergonomics.

- **Light-first default (`:root`):** Opens in warm alabaster ivory (`#FAF8F3`) with pure white paper cards (`#FFFFFF`), deep espresso ink (`#1C1917`), forest teal primary actions (`#0F766E`), and warm amber editorial highlights (`#D97706` / `#9A4307`).
- **Lifted warm charcoal dark mode (`[data-theme='dark']`):** Uses comfortable, clearly separated charcoal layers (`#1E2022` → `#272A2D` → `#313539`) with warm alabaster ink (`#F5F2EB`) and luminous teal (`#14B8A6`) / warm gold (`#F59E0B`) accents — **never** pitch-black (`#000000` / `#09090D`) and **never** muddy neon-purple haze.
- **Theme persistence (`App.tsx`):** Stored in `localStorage` under `texys-theme` (with `texys-theme-v = '2'` schema version ensuring legacy dark defaults migrate cleanly to light-first).
- **Deliberate restraint:** One memorable interactive centerpiece on `/` (the Live Typesetting Stage); hairline structural rules instead of repetitive SaaS card boxes; no decorative numbered `01/02/03` badges on non-sequential content; no ALL-CAPS eyebrow clutter; no emojis anywhere in the UI.

---

## 2. Semantic Color Tokens

All UI components must reference semantic Tailwind/CSS tokens (`bg-background`, `text-foreground`, `bg-accent`, etc.) rather than raw hex literals. Static tests enforce zero raw hex values inside `App.tsx` and `LandingPage.tsx`.

### 2.1 Light Mode (`:root` — Default)

| Role | Hex / Value | CSS Variable | Intended Usage |
|------|-------------|--------------|----------------|
| Background | `#FAF8F3` | `--color-background` | Page canvas, main editor canvas |
| Card | `#FFFFFF` | `--color-card` | Elevated panels, file tree, tabs, menus, dialogs |
| Primary Surface | `#F3EFE6` | `--color-primary` | Active editor line, subtle pills, table headers, hover fills |
| Secondary Surface | `#E6DFD1` | `--color-secondary` | Text selection, pressed/hover chips |
| Muted Surface | `#EDE8DC` | `--color-muted` | Loading skeletons, fold placeholders |
| Foreground | `#1C1917` | `--color-foreground` | Primary headings, body copy, code ink (`16.6:1` on bg) |
| Muted Foreground | `#57534E` | `--color-muted-foreground` | Secondary copy, timestamps, gutters (`7.1:1` on bg) |
| Border | `#D6CFC2` | `--color-border` | Inputs, stage outline, emphasized dividers |
| Border Subtle | `rgba(28, 25, 23, 0.11)` | `--color-border-subtle` | Hairline separators between panes & rows |
| Accent / CTA | `#0F766E` | `--color-accent` | Primary buttons, Compile CTA, active tab fills |
| On Accent | `#FFFFFF` | `--color-on-accent` | Foreground on accent fills (`5.47:1`) |
| Accent Foreground | `#0D665F` | `--color-accent-foreground` | Teal text/icons on card & primary surfaces (`5.4:1+`) |
| Success | `#0F766E` | `--color-success` | Live compile dot, positive comparison icons |
| Destructive | `#C81E1E` | `--color-destructive` | Cancel compile & delete confirm CTAs |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Foreground on destructive fills (`5.8:1`) |
| Destructive Foreground | `#B91C1C` | `--color-destructive-foreground` | Error diagnostics & destructive menu actions |
| Warning | `#D97706` | `--color-warning` | Warning icons, SyncTeX border accent |
| Warning Foreground | `#9A4307` | `--color-warning-foreground` | Warning labels & warm amber metric figures (`6.0:1+`) |
| Focus Ring | `#0C5E58` | `--color-ring` | Keyboard `focus-visible` ring & Toast Undo button |
| PDF Page / Ink / Muted | `#FFFFFF` / `#1C1917` / `#57534E` | `--color-pdf-*` | Rendered white PDF page & landing mockup paper |
| PDF Backdrop | `#EAE4D7` | `--color-pdf-backdrop` | Warm parchment well framing white PDF sheets |
| SyncTeX Highlight | `rgba(217, 119, 6, 0.18)` / `#D97706` | `--color-synctex-highlight*` | Forward-jump pulse box on PDF canvas |

### 2.2 Dark Mode (`[data-theme='dark']` — Lifted Warm Charcoal)

| Role | Hex / Value | CSS Variable | Intended Usage |
|------|-------------|--------------|----------------|
| Background | `#1E2022` | `--color-background` | Comfortable warm charcoal canvas |
| Card | `#272A2D` | `--color-card` | Distinct elevated panels, file tree, menus |
| Primary Surface | `#313539` | `--color-primary` | Active editor line, pills, subtle interactive surfaces |
| Secondary Surface | `#3D4247` | `--color-secondary` | Selection & hover states |
| Muted Surface | `#2C3034` | `--color-muted` | Skeletons & muted pills |
| Foreground | `#F5F2EB` | `--color-foreground` | Warm alabaster ink (`14.3:1` on bg) |
| Muted Foreground | `#B8B2A7` | `--color-muted-foreground` | Secondary prose, line numbers (`5.7:1+` on primary) |
| Border | `#4B5056` | `--color-border` | Crisp inputs, stage outline, controls |
| Border Subtle | `rgba(245, 242, 235, 0.12)` | `--color-border-subtle` | Hairline separators |
| Accent / CTA | `#14B8A6` | `--color-accent` | Luminous teal CTA & active tabs |
| On Accent | `#091E1C` | `--color-on-accent` | Deep evergreen ink on teal CTA (`7.15:1`) |
| Accent Foreground | `#5EEAD4` | `--color-accent-foreground` | Luminous mint-teal text/icons on dark (`8.3:1+`) |
| Success | `#34D399` | `--color-success` | Live telemetry dot & verified icons |
| Destructive | `#C81E1E` | `--color-destructive` | Cancel compile & delete confirm buttons |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Foreground on destructive fills (`5.8:1`) |
| Destructive Foreground | `#FCA5A5` | `--color-destructive-foreground` | Error diagnostics & destructive menu items |
| Warning | `#F59E0B` | `--color-warning` | Warning highlights & SyncTeX border |
| Warning Foreground | `#FCD34D` | `--color-warning-foreground` | Warm gold metric values & warnings (`8.5:1+`) |
| Focus Ring | `#5EEAD4` | `--color-ring` | Visible focus ring & Toast Undo button |
| PDF Backdrop | `#17191B` | `--color-pdf-backdrop` | Gently recessed dark well behind white PDF sheets |
| SyncTeX Highlight | `rgba(245, 158, 11, 0.22)` / `#F59E0B` | `--color-synctex-highlight*` | Warm gold SyncTeX pulse box |

### 2.3 LaTeX Syntax Highlighting Tokens

| Token | Light Mode | Dark Mode | LaTeX Construct |
|-------|------------|-----------|-----------------|
| `--color-syntax-keyword` | `#9A3412` | `#FBBF24` | `\begin`, `\end`, control keywords |
| `--color-syntax-command` | `#0F766E` | `#5EEAD4` | `\section`, `\input`, `\usepackage`, macros |
| `--color-syntax-comment` | `#6B655D` | `#A8A29E` | `%` line comments (italic) |
| `--color-syntax-math` | `#1D4ED8` | `#93C5FD` | Inline & display math environments |
| `--color-syntax-brace` | `#B45309` | `#FDBA74` | `{ }`, `[ ]` delimiters & options |
| `--color-syntax-string` | `#15803D` | `#86EFAC` | File paths, citation keys, package names |
| `--color-syntax-type` | `#0E7490` | `#67E8F9` | Environment names (`equation`, `document`, `abstract`) |
| `--color-syntax-invalid` | `#B91C1C` | `#FCA5A5` | Malformed syntax / lint errors |

---

## 3. Typography

| Role | Family | CSS Variable | Weights & Treatment |
|------|--------|--------------|---------------------|
| **Display / Editorial Headlines** | `Instrument Serif` (fallback `Georgia`, serif) | `--font-display` | Weight `400` (regular & italic), tracking `-0.02em`, line-height `1.02–1.15`. Used for `/` hero `h1`, section `h2` headings, and preview paper titles. |
| **UI & Body Prose** | `Plus Jakarta Sans` (fallback system sans) | `--font-sans` | Weights `400` (body), `500` (labels/nav), `600` (buttons/subheadings), `700` (emphasis). Body line-height `1.5–1.65`; prose capped under ~75 characters per line. |
| **Code & Numeric Telemetry** | `JetBrains Mono` (fallback system mono) | `--font-mono` | Weights `400–700`, always paired with `.tabular-nums` (`font-variant-numeric: tabular-nums`) for compile timers, page counters, zoom percentages, and line numbers to prevent horizontal jitter. |

- **Editor font sizing:** Controlled by `--editor-font-size` (`13px` default, user-adjustable `10px–28px`, persisted under `texys-editor-font-size`).

---

## 4. Spacing, Radii & Elevation

- **Spacing scale:** 4px/8px grid via Tailwind utilities (`gap-1.5` / `gap-2` in dense IDE chrome; `py-16 sm:py-24` editorial breathing room between landing sections).
- **Border radius tokens:**
  - `--radius-sm: 0.25rem` (4px — PDF page corners, editor tabs, badges)
  - `--radius-md: 0.375rem` (6px — toolbar buttons, inputs, file tree rows)
  - `--radius-lg: 0.5rem` (8px — hero CTAs, alerts, icon boxes)
  - `--radius-xl: 0.75rem` (12px — metric bento tiles, comparison table, self-host callout; `rounded-2xl` 16px on the hero Live Typesetting Stage)
- **Shadow depths:**
  - Light: `--shadow-sm: 0 1px 2px rgba(28, 25, 23, 0.06)`, `--shadow-md: 0 8px 24px rgba(28, 25, 23, 0.08)`, `--shadow-lg: 0 24px 56px rgba(28, 25, 23, 0.11)`
  - Dark: `--shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.28)`, `--shadow-md: 0 8px 24px rgba(0, 0, 0, 0.34)`, `--shadow-lg: 0 24px 56px rgba(0, 0, 0, 0.44)`

---

## 5. Iconography

- **Library:** Phosphor Icons (`@phosphor-icons/react`) exclusively across `/` and `/editor`.
- **Rules:**
  - Zero Unicode emojis in DOM text or chrome (verified by automated tests).
  - Decorative icons alongside visible text use `aria-hidden="true"`.
  - Every icon-only control (theme toggle, zoom buttons, tab close, delete, dismiss) must carry an explicit `aria-label`.

---

## 6. Motion & Choreography

All animations animate **compositor-only** properties (`transform` and `opacity`) to stay strictly within the 60fps frame budget with zero layout shift.

- **Shared Curves:**
  - `--ease-out-expo: cubic-bezier(0.23, 1, 0.32, 1)` (entrances, interactive feedback, sweeps)
  - `--ease-in-out-expo: cubic-bezier(0.77, 0, 0.175, 1)`
  - `--transition-fast: 150ms cubic-bezier(0.23, 1, 0.32, 1)`
- **Landing Hero Entrance Wave (shrinking non-uniform gaps):**
  | Delay | Duration | Target | Motion |
  |-------|----------|--------|--------|
  | `0 ms` | `620 ms` | Hero `h1` (`texys-anim-lead`) | `opacity: 0 -> 1`, `translateY(18px) -> 0` |
  | `90 ms` | `520 ms` | Slogan subtitle (`texys-anim-sub`) | `opacity: 0 -> 1`, `translateY(12px) -> 0` |
  | `160 ms` | `480 ms` | CTAs, trust line, metric strip (`texys-anim-cta`) | `opacity: 0 -> 1`, `translateY(8px) -> 0` |
  | `210 ms` | `680 ms` | Live Typesetting Stage (`texys-anim-stage`) | `opacity: 0 -> 1`, `translateY(22px) scale(0.97) -> 1` |
  | `0 ms` | `700 ms` | Ambient backdrop glow (`texys-anim-glow`) | `opacity: 0 -> 1` |
- **Interactive & Scroll Moments:**
  - **Stage compile beam (`texys-compile-beam`):** `scaleX(0 -> 1)` horizontal sweep (`650 ms`) on scenario switch.
  - **Stage content swap (`texys-stage-swap`):** Crisp `320 ms` crossfade when switching scenarios (`pdfLaTeX .fmt`, `XeLaTeX Fonts`, `SyncTeX Jump`). Auto-cycles every `4.8 s`, pausing immediately on hover, keyboard focus, or click.
  - **Benchmark bars (`texys-bar-track-fill`):** Single `IntersectionObserver` trigger (`threshold: 0.2`) animating `scaleX(0 -> target)` over `760 ms`.
  - **Button tactile press (`.texys-press-btn`):** Gated inside `@media (hover: hover) and (pointer: fine)` — `-1px` hover lift, `scale(0.985)` press.
  - **SyncTeX PDF pulse (`.synctex-highlight`):** `2200 ms` fade-in/hold/fade-out on the jumped PDF line.
- **What stays static:** Sticky header bar (never flashes on arrival), comparison table rows, footer, and all high-frequency IDE controls.
- **Reduced motion (`@media (prefers-reduced-motion: reduce)`):** Collapses all transitions/animations to `0.01ms`, disables stage auto-cycle and compile beam, removes `translate`/`scale` offsets, and renders SyncTeX highlight static.

---

## 7. Page & Component Specifications

### 7.1 Landing Page (`/`) — [`LandingPage.tsx`](../apps/web/src/pages/LandingPage.tsx)

- **Container:** `max-w-[1280px]`, sticky translucent header (`bg-background/85 backdrop-blur-md`).
- **Hero & Slogan:**
  - `h1`: *"TeXys — a fast LaTeX editor in your browser."*
  - Subtitle: *"Write multi-file pdfLaTeX and XeLaTeX projects. TeXys compiles them with TeX Live 2026 in WebAssembly inside a Web Worker and saves projects in your browser."*
  - Primary CTA (`Start Writing` → `/editor`, prefetches `EditorPage` on hover/focus) + Secondary CTA (`Import .zip`, lazy-loads `zip-io` + `project-db` on file select).
- **Centerpiece:** `LiveTypesettingStage` (3-pane preview with tablist switcher, split telemetry pill `180 ms | cached .fmt`, syntax-colored LaTeX, crisp white typeset paper with running footer) followed by a **3-tile Warm Amber Metric Strip** (`0.6 s`, `2× crisp`, `0 timeouts`).
- **Below-the-fold sections:**
  1. `#speed` — 5/7 asymmetric split with scroll-revealed `scaleX` benchmark bars + 3 hairline-divided architecture pillars.
  2. `#compare` — Editorial comparison table (`TeXys` vs `Overleaf Free` vs `Local TeX Live`) inside an `overflow-x-auto` wrapper so mobile viewports never overflow.
  3. `#studio` — 3 hairline-topped capability columns.
  4. `#self-host` — Self-hosting CTA card (env-normalized links via `resolveLandingLinks`) + MIT attribution footer.
- **Bundle isolation:** `/` must never statically import `EditorPage`, `ProjectsPage`, `EditorPane`, `PdfPreviewPane`, `@codemirror/*`, `pdfjs-dist`, `@texys/engine-wasm`, `@siglum/engine`, `starters`, `zip-io`, `project-db`, `sync-*`, `webdav-*`, or `github-*` modules.

### 7.2 Project Dashboard (`/projects`) & Three-Pane IDE (`/editor`) — [`ProjectsPage.tsx`](../apps/web/src/pages/ProjectsPage.tsx), [`EditorPage.tsx`](../apps/web/src/pages/EditorPage.tsx)

- **Project Dashboard (`/projects`):** Searchable, filterable workspace dashboard with `Import .zip`, `Import from GitHub`, and `New project` actions, separate header controls for `WebDAV Sync` and `GitHub Connection`, and distinct semantic sync badges per project (WebDAV vs. GitHub `owner/repo@branch` + dirty/remote-ahead/conflict/read-only state).
- **Responsive Guard (`/editor`):** Desktop-optimized 3-pane layout (`>= 1024px`) with resizable splitters (`SplitWorkspace`, keyboard Arrow/Shift/Home/End + double-click reset). Below `1024px`, displays an accessible recommendation notice with **Back to Home** and **Continue anyway**.
- **Top Toolbar (`Toolbar.tsx`):** `TeXys` home wordmark, dashboard link (`SquaresFour`), project selector + actions menu (New, Rename, Export/Import `.zip`, Delete with confirmation alertdialog), engine switcher (`pdfLaTeX` / `XeLaTeX`), main file picker, live compile telemetry status (`role="status"`), auto-compile toggle, Compile/Cancel CTA, TeXys OSS source link (`GithubLogo`), per-project GitHub repository button (`GitBranch`, opening `GitHubProjectDialog` with keyboard-navigable tabs), WebDAV cloud sync button (`CloudArrowUp`), and Light/Dark theme toggle.
- **File Tree (`FileTree.tsx`):** Nested folders-first sorting, active + `MAIN` file badges, inline create/rename validation (`aria-describedby`), drag-and-drop uploads, and undoable delete toasts (`ToastProvider`, `aria-live="polite"`, 4s auto-dismiss, never steals focus).
- **LaTeX Editor (`EditorPane.tsx`):** CodeMirror 6 with custom LaTeX highlighting, inline lint diagnostics (custom CSS dots overriding hardcoded SVG lint markers), **Jump to PDF** (`Ctrl/Cmd+J`), and **isolated editor zoom** (`Ctrl/Cmd + scroll`, `Ctrl/Cmd` `+`/`-`/`0`, and `- / 13px / +` tab-bar controls) ranging `10px–28px` without zooming the browser page.
- **PDF Preview (`PdfPreviewPane.tsx`):**
  - Renders with a **`2×` minimum supersampling floor** (`MIN_OUTPUT_SCALE = 2`, capped at `3×` DPR / `16M` pixels), exact backing-pixel PDF.js transforms, `imageSmoothingEnabled = false`, and `ring-1 ring-border-subtle` (never `border-box` borders that shrink the canvas).
  - Double-buffered offscreen swap keeps the previous PDF visible during recompiles (zero white flash), with `IntersectionObserver` viewport + ±1 buffer page prioritization.
  - **Isolated PDF zoom:** Non-passive `Ctrl/Cmd + scroll` / trackpad pinch with cursor-anchored scroll preservation (`useLayoutEffect`), plus `Ctrl/Cmd` `+`/`-`/`0` (Fit Width) when focused or hovered, without stealing focus from CodeMirror.
  - Double-click any rendered page triggers inverse SyncTeX jump back to the exact source file & line.
- **Diagnostics Drawer (`DiagnosticsDrawer.tsx`):** Collapsible bottom drawer with clickable Problems list (including actionable missing-font and Biber diagnostics), `requestAnimationFrame`-batched raw TeX log (5,000-line cap), and Engine Cache stats/clear controls.

---

## 8. Accessibility & Quality Checklist

Every UI change must preserve the automated and manual checks below:

- [x] **Contrast:** All 34 Light & Dark token pairs meet **WCAG AA (`>= 4.5:1`)** (enforced by `apps/web/tests/toolbar.test.tsx`).
- [x] **No raw hex in components:** Semantic CSS variables only (enforced by `apps/web/tests/landing-page.test.tsx`).
- [x] **No emojis:** Phosphor SVG icons only (enforced by `landing-page.test.tsx` & `file-tree.test.tsx`).
- [x] **Accessible names & focus:** Explicit `aria-label` on icon-only controls, visible `focus-visible` rings, full keyboard navigation on tabs, menus, tree, and splitters.
- [x] **Heading hierarchy:** Single `h1`, strictly sequential levels (`h1` → `h2` → `h3`).
- [x] **Responsive integrity:** Zero horizontal overflow verified at `375×812`, `768×1024`, and `1440×900` in Playwright E2E.
- [x] **Reduced motion:** Full motion collapse under `prefers-reduced-motion: reduce`.
- [x] **Bundle isolation:** `/` stays free of IDE/WASM/PDF.js chunks (`EditorPage` lazy-loaded).
