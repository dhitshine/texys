import { useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowRight,
  ArrowSquareOut,
  BookOpen,
  CheckCircle,
  Clock,
  Cpu,
  Crosshair,
  Database,
  FileCode,
  Folder,
  GithubLogo,
  HardDrives,
  Lightning,
  Minus,
  Moon,
  Play,
  SpinnerGap,
  Sun,
  TextAa,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { Link, navigate } from '../router';

export interface LandingPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchEditor?: () => void;
}

type CellTone = 'good' | 'neutral' | 'limited';

interface ComparisonRow {
  capability: string;
  texys: { text: string; tone: CellTone };
  overleaf: { text: string; tone: CellTone };
  local: { text: string; tone: CellTone };
}

export interface LandingLinks {
  repoUrl: string | null;
  selfHostGuideUrl: string | null;
}

function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return trimmed.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function resolveLandingLinks(env?: Record<string, unknown>): LandingLinks {
  const procEnv = (globalThis as { process?: { env?: Record<string, unknown> } }).process?.env;
  const repoRaw =
    env !== undefined
      ? env.VITE_TEXYS_REPO_URL
      : (procEnv?.VITE_TEXYS_REPO_URL ?? import.meta.env.VITE_TEXYS_REPO_URL);
  const selfHostRaw =
    env !== undefined
      ? env.VITE_TEXYS_SELF_HOST_URL
      : (procEnv?.VITE_TEXYS_SELF_HOST_URL ?? import.meta.env.VITE_TEXYS_SELF_HOST_URL);
  const repoUrl = normalizeHttpUrl(repoRaw);
  const explicitSelfHostUrl = normalizeHttpUrl(selfHostRaw);
  return {
    repoUrl,
    selfHostGuideUrl:
      explicitSelfHostUrl ?? (repoUrl ? `${repoUrl}/blob/main/docs/self-hosting.md` : null),
  };
}

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const COMPARISON_ROWS: readonly ComparisonRow[] = [
  {
    capability: 'Compile timeout',
    texys: { text: 'None (runs locally in your browser)', tone: 'good' },
    overleaf: { text: 'Free tier timeout limit', tone: 'limited' },
    local: { text: 'None', tone: 'good' },
  },
  {
    capability: 'Setup & install size',
    texys: { text: '0 MB install (lazy CDN bundles)', tone: 'good' },
    overleaf: { text: '0 MB install', tone: 'good' },
    local: { text: 'Multi-GB TeX Live install', tone: 'limited' },
  },
  {
    capability: 'Repeat body edit speed',
    texys: { text: '< 500 ms warm .fmt cache target', tone: 'good' },
    overleaf: { text: 'Cloud queue + full preamble', tone: 'limited' },
    local: { text: 'Fast (with manual scripts)', tone: 'neutral' },
  },
  {
    capability: 'Engines supported',
    texys: { text: 'pdfLaTeX & XeLaTeX (TL 2026)', tone: 'good' },
    overleaf: { text: 'pdfLaTeX, XeLaTeX, LuaLaTeX', tone: 'good' },
    local: { text: 'All TeX Live engines', tone: 'good' },
  },
  {
    capability: 'Custom .ttf / .otf fonts',
    texys: { text: 'Yes (project upload + XeLaTeX)', tone: 'good' },
    overleaf: { text: 'Yes', tone: 'good' },
    local: { text: 'Yes', tone: 'good' },
  },
  {
    capability: 'Offline usage',
    texys: { text: 'In-session once cached (OPFS)', tone: 'good' },
    overleaf: { text: 'No (always online)', tone: 'limited' },
    local: { text: 'Yes', tone: 'good' },
  },
  {
    capability: 'Privacy & data locality',
    texys: { text: 'Local-first (IndexedDB / OPFS)', tone: 'good' },
    overleaf: { text: 'Cloud servers', tone: 'neutral' },
    local: { text: 'Local disk', tone: 'good' },
  },
  {
    capability: 'Overleaf .zip compatibility',
    texys: { text: 'Import & export', tone: 'good' },
    overleaf: { text: 'Native', tone: 'good' },
    local: { text: 'Manual unzip / zip', tone: 'neutral' },
  },
  {
    capability: 'License & self-hosting',
    texys: { text: 'MIT (static host, no COOP/COEP)', tone: 'good' },
    overleaf: { text: 'AGPL server / paid cloud', tone: 'neutral' },
    local: { text: 'LPPL / GPL distributions', tone: 'neutral' },
  },
];

