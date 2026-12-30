import {
  ArrowRight,
  ArrowSquareOut,
  ArrowsClockwise,
  BookOpen,
  CheckCircle,
  Clock,
  Crosshair,
  FileCode,
  Folder,
  GitBranch,
  GithubLogo,
  Key,
  Lightning,
  Minus,
  Moon,
  Play,
  ShieldCheck,
  SpinnerGap,
  Sun,
  TextAa,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { resolveTeXysLinks, type TeXysLinks } from '../config/links';
import { Link, navigate } from '../router';

export interface LandingPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchEditor?: () => void;
  onPrefetchProjects?: () => void;
  onPrefetchGuide?: () => void;
}

type CellTone = 'good' | 'neutral' | 'limited';

interface ComparisonRow {
  capability: string;
  texys: { text: string; tone: CellTone };
  overleaf: { text: string; tone: CellTone };
  local: { text: string; tone: CellTone };
}

export type LandingLinks = TeXysLinks;

type StageScenarioId = 'fmt' | 'xelatex' | 'synctex';

interface StageCodeToken {
  text: string;
  tone: 'cmd' | 'kw' | 'brace' | 'str' | 'type' | 'math' | 'comment' | 'plain';
}

interface StageCodeLine {
  num: number;
  highlighted?: boolean;
  tokens: StageCodeToken[];
}

interface StageScenario {
  id: StageScenarioId;
  tabLabel: string;
  engineLabel: 'pdfLaTeX' | 'XeLaTeX';
  projectName: string;
  activeFile: string;
  secondaryFile: string;
  telemetryValue: string;
  telemetryLabel: string;
  files: Array<{ name: string; kind: 'file' | 'folder'; active?: boolean; indented?: boolean }>;
  codeLines: StageCodeLine[];
  paperTitle: string;
  paperAuthor: string;
  paperSection: string;
  paperBodyBefore: string;
  paperHighlight: string;
  paperFormula: string;
  paperFooterLeft: string;
  paperFooterRight: string;
}

