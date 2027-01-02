# TeXys Design System — Carbon & Vermilion

Single source of truth for **TeXys** visual design, color tokens, typography, `shadcn/ui` Base UI (`luma`) conventions, `motion` choreography, route architecture, and accessibility guardrails across all four routes (`/`, `/projects`, `/docs` with `/guide` redirect, `/editor`).

**Code & documentation links:**
- System architecture: [`docs/architecture.md`](./architecture.md)
- Design tokens & keyframes: [`apps/web/src/styles/tokens.css`](../apps/web/src/styles/tokens.css)
- Tailwind v4 `@theme inline` bridge: [`apps/web/src/index.css`](../apps/web/src/index.css)
- Font loading & initial dark-paint guard: [`apps/web/index.html`](../apps/web/index.html)
- Automated WCAG AA & static guard tests: [`apps/web/tests/toolbar.test.tsx`](../apps/web/tests/toolbar.test.tsx), [`apps/web/tests/landing-page.test.tsx`](../apps/web/tests/landing-page.test.tsx)

---

## 1. Aesthetic Direction & Principles

**Identity:** *Carbon & Vermilion* — a print-press-inspired, authoritative LaTeX typesetting studio pairing **Literata** archival display typography with **Inter** UI clarity, **Cascadia Code** editor & telemetry monospace, and crisp vermilion proof accents.

- **Dark-first default (`[data-theme='dark']`):** Opens in warm carbon charcoal (`#171716` → `#222220` → `#2D2D2A` → `#3A3A35`) with warm paper ink (`#F5F4EF`), vermilion primary actions (`#F06A4E`), and amber highlights (`#F5C76B`).
- **Cotton White light mode (`:root`):** Clean archival cotton canvas (`#F9F9F6`) with pure white paper sheets (`#FFFFFF`), carbon ink (`#151513`), deep vermilion actions (`#B8321A`), and warm ochre highlights (`#8C4B00`).
- **Theme persistence (`App.tsx`):** Stored in `localStorage` under `texys-theme` with schema version `texys-theme-v = '3'`. Legacy visitors on `v = '2'` (or unset) migrate once to `'dark'`; returning users who explicitly switch back to `'light'` persist `'light'` across reloads. An inline script in `apps/web/index.html` sets `document.documentElement.dataset.theme` before React mounts to prevent any light-mode paint flash.
- **Deliberate restraint:** One signature animated centerpiece on `/` (`AutoTypingStage`); hairline structural dividers (`--color-border-subtle`) over noisy box grids; zero Unicode emojis in rendered UI; zero raw hex color literals in React components.

---

## 2. Semantic Color Tokens & `shadcn/ui` Collision Rule

All UI components must reference semantic CSS variables / Tailwind tokens (`bg-background`, `text-foreground`, `bg-accent`, etc.) instead of raw hex literals. Static tests enforce zero raw hex values in components and verify all **34 Light & Dark WCAG AA (`>= 4.5:1`) contrast pairs**.

### 2.1 Dark Default (`[data-theme='dark']`)

