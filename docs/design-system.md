# TeXys Design System — Warm Editorial Paper

Single source of truth for **TeXys** visual design, color tokens, typography, `shadcn/ui` Base UI (`luma`) conventions, `motion` choreography, route architecture, and accessibility guardrails across all four routes (`/`, `/projects`, `/guide`, `/editor`).

**Code & documentation links:**
- System architecture: [`docs/architecture.md`](./architecture.md)
- Design tokens & keyframes: [`apps/web/src/styles/tokens.css`](../apps/web/src/styles/tokens.css)
- Tailwind v4 `@theme inline` bridge: [`apps/web/src/index.css`](../apps/web/src/index.css)
- Font loading & initial dark-paint guard: [`apps/web/index.html`](../apps/web/index.html)
- Automated WCAG AA & static guard tests: [`apps/web/tests/toolbar.test.tsx`](../apps/web/tests/toolbar.test.tsx), [`apps/web/tests/landing-page.test.tsx`](../apps/web/tests/landing-page.test.tsx)

---

## 1. Aesthetic Direction & Principles

**Identity:** *Warm Editorial Paper* — a calm, craft-oriented academic LaTeX typesetting studio pairing **STIX Two Text** academic display typography with **Plus Jakarta Sans** UI clarity, **JetBrains Mono** telemetry, forest teal actions, and warm amber editorial highlights.

- **Dark-first default (`[data-theme='dark']`):** Opens in lifted warm charcoal (`#1E2022` → `#272A2D` → `#313539` → `#3D4247`) with warm alabaster ink (`#F5F2EB`), luminous teal primary actions (`#14B8A6`), and warm gold highlights (`#F59E0B` / `#FCD34D`).
- **Warm Editorial Paper light mode (`:root`):** Warm alabaster ivory canvas (`#FAF8F3`) with pure white paper sheets (`#FFFFFF`), deep espresso ink (`#1C1917`), forest teal primary actions (`#0F766E`), and warm amber highlights (`#D97706` / `#9A4307`).
- **Theme persistence (`App.tsx`):** Stored in `localStorage` under `texys-theme` with schema version `texys-theme-v = '3'`. Legacy visitors on `v = '2'` (or unset) migrate once to `'dark'`; returning users who explicitly switch back to `'light'` persist `'light'` across reloads. An inline script in `apps/web/index.html` sets `document.documentElement.dataset.theme` before React mounts to prevent any light-mode paint flash.
- **Deliberate restraint:** One signature animated centerpiece on `/` (`AutoTypingStage`); hairline structural dividers (`--color-border-subtle`) over noisy box grids; zero Unicode emojis in rendered UI; zero raw hex color literals in React components.

---

## 2. Semantic Color Tokens & `shadcn/ui` Collision Rule

All UI components must reference semantic CSS variables / Tailwind tokens (`bg-background`, `text-foreground`, `bg-accent`, etc.) instead of raw hex literals. Static tests enforce zero raw hex values in components and verify all **34 Light & Dark WCAG AA (`>= 4.5:1`) contrast pairs**.

### 2.1 Dark Default (`[data-theme='dark']`)

| Role | Hex / Value | CSS Variable | Intended Usage |
|------|-------------|--------------|----------------|
| Background | `#1E2022` | `--color-background` | Main canvas, editor ground |
| Card | `#272A2D` | `--color-card` | Elevated panels, sidebar, dialogs, menus |
| Primary Surface | `#313539` | `--color-primary` | Active editor line, pill tracks, subtle buttons |
| Secondary Surface | `#3D4247` | `--color-secondary` | Hover/pressed fills, selection surfaces |
| Muted Surface | `#2C3034` | `--color-muted` | Skeletons, fold placeholders |
| Foreground | `#F5F2EB` | `--color-foreground` | Primary copy & headings |
| Muted Foreground | `#B8B2A7` | `--color-muted-foreground` | Secondary copy, line numbers, metadata |
| Border | `#4B5056` | `--color-border` | Emphasized outlines, mockup frame |
| Border Subtle | `rgba(245, 242, 235, 0.12)` | `--color-border-subtle` | Hairline dividers |
| Accent / CTA | `#14B8A6` | `--color-accent` | Primary CTAs, Compile, active indicators |
| On Accent | `#091E1C` | `--color-on-accent` | Text/icons on `--color-accent` |
| Accent Foreground | `#5EEAD4` | `--color-accent-foreground` | Luminous teal ink on card/primary surfaces |
| Accent Soft / Select | `rgba(20, 184, 166, 0.18)` / `0.22` | `--color-accent-soft` / `--color-accent-select` | Splitter drag tint & `TeX` wordmark highlight |
| Success | `#34D399` | `--color-success` | Live compile dot, positive status |
| Destructive | `#C81E1E` | `--color-destructive` | Cancel compile & delete confirm CTAs |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Text on destructive fills |
| Destructive Foreground | `#FCA5A5` | `--color-destructive-foreground` | Error diagnostics & destructive menu labels |
| Warning | `#F59E0B` | `--color-warning` | Warning accents, SyncTeX border |
| Warning Foreground | `#FCD34D` | `--color-warning-foreground` | Metric highlights & warning labels |
| Focus Ring | `#5EEAD4` | `--color-ring` | Keyboard `focus-visible` ring & Toast Undo |
| PDF Page / Ink / Muted | `#FFFFFF` / `#1C1917` / `#57534E` | `--color-pdf-*` | Rendered white PDF sheet & mockup paper |
| PDF Backdrop | `#17191B` | `--color-pdf-backdrop` | Recessed well behind white PDF sheets |
| SyncTeX Highlight | `rgba(245, 158, 11, 0.22)` / `#F59E0B` | `--color-synctex-highlight*` | SyncTeX forward-jump highlight pulse |
| PDF Selection | `rgba(20, 184, 166, 0.32)` | `--color-pdf-selection` | PDF text layer selection |