export function resolveLandingLinks(env?: Record<string, unknown>): LandingLinks {
  return resolveTeXysLinks(env);
}

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const STAGE_SCENARIOS: readonly StageScenario[] = [
  {
    id: 'fmt',
    tabLabel: 'pdfLaTeX .fmt',
    engineLabel: 'pdfLaTeX',
    projectName: 'thesis-draft',
    activeFile: 'chapters/method.tex',
    secondaryFile: 'main.tex',
    telemetryValue: '180 ms',
    telemetryLabel: 'cached .fmt',
    files: [
      { name: 'main.tex', kind: 'file' },
      { name: 'preamble.tex', kind: 'file' },
      { name: 'custom.sty', kind: 'file' },
      { name: 'chapters/', kind: 'folder' },
      { name: 'method.tex', kind: 'file', active: true, indented: true },
      { name: 'refs.bib', kind: 'file' },
    ],
    codeLines: [
      {
        num: 1,
        tokens: [
          { text: '\\input', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: 'preamble', tone: 'str' },
          { text: '}', tone: 'brace' },
          { text: ' % pinned in L1 .fmt', tone: 'comment' },
        ],
      },
      {
        num: 2,
        tokens: [
          { text: '\\section', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: 'Incremental Compilation', tone: 'plain' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 3,
        tokens: [{ text: 'Only changed files cross the worker:', tone: 'plain' }],
      },
      {
        num: 4,
        highlighted: true,
        tokens: [
          { text: '\\begin', tone: 'kw' },
          { text: '{', tone: 'brace' },
          { text: 'equation', tone: 'type' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 5,
        highlighted: true,
        tokens: [{ text: '  T_w = T_{\\text{fmt}} + T_{\\text{body}}', tone: 'math' }],
      },
      {
        num: 6,
        highlighted: true,
        tokens: [
          { text: '\\end', tone: 'kw' },
          { text: '{', tone: 'brace' },
          { text: 'equation', tone: 'type' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 7,
        tokens: [
          { text: 'Citations stay warm via ', tone: 'plain' },
          { text: '\\cite', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: 'knuth1984', tone: 'str' },
          { text: '}', tone: 'brace' },
          { text: '.', tone: 'plain' },
        ],
      },
    ],
    paperTitle: 'Incremental Format Caching in WebAssembly',
    paperAuthor: 'TeXys Research Group',
    paperSection: '2. Incremental Compilation',
    paperBodyBefore: 'Only changed files are sent to the worker. The preamble stays cached:',
    paperHighlight: 'T_warm = T_fmt + T_body (21.6× faster)',
    paperFormula: 'Δ(S_t) = { f ∈ S_t | sha256(f) ≠ h_{t-1}(f) }',
    paperFooterLeft: 'Zero white flash',
    paperFooterRight: '2× crisp canvas',
  },
  {
    id: 'xelatex',
    tabLabel: 'XeLaTeX Fonts',
    engineLabel: 'XeLaTeX',
    projectName: 'unicode-monograph',
    activeFile: 'main.tex',
    secondaryFile: 'fonts/DejaVuSans.ttf',
    telemetryValue: '360 ms',
    telemetryLabel: 'XeLaTeX',
    files: [
      { name: 'main.tex', kind: 'file', active: true },
      { name: 'fonts/', kind: 'folder' },
      { name: 'DejaVuSans.ttf', kind: 'file', indented: true },
      { name: 'figures/', kind: 'folder' },
      { name: 'diagram.pdf', kind: 'file', indented: true },
    ],
    codeLines: [
      {
        num: 1,
        tokens: [
          { text: '\\documentclass', tone: 'cmd' },
          { text: '[11pt]', tone: 'brace' },
          { text: '{', tone: 'brace' },
          { text: 'article', tone: 'type' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 2,
        tokens: [
          { text: '\\usepackage', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: 'fontspec', tone: 'str' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 3,
        highlighted: true,
        tokens: [
          { text: '\\setmainfont', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: 'DejaVuSans', tone: 'str' },
          { text: '}', tone: 'brace' },
          { text: '[Path=fonts/]', tone: 'brace' },
        ],
      },
      {
        num: 4,
        tokens: [
          { text: '\\begin', tone: 'kw' },
          { text: '{', tone: 'brace' },
          { text: 'document', tone: 'type' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 5,
        highlighted: true,
        tokens: [{ text: 'Unicode: α, β, Ω — café & Größe.', tone: 'plain' }],
      },
      {
        num: 6,
        tokens: [{ text: '∀ x ∈ ℝ, ∃ ε > 0 : |x − y| ≤ ε', tone: 'math' }],
      },
      {
        num: 7,
        tokens: [
          { text: '\\end', tone: 'kw' },
          { text: '{', tone: 'brace' },
          { text: 'document', tone: 'type' },
          { text: '}', tone: 'brace' },
        ],
      },
    ],
    paperTitle: 'Unicode Typography with Project Fonts',
    paperAuthor: 'TeXys XeLaTeX Studio',
    paperSection: 'Custom OpenType & TrueType',
    paperBodyBefore: 'Uploaded .ttf and .otf files are added to fontconfig in the worker:',
    paperHighlight: 'α, β, Ω — Привет, мир — café & Größe',
    paperFormula: '∀ x ∈ ℝ, ∃ ε > 0 : |x − y| ≤ ε',
    paperFooterLeft: 'Warm VFS',
    paperFooterRight: 'Single final xdvipdfmx',
  },
  {
    id: 'synctex',
    tabLabel: 'SyncTeX Jump',
    engineLabel: 'pdfLaTeX',
    projectName: 'zip-import',
    activeFile: 'chapters/results.tex',
    secondaryFile: 'main.tex',
    telemetryValue: 'Line 14',
    telemetryLabel: 'SyncTeX',
    files: [
      { name: 'main.tex', kind: 'file' },
      { name: 'chapters/', kind: 'folder' },
      { name: 'intro.tex', kind: 'file', indented: true },
      { name: 'results.tex', kind: 'file', active: true, indented: true },
      { name: 'tables.tex', kind: 'file', indented: true },
    ],
    codeLines: [
      {
        num: 11,
        tokens: [
          { text: '\\section', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: 'Measured Benchmarks', tone: 'plain' },
          { text: '}', tone: 'brace' },
        ],
      },
      {
        num: 12,
        tokens: [{ text: '% Ctrl/Cmd+J jumps to exact PDF line', tone: 'comment' }],
      },
      {
        num: 13,
        tokens: [{ text: 'Warm edits keep 1-to-1 line alignment', tone: 'plain' }],
      },
      {
        num: 14,
        highlighted: true,
        tokens: [
          { text: 'after preamble caching via ', tone: 'plain' },
          { text: '\\texttt', tone: 'cmd' },
          { text: '{', tone: 'brace' },
          { text: '.fmt', tone: 'str' },
          { text: '}', tone: 'brace' },
          { text: '.', tone: 'plain' },
        ],
      },
      {
        num: 15,
        tokens: [{ text: 'Double-click any PDF line to jump back.', tone: 'plain' }],
      },
    ],
    paperTitle: 'ZIP Archive Import',
    paperAuthor: 'Bidirectional SyncTeX',
    paperSection: '4. Measured Benchmarks',
    paperBodyBefore:
      'Stripped preamble lines are replaced with comment newlines to keep line numbers aligned:',
    paperHighlight: 'after preamble caching via .fmt.',
    paperFormula: 'Editor line 14  <->  PDF page 1 (x: 72pt, y: 214pt)',
    paperFooterLeft: 'Ctrl/Cmd+J: editor to PDF',
    paperFooterRight: 'Double-click: PDF to editor',
  },
];

const TOKEN_TONE_CLASS: Record<StageCodeToken['tone'], string> = {
  cmd: 'text-syntax-command',
  kw: 'text-syntax-keyword',
  brace: 'text-syntax-brace',
  str: 'text-syntax-string',
  type: 'text-syntax-type',
  math: 'text-syntax-math',
  comment: 'text-syntax-comment italic',
  plain: 'text-foreground',
};

const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    capability: 'Compile timeout',
    texys: { text: 'None (runs locally in your browser)', tone: 'good' },
    overleaf: { text: 'Free tier timeout limit', tone: 'limited' },
    local: { text: 'None', tone: 'good' },
  },
  {
    capability: 'Setup and install size',
    texys: { text: 'No install (loads packages on demand)', tone: 'good' },
    overleaf: { text: 'No install', tone: 'good' },
    local: { text: 'Multi-GB TeX Live install', tone: 'limited' },
  },
  {
    capability: 'Repeat body edit speed',
    texys: { text: '0.6 s with cached .fmt (21.6× faster)', tone: 'good' },
    overleaf: { text: 'Cloud queue and full preamble', tone: 'limited' },
    local: { text: 'Fast with manual scripts', tone: 'neutral' },
  },
  {
    capability: 'Engines',
    texys: { text: 'pdfLaTeX and XeLaTeX (TeX Live 2026)', tone: 'good' },
    overleaf: { text: 'pdfLaTeX, XeLaTeX, LuaLaTeX', tone: 'good' },
    local: { text: 'All TeX Live engines', tone: 'good' },
  },
  {
    capability: 'Custom fonts',
    texys: { text: 'Upload .ttf or .otf for XeLaTeX', tone: 'good' },
    overleaf: { text: 'Yes', tone: 'good' },
    local: { text: 'Yes', tone: 'good' },
  },
  {
    capability: 'Offline usage',
    texys: { text: 'In-session offline rebuilds (OPFS)', tone: 'good' },
    overleaf: { text: 'No, always online', tone: 'limited' },
    local: { text: 'Yes', tone: 'good' },
  },
  {
    capability: 'Data storage',
    texys: { text: 'Your browser (IndexedDB and OPFS)', tone: 'good' },
    overleaf: { text: 'Cloud servers', tone: 'neutral' },
    local: { text: 'Your disk', tone: 'good' },
  },
  {
    capability: 'GitHub & team workflow',
    texys: { text: 'Free per-project GitHub Push/Pull & branches', tone: 'good' },
    overleaf: { text: 'Git sync requires paid plan', tone: 'limited' },
    local: { text: 'Full local Git CLI', tone: 'good' },
  },
  {
    capability: 'ZIP import and export',
    texys: { text: 'Import and export .zip', tone: 'good' },
    overleaf: { text: 'Import and export', tone: 'good' },
    local: { text: 'Manual zip and unzip', tone: 'neutral' },
  },
  {
    capability: 'License and self-hosting',
    texys: { text: 'MIT, static hosting without COOP/COEP', tone: 'good' },
    overleaf: { text: 'AGPL server or paid cloud', tone: 'neutral' },
    local: { text: 'LPPL or GPL distributions', tone: 'neutral' },
  },
];

const ARCHITECTURE_PILLARS = [
  {
    metric: 'L1 RAM (2) / L2 OPFS (250 MB)',
    title: 'Multi-File .fmt Caching',
    body: 'Hashes preamble.tex, \\input chains, and local .cls or .sty files into reusable pdfLaTeX format snapshots. Stripped preamble lines are replaced with comment newlines so diagnostics and SyncTeX keep 1-to-1 line numbers.',
  },
  {
    metric: 'SHA-256 deltas / Max 3 passes',
    title: 'Warm VFS & Smart Passes',
    body: 'Sends only changed file hashes to the worker and keeps .aux and .bbl state warm. Skips BibTeX when citations did not change, skips xdvipdfmx before the final pass, and reuses cached PDFs when nothing changed.',
  },
  {
    metric: 'Zero SharedArrayBuffer lock-in',
    title: 'Lazy TeX Live 2026 Offline Cache',
    body: 'Loads TeX Live 2026 bundles and CTAN packages on demand from a configurable CDN. Cached bundles and formats stay in worker storage for offline rebuilds, with no COOP or COEP headers.',
  },
] as const;

const STUDIO_HIGHLIGHTS = [
  {
    icon: TextAa,
    title: 'pdfLaTeX and XeLaTeX',
    body: 'Switch engines per project. Upload .ttf, .otf, .ttc, or .pfb fonts and get a hint when a font is missing.',
  },
  {
    icon: Crosshair,
    title: 'Zoom and Bidirectional SyncTeX',
    body: 'Renders PDFs at 2× or higher. Zoom the editor and PDF preview separately with Ctrl/Cmd + scroll. Press Ctrl/Cmd+J or double-click to jump between source and PDF.',
  },
  {
    icon: UploadSimple,
    title: 'ZIP, WebDAV & GitHub Sync',
    body: 'Import .zip archives into IndexedDB, mirror personal projects via optional WebDAV, or bind papers directly to GitHub repos and subfolders with zero server lock-in.',
  },
] as const;

const COLLAB_WORKFLOW_STEPS = [
  {
    icon: Key,
    title: 'Connect a GitHub PAT or import public repos',
    body: 'Generate a Fine-grained PAT (Contents: Read and write) or Classic PAT via built-in setup links. Public repositories import read-only with no token.',
  },
  {
    icon: GitBranch,
    title: 'Bind a whole repo or a subfolder Base Path',
    body: 'Sync a dedicated paper repository, target paper/ inside a code monorepo, or keep cv/ and cover-letter/ separate in one personal repo.',
  },
  {
    icon: ArrowsClockwise,
    title: 'Branch, review diffs, and Push atomic commits',
    body: 'Create feature branches carrying your local edits, inspect Added/Modified/Deleted files before committing, and review Pull Requests on GitHub.',
  },
  {
    icon: ShieldCheck,
    title: 'Conflict-safe Pull & Ignore-and-Preserve',
    body: 'Diverged edits become local Conflict Copies (Push stays blocked until resolved). CI workflows, .gitignore, submodules, and LFS files are never deleted.',
  },
] as const;

function renderToneIcon(tone: CellTone) {
  if (tone === 'good') {
    return (
      <CheckCircle
        size={15}
        weight="fill"
        className="mt-0.5 shrink-0 text-success"
        aria-hidden="true"
      />
    );
  }
  if (tone === 'limited') {
    return (
      <Clock size={15} className="mt-0.5 shrink-0 text-warning-foreground" aria-hidden="true" />
    );
  }
  return <Minus size={15} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function LiveTypesettingStage() {
  const [activeIndex, setActiveIndex] = useState(0);
  const [beamTick, setBeamTick] = useState(0);
  const [paused, setPaused] = useState(false);

  const scenario = STAGE_SCENARIOS[activeIndex] ?? STAGE_SCENARIOS[0];

  useEffect(() => {
    if (paused || typeof window === 'undefined') return;
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % STAGE_SCENARIOS.length);
      setBeamTick((prev) => prev + 1);
    }, 4800);

    return () => window.clearInterval(timer);
  }, [paused]);

  function handleSelectScenario(index: number) {
    setPaused(true);
    setActiveIndex(index);
    setBeamTick((prev) => prev + 1);
  }

  return (
    <div
      className="relative mx-auto mt-8 max-w-5xl text-left sm:mt-11"
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div
        aria-hidden="true"
        className="texys-anim-glow pointer-events-none absolute -inset-x-6 -top-8 bottom-8 -z-10 rounded-[2rem] bg-accent/10 blur-3xl"
      />

      <figure
        aria-label="Interactive preview of the TeXys three-pane LaTeX studio demonstrating fast cached format compilation, XeLaTeX custom fonts, and bidirectional SyncTeX."
        className="texys-anim-stage min-w-0 overflow-hidden rounded-2xl border border-border bg-card shadow-[var(--shadow-lg)]"
      >
        <div className="relative flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-primary/90 px-3.5 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold tracking-tight text-foreground">
              <Lightning
                size={13}
                weight="fill"
                className="text-accent-foreground"
                aria-hidden="true"
              />
              <span>TeXys</span>
            </span>
            <span
              className="hidden h-3.5 w-px bg-border-subtle sm:inline-block"
              aria-hidden="true"
            />
            <span className="hidden truncate font-mono text-xs text-muted-foreground sm:inline">
              {scenario.projectName}
            </span>
            <span className="rounded-md border border-border-subtle bg-card px-2 py-0.5 font-mono text-[11px] font-medium text-foreground">
              {scenario.engineLabel}
            </span>
          </div>

          <div
            role="tablist"
            aria-label="Workspace preview modes"
            className="flex items-center gap-1 rounded-lg border border-border-subtle bg-background/80 p-0.5"
          >
            {STAGE_SCENARIOS.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => handleSelectScenario(idx)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors duration-150 ${
                    selected
                      ? 'bg-accent text-on-accent'
                      : 'text-muted-foreground hover:bg-primary hover:text-foreground'
                  } ${focusRingClass}`}
                >
                  {item.tabLabel}
                </button>
              );
            })}
          </div>

          <div className="hidden items-center gap-2 md:flex" aria-hidden="true">
            <span className="inline-flex items-center gap-2 rounded-md border border-border-subtle bg-card px-2.5 py-1 font-mono text-[11px] font-medium text-foreground tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
              <span>{scenario.telemetryValue}</span>
              <span className="h-3 w-px bg-border-subtle" />
              <span className="text-muted-foreground">{scenario.telemetryLabel}</span>
            </span>
            <span className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11px] font-semibold text-on-accent">
              <Play size={10} weight="fill" />
              <span>Compile</span>
            </span>
          </div>

          <div
            key={beamTick}
            aria-hidden="true"
            className="texys-compile-beam pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-accent"
          />
        </div>

        <div
          key={scenario.id}
          aria-hidden="true"
          className="texys-stage-swap grid min-w-0 grid-cols-1 sm:grid-cols-12"
        >
          <div className="hidden border-r border-border-subtle bg-card p-3.5 text-left sm:col-span-3 sm:block">
            <p className="mb-2.5 px-2 text-xs font-medium text-muted-foreground">Project files</p>
            <ul className="space-y-1 font-mono text-xs">
              {scenario.files.map((entry) => (
                <li
                  key={entry.name}
                  className={`flex items-center gap-1.5 rounded-md px-2 py-1 ${
                    entry.indented ? 'pl-5' : ''
                  } ${entry.active ? 'bg-primary text-foreground' : 'text-muted-foreground'}`}
                >
                  {entry.kind === 'folder' ? (
                    <Folder size={13} className="shrink-0 text-accent-foreground" />
                  ) : (
                    <FileCode
                      size={13}
                      className={`shrink-0 ${entry.active ? 'text-accent-foreground' : ''}`}
                    />
                  )}
                  <span className="truncate">{entry.name}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0 border-b border-border-subtle bg-background p-4 text-left sm:col-span-5 sm:border-b-0 sm:border-r">
            <div className="mb-3 flex items-center justify-between gap-2 border-b border-border-subtle pb-2 font-mono text-[11px] text-muted-foreground">
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate rounded-sm bg-card px-2 py-0.5 text-foreground">
                  {scenario.activeFile}
                </span>
                <span className="hidden truncate md:inline">{scenario.secondaryFile}</span>
              </div>
              <span className="shrink-0 text-[10px] text-muted-foreground tabular-nums">13px</span>
            </div>

            <pre className="overflow-x-auto font-mono text-[11px] leading-6 sm:text-xs sm:leading-6 tabular-nums">
              <code>
                {scenario.codeLines.map((line) => (
                  <span
                    key={line.num}
                    className={`block rounded-sm px-1.5 ${line.highlighted ? 'bg-primary' : ''}`}
                  >
                    <span className="mr-3 inline-block w-4 select-none text-right text-muted-foreground">
                      {line.num}
                    </span>
                    {(() => {
                      let offset = 0;
                      return line.tokens.map((tok) => {
                        const key = `${line.num}:${offset}:${tok.tone}`;
                        offset += tok.text.length;
                        return (
                          <span key={key} className={TOKEN_TONE_CLASS[tok.tone]}>
                            {tok.text}
                          </span>
                        );
                      });
                    })()}
                  </span>
                ))}
              </code>
            </pre>
          </div>

          <div className="flex min-w-0 items-center justify-center bg-pdf-backdrop p-4 sm:col-span-4 sm:p-5">
            <div className="w-full max-w-[270px] rounded-sm bg-pdf-page px-4 pb-5 pt-4 text-left text-pdf-ink shadow-[var(--shadow-md)] ring-1 ring-border-subtle">
              <div className="border-b border-pdf-ink/10 pb-2.5 text-center">
                <div className="font-[family-name:var(--font-display)] text-base leading-tight text-pdf-ink">
                  {scenario.paperTitle}
                </div>
                <div className="mt-1 text-[10px] text-pdf-muted">{scenario.paperAuthor}</div>
              </div>

              <div className="mt-3 space-y-2">
                <div className="text-[10px] font-semibold text-pdf-ink">
                  {scenario.paperSection}
                </div>
                <p className="text-[10px] leading-relaxed text-pdf-muted">
                  {scenario.paperBodyBefore}
                </p>

                <div className="rounded-sm border border-synctex-highlight-border bg-synctex-highlight px-2 py-1.5 font-mono text-[10px] font-medium text-pdf-ink">
                  {scenario.paperHighlight}
                </div>

                <div className="rounded-sm bg-pdf-ink/5 px-2 py-1.5 text-center font-mono text-[9.5px] text-pdf-ink">
                  {scenario.paperFormula}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-pdf-ink/10 pt-2 text-[9px] text-pdf-muted">
                  <span>{scenario.paperFooterLeft}</span>
                  <span>{scenario.paperFooterRight}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <figcaption className="sr-only">
          Interactive TeXys studio preview showing live LaTeX editing, cached format compilation,
          custom XeLaTeX fonts, and synchronized PDF preview.
        </figcaption>
      </figure>

      <div className="texys-anim-cta mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border-subtle bg-card px-4 py-3.5 shadow-[var(--shadow-sm)]">
          <div className="font-mono text-base font-semibold text-warning-foreground tabular-nums">
            0.6 s
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Warm .fmt body edit (21× faster than cold)
          </div>
        </div>
        <div className="rounded-xl border border-border-subtle bg-card px-4 py-3.5 shadow-[var(--shadow-sm)]">
          <div className="font-mono text-base font-semibold text-warning-foreground tabular-nums">
            2× crisp
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Supersampled PDF with isolated pane zoom
          </div>
        </div>
        <div className="rounded-xl border border-border-subtle bg-card px-4 py-3.5 shadow-[var(--shadow-sm)]">
          <div className="font-mono text-base font-semibold text-warning-foreground tabular-nums">
            0 timeouts
          </div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            Local WebAssembly engine, no cloud paywall
          </div>
        </div>
      </div>
    </div>
  );
}

async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('Could not read file bytes.'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file bytes.'));
    reader.readAsArrayBuffer(file);
  });
}

export function LandingPage({
  theme,
  onToggleTheme,
  onPrefetchEditor,
  onPrefetchProjects,
  onPrefetchGuide,
}: LandingPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const benchmarkRef = useRef<HTMLDivElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [barsVisible, setBarsVisible] = useState(false);
  const { repoUrl, selfHostGuideUrl } = resolveLandingLinks();

  useEffect(() => {
    const el = benchmarkRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setBarsVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setBarsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  function triggerPrefetch() {
    onPrefetchEditor?.();
  }

  async function handleZipSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setImportError(null);
    setIsImporting(true);

    try {
      const bytes = await readFileBytes(file);
      const [{ importProjectZip }, { createProjectStore }] = await Promise.all([
        import('../services/zip-io.js'),
        import('../store/project-db.js'),
      ]);

      const imported = await importProjectZip(bytes, file.name);
      const now = Date.now();
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `project-${crypto.randomUUID()}`
          : `project-${now}-${Math.random().toString(36).slice(2, 8)}`;

      const store = createProjectStore();
      await store.saveProject({
        meta: {
          id,
          name: imported.name,
          engine: imported.engine,
          mainFile: imported.mainFile,
          autoCompile: true,
          createdAt: now,
          updatedAt: now,
        },
        files: imported.files,
      });

      navigate('/editor', { projectId: id });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Could not import the selected ZIP archive.';
      setImportError(`Failed to import ZIP: ${message}`);
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
          >
            <Lightning
              size={16}
              weight="fill"
              className="text-accent-foreground"
              aria-hidden="true"
            />
            <span className="font-mono text-sm font-semibold tracking-tight">TeXys</span>
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            <a
              href="#speed"
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Speed
            </a>
            <a
              href="#compare"
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Compare
            </a>
            <a
              href="#collab"
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              GitHub Sync
            </a>
            <a
              href="#studio"
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Studio
            </a>
            <a
              href="#self-host"
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Self-Host
            </a>
            <Link
              to="/guide"
              onPointerEnter={() => onPrefetchGuide?.()}
              onFocus={() => onPrefetchGuide?.()}
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Guide
            </Link>
            <Link
              to="/projects"
              onPointerEnter={() => onPrefetchProjects?.()}
              onFocus={() => onPrefetchProjects?.()}
              className={`rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Projects
            </Link>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {repoUrl && (
              <a
                href={repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="GitHub repository"
                title="View TeXys source code on GitHub"
                className={`inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border-subtle bg-card px-2 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-primary sm:px-2.5 ${focusRingClass}`}
              >
                <GithubLogo size={15} aria-hidden="true" />
                <span className="hidden sm:inline">GitHub</span>
              </a>
            )}

            <button
              type="button"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={onToggleTheme}
              className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-card text-foreground transition-colors duration-150 hover:border-border hover:bg-primary ${focusRingClass}`}
            >
              {theme === 'dark' ? (
                <Sun size={16} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>

            <Link
              to="/projects"
              onPointerEnter={() => onPrefetchProjects?.()}
              onFocus={() => onPrefetchProjects?.()}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border border-border-subtle bg-card px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-primary md:hidden ${focusRingClass}`}
            >
              Projects
            </Link>

            <Link
              to="/editor"
              onPointerEnter={triggerPrefetch}
              onFocus={triggerPrefetch}
              className={`texys-press-btn inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md bg-accent px-3.5 text-xs font-semibold text-on-accent hover:opacity-95 ${focusRingClass}`}
            >
              Open Editor
            </Link>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="border-b border-border-subtle">
          <div className="mx-auto max-w-[1280px] px-4 pb-16 pt-10 text-center sm:px-6 sm:pb-20 sm:pt-14 lg:px-8 lg:pt-16">
            <h1 className="texys-anim-lead mx-auto max-w-4xl font-[family-name:var(--font-display)] text-5xl font-normal leading-[1.02] tracking-[-0.02em] text-foreground sm:text-7xl lg:text-[5.25rem]">
              TeXys — a fast LaTeX editor in your browser.
            </h1>

            <p className="texys-anim-sub mx-auto mt-6 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Write multi-file pdfLaTeX and XeLaTeX projects. TeXys compiles them with TeX Live 2026
              in WebAssembly inside a Web Worker and saves projects in your browser.
            </p>

            <div className="texys-anim-cta mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Link
                to="/editor"
                onPointerEnter={triggerPrefetch}
                onFocus={triggerPrefetch}
                className={`texys-press-btn inline-flex h-12 w-full cursor-pointer items-center justify-center rounded-lg bg-accent px-6 text-sm font-semibold text-on-accent shadow-[var(--shadow-sm)] hover:opacity-95 sm:w-auto ${focusRingClass}`}
              >
                Start Writing
              </Link>

              <button
                type="button"
                disabled={isImporting}
                onClick={() => fileInputRef.current?.click()}
                className={`texys-press-btn inline-flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-6 text-sm font-semibold text-foreground hover:bg-primary disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto ${focusRingClass}`}
              >
                {isImporting ? (
                  <SpinnerGap size={16} className="animate-spin" aria-hidden="true" />
                ) : (
                  <UploadSimple size={16} aria-hidden="true" />
                )}
                <span>{isImporting ? 'Importing ZIP...' : 'Import .zip'}</span>
              </button>

              <input
                ref={fileInputRef}
                type="file"
                accept=".zip,application/zip"
                className="hidden"
                tabIndex={-1}
                aria-label="Import ZIP archive"
                onChange={(event) => void handleZipSelected(event)}
              />
            </div>

            {importError && (
              <div
                role="alert"
                className="mx-auto mt-4 flex max-w-xl items-start gap-2 rounded-lg border border-destructive/50 bg-destructive/10 px-3.5 py-2.5 text-left text-xs text-destructive-foreground"
              >
                <WarningCircle
                  size={16}
                  weight="fill"
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <span>{importError}</span>
              </div>
            )}

            <div className="texys-anim-cta mx-auto mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-muted-foreground">
              <span>MIT license</span>
              <span>TeX Live 2026 in WebAssembly</span>
              <span>No account needed</span>
            </div>

            <LiveTypesettingStage />
          </div>
        </section>

        <section id="speed" className="scroll-mt-16 border-b border-border-subtle py-16 sm:py-24">
          <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:gap-16 lg:px-8">
            <div className="lg:col-span-5" ref={benchmarkRef}>
              <h2 className="font-[family-name:var(--font-display)] text-4xl font-normal leading-tight tracking-[-0.02em] text-foreground sm:text-5xl">
                Repeat compiles skip the preamble.
              </h2>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
                Most browser TeX runners re-parse the preamble on every save. TeXys caches it in a
                .fmt snapshot and sends only changed files to the worker.
              </p>

              <div className="mt-8 space-y-5 border-t border-border-subtle pt-6">
                <div>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-muted-foreground">
                      Cold compile of a multi-file paper
                    </span>
                    <span className="font-mono text-muted-foreground tabular-nums">13.9 s</span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary">
                    <div
                      style={{ transform: barsVisible ? 'scaleX(1)' : 'scaleX(0)' }}
                      className="texys-bar-track-fill h-full w-full rounded-full bg-border"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-semibold text-foreground">
                      Body edit with cached .fmt
                    </span>
                    <span className="font-mono font-semibold text-accent-foreground tabular-nums">
                      0.6 s (21.6× faster)
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary">
                    <div
                      style={{ transform: barsVisible ? 'scaleX(0.06)' : 'scaleX(0)' }}
                      className="texys-bar-track-fill h-full w-full rounded-full bg-accent"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-baseline justify-between text-xs">
                    <span className="font-medium text-foreground">
                      Reopen with no changes (cached PDF)
                    </span>
                    <span className="font-mono font-medium text-success tabular-nums">
                      &lt; 50 ms
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary">
                    <div
                      style={{ transform: barsVisible ? 'scaleX(0.02)' : 'scaleX(0)' }}
                      className="texys-bar-track-fill h-full w-full rounded-full bg-success"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="divide-y divide-border-subtle lg:col-span-7">
              {ARCHITECTURE_PILLARS.map((pillar) => (
                <article key={pillar.title} className="py-6 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-lg font-semibold tracking-tight text-foreground">
                      {pillar.title}
                    </h3>
                    <span className="text-xs font-medium text-accent-foreground tabular-nums">
                      {pillar.metric}
                    </span>
                  </div>
                  <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                    {pillar.body}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="compare"
          className="scroll-mt-16 border-b border-border-subtle bg-card/45 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="font-[family-name:var(--font-display)] text-4xl font-normal leading-tight tracking-[-0.02em] text-foreground sm:text-5xl">
                How TeXys compares.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
                TeXys runs in the browser with no install. The table lists where it differs from
                Overleaf and a local TeX Live setup.
              </p>
            </div>

            <div className="mt-10 overflow-x-auto rounded-xl border border-border-subtle bg-card">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-border-subtle bg-primary/70">
                    <th
                      scope="col"
                      className="w-1/4 px-4 py-3.5 text-xs font-semibold text-muted-foreground"
                    >
                      Capability
                    </th>
                    <th
                      scope="col"
                      className="w-1/4 border-x border-accent/35 border-t-2 border-t-accent bg-card px-4 py-3.5 font-mono text-xs font-semibold text-accent-foreground"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Lightning size={14} weight="fill" aria-hidden="true" />
                        <span>TeXys</span>
                      </span>
                    </th>
                    <th
                      scope="col"
                      className="w-1/4 px-4 py-3.5 text-xs font-semibold text-foreground"
                    >
                      Overleaf Free
                    </th>
                    <th
                      scope="col"
                      className="w-1/4 px-4 py-3.5 text-xs font-semibold text-foreground"
                    >
                      Local TeX Live
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {COMPARISON_ROWS.map((row) => (
                    <tr
                      key={row.capability}
                      className="transition-colors duration-150 hover:bg-primary/40"
                    >
                      <th scope="row" className="px-4 py-3.5 font-medium text-foreground">
                        {row.capability}
                      </th>
                      <td className="border-x border-accent/25 bg-accent/5 px-4 py-3.5 text-foreground">
                        <span className="flex items-start gap-2">
                          {renderToneIcon(row.texys.tone)}
                          <span>{row.texys.text}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-muted-foreground">
                        <span className="flex items-start gap-2">
                          {renderToneIcon(row.overleaf.tone)}
                          <span>{row.overleaf.text}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3.5 text-muted-foreground">
                        <span className="flex items-start gap-2">
                          {renderToneIcon(row.local.tone)}
                          <span>{row.local.text}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        <section id="collab" className="scroll-mt-16 border-b border-border-subtle py-16 sm:py-24">
          <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:gap-16 lg:px-8">
            <div className="lg:col-span-5">
              <h2 className="font-[family-name:var(--font-display)] text-4xl font-normal leading-tight tracking-[-0.02em] text-foreground sm:text-5xl">
                Collaborate via GitHub, without a compile server.
              </h2>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
                Bind each paper to a standard GitHub repository or subfolder. Co-authors work on
                branches, review Pull Requests on GitHub, and compile locally in WebAssembly — with
                no proprietary files added to your repo.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/guide"
                  onPointerEnter={() => onPrefetchGuide?.()}
                  onFocus={() => onPrefetchGuide?.()}
                  className={`texys-press-btn inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-accent px-4 text-xs font-semibold text-on-accent hover:opacity-95 ${focusRingClass}`}
                >
                  <BookOpen size={15} aria-hidden="true" />
                  <span>Read Collaboration Guide</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>

                <Link
                  to="/projects"
                  onPointerEnter={() => onPrefetchProjects?.()}
                  onFocus={() => onPrefetchProjects?.()}
                  className={`texys-press-btn inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg border border-border bg-card px-4 text-xs font-medium text-foreground hover:bg-primary ${focusRingClass}`}
                >
                  <GitBranch size={15} aria-hidden="true" />
                  <span>Import from GitHub</span>
                </Link>
              </div>
            </div>

            <div className="divide-y divide-border-subtle lg:col-span-7">
              {COLLAB_WORKFLOW_STEPS.map((step, index) => {
                const Icon = step.icon;
                return (
                  <article
                    key={step.title}
                    className="flex items-start gap-4 py-5 first:pt-0 last:pb-0"
                  >
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                      <Icon size={17} aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold tracking-tight text-foreground">
                        {index + 1}. {step.title}
                      </h3>
                      <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                        {step.body}
                      </p>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section id="studio" className="scroll-mt-16 border-b border-border-subtle py-16 sm:py-24">
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            <h2 className="max-w-2xl font-[family-name:var(--font-display)] text-4xl font-normal leading-tight tracking-[-0.02em] text-foreground sm:text-5xl">
              Built for multi-file papers and theses.
            </h2>

            <div className="mt-10 grid grid-cols-1 gap-8 border-t border-border-subtle pt-10 md:grid-cols-3">
              {STUDIO_HIGHLIGHTS.map((item) => {
                const Icon = item.icon;
                return (
                  <article key={item.title} className="flex flex-col">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                      <Icon size={18} aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 text-base font-semibold tracking-tight text-foreground">
                      {item.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {item.body}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      <footer id="self-host" className="scroll-mt-16 bg-card">
        <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-6 rounded-2xl border border-border-subtle bg-background p-6 sm:p-10 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground sm:text-4xl">
                MIT licensed and self-hostable.
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                Deploy <code className="font-mono text-foreground">apps/web/dist</code> to any
                static host. No COOP or COEP headers are required. Set{' '}
                <code className="font-mono text-foreground">VITE_TEXYS_*</code> variables to point
                at your own bundles, WASM binaries, and CTAN proxy.
              </p>
            </div>

            <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center">
              <Link
                to="/editor"
                onPointerEnter={triggerPrefetch}
                onFocus={triggerPrefetch}
                className={`texys-press-btn inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-accent px-5 text-sm font-semibold text-on-accent hover:opacity-95 ${focusRingClass}`}
              >
                Launch Editor
              </Link>

              {selfHostGuideUrl ? (
                <a
                  href={selfHostGuideUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`texys-press-btn inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground hover:bg-primary ${focusRingClass}`}
                >
                  <BookOpen size={15} aria-hidden="true" />
                  <span>Self-Hosting Guide</span>
                  <ArrowSquareOut size={13} aria-hidden="true" />
                </a>
              ) : (
                <span className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-card px-4 text-xs text-muted-foreground">
                  <BookOpen size={15} aria-hidden="true" />
                  <span>
                    Self-hosting guide in{' '}
                    <code className="font-mono text-foreground">docs/self-hosting.md</code>
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-3 border-t border-border-subtle pt-6 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p className="leading-relaxed">
              <strong className="font-semibold text-foreground">TeXys</strong> is released under the
              MIT License. Built on{' '}
              <a
                href="https://github.com/SiglumProject/siglum"
                target="_blank"
                rel="noopener noreferrer"
                className={`font-mono text-foreground underline decoration-border underline-offset-4 hover:text-accent-foreground ${focusRingClass}`}
              >
                SiglumProject/siglum
              </a>{' '}
              and{' '}
              <a
                href="https://github.com/busytex/busytex"
                target="_blank"
                rel="noopener noreferrer"
                className={`font-mono text-foreground underline decoration-border underline-offset-4 hover:text-accent-foreground ${focusRingClass}`}
              >
                busytex/busytex
              </a>
              .
            </p>
            <p className="shrink-0 leading-relaxed">
              Roadmap: OAuth cloud sync and optional native Turbo daemon in Milestone 2.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