| Role | Hex / Value | CSS Variable | Intended Usage |
|------|-------------|--------------|----------------|
| Background | `#171716` | `--color-background` | Main canvas, editor ground |
| Card | `#222220` | `--color-card` | Elevated panels, sidebar, dialogs, menus |
| Primary Surface | `#2D2D2A` | `--color-primary` | Active editor line, pill tracks, subtle buttons |
| Secondary Surface | `#3A3A35` | `--color-secondary` | Hover/pressed fills, selection surfaces |
| Muted Surface | `#282826` | `--color-muted` | Skeletons, fold placeholders |
| Foreground | `#F5F4EF` | `--color-foreground` | Primary copy & headings |
| Muted Foreground | `#B3B0A6` | `--color-muted-foreground` | Secondary copy, line numbers, metadata |
| Border | `#4C4B45` | `--color-border` | Emphasized outlines, mockup frame |
| Input Border | `#7D7B73` | `--color-input-border` | Form control boundaries (`>= 3:1` WCAG 1.4.11) |
| Border Subtle | `rgba(245, 244, 239, 0.12)` | `--color-border-subtle` | Hairline dividers |
| Accent / CTA | `#F06A4E` | `--color-accent` | Primary CTAs, Compile, active indicators |
| On Accent | `#1E0A05` | `--color-on-accent` | Text/icons on `--color-accent` |
| Accent Foreground | `#F89882` | `--color-accent-foreground` | Vermilion ink on card/primary surfaces |
| Accent Soft | `rgba(240, 106, 78, 0.18)` | `--color-accent-soft` | Splitter drag tint |
| Success | `#4ADE80` | `--color-success` | Live compile dot, positive status, added diff |
| Info Foreground | `#93C5FD` | `--color-info-foreground` | Info diagnostics, info toasts, folder/image icons |
| Destructive | `#BE123C` | `--color-destructive` | Cancel compile & delete confirm CTAs (`>= 15°` from accent) |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Text on destructive fills |
| Destructive Foreground | `#FDA4AF` | `--color-destructive-foreground` | Error diagnostics & destructive menu labels |
| Warning | `#F59E0B` | `--color-warning` | Warning accents, SyncTeX border |
| Warning Foreground | `#F5C76B` | `--color-warning-foreground` | Metric highlights & warning labels |
| Focus Ring | `#F89882` | `--color-ring` | Keyboard `focus-visible` ring & Toast Undo |
| PDF Page / Ink / Muted | `#FFFFFF` / `#151513` / `#55534D` | `--color-pdf-*` | Rendered white PDF sheet & mockup paper |
| PDF Backdrop | `#111110` | `--color-pdf-backdrop` | Recessed well behind white PDF sheets |
| PDF Paper Link Ring / Hover | `#9E2914` / `rgba(184, 50, 26, 0.12)` | `--color-pdf-link-*` | Paper-anchored PDF link focus ring & hover tint (`7.55:1` on `#FFFFFF`) |
| PDF Paper Highlight | `rgba(202, 118, 16, 0.14)` / `#CA7610` | `--color-pdf-highlight*` | Paper-anchored SyncTeX & link-arrival pulse (`3.44:1` border on `#FFFFFF`) |
| SyncTeX Highlight | `rgba(245, 199, 107, 0.20)` / `#F5C76B` | `--color-synctex-highlight*` | SyncTeX highlight pulse on dark editor surfaces |
| PDF Selection | `rgba(240, 106, 78, 0.28)` | `--color-pdf-selection` | PDF text layer selection |
| Editor Active Line | `rgba(245, 244, 239, 0.06)` | `--color-editor-active-line` | Translucent `.cm-activeLine` tint (preserves single-line selection contrast) |
| Editor Selection | `rgba(240, 106, 78, 0.20)` | `--color-editor-selection` | CodeMirror selection highlight (`>= 4.5:1` syntax contrast on active line) |

### 2.2 Light Mode (`:root` — Cotton White)