const HOW_IT_WORKS_CARDS = [
  {
    icon: Lightning,
    metric: 'L1 RAM (2) · L2 OPFS (250 MB)',
    title: 'Multi-File .fmt Caching',
    body: 'Transitively hashes preamble files, \\input chains, and local .cls/.sty dependencies into reusable pdfLaTeX format snapshots. Stripped preamble lines are padded with comment newlines so error and SyncTeX line numbers match your source 1-to-1.',
  },
  {
    icon: Cpu,
    metric: 'Delta sync · Max 3 passes',
    title: 'Warm VFS & Smart Passes',
    body: 'Syncs only changed file hashes across the worker boundary while keeping .aux and .bbl state warm. Skips redundant BibTeX and xdvipdfmx passes on non-final runs, and serves unchanged documents straight from the Merkle PDF cache.',
  },
  {
    icon: HardDrives,
    metric: 'No SharedArrayBuffer required',
    title: 'Lazy TeX Live 2026 Offline Cache',
    body: 'Streams TeX Live 2026 bundles and CTAN packages on demand from an overridable public CDN without COOP/COEP headers. Cached bundles and compiled formats stay in worker storage for fast in-session offline rebuilds.',
  },
] as const;

const FEATURE_ITEMS = [
  {
    icon: TextAa,
    title: 'Dual Engines: pdfLaTeX & XeLaTeX',
    body: 'Switch engines per project inside the toolbar. Bundle project .ttf, .otf, .ttc, or .pfb font assets with live specimen previews and actionable missing-font diagnostics.',
  },
  {
    icon: Crosshair,
    title: 'Bidirectional SyncTeX & Inline Diagnostics',
    body: 'Jump from editor line to PDF highlight with Ctrl/Cmd+J, or double-click the PDF preview to return straight to the source line. Parsed warnings, errors, hints, and raw logs live side by side.',
  },
  {
    icon: Database,
    title: 'Overleaf .zip & Local-First Storage',
    body: 'Import existing multi-file Overleaf archives directly into IndexedDB with automatic root unwrapping and engine detection. Export clean .zip archives or compiled PDFs anytime with zero accounts.',
  },
] as const;

