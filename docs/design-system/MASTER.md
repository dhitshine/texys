# TeXys Design System — Warm Editorial Paper

> **LOGIC:** When building or updating a specific page, first check [`docs/design-system/pages/[page-name].md`](./pages/landing.md).
> If a page override exists, its rules take precedence over this Master file. Otherwise, strictly follow the tokens and rules below.
> Source of truth in code: [`apps/web/src/styles/tokens.css`](../../apps/web/src/styles/tokens.css) and [`apps/web/src/index.css`](../../apps/web/src/index.css).

---

**Project:** TeXys  
**Updated:** 2026-12-28  
**Category:** Browser-Native LaTeX Editor & Academic Writing Studio  
**Theme Default:** Light-first (`:root`), with lifted warm charcoal Dark Mode (`[data-theme='dark']`)  
**Iconography:** Phosphor Icons (`@phosphor-icons/react`) — zero emojis as UI icons

---

## Global Rules

### Color Palette — Light Mode (Default, `:root`)

Warm alabaster paper surfaces paired with crisp white cards, deep espresso ink, forest teal primary actions, and warm amber editorial highlights.

| Role | Value | CSS Variable | Usage |
|------|-------|--------------|-------|
| Background | `#FAF8F3` | `--color-background` | Page canvas & editor background |
| Card | `#FFFFFF` | `--color-card` | Elevated panels, menus, file tree, tabs |
| Primary Surface | `#F3EFE6` | `--color-primary` | Active lines, pills, subtle interactive surfaces |
| Secondary Surface | `#E6DFD1` | `--color-secondary` | Selection & hover states |
| Muted Surface | `#EDE8DC` | `--color-muted` | Loading skeletons, badges |
| Foreground | `#1C1917` | `--color-foreground` | Primary body & heading ink |
| Muted Foreground | `#57534E` | `--color-muted-foreground` | Secondary copy, timestamps, line numbers |
| Border | `#D6CFC2` | `--color-border` | Structural outlines, inputs, stage frame |
| Border Subtle | `rgba(28, 25, 23, 0.11)` | `--color-border-subtle` | Hairline dividers & pane separators |
| Accent / CTA | `#0F766E` | `--color-accent` | Primary CTA buttons, Compile button, active tabs |
| On Accent | `#FFFFFF` | `--color-on-accent` | Text/icons inside accent fills (`5.47:1`) |
| Accent Foreground | `#0D665F` | `--color-accent-foreground` | Teal text & icons on light/primary surfaces |
| Success | `#0F766E` | `--color-success` | Live telemetry dot, verified comparison checks |
| Destructive | `#C81E1E` | `--color-destructive` | Cancel compile & delete confirmation buttons |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Text inside destructive buttons (`5.8:1`) |
| Destructive Foreground | `#B91C1C` | `--color-destructive-foreground` | Error diagnostics & destructive menu items |
| Warning | `#D97706` | `--color-warning` | Warning highlights & SyncTeX border |
| Warning Foreground | `#9A4307` | `--color-warning-foreground` | Warning labels & warm amber metric values |
| Focus Ring | `#0C5E58` | `--color-ring` | Visible keyboard focus outlines & Undo action |
| PDF Page / Ink / Backdrop | `#FFFFFF` / `#1C1917` / `#EAE4D7` | `--color-pdf-*` | Crisp white PDF sheet over warm parchment well |
| SyncTeX Highlight | `rgba(217, 119, 6, 0.18)` / `#D97706` | `--color-synctex-highlight*` | Forward jump highlight pulse on PDF canvas |

### Color Palette — Dark Mode (`[data-theme='dark']`)

Lifted, comfortable warm charcoal surfaces (never pitch-black `#000`/`#09090D`, no purple cast) with clear pane separation and calm warm ink for extended writing sessions.