| Role | Hex / Value | CSS Variable | Intended Usage |
|------|-------------|--------------|----------------|
| Background | `#F9F9F6` | `--color-background` | Main canvas, editor ground |
| Card | `#FFFFFF` | `--color-card` | Elevated panels, sidebar, dialogs, menus |
| Primary Surface | `#EFEEE8` | `--color-primary` | Active editor line, pill tracks, subtle buttons |
| Secondary Surface | `#E2E0D7` | `--color-secondary` | Hover/pressed fills, selection surfaces |
| Muted Surface | `#ECEBE4` | `--color-muted` | Skeletons, fold placeholders |
| Foreground | `#151513` | `--color-foreground` | Primary copy & headings |
| Muted Foreground | `#55534D` | `--color-muted-foreground` | Secondary copy, line numbers, metadata |
| Border | `#CFCDC2` | `--color-border` | Emphasized outlines, mockup frame |
| Input Border | `#8C8A80` | `--color-input-border` | Form control boundaries (`>= 3:1` WCAG 1.4.11) |
| Border Subtle | `rgba(21, 21, 19, 0.12)` | `--color-border-subtle` | Hairline dividers |
| Accent / CTA | `#B8321A` | `--color-accent` | Primary CTAs, Compile, active indicators |
| On Accent | `#FFFFFF` | `--color-on-accent` | Text/icons on `--color-accent` |
| Accent Foreground | `#9E2914` | `--color-accent-foreground` | Vermilion ink on card/primary surfaces |
| Accent Soft | `rgba(184, 50, 26, 0.12)` | `--color-accent-soft` | Splitter drag tint |
| Success | `#15803D` | `--color-success` | Live compile dot, positive status, added diff |
| Info Foreground | `#1D4ED8` | `--color-info-foreground` | Info diagnostics, info toasts, folder/image icons |
| Destructive | `#BE123C` | `--color-destructive` | Cancel compile & delete confirm CTAs (`>= 15°` from accent) |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Text on destructive fills |
| Destructive Foreground | `#BE123C` | `--color-destructive-foreground` | Error diagnostics & destructive menu labels |
| Warning | `#D97706` | `--color-warning` | Warning accents, SyncTeX border |
| Warning Foreground | `#8C4B00` | `--color-warning-foreground` | Metric highlights & warning labels |
| Focus Ring | `#9E2914` | `--color-ring` | Keyboard `focus-visible` ring & Toast Undo |
| PDF Backdrop | `#E6E5DE` | `--color-pdf-backdrop` | Warm paper well behind white PDF sheets |
| PDF Paper Link Ring / Hover | `#9E2914` / `rgba(184, 50, 26, 0.12)` | `--color-pdf-link-*` | Paper-anchored PDF link focus ring & hover tint (`7.55:1` on `#FFFFFF`) |
| PDF Paper Highlight | `rgba(202, 118, 16, 0.14)` / `#CA7610` | `--color-pdf-highlight*` | Paper-anchored SyncTeX & link-arrival pulse (`3.44:1` border on `#FFFFFF`) |
| SyncTeX Highlight | `rgba(202, 118, 16, 0.14)` / `#CA7610` | `--color-synctex-highlight*` | SyncTeX highlight pulse |
| PDF Selection | `rgba(184, 50, 26, 0.20)` | `--color-pdf-selection` | PDF text layer selection |
| Editor Active Line | `rgba(21, 21, 19, 0.045)` | `--color-editor-active-line` | Translucent `.cm-activeLine` tint (preserves single-line selection contrast) |
| Editor Selection | `rgba(240, 106, 78, 0.14)` | `--color-editor-selection` | CodeMirror selection highlight |

### 2.3 LaTeX Syntax Highlighting Tokens

| Token | Dark Default | Light Mode | LaTeX Construct |
|-------|--------------|------------|-----------------|
| `--color-syntax-keyword` | `#F5C76B` | `#9E2914` | `\begin`, `\end`, control keywords |
| `--color-syntax-command` | `#F89882` | `#B8321A` | `\section`, `\input`, `\usepackage`, macros |
| `--color-syntax-comment` | `#A6A298` | `#6B675F` | `%` line comments (italic) |
| `--color-syntax-math` | `#93C5FD` | `#1D4ED8` | Inline & display math environments |
| `--color-syntax-brace` | `#FDBA74` | `#8C4B00` | `{ }`, `[ ]` delimiters & options |
| `--color-syntax-string` | `#86EFAC` | `#15803D` | File paths, citation keys, package names |
| `--color-syntax-type` | `#67E8F9` | `#0F766E` | Environment names (`equation`, `document`, `abstract`) |
| `--color-syntax-invalid` | `#FCA5A5` | `#B91C1C` | Malformed syntax / lint errors |

### 2.4 `shadcn/ui` Base UI `base-luma` Token-Collision Rule

`apps/web` uses `shadcn/ui` configured with `base: "base"` (Base UI primitives), `style: "luma"`, and `iconLibrary: "lucide"` under `@/*` (`apps/web/src/components/ui/*`). Stock `luma` assumes `--primary` is the brand CTA color and `--accent` is a neutral hover fill. In TeXys, `--color-primary` is a **subtle neutral surface**, `--color-accent` is **solid vermilion**, and `--color-accent-foreground` is **vermilion ink**.

To preserve all 34 WCAG AA contrast pairs in `tokens.css`:
- **Never** rewrite token meanings inside `tokens.css`.
- **CTAs & active toggles** (`Button` default, active `Switch`, default `Badge`) use `bg-accent text-on-accent`.
- **Hover / focus / active rows** (`SelectItem`, `DropdownMenuItem`, `ComboboxItem`, `CommandItem`, `SidebarMenuButton`, ghost/outline `Button` hover) use `bg-secondary text-foreground` — **never** `bg-accent text-accent-foreground` (~1.3:1 vermilion-on-vermilion), enforced by a static guard test in `apps/web/tests/toolbar.test.tsx`.
- **Dark-mode `outline` buttons:** Stock `buttonVariants` `outline` sets `dark:bg-transparent`. Always pair surface overrides explicitly (e.g., `bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary`).
- **Base UI composition:** Use the `render` prop (never `asChild`), `gap-*` (not `space-x-*`/`space-y-*`), `DialogContent`/`AlertDialogContent` (both set `aria-modal="true"` by default), and unwrap the first argument in `onCheckedChange`/`onOpenChange`/`onValueChange` so Base UI's `eventDetails` never leaks into callbacks.