### 2.2 Light Mode (`:root` — Warm Editorial Paper)

| Role | Hex / Value | CSS Variable | Intended Usage |
|------|-------------|--------------|----------------|
| Background | `#FAF8F3` | `--color-background` | Main canvas, editor ground |
| Card | `#FFFFFF` | `--color-card` | Elevated panels, sidebar, dialogs, menus |
| Primary Surface | `#F3EFE6` | `--color-primary` | Active editor line, pill tracks, subtle buttons |
| Secondary Surface | `#E6DFD1` | `--color-secondary` | Hover/pressed fills, selection surfaces |
| Muted Surface | `#EDE8DC` | `--color-muted` | Skeletons, fold placeholders |
| Foreground | `#1C1917` | `--color-foreground` | Primary copy & headings |
| Muted Foreground | `#57534E` | `--color-muted-foreground` | Secondary copy, line numbers, metadata |
| Border | `#D6CFC2` | `--color-border` | Emphasized outlines, mockup frame |
| Border Subtle | `rgba(28, 25, 23, 0.11)` | `--color-border-subtle` | Hairline dividers |
| Accent / CTA | `#0F766E` | `--color-accent` | Primary CTAs, Compile, active indicators |
| On Accent | `#FFFFFF` | `--color-on-accent` | Text/icons on `--color-accent` |
| Accent Foreground | `#0D665F` | `--color-accent-foreground` | Forest teal ink on card/primary surfaces |
| Accent Soft / Select | `rgba(15, 118, 110, 0.12)` / `0.14` | `--color-accent-soft` / `--color-accent-select` | Splitter drag tint & `TeX` wordmark highlight |
| Success | `#0F766E` | `--color-success` | Live compile dot, positive status |
| Destructive | `#C81E1E` | `--color-destructive` | Cancel compile & delete confirm CTAs |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Text on destructive fills |
| Destructive Foreground | `#B91C1C` | `--color-destructive-foreground` | Error diagnostics & destructive menu labels |
| Warning | `#D97706` | `--color-warning` | Warning accents, SyncTeX border |
| Warning Foreground | `#9A4307` | `--color-warning-foreground` | Metric highlights & warning labels |
| Focus Ring | `#0C5E58` | `--color-ring` | Keyboard `focus-visible` ring & Toast Undo |
| PDF Backdrop | `#EAE4D7` | `--color-pdf-backdrop` | Warm parchment well behind white PDF sheets |
| SyncTeX Highlight | `rgba(217, 119, 6, 0.18)` / `#D97706` | `--color-synctex-highlight*` | SyncTeX highlight pulse |
| PDF Selection | `rgba(15, 118, 110, 0.28)` | `--color-pdf-selection` | PDF text layer selection |

### 2.3 LaTeX Syntax Highlighting Tokens

| Token | Dark Default | Light Mode | LaTeX Construct |
|-------|--------------|------------|-----------------|
| `--color-syntax-keyword` | `#FBBF24` | `#9A3412` | `\begin`, `\end`, control keywords |
| `--color-syntax-command` | `#5EEAD4` | `#0F766E` | `\section`, `\input`, `\usepackage`, macros |
| `--color-syntax-comment` | `#A8A29E` | `#6B655D` | `%` line comments (italic) |
| `--color-syntax-math` | `#93C5FD` | `#1D4ED8` | Inline & display math environments |
| `--color-syntax-brace` | `#FDBA74` | `#B45309` | `{ }`, `[ ]` delimiters & options |
| `--color-syntax-string` | `#86EFAC` | `#15803D` | File paths, citation keys, package names |
| `--color-syntax-type` | `#67E8F9` | `#0E7490` | Environment names (`equation`, `document`, `abstract`) |
| `--color-syntax-invalid` | `#FCA5A5` | `#B91C1C` | Malformed syntax / lint errors |