| Role | Value | CSS Variable | Usage |
|------|-------|--------------|-------|
| Background | `#1E2022` | `--color-background` | Lifted warm charcoal canvas |
| Card | `#272A2D` | `--color-card` | Elevated panels, file tree, dialogs |
| Primary Surface | `#313539` | `--color-primary` | Active lines, pills, subtle interactive surfaces |
| Secondary Surface | `#3D4247` | `--color-secondary` | Selection & hover states |
| Muted Surface | `#2C3034` | `--color-muted` | Loading skeletons, badges |
| Foreground | `#F5F2EB` | `--color-foreground` | Warm alabaster ink |
| Muted Foreground | `#B8B2A7` | `--color-muted-foreground` | Secondary copy & gutters |
| Border | `#4B5056` | `--color-border` | Structural outlines & inputs |
| Border Subtle | `rgba(245, 242, 235, 0.12)` | `--color-border-subtle` | Hairline dividers |
| Accent / CTA | `#14B8A6` | `--color-accent` | Luminous teal CTA & active tabs |
| On Accent | `#091E1C` | `--color-on-accent` | Deep evergreen ink on teal CTA (`7.15:1`) |
| Accent Foreground | `#5EEAD4` | `--color-accent-foreground` | Soft mint-teal text & icons on dark surfaces |
| Success | `#34D399` | `--color-success` | Live telemetry dot & verified icons |
| Destructive | `#C81E1E` | `--color-destructive` | Cancel compile & delete confirmation buttons |
| On Destructive | `#FFFFFF` | `--color-on-destructive` | Text inside destructive buttons |
| Destructive Foreground | `#FCA5A5` | `--color-destructive-foreground` | Error diagnostics & destructive menu items |
| Warning | `#F59E0B` | `--color-warning` | Warning highlights & SyncTeX border |
| Warning Foreground | `#FCD34D` | `--color-warning-foreground` | Warning labels & warm gold metric values |
| Focus Ring | `#5EEAD4` | `--color-ring` | Visible keyboard focus outlines & Undo action |
| PDF Backdrop | `#17191B` | `--color-pdf-backdrop` | Gently recessed dark well behind white PDF sheet |
| SyncTeX Highlight | `rgba(245, 158, 11, 0.22)` / `#F59E0B` | `--color-synctex-highlight*` | Warm gold SyncTeX highlight pulse |

### Syntax Highlighting Tokens

| Token | Light Mode | Dark Mode |
|-------|------------|-----------|
| `--color-syntax-keyword` | `#9A3412` | `#FBBF24` |
| `--color-syntax-command` | `#0F766E` | `#5EEAD4` |
| `--color-syntax-comment` | `#6B655D` | `#A8A29E` |
| `--color-syntax-math` | `#1D4ED8` | `#93C5FD` |
| `--color-syntax-brace` | `#B45309` | `#FDBA74` |
| `--color-syntax-string` | `#15803D` | `#86EFAC` |
| `--color-syntax-type` | `#0E7490` | `#67E8F9` |
| `--color-syntax-invalid` | `#B91C1C` | `#FCA5A5` |

### Typography

- **Display / Editorial Headlines:** `Instrument Serif` (weight `400`, regular + italic, tight `-0.02em` tracking) — nods to LaTeX's print/typesetting heritage.
- **UI & Body Sans:** `Plus Jakarta Sans` (weights `400–700`) — crisp, readable geometric humanist sans for UI controls and body prose.
- **Code & Telemetry Mono:** `JetBrains Mono` (weights `400–700`, `tabular-nums`) — CodeMirror 6 editor, compile timers, zoom readouts, file paths.
- **Google Fonts:** Loaded in [`apps/web/index.html`](../../apps/web/index.html).

### Radii & Elevation

- **Radii:** `--radius-sm: 0.25rem`, `--radius-md: 0.375rem`, `--radius-lg: 0.5rem`, `--radius-xl: 0.75rem`.
- **Shadows:** Warm tinted elevation in Light Mode (`rgba(28, 25, 23, 0.06–0.11)`) and soft dark elevation in Dark Mode (`rgba(0, 0, 0, 0.28–0.44)`).

---

## Core Interaction & IDE Standards

- **PDF Preview Sharpness:** Render PDF.js canvases with a `>= 2×` minimum supersampling floor (`MIN_OUTPUT_SCALE = 2`, capped at `3×` DPR / `16M` pixels), atomic offscreen swap (zero white flash), `imageSmoothingEnabled = false`, and `ring-1` page borders (never `border-box` borders that shrink the canvas).
- **Isolated Pane Zoom:**
  - **LaTeX Editor:** `Ctrl/Cmd + scroll`, `Ctrl/Cmd` `+` / `-` / `0`, and compact `- / 13px / +` controls in the tab bar (`10px–28px`, persisted in `localStorage` under `texys-editor-font-size`), without zooming the browser viewport.
  - **PDF Preview:** Non-passive `Ctrl/Cmd + scroll` / trackpad pinch with cursor-anchored scroll preservation, plus `Ctrl/Cmd` `+` / `-` / `0` (Fit Width) when focused or hovered.
- **Motion:** Compositor-only (`transform`, `opacity`) using `--ease-out-expo: cubic-bezier(0.23, 1, 0.32, 1)`. Zero layout-shifting animations; editor workspace chrome remains instant and un-animated; all motion collapses cleanly under `prefers-reduced-motion: reduce`.
- **Accessibility:**
  - All 34 Light & Dark semantic token pairs are unit-tested to meet **WCAG AA (`>= 4.5:1`)** in [`apps/web/tests/toolbar.test.tsx`](../../apps/web/tests/toolbar.test.tsx).
  - Never use raw hex literals in React components (`LandingPage.tsx`, `App.tsx` are guarded by static tests); always consume semantic CSS variables.
  - Every icon-only button requires an explicit `aria-label`; all interactive elements require visible `focus-visible` rings and `cursor-pointer`.
  - Sequential heading hierarchy (`h1` → `h2` → `h3`), zero horizontal overflow across `375px`, `768px`, `1024px`, and `1440px`.