---

## 3. Typography

| Role | Family | CSS Variable | Weights & Treatment |
|------|--------|--------------|---------------------|
| **Display / Wordmark / Headlines** | `Literata` (fallback `Georgia`, serif) | `--font-display` | Weights `400–700` (normal & italic, optical size `7..72`), tracking `-0.02em`. Used for `BrandWordmark`, hero `h1`, section `h2`, modal/empty display titles, and mockup paper titles. |
| **UI & Body Prose** | `Inter` (fallback system sans) | `--font-sans` | Weights `400–700` (normal & italic, optical size `14..32`). Body line-height `1.5–1.65`; guide prose capped at `max-w-[72ch]`. |
| **Code & Numeric Telemetry** | `Cascadia Code` (fallback system mono) | `--font-mono` | Weights `400–700`, always paired with `.tabular-nums` for compile timers, page counts, zoom readouts, line numbers, cursor telemetry, and badge counters. |

- **Editor font sizing:** Controlled by `--editor-font-size` (`13px` default, user-adjustable `10px–28px`, persisted under `texys-editor-font-size`).

---

## 4. Spacing, Radii, Elevation & Iconography

- **Border radius tokens:** `--radius-sm` (`4px`), `--radius-md` (`6px`), `--radius-lg` (`8px`), `--radius-xl` (`12px`), with `rounded-[26px]` outer / `rounded-[17px]` inner nested framing on `AutoTypingStage`.
- **`ButtonGroup` radius parity:** When overriding `luma`'s pill `rounded-r-4xl!` on a compact `rounded-md` `ButtonGroup`, apply `[&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-md!` directly on `<ButtonGroup>`.
- **Shadow depths:** `--shadow-sm`, `--shadow-md`, `--shadow-lg` tuned separately for Light paper and Dark carbon elevation.
- **Button press & PDF link feedback:** `Button` applies `active:not-aria-[haspopup]:scale-[0.97]` over `150ms` (`motion-reduce:active:scale-100`). Interactive PDF annotations use `.pdf-link-layer` and `.pdf-link-box` (with hover underline/tint gated behind `@media (hover: hover) and (pointer: fine)` and `:focus-visible` ring), paired with `.pdf-link-arrival` (`pdf-link-arrival-fade`, `1200ms var(--ease-out-expo)`) on internal jump targets.
- **Iconography:** `lucide-react` for UI icons (plus `GitHubIcon` for the GitHub brand mark). Zero Unicode emojis in rendered UI (`↔` U+2194 can match emoji checks — prefer `⇄` or Lucide icons). Decorative icons carry `aria-hidden="true"`; icon-only buttons carry explicit `aria-label`. Never nest `<Spinner>` (`role="status"`) inside buttons or live status regions — use `<LoaderCircle className="animate-spin" aria-hidden="true" />` instead.

---

## 5. Motion Choreography (`motion`)

- **Root provider (`App.tsx`):** `<LazyMotion features={domMax} strict><MotionConfig reducedMotion="user">`. Uses `domMax` so shared-element `layoutId` animations run inside `strict` mode. Always import `m.*` (never `motion.*`).
- **Shared timing curve:** `[0.22, 1, 0.36, 1]` (`--ease-out-expo`) and spring `{ stiffness: 420, damping: 34, mass: 0.7 }`.
- **Shared-element pills & indicators:**
  - `SiteNavbar`: `layoutId="texys-nav-pill"` moving across `Overview`, `Speed`, `Compare`, and `Docs` (deduplicated — `Open Projects` lives solely in the right CTA slot).
  - `DiagnosticsDrawer`: `layoutId="diag-tab-indicator"` active vermilion underline across `Problems`, `Build log`, and `Saved data`.