### 2.4 `shadcn/ui` Base UI `base-luma` Token-Collision Rule

`apps/web` uses `shadcn/ui` configured with `base: "base"` (Base UI primitives), `style: "luma"`, and `iconLibrary: "phosphor"` under `@/*` (`apps/web/src/components/ui/*`). Stock `luma` assumes `--primary` is the brand CTA color and `--accent` is a neutral hover fill. In TeXys, `--color-primary` is a **subtle neutral surface**, `--color-accent` is **solid teal**, and `--color-accent-foreground` is **teal ink**.

To preserve all 34 WCAG AA contrast pairs in `tokens.css`:
- **Never** rewrite token meanings inside `tokens.css`.
- **CTAs & active toggles** (`Button` default, active `Switch`, default `Badge`) use `bg-accent text-on-accent`.
- **Hover / focus / active rows** (`SelectItem`, `DropdownMenuItem`, `ComboboxItem`, `CommandItem`, `SidebarMenuButton`, ghost/outline `Button` hover) use `bg-secondary text-foreground` — **never** `bg-accent text-accent-foreground` (~1.2–1.5:1 teal-on-teal), enforced by a static guard test in `apps/web/tests/toolbar.test.tsx`.
- **Dark-mode `outline` buttons:** Stock `buttonVariants` `outline` sets `dark:bg-transparent`. Always pair surface overrides explicitly (e.g., `bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary`).
- **Base UI composition:** Use the `render` prop (never `asChild`), `gap-*` (not `space-x-*`/`space-y-*`), `aria-modal="true"` on `DialogContent`/`AlertDialogContent`, and unwrap the first argument in `onCheckedChange`/`onOpenChange`/`onValueChange` so Base UI's `eventDetails` never leaks into callbacks.

---

## 3. Typography

| Role | Family | CSS Variable | Weights & Treatment |
|------|--------|--------------|---------------------|
| **Display / Wordmark / Headlines** | `STIX Two Text` (fallback `Georgia`, serif) | `--font-display` | Weights `400–700` (normal & italic), tracking `-0.02em`. Used for `BrandWordmark`, hero `h1`, section `h2`, modal/empty display titles, and mockup paper titles. |
| **UI & Body Prose** | `Plus Jakarta Sans` (fallback system sans) | `--font-sans` | Weights `400–700`. Body line-height `1.5–1.65`; guide prose capped at `max-w-[72ch]`. |
| **Code & Numeric Telemetry** | `JetBrains Mono` (fallback system mono) | `--font-mono` | Weights `400–700`, always paired with `.tabular-nums` for compile timers, page counts, zoom readouts, line numbers, and badge counters. |

- **Editor font sizing:** Controlled by `--editor-font-size` (`13px` default, user-adjustable `10px–28px`, persisted under `texys-editor-font-size`).

---

## 4. Spacing, Radii, Elevation & Iconography

- **Border radius tokens:** `--radius-sm` (`4px`), `--radius-md` (`6px`), `--radius-lg` (`8px`), `--radius-xl` (`12px`), with `rounded-[26px]` outer / `rounded-[17px]` inner nested framing on `AutoTypingStage`.
- **`ButtonGroup` radius parity:** When overriding `luma`'s pill `rounded-r-4xl!` on a compact `rounded-md` `ButtonGroup`, apply `[&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-md!` directly on `<ButtonGroup>`.
- **Shadow depths:** `--shadow-sm`, `--shadow-md`, `--shadow-lg` tuned separately for Light paper and Dark warm charcoal elevation.
- **Iconography:** `@phosphor-icons/react` exclusively. Zero Unicode emojis in rendered UI (`↔` U+2194 can match emoji checks — prefer `⇄` or Phosphor icons). Decorative icons carry `aria-hidden="true"`; icon-only buttons carry explicit `aria-label`. Never nest `<Spinner>` (`role="status"`) inside buttons or live status regions — use `<SpinnerGap className="animate-spin" aria-hidden="true" />` instead.

---

## 5. Motion Choreography (`motion`)