function renderToneIcon(tone: CellTone) {
  if (tone === 'good') {
    return (
      <CheckCircle
        size={15}
        weight="fill"
        className="mt-0.5 shrink-0 text-accent-foreground"
        aria-hidden="true"
      />
    );
  }
  if (tone === 'limited') {
    return (
      <Clock
        size={15}
        className="mt-0.5 shrink-0 text-warning-foreground"
        aria-hidden="true"
      />
    );
  }
  return <Minus size={15} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function WorkspacePreview() {
  return (
    <figure
      role="img"
      aria-label="Preview of the three-pane texys LaTeX workspace showing a file tree, syntax-highlighted editor, white PDF preview, and a 180 ms cached format badge."
      className="min-w-0 overflow-hidden rounded-xl border border-border-subtle bg-card shadow-[var(--shadow-lg)]"
    >
      <div
        aria-hidden="true"
        className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-primary px-3 py-2"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-foreground">
            <Lightning size={13} weight="fill" className="text-accent" />
            <span>texys</span>
          </span>
          <span className="hidden h-3.5 w-px bg-border-subtle sm:inline-block" />
          <span className="hidden truncate font-mono text-[11px] text-muted-foreground sm:inline">
            paper-draft
          </span>
          <span className="rounded-sm border border-border-subtle bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground">
            pdfLaTeX
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-sm border border-accent/40 bg-card px-2 py-0.5 font-mono text-[11px] font-medium text-accent-foreground tabular-nums">
            <CheckCircle size={12} weight="fill" />
            <span>180 ms · .fmt</span>
          </span>
          <span className="inline-flex items-center gap-1 rounded-sm bg-accent px-2 py-0.5 text-[11px] font-semibold text-on-accent">
            <Play size={10} weight="fill" />
            <span>Compile</span>
          </span>
        </div>
      </div>

      <div aria-hidden="true" className="grid min-w-0 grid-cols-1 sm:grid-cols-12">
        <div className="hidden border-r border-border-subtle bg-card p-2.5 sm:col-span-3 sm:block">
          <p className="mb-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
            Files
          </p>
          <ul className="space-y-1 font-mono text-[11px]">
            <li className="flex items-center gap-1.5 rounded-sm bg-primary px-1.5 py-1 text-foreground">
              <FileCode size={12} className="shrink-0 text-accent-foreground" />
              <span className="truncate">main.tex</span>
            </li>
            <li className="flex items-center gap-1.5 px-1.5 py-0.5 text-muted-foreground">
              <FileCode size={12} className="shrink-0" />
              <span className="truncate">preamble.tex</span>
            </li>
            <li className="flex items-center gap-1.5 px-1.5 py-0.5 text-muted-foreground">
              <FileCode size={12} className="shrink-0" />
              <span className="truncate">custom.sty</span>
            </li>
            <li className="flex items-center gap-1.5 px-1.5 py-0.5 text-muted-foreground">
              <Folder size={12} className="shrink-0 text-ring" />
              <span className="truncate">chapters/</span>
            </li>
            <li className="flex items-center gap-1.5 pl-4 pr-1.5 py-0.5 text-muted-foreground">
              <FileCode size={12} className="shrink-0" />
              <span className="truncate">intro.tex</span>
            </li>
            <li className="flex items-center gap-1.5 px-1.5 py-0.5 text-muted-foreground">
              <FileCode size={12} className="shrink-0" />
              <span className="truncate">refs.bib</span>
            </li>
          </ul>
        </div>

        <div className="min-w-0 border-b border-border-subtle bg-background p-3 sm:col-span-5 sm:border-b-0 sm:border-r">
          <div className="mb-2 flex items-center gap-1.5 border-b border-border-subtle pb-1.5 font-mono text-[10px] text-muted-foreground">
            <span className="rounded-sm bg-card px-1.5 py-0.5 text-foreground">main.tex</span>
            <span className="truncate">chapters/intro.tex</span>
          </div>
          <pre className="overflow-x-hidden font-mono text-[11px] leading-relaxed tabular-nums">
            <code>
              <span className="block">
                <span className="mr-2.5 text-muted-foreground">1</span>
                <span className="text-syntax-command">\input</span>
                <span className="text-syntax-brace">{'{'}</span>
                <span className="text-syntax-string">preamble</span>
                <span className="text-syntax-brace">{'}'}</span>
              </span>
              <span className="block">
                <span className="mr-2.5 text-muted-foreground">2</span>
                <span className="text-syntax-comment">% Cached via L1 .fmt</span>
              </span>
              <span className="block">
                <span className="mr-2.5 text-muted-foreground">3</span>
                <span className="text-syntax-keyword">\begin</span>
                <span className="text-syntax-brace">{'{'}</span>
                <span className="text-syntax-type">document</span>
                <span className="text-syntax-brace">{'}'}</span>
              </span>
              <span className="block">
                <span className="mr-2.5 text-muted-foreground">4</span>
                <span className="text-syntax-command">\section</span>
                <span className="text-syntax-brace">{'{'}</span>
                <span className="text-foreground">Introduction</span>
                <span className="text-syntax-brace">{'}'}</span>
              </span>
              <span className="block rounded-sm bg-primary">
                <span className="mr-2.5 text-muted-foreground">5</span>
                <span className="text-foreground">Body edits reuse </span>
                <span className="text-syntax-math">$T_{'{'}fmt{'}'}$</span>
              </span>
              <span className="block">
                <span className="mr-2.5 text-muted-foreground">6</span>
                <span className="text-syntax-command">\cite</span>
                <span className="text-syntax-brace">{'{'}</span>
                <span className="text-syntax-string">knuth1984</span>
                <span className="text-syntax-brace">{'}'}</span>
              </span>
              <span className="block">
                <span className="mr-2.5 text-muted-foreground">7</span>
                <span className="text-syntax-keyword">\end</span>
                <span className="text-syntax-brace">{'{'}</span>
                <span className="text-syntax-type">document</span>
                <span className="text-syntax-brace">{'}'}</span>
              </span>
            </code>
          </pre>
        </div>

        <div className="flex min-w-0 items-center justify-center bg-pdf-backdrop p-3 sm:col-span-4">
          <div className="w-full max-w-[210px] rounded-sm border border-border-subtle bg-pdf-page p-3.5 text-pdf-ink shadow-[var(--shadow-md)]">
            <div className="text-center">
              <div className="font-sans text-[11px] font-bold leading-tight text-pdf-ink">
                Incremental Format Caching
              </div>
              <div className="mt-0.5 font-sans text-[9px] text-pdf-muted">
                texys Research Group
              </div>
            </div>
            <div className="mt-2.5 space-y-1.5">
              <div className="text-[9px] font-bold text-pdf-ink">1. Introduction</div>
              <div className="h-1.5 w-full rounded-sm bg-pdf-ink/15" />
              <div className="relative rounded-sm border border-synctex-highlight-border bg-synctex-highlight px-1 py-1">
                <div className="h-1.5 w-11/12 rounded-sm bg-pdf-ink/40" />
                <div className="mt-1 h-1.5 w-4/5 rounded-sm bg-pdf-ink/30" />
              </div>
              <div className="h-1.5 w-10/12 rounded-sm bg-pdf-ink/15" />
              <div className="mt-2 flex items-center justify-center rounded-sm border border-pdf-ink/15 bg-pdf-ink/5 py-1.5 font-mono text-[9px] text-pdf-ink">
                T_edit &lt;&lt; T_cold
              </div>
              <div className="h-1.5 w-full rounded-sm bg-pdf-ink/15" />
              <div className="h-1.5 w-2/3 rounded-sm bg-pdf-ink/15" />
            </div>
          </div>
        </div>
      </div>

      <figcaption className="sr-only">
        Three-pane texys IDE layout with project file tree, syntax-highlighted LaTeX editor, and
        synchronized PDF output preview.
      </figcaption>
    </figure>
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

export function LandingPage({ theme, onToggleTheme, onPrefetchEditor }: LandingPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const { repoUrl, selfHostGuideUrl } = resolveLandingLinks();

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
      const [{ importOverleafZip }, { createProjectStore }] = await Promise.all([
        import('../services/zip-io.js'),
        import('../store/project-db.js'),
      ]);

      const imported = await importOverleafZip(bytes, file.name);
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
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-card/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[1400px] items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <a
            href="#top"
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-sm font-semibold tracking-tight text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
          >
            <Lightning size={16} weight="fill" className="text-accent" aria-hidden="true" />
            <span>texys</span>
          </a>

          <nav aria-label="Primary" className="hidden items-center gap-1 md:flex">
            <a
              href="#features"
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Features
            </a>
            <a
              href="#how-its-fast"
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              How It&apos;s Fast
            </a>
            <a
              href="#compare"
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Compare
            </a>
            <a
              href="#self-host"
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-primary hover:text-foreground ${focusRingClass}`}
            >
              Self-Host
            </a>
          </nav>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {repoUrl && (
              <a
                href={repoUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="GitHub repository"
                className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`}
              >
                <GithubLogo size={16} aria-hidden="true" />
              </a>
            )}

            <button
              type="button"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={onToggleTheme}
              className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`}
            >
              {theme === 'dark' ? (
                <Sun size={16} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>

            <Link
              to="/editor"
              onPointerEnter={triggerPrefetch}
              onFocus={triggerPrefetch}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
            >
              <span>Open Editor</span>
            </Link>
          </div>
        </div>
      </header>

      <main id="top">
        <section className="border-b border-border-subtle">
          <div className="mx-auto grid max-w-[1400px] grid-cols-1 items-center gap-8 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-12 lg:gap-10 lg:px-8 lg:py-20">
            <div className="min-w-0 lg:col-span-6">
              <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-border-subtle bg-card px-3 py-1 font-mono text-[11px] font-medium text-accent-foreground">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                <span className="truncate">
                  Open Source · MIT · TeX Live 2026 in WebAssembly
                </span>
              </div>

              <h1 className="mt-5 font-mono text-2xl font-bold leading-tight tracking-tight text-foreground sm:text-4xl">
                Write LaTeX anywhere. Compile in milliseconds. Never hit a timeout paywall.
              </h1>

              <p className="mt-4 max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                Local-first multi-file LaTeX authoring powered by BusyTeX WebAssembly. Precompiled
                preamble formats, incremental file deltas, and persistent auxiliary passes keep
                your writing fast with zero server queues or accounts.
              </p>

              <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                <Link
                  to="/editor"
                  onPointerEnter={triggerPrefetch}
                  onFocus={triggerPrefetch}
                  className={`inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
                >
                  <span>Start Writing — Free</span>
                  <ArrowRight size={16} weight="bold" aria-hidden="true" />
                </Link>

                <button
                  type="button"
                  disabled={isImporting}
                  onClick={() => fileInputRef.current?.click()}
                  className={`inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-5 text-sm font-semibold text-foreground transition-colors duration-150 hover:bg-primary disabled:cursor-not-allowed disabled:opacity-60 ${focusRingClass}`}
                >
                  {isImporting ? (
                    <SpinnerGap size={16} className="animate-spin" aria-hidden="true" />
                  ) : (
                    <UploadSimple size={16} aria-hidden="true" />
                  )}
                  <span>{isImporting ? 'Importing ZIP...' : 'Import Overleaf .zip'}</span>
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  tabIndex={-1}
                  aria-label="Import Overleaf ZIP archive"
                  onChange={(event) => void handleZipSelected(event)}
                />
              </div>

              {importError && (
                <div
                  role="alert"
                  className="mt-4 flex max-w-xl items-start gap-2 rounded-lg border border-destructive/50 bg-destructive/10 px-3 py-2.5 text-xs text-destructive-foreground"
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

              <dl className="mt-8 grid max-w-xl grid-cols-3 gap-4 border-t border-border-subtle pt-5">
                <div>
                  <dt className="text-[11px] font-medium text-muted-foreground">Warm body edit</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                    &lt; 500 ms
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-muted-foreground">Unchanged reopen</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-foreground tabular-nums">
                    &lt; 50 ms
                  </dd>
                </div>
                <div>
                  <dt className="text-[11px] font-medium text-muted-foreground">Server cost</dt>
                  <dd className="mt-0.5 font-mono text-sm font-semibold text-accent-foreground tabular-nums">
                    $0 / MIT
                  </dd>
                </div>
              </dl>
            </div>

            <div className="min-w-0 lg:col-span-6">
              <WorkspacePreview />
            </div>
          </div>
        </section>

        <section
          id="compare"
          className="scroll-mt-16 border-b border-border-subtle bg-primary/40 py-14 sm:py-16"
        >
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-accent-foreground">
                Comparison
              </p>
              <h2 className="mt-2 font-mono text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                How texys compares to cloud and local setups
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Zero install friction like a web editor, local execution freedom like a desktop TeX
                Live setup, and transparent trade-offs.
              </p>
            </div>

            <div className="mt-8 overflow-x-auto rounded-xl border border-border-subtle bg-card shadow-[var(--shadow-sm)]">
              <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-border-subtle bg-primary">
                    <th
                      scope="col"
                      className="w-1/4 px-4 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                    >
                      Capability
                    </th>
                    <th
                      scope="col"
                      className="w-1/4 border-x border-accent/35 border-t-2 border-t-accent bg-card px-4 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-accent-foreground"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Lightning size={14} weight="fill" aria-hidden="true" />
                        <span>texys</span>
                      </span>
                    </th>
                    <th
                      scope="col"
                      className="w-1/4 px-4 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-foreground"
                    >
                      Overleaf Free
                    </th>
                    <th
                      scope="col"
                      className="w-1/4 px-4 py-3 font-mono text-xs font-semibold uppercase tracking-wider text-foreground"
                    >
                      Local TeX Live
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {COMPARISON_ROWS.map((row) => (
                    <tr key={row.capability} className="transition-colors duration-150 hover:bg-primary/50">
                      <th scope="row" className="px-4 py-3 font-medium text-foreground">
                        {row.capability}
                      </th>
                      <td className="border-x border-accent/25 bg-accent/5 px-4 py-3 text-foreground">
                        <span className="flex items-start gap-2">
                          {renderToneIcon(row.texys.tone)}
                          <span>{row.texys.text}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
                        <span className="flex items-start gap-2">
                          {renderToneIcon(row.overleaf.tone)}
                          <span>{row.overleaf.text}</span>
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">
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

        <section
          id="how-its-fast"
          className="scroll-mt-16 border-b border-border-subtle py-14 sm:py-16"
        >
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-accent-foreground">
                Architecture
              </p>
              <h2 className="mt-2 font-mono text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                How It&apos;s Fast
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Every compile runs inside a dedicated BusyTeX Web Worker with strict caching caps
                and zero SharedArrayBuffer hosting lock-in.
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
              {HOW_IT_WORKS_CARDS.map((card) => {
                const Icon = card.icon;
                return (
                  <article
                    key={card.title}
                    className="flex flex-col rounded-xl border border-border-subtle bg-card p-5 shadow-[var(--shadow-sm)] transition-colors duration-150 hover:border-border"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-subtle bg-primary text-accent-foreground">
                        <Icon size={18} weight="duotone" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                        {card.metric}
                      </span>
                    </div>
                    <h3 className="mt-4 font-mono text-base font-semibold text-foreground">
                      {card.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {card.body}
                    </p>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        <section
          id="features"
          className="scroll-mt-16 border-b border-border-subtle bg-primary/40 py-14 sm:py-16"
        >
          <div className="mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="font-mono text-xs font-semibold uppercase tracking-wider text-accent-foreground">
                Workspace
              </p>
              <h2 className="mt-2 font-mono text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                Built for real multi-file papers and theses
              </h2>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3">
              {FEATURE_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.title}
                    className="rounded-xl border border-border-subtle bg-card p-5"
                  >
                    <Icon size={20} className="text-ring" aria-hidden="true" />
                    <h3 className="mt-3 font-mono text-sm font-semibold text-foreground">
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
        <div className="mx-auto max-w-[1400px] px-4 py-14 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-6 rounded-xl border border-border-subtle bg-background p-6 sm:p-8 lg:flex-row lg:items-center">
            <div className="max-w-2xl">
              <h2 className="font-mono text-xl font-bold tracking-tight text-foreground sm:text-2xl">
                Open source, MIT licensed, and ready to self-host
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Deploy the static bundle anywhere with no COOP/COEP headers required. Override every
                TeX Live 2026 bundle, WASM binary, and CTAN proxy URL via environment variables.
              </p>
            </div>

            <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center">
              <Link
                to="/editor"
                onPointerEnter={triggerPrefetch}
                onFocus={triggerPrefetch}
                className={`inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg bg-accent px-5 text-sm font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
              >
                <span>Launch Editor</span>
                <ArrowRight size={15} weight="bold" aria-hidden="true" />
              </Link>

              {selfHostGuideUrl ? (
                <a
                  href={selfHostGuideUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
                >
                  <BookOpen size={15} aria-hidden="true" />
                  <span>Self-Hosting Guide</span>
                  <ArrowSquareOut size={14} className="text-muted-foreground" aria-hidden="true" />
                </a>
              ) : (
                <span className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-border-subtle bg-card px-4 text-xs text-muted-foreground">
                  <BookOpen size={15} aria-hidden="true" />
                  <span>
                    Guide: <code className="font-mono text-foreground">docs/self-hosting.md</code>
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="mt-8 flex flex-col gap-4 border-t border-border-subtle pt-6 text-xs text-muted-foreground md:flex-row md:items-center md:justify-between">
            <p className="leading-relaxed">
              <strong className="font-semibold text-foreground">texys</strong> is released under the
              MIT License. Runtime and bundle primitives attributed to{' '}
              <a
                href="https://github.com/SiglumProject/siglum"
                target="_blank"
                rel="noopener noreferrer"
                className={`underline underline-offset-2 transition-colors duration-150 hover:text-foreground ${focusRingClass}`}
              >
                SiglumProject/siglum
              </a>{' '}
              (MIT) and{' '}
              <a
                href="https://github.com/busytex/busytex"
                target="_blank"
                rel="noopener noreferrer"
                className={`underline underline-offset-2 transition-colors duration-150 hover:text-foreground ${focusRingClass}`}
              >
                busytex/busytex
              </a>{' '}
              (MIT).
            </p>
            <p className="leading-relaxed md:text-right">
              Roadmap: optional OAuth cloud sync and a native Turbo daemon for instant local builds.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