- **Route transitions:** `RouteTransition` renders `/editor` immediately at `0ms` (plain `<div>`, no fade delay) and applies a `140ms` opacity-only fade (`opacity: 0 -> 1`, `ease: [0.22, 1, 0.36, 1]`) on `/`, `/projects`, and `/docs` without blocking lazy `Suspense` fallbacks.
- **`BrandWordmark.tsx`:** Renders a plain static `Literata` `TeXys` wordmark in both `variant="hero"` and `variant="navbar"` with no selection highlight or cursor animation.
- **`SplitWorkspace.tsx`:** Vermilion pill grip expands on hover/focus/drag (`h-8` → `h-14`). Supports `leftCollapsed` (`Ctrl/Cmd+B`) and clamps pane widths on window resize so the editor never overflows or collapses. Width transitions (`transition-[width] duration-[180ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none`) are **disabled** whenever `draggingSide !== null` so pointer dragging has zero lag, and active only on discrete keyboard steps and double-click resets.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` and `<MotionConfig reducedMotion="user">` suppress movement-based transitions while keeping subtle color/opacity transitions (`150ms`) and slowed active status indicators (`animate-spin` / `animate-pulse`) legible, stop `AutoTypingStage` auto-cycling immediately at the completed preview, jump PDF link destinations immediately (`behavior: 'auto'`), and hold SyncTeX / `.pdf-link-arrival` highlights statically.

---

## 6. Route & Component Specifications

### 6.1 Landing Page (`/`) — [`LandingPage.tsx`](../apps/web/src/pages/LandingPage.tsx)

- **Shared `SiteNavbar`:** Sticky translucent bar (`bg-background/85 backdrop-blur-md`), `BrandWordmark` (`variant="navbar"`), deduplicated center pill track (`Overview`, `Speed`, `Compare`, `Docs` with `layoutId="texys-nav-pill"`), GitHub link (via `resolveTeXysLinks()`), Light/Dark toggle, primary `Open Projects` CTA (`/projects`), and mobile `Sheet` drawer (`< md`). Prefetches `/projects` and `/docs` on hover/focus.
- **Split Hero:**
  - Left column: kicker pill, single `h1` featuring `BrandWordmark` (`variant="hero"`), concise subtitle, `Open Projects` (`/projects`) + `Import .zip` (lazy-loads `zip-io` + `project-db` on file select), and trust line.
  - Right column: **`AutoTypingStage.tsx`** — nested rounded non-editable mockup cycling `pdfLaTeX`, `XeLaTeX`, and `SyncTeX` scenarios (`Typing…` → `Compiling…` → done status pill, vermilion compile beam, syntax-colored LaTeX pane, white Literata paper sheet). Pauses cleanly on hover/focus/tab click; renders completed output immediately under `prefers-reduced-motion`.
- **Below-the-fold:** 3-tile metric strip, `#speed` benchmark bars + architecture pillars, `#compare` horizontal-scroll editorial table, `#studio` capabilities, `#collab` GitHub workflow (`Read Docs` → `/docs`, `Import from GitHub` → `/projects`), `#self-host` callout, and MIT footer.
- **Bundle isolation:** `/` never statically imports `EditorPage`, `ProjectsPage`, `GuidePage`, `DocsPage`, `EditorPane`, `PdfPreviewPane`, `pdf-links`, `latex-outline`, `@codemirror/*`, `pdfjs-dist`, `@texys/engine-wasm`, `@siglum/engine`, `starters`, `zip-io`, `project-db`, `project-actions`, `project-sync-status`, `sync-*`, `webdav-*`, `github-*`, or heavy workspace shadcn modules (`sidebar`, `combobox`, `command`, `alert-dialog`, `dialog`, `select`, `resizable`).

### 6.2 Documentation & Collaboration Guide (`/docs`, `/guide` redirect) — [`DocsPage.tsx`](../apps/web/src/pages/DocsPage.tsx)

- Shares `SiteNavbar` (active pill on `Docs`). Legacy `/guide` and `/guide/` paths transparently `history.replaceState` to `/docs` in `router.tsx` (with `GuidePage.tsx` retained as a thin compatibility wrapper).
- 2-column desktop layout with sticky section rail (`1. Get started` through `11. Self-hosting`) and `max-w-[72ch]` prose column styled with `Card`, `Alert`, `Badge`, `Kbd`, `Separator`, and `Button`, covering onboarding requirements and first project setup, how the local WebAssembly worker and caching pipeline work, engines & fonts, editor shortcuts, GitHub PAT setup, repo workflows, Base Path, conflict copies, WebDAV coexistence, and `VITE_TEXYS_*` self-hosting configuration.