- **Root provider (`App.tsx`):** `<LazyMotion features={domMax} strict><MotionConfig reducedMotion="user">`. Uses `domMax` so shared-element `layoutId` animations run inside `strict` mode. Always import `m.*` (never `motion.*`).
- **Shared timing curve:** `[0.22, 1, 0.36, 1]` (`--ease-out-expo`) and spring `{ stiffness: 420, damping: 34, mass: 0.7 }`.
- **Shared-element pills & indicators:**
  - `SiteNavbar`: `layoutId="texys-nav-pill"` moving across `Overview`, `Speed`, `Compare`, `Guide`, and `Projects`.
  - `DiagnosticsDrawer`: `layoutId="diag-tab-indicator"` active teal underline across `Problems`, `Raw Log`, and `Engine Cache`.
- **Route transitions:** `RouteTransition` applies a subtle mount fade/lift (`opacity: 0 -> 1`, `y: 10 -> 0`, `220ms`) keyed by `route.path` without blocking lazy `Suspense` fallbacks.
- **`BrandWordmark.tsx`:**
  - `variant="hero"`: STIX Two Text `TeXys` with a teal selection rectangle + I-beam caret sweeping across `TeX` once on load, replayable on hover/click.
  - `variant="navbar"`: Compact static `--color-accent-select` highlight and `--color-accent-foreground` ink on `TeX`.
  - Reduced motion renders the static completed highlight with no sweep or caret blink.
- **`SplitWorkspace.tsx`:** Teal pill grip expands on hover/focus/drag (`h-8` → `h-14`). Width transitions (`transition-[width] duration-[180ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none`) are **disabled** whenever `draggingSide !== null` so pointer dragging has zero lag, and active only on discrete keyboard steps and double-click resets.
- **Reduced motion:** `@media (prefers-reduced-motion: reduce)` and `<MotionConfig reducedMotion="user">` collapse transitions, stop `AutoTypingStage` auto-cycling immediately at the completed preview, and hold SyncTeX highlights statically.

---

## 6. Route & Component Specifications

### 6.1 Landing Page (`/`) — [`LandingPage.tsx`](../apps/web/src/pages/LandingPage.tsx)

- **Shared `SiteNavbar`:** Sticky translucent bar (`bg-background/85 backdrop-blur-md`), `BrandWordmark` (`variant="navbar"`), center pill track with `layoutId`, GitHub link (via `resolveTeXysLinks()`), Light/Dark toggle, primary `Open Editor` CTA, and mobile `Sheet` drawer (`< md`). Prefetches `/editor`, `/projects`, and `/guide` on hover/focus.
- **Split Hero:**
  - Left column: kicker pill, single `h1` featuring `BrandWordmark` (`variant="hero"`), concise subtitle, `Start Writing` (`/editor`) + `Import .zip` (lazy-loads `zip-io` + `project-db` on file select), and trust line.
  - Right column: **`AutoTypingStage.tsx`** — nested rounded non-editable mockup cycling `pdfLaTeX`, `XeLaTeX`, and `SyncTeX` scenarios (`Typing…` → `Compiling…` → done status pill, teal compile beam, syntax-colored LaTeX pane, white STIX Two Text paper sheet). Pauses cleanly on hover/focus/tab click; renders completed output immediately under `prefers-reduced-motion`.
- **Below-the-fold:** 3-tile metric strip, `#speed` benchmark bars + architecture pillars, `#compare` horizontal-scroll editorial table, `#studio` capabilities, `#collab` GitHub workflow, `#self-host` callout, and MIT footer.
- **Bundle isolation:** `/` never statically imports `EditorPage`, `ProjectsPage`, `GuidePage`, `EditorPane`, `PdfPreviewPane`, `@codemirror/*`, `pdfjs-dist`, `@texys/engine-wasm`, `@siglum/engine`, `starters`, `zip-io`, `project-db`, `project-actions`, `project-sync-status`, `sync-*`, `webdav-*`, `github-*`, or heavy workspace shadcn modules (`sidebar`, `combobox`, `command`, `alert-dialog`, `dialog`, `select`).

### 6.2 Collaboration Guide (`/guide`) — [`GuidePage.tsx`](../apps/web/src/pages/GuidePage.tsx)

- Shares `SiteNavbar` (active pill on `Guide`).
- 2-column desktop layout with sticky section rail (mobile pill row / `Sheet`) and `max-w-[72ch]` prose column styled with `Card`, `Alert`, `Badge`, `Kbd`, `Separator`, and `Button`, covering GitHub PAT setup, repo workflows, Ignore-and-Preserve, and WebDAV coexistence.

### 6.3 Projects Dashboard (`/projects`) — [`ProjectsPage.tsx`](../apps/web/src/pages/ProjectsPage.tsx)