### 6.3 Projects Dashboard (`/projects`) — [`ProjectsPage.tsx`](../apps/web/src/pages/ProjectsPage.tsx)

- **Empty-first onboarding:** When IndexedDB contains no projects, `/projects` renders `<Empty>` (`No projects yet`) with `Create project`, `Import .zip`, and `Import from GitHub` actions without auto-seeding starters (direct visits to `/editor` still safely initialize starter projects via `ensureSeeded()`). Creating a project via the `New project` dialog (`Create project`) navigates directly to `/editor`.
- **`SidebarProvider` + `Sidebar collapsible="offcanvas"`** (desktop rail & mobile `Sheet`): `BrandWordmark`, `New project` CTA, `Import .zip` / `Import from GitHub`, grouped filter buttons with count `Badge`s preserving all `DashboardFilter` buckets (**Sync:** `All`, `Local only`, `Synced`, `Unsynced`, `Conflict`, `Error`, plus additive **`github`** for GitHub-bound projects; **Engine:** `pdfLaTeX`, `XeLaTeX`), navigation links, and WebDAV/GitHub footer controls.
- **`SidebarInset`:** Sticky header with `SidebarTrigger`, `Breadcrumb`, `InputGroup` search (`Kbd` hint), `Select` sort control, `ToggleGroup` (Grid vs. List), theme toggle, and a right-hand CTA gated on `!loading` showing `New project` when empty and `Open Editor` (opening the newest project) when populated.
- **Cards, rows & dialogs:** Semantic WebDAV vs. GitHub (`owner/repo@branch`) sync badges, `Empty` states, `AlertDialog` delete confirmations, and restyled `SyncDialog`, `ImportGitHubDialog`, and `GitHubConnectionForm`.

### 6.4 Three-Pane LaTeX IDE (`/editor`) — [`EditorPage.tsx`](../apps/web/src/pages/EditorPage.tsx)