- **`SidebarProvider` + `Sidebar collapsible="offcanvas"`** (desktop rail & mobile `Sheet`): `BrandWordmark`, `New project` CTA, `Import .zip` / `Import from GitHub`, grouped filter buttons with count `Badge`s preserving all `DashboardFilter` buckets (**Sync:** `All`, `Local only`, `Synced`, `Unsynced`, `Conflict`, `Error`, plus additive **`github`** for GitHub-bound projects; **Engine:** `pdfLaTeX`, `XeLaTeX`), navigation links, and WebDAV/GitHub footer controls.
- **`SidebarInset`:** Sticky header with `SidebarTrigger`, `Breadcrumb`, `InputGroup` search (`Kbd` hint), `Select` sort control, `ToggleGroup` (Grid vs. List), theme toggle, and `Open Editor`.
- **Cards, rows & dialogs:** Semantic WebDAV vs. GitHub (`owner/repo@branch`) sync badges, `Empty` states, `AlertDialog` delete confirmations, and restyled `SyncDialog`, `ImportGitHubDialog`, and `GitHubConnectionForm`.

### 6.4 Three-Pane LaTeX IDE (`/editor`) — [`EditorPage.tsx`](../apps/web/src/pages/EditorPage.tsx)

- **Narrow-viewport guard (`< 1024px`):** shadcn `Card` + `Empty` screen offering `Back to Home` and `Continue anyway`.
- **`Toolbar.tsx` (`h-12`):** `BrandWordmark` home button, `/projects` (`SquaresFour`), searchable Base UI `Combobox` for `Active project` and `Main TeX file` (`.tex` only), `DropdownMenu` project actions (New, Rename `Dialog`, Import/Export `.zip`, Delete `AlertDialog`), Base UI `Select` for `TeX engine`, single `<span role="status">` telemetry pill (`SpinnerGap` while active), `Switch` auto-compile, `ButtonGroup` (`Compile` / `Cancel` + force rebuild menu), and tooltip-wrapped controls (`Command palette`, OSS link, `GitHub repository`, `Cloud sync`, theme toggle).
- **`EditorCommandPalette.tsx` (`Ctrl/Cmd+K`):** Lazy inside `/editor` — `Dialog` + `Command` palette searching files, projects (disambiguated by `id`), engines, Compile / Force full rebuild, Jump to PDF (reading `EditorPane`'s active cursor line via ref), Diagnostics toggle, GitHub / WebDAV dialogs, theme toggle, and route navigation. Never intercepts `Ctrl/Cmd+J` (SyncTeX) or `Ctrl/Cmd +/-/0` (isolated zoom).
- **`FileTree.tsx`:** Nested folders-first tree, `MAIN` `Badge`, `Field`/`FieldError` inline validation (`aria-describedby`), drag-and-drop uploads, and `AlertDialog` confirmation for both single-file and folder deletes (sole-`.tex` block + `mainFile` warning + 6 s Undo toast).
- **`EditorPane.tsx`:** CodeMirror 6 with Warm Editorial Paper LaTeX tokens, active-tab top teal hairline, `.cm-lint-marker-*` `content: none` overrides, `Jump to PDF` (`Ctrl/Cmd+J`), and isolated editor zoom (`10–28px`, `--editor-font-size`).
- **`PdfPreviewPane.tsx`:** `ButtonGroup` zoom bar + `Kbd` empty-state hint, `MIN_OUTPUT_SCALE = 2` supersampling (capped at `3×` DPR / `16M` pixels), double-buffered offscreen swap, `ring-1 ring-border-subtle` page framing (never `border`), copied `new Uint8Array(pdfBytes)`, cursor-anchored isolated zoom, and double-click inverse SyncTeX.
- **`AssetPreview.tsx`:** Semantic surface polish with `Badge`, `Button`, live font specimen preview, and XeLaTeX snippet copy.
- **`DiagnosticsDrawer.tsx`:** shadcn `Tabs` (`layoutId="diag-tab-indicator"`), `Badge` counts, `Item` clickable problem rows with missing-font/Biber hints, rAF-batched logs (5,000-line cap), cache stats, and `AlertDialog` confirmation before clearing all caches (`Clear .fmt cache` executes directly).
- **`GitHubProjectDialog.tsx`:** shadcn `Dialog`, `Tabs`, `FieldGroup`/`Field`, Base UI `Select` branch pickers, `Badge`, `Alert`, `Spinner`/`SpinnerGap`, and `AlertDialog` confirmations for dirty branch switches and unlinks — preserving Ignore-and-Preserve, WebDAV ⇄ GitHub mutual exclusivity, and Push block on `*.conflict-*` files.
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