- **Narrow-viewport guard (`< 1024px`):** shadcn `Card` + `Empty` screen offering `Back to Home` and `Continue anyway`.
- **Aligned `40px` (`h-10`) pane headers:** `FileTree`, `EditorPane`, and `PdfPreviewPane` share `40px` (`h-10`) header bars across all three panes.
- **`Toolbar.tsx` (`h-12`):** `BrandWordmark` home button, `/projects` (`LayoutGrid`), searchable Base UI `Combobox` for `Active project` and `Main file` (`.tex` only), `DropdownMenu` project actions (New, Rename `Dialog`, Import/Export `.zip`, Delete `AlertDialog`), Base UI `Select` for `TeX engine`, single `<span role="status">` telemetry pill (`LoaderCircle` while active), `Switch` auto-compile, `ButtonGroup` (`Compile` / `Cancel` + force rebuild menu), and tooltip-wrapped controls (`Command palette`, OSS link, `GitHub repository`, `WebDAV sync`, theme toggle).
- **`EditorCommandPalette.tsx` (`Ctrl/Cmd+K`):** Lazy inside `/editor` — `Dialog` + `Command` palette searching files, projects (disambiguated by `id`), engines, Compile / Force full rebuild, Jump to PDF (reading `EditorPane`'s active cursor line via ref), Toggle file tree, Diagnostics toggle, GitHub / WebDAV dialogs, theme toggle, and route navigation. Never intercepts `Ctrl/Cmd+J` (SyncTeX), `Ctrl/Cmd+B` (file tree), or `Ctrl/Cmd +/-/0` (isolated zoom).
- **`FileTree.tsx`:** `40px` (`h-10`) header with `Hide file tree` (`Ctrl/Cmd+B`) collapse control (`texys-sidebar-collapsed` persisted in `localStorage`), nested folders-first tree, `MAIN` `Badge`, `Field`/`FieldError` inline validation (`aria-describedby`), drag-and-drop uploads, and `AlertDialog` confirmation for both single-file and folder deletes (sole-`.tex` block + `mainFile` warning + 6 s Undo toast).
- **`EditorPane.tsx`:** `40px` (`h-10`) tab header with `Show file tree` (`Ctrl/Cmd+B`) button when collapsed, `Outline` dropdown (`extractLatexOutline()` from `latex-outline.ts` jumping to `\part`–`\subsubsection` headings), active-tab top vermilion hairline, `.cm-lint-marker-*` `content: none` overrides, translucent `--color-editor-active-line` + `--color-editor-selection` tokens, `Jump to PDF` (`Ctrl/Cmd+J`), and a `min-h-8` (`32px`+) **Editor status bar** showing cursor position (`Ln X, Col Y` via `editor-cursor-pos`), locale-formatted LaTeX word count (`countLatexWords()`), `Wrap` toggle, and isolated editor font-size controls (`10–28px`, `--editor-font-size`, `editor-font-size` reset button, `24×24px` minimum targets).
- **`PdfPreviewPane.tsx`:** `40px` (`h-10`) header with `ButtonGroup` zoom bar (`pdf-zoom-percent` dropdown offering `Fit Width`, `Fit Page`, and fixed `50%`–`200%` presets alongside `-`/`+` and `Fit` button), `Kbd` empty-state hint, `1.5×` physical supersampling on `dpr < 1.5` (and native `1:1` on `>= 1.5×` HiDPI) via `computePageCanvasLayout()` (`0.5×–3×` DPR including Firefox `60/67` 90% zoom, exact-fraction guard, strictly uniform `transform` matrix, capped at `16M` pixels — preventing both `1×` fractional-offset blur and `2×+` Computer Modern hairline loss), `enableHWA: true` + opaque `alpha: false` double-buffered offscreen swap, `ring-1 ring-border-subtle` page framing (never `border`), copied `new Uint8Array(pdfBytes)`, cursor-anchored isolated zoom, `120ms` resize deferral (`RESIZE_RENDER_DEBOUNCE_MS`) while `isResizing` is active so splitter drags scale existing bitmaps smoothly, interactive PDF hyperlinks (`pdf-links.ts`) rendered in `.pdf-link-layer` / `.pdf-link-box` (internal destinations with `.pdf-link-arrival` highlight + external `http`/`https`/`mailto` links, blocking unsafe protocols and stopping double-click propagation), and double-click inverse SyncTeX.
- **`AssetPreview.tsx`:** Semantic surface polish with `Badge`, `Button`, live font specimen preview, and XeLaTeX snippet copy.
- **`DiagnosticsDrawer.tsx`:** shadcn `Tabs` (`layoutId="diag-tab-indicator"`), `Badge` counts, `Item` clickable problem rows with missing-font/Biber hints, rAF-batched logs (5,000-line cap), cache stats, and `AlertDialog` confirmation before clearing all caches (`Reset preamble cache` executes directly).
- **`GitHubProjectDialog.tsx`:** shadcn `Dialog`, `Tabs`, `FieldGroup`/`Field`, Base UI `Select` branch pickers, `Badge`, `Alert`, `Spinner`/`LoaderCircle`, and `AlertDialog` confirmations for dirty branch switches and unlinks — preserving Ignore-and-Preserve, WebDAV ⇄ GitHub mutual exclusivity, and Push block on `*.conflict-*` files.
- **`ToastProvider.tsx`:** Rounded lifted cards with Undo and Dismiss buttons inside `<section aria-label="Notifications" aria-live="polite" aria-relevant="additions text">`, 4 s default auto-dismiss, zero focus steal.

---

## 7. Accessibility & Quality Checklist

- [x] **Contrast:** All 34 Dark & Light token pairs meet **WCAG AA (`>= 4.5:1`)** (`apps/web/tests/toolbar.test.tsx`).
- [x] **Token-collision guard:** Zero `bg-accent` + `text-accent-foreground` pairs in `apps/web/src/components/ui/*` (`apps/web/tests/toolbar.test.tsx`).
- [x] **Zero raw hex / zero emojis:** Enforced by static and DOM checks across landing, dialogs, toolbar, command palette, and file tree.
- [x] **Accessible names & focus:** Explicit `aria-label` on icon-only controls, `aria-modal="true"` on dialogs/alertdialogs, visible `focus-visible` rings, keyboard navigation on tabs, menus, tree, command palette, and splitters.
- [x] **Heading hierarchy:** Single `h1`, strictly sequential levels (`h1` → `h2` → `h3`).
- [x] **Responsive integrity:** Zero horizontal overflow at `375×812`, `768×1024`, `1280×800`, and `1440×900`.
- [x] **Reduced motion:** Full motion collapse under `prefers-reduced-motion: reduce`.
- [x] **Bundle isolation:** `/` stays free of IDE, WASM, PDF.js, sync, and heavy workspace shadcn chunks.
