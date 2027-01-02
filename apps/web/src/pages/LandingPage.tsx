import {
  ArrowRight,
  ArrowSquareOut,
  ArrowsClockwise,
  BookOpen,
  CheckCircle,
  Clock,
  Crosshair,
  GitBranch,
  Key,
  Lightning,
  Minus,
  ShieldCheck,
  SpinnerGap,
  TextAa,
  UploadSimple,
  WarningCircle,
} from '@phosphor-icons/react';
import { m } from 'motion/react';
import { type ChangeEvent, useEffect, useRef, useState } from 'react';
import { AutoTypingStage } from '@/components/AutoTypingStage';
import { BrandWordmark } from '@/components/BrandWordmark';
import { type SiteNavActive, SiteNavbar } from '@/components/SiteNavbar';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';
import { resolveTeXysLinks, type TeXysLinks } from '@/config/links';
import { cn } from '@/lib/utils';
import { Link, navigate } from '@/router';

export interface LandingPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchEditor?: () => void;
  onPrefetchProjects?: () => void;
  onPrefetchDocs?: () => void;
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

export function resolveLandingLinks(env?: Record<string, unknown>): LandingLinks {
  return resolveTeXysLinks(env);
}

const EASE_OUT = [0.22, 1, 0.36, 1] as const;

const METRIC_HIGHLIGHTS = [
  {
    value: '0.6 s',
    label: 'Repeat body edits via cached .fmt (21.6× faster)',
  },
  {
    value: 'HiDPI crisp',
    label: 'Sharp DPR-aware PDFs with clickable links and pane zoom',
  },
  {
    value: '0 timeouts',
    label: 'Private local WebAssembly builds with no cloud paywall',
  },
] as const;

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
    body: 'Skip redundant preamble work across preamble.tex, \\input chains, and local .cls or .sty files. Stripped lines stay padded with comment newlines so diagnostics and SyncTeX match your editor line-for-line.',
  },
  {
    metric: 'SHA-256 deltas / Max 3 passes',
    title: 'Warm VFS & Smart Passes',
    body: 'Keep .aux and .bbl state warm and send only changed file hashes to the worker. BibTeX and xdvipdfmx skip unnecessary passes, and TeXys reuses cached PDFs when nothing changed.',
  },
  {
    metric: 'Zero SharedArrayBuffer lock-in',
    title: 'Lazy TeX Live 2026 Offline Cache',
    body: 'Download TeX Live 2026 bundles and CTAN packages only when your paper needs them. Cached bundles remain in browser storage for offline rebuilds with no COOP or COEP headers.',
  },
] as const;

const STUDIO_HIGHLIGHTS = [
  {
    icon: TextAa,
    title: 'pdfLaTeX and XeLaTeX',
    body: 'Switch engines per project with one click. Upload .ttf, .otf, .ttc, or .pfb fonts and get actionable hints whenever a font is missing.',
  },
  {
    icon: Crosshair,
    title: 'Crisp PDFs, Links & SyncTeX',
    body: 'Read sharp DPR-aware PDFs with clickable references, zoom presets, and isolated pane zoom. Press Ctrl/Cmd+J or double-click to jump straight between source and PDF.',
  },
  {
    icon: UploadSimple,
    title: 'ZIP, WebDAV & GitHub Sync',
    body: 'Import .zip archives into IndexedDB, mirror personal drafts via optional WebDAV, or collaborate through GitHub repos and subfolders with zero server lock-in.',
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
  onPrefetchEditor: _onPrefetchEditor,
  onPrefetchProjects,
  onPrefetchDocs,
  onPrefetchGuide,
}: LandingPageProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const benchmarkRef = useRef<HTMLDivElement>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [barsVisible, setBarsVisible] = useState(false);
  const [activeNav, setActiveNav] = useState<SiteNavActive>('overview');
  const { selfHostGuideUrl } = resolveLandingLinks();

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

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const sectionIds: Array<'overview' | 'speed' | 'compare'> = ['overview', 'speed', 'compare'];
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null);
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        const topEntry = visible[0];
        if (!topEntry) return;
        const id = topEntry.target.id;
        if (id === 'overview' || id === 'speed' || id === 'compare') {
          setActiveNav(id);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.35, 0.6] },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  function triggerPrefetchProjects() {
    onPrefetchProjects?.();
  }

  function triggerPrefetchDocs() {
    (onPrefetchDocs ?? onPrefetchGuide)?.();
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
      setImportError(
        `Failed to import ZIP: ${message} Choose a valid .zip archive containing at least one .tex file and try again.`,
      );
    } finally {
      setIsImporting(false);
    }
  }

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <SiteNavbar
        active={activeNav}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onPrefetchProjects={onPrefetchProjects}
        onPrefetchDocs={onPrefetchDocs ?? onPrefetchGuide}
      />

      <main id="main-content" tabIndex={-1} className="outline-none">
        <section id="overview" className="scroll-mt-16 border-b border-border-subtle">
          <div className="mx-auto max-w-[1280px] px-4 pt-10 pb-14 sm:px-6 sm:pt-14 sm:pb-16 lg:px-8 lg:pt-16 lg:pb-20">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-[0.88fr_1.12fr] lg:gap-12">
              <div className="min-w-0">
                <Badge
                  variant="outline"
                  className="h-7 gap-2 rounded-full border-border bg-card px-3 text-xs font-medium text-muted-foreground"
                >
                  <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                  <span>TeX Live 2026 · WebAssembly · MIT</span>
                </Badge>

                <h1 className="mt-5 font-display text-4xl leading-[1.04] font-normal tracking-[-0.025em] text-foreground sm:text-5xl xl:text-[3.75rem]">
                  <BrandWordmark variant="hero" /> — fast LaTeX typesetting in your browser.
                </h1>

                <p className="mt-5 max-w-xl text-base leading-relaxed text-muted-foreground sm:text-lg">
                  Write multi-file pdfLaTeX and XeLaTeX projects with zero installs or compile
                  timeouts. Everything compiles locally with TeX Live 2026 and stays saved in your
                  browser.
                </p>

                <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
                  <Link
                    to="/projects"
                    onPointerEnter={triggerPrefetchProjects}
                    onFocus={triggerPrefetchProjects}
                    className={cn(
                      buttonVariants({ size: 'lg' }),
                      'h-11 w-full px-6 text-sm font-semibold sm:w-auto',
                    )}
                  >
                    <span>Open Projects</span>
                    <ArrowRight data-icon="inline-end" aria-hidden="true" />
                  </Link>

                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    disabled={isImporting}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-11 w-full bg-card px-6 text-sm font-semibold sm:w-auto dark:bg-card"
                  >
                    {isImporting ? (
                      <SpinnerGap
                        data-icon="inline-start"
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <UploadSimple data-icon="inline-start" aria-hidden="true" />
                    )}
                    <span>{isImporting ? 'Importing ZIP…' : 'Import .zip'}</span>
                  </Button>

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
                  <Alert variant="destructive" className="mt-4 max-w-xl">
                    <WarningCircle weight="fill" aria-hidden="true" />
                    <AlertDescription className="text-xs text-destructive-foreground">
                      {importError}
                    </AlertDescription>
                  </Alert>
                )}

                <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
                  <span>MIT license</span>
                  <span>No account needed</span>
                  <span>Zero COOP/COEP headers</span>
                </div>
              </div>

              <div className="relative min-w-0">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute -inset-4 -z-10 rounded-[2rem] bg-accent-soft blur-3xl"
                />
                <AutoTypingStage />
              </div>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-3 lg:mt-12">
              {METRIC_HIGHLIGHTS.map((item) => (
                <Card
                  key={item.value}
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardContent className="flex flex-col gap-0.5">
                    <div className="font-mono text-lg font-semibold text-warning-foreground tabular-nums">
                      {item.value}
                    </div>
                    <div className="text-xs text-muted-foreground">{item.label}</div>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section id="speed" className="scroll-mt-16 border-b border-border-subtle py-16 sm:py-24">
          <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:gap-16 lg:px-8">
            <div className="min-w-0 lg:col-span-5" ref={benchmarkRef}>
              <h2 className="font-display text-3xl leading-tight font-normal tracking-[-0.02em] text-foreground sm:text-5xl">
                Repeat compiles skip the preamble.
              </h2>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
                Stop waiting for packages to reload on every save. TeXys snapshots your preamble
                into a reusable .fmt cache and sends only edited files to the worker.
              </p>

              <Card
                size="sm"
                className="mt-8 rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
              >
                <CardContent className="flex flex-col gap-5">
                  <div>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-medium text-muted-foreground">
                        Cold compile of a multi-file paper
                      </span>
                      <span className="font-mono text-muted-foreground tabular-nums">13.0 s</span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary">
                      <m.div
                        initial={false}
                        animate={{ scaleX: barsVisible ? 1 : 0 }}
                        transition={{ duration: 0.72, ease: EASE_OUT }}
                        className="h-full w-full origin-left rounded-full bg-border rtl:origin-right"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-foreground">
                        Body edit with cached .fmt
                      </span>
                      <span className="font-mono font-semibold text-accent-foreground tabular-nums">
                        0.6 s (21.6× faster)
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary">
                      <m.div
                        initial={false}
                        animate={{ scaleX: barsVisible ? 0.06 : 0 }}
                        transition={{ duration: 0.72, delay: 0.08, ease: EASE_OUT }}
                        className="h-full w-full origin-left rounded-full bg-accent rtl:origin-right"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-medium text-foreground">
                        Reopen with no changes (cached PDF)
                      </span>
                      <span className="font-mono font-medium text-success tabular-nums">
                        &lt; 50 ms
                      </span>
                    </div>
                    <div className="mt-2 h-2 overflow-hidden rounded-full bg-primary">
                      <m.div
                        initial={false}
                        animate={{ scaleX: barsVisible ? 0.025 : 0 }}
                        transition={{ duration: 0.72, delay: 0.14, ease: EASE_OUT }}
                        className="h-full w-full origin-left rounded-full bg-success rtl:origin-right"
                      />
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>

            <div className="flex min-w-0 flex-col gap-4 lg:col-span-7">
              {ARCHITECTURE_PILLARS.map((pillar) => (
                <Card
                  key={pillar.title}
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardContent className="flex flex-col gap-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-lg font-semibold tracking-tight text-foreground">
                        {pillar.title}
                      </h3>
                      <Badge variant="secondary" className="font-mono text-[11px] tabular-nums">
                        {pillar.metric}
                      </Badge>
                    </div>
                    <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
                      {pillar.body}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section
          id="compare"
          className="scroll-mt-16 border-b border-border-subtle bg-card/40 py-16 sm:py-24"
        >
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl leading-tight font-normal tracking-[-0.02em] text-foreground sm:text-5xl">
                How TeXys compares.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
                No install, no timeout paywall, and your files stay yours. Compare TeXys side by
                side with Overleaf Free and a local TeX Live installation.
              </p>
            </div>

            <section
              // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 horizontally scrollable table region requires keyboard focus
              tabIndex={0}
              aria-label="Feature comparison table"
              className="mt-10 overflow-x-auto rounded-2xl border border-border-subtle bg-card shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              <table className="w-full min-w-[680px] border-collapse text-start text-xs sm:text-sm">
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
                      className="w-1/4 border-x border-accent/25 border-t-2 border-t-accent bg-card px-4 py-3.5 font-mono text-xs font-semibold text-accent-foreground"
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
                      <td className="border-x border-accent/20 bg-accent-soft/45 px-4 py-3.5 text-foreground">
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
            </section>
            <p className="mt-3 text-xs text-muted-foreground sm:hidden">
              Scroll horizontally to compare all columns.
            </p>
          </div>
        </section>

        <section id="studio" className="scroll-mt-16 border-b border-border-subtle py-16 sm:py-24">
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            <h2 className="max-w-2xl font-display text-3xl leading-tight font-normal tracking-[-0.02em] text-foreground sm:text-5xl">
              Built for multi-file papers and theses.
            </h2>

            <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-3">
              {STUDIO_HIGHLIGHTS.map((item) => {
                const Icon = item.icon;
                return (
                  <Card
                    key={item.title}
                    className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                  >
                    <CardContent className="flex flex-col gap-3">
                      <span className="inline-flex size-10 items-center justify-center rounded-xl border border-border-subtle bg-primary text-accent-foreground">
                        <Icon size={20} aria-hidden="true" />
                      </span>
                      <h3 className="text-base font-semibold tracking-tight text-foreground">
                        {item.title}
                      </h3>
                      <p className="text-sm leading-relaxed text-muted-foreground">{item.body}</p>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        <section id="collab" className="scroll-mt-16 border-b border-border-subtle py-16 sm:py-24">
          <div className="mx-auto grid max-w-[1280px] grid-cols-1 gap-12 px-4 sm:px-6 lg:grid-cols-12 lg:gap-16 lg:px-8">
            <div className="min-w-0 lg:col-span-5">
              <h2 className="font-display text-3xl leading-tight font-normal tracking-[-0.02em] text-foreground sm:text-5xl">
                Collaborate via GitHub, without a compile server.
              </h2>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-muted-foreground sm:text-base">
                Work with co-authors on standard branches and Pull Requests while compiling locally
                in WebAssembly. Bind a full repository or a subfolder with no proprietary files
                added to your repo.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  to="/docs"
                  onPointerEnter={triggerPrefetchDocs}
                  onFocus={triggerPrefetchDocs}
                  className={cn(buttonVariants({ size: 'lg' }), 'px-5 text-xs font-semibold')}
                >
                  <BookOpen data-icon="inline-start" aria-hidden="true" />
                  <span>Read Docs</span>
                  <ArrowRight data-icon="inline-end" aria-hidden="true" />
                </Link>

                <Link
                  to="/projects"
                  onPointerEnter={triggerPrefetchProjects}
                  onFocus={triggerPrefetchProjects}
                  className={cn(
                    buttonVariants({ variant: 'outline', size: 'lg' }),
                    'bg-card px-5 text-xs font-medium dark:bg-card',
                  )}
                >
                  <GitBranch data-icon="inline-start" aria-hidden="true" />
                  <span>Import from GitHub</span>
                </Link>
              </div>
            </div>

            <Card
              size="sm"
              className="min-w-0 rounded-2xl border border-border-subtle bg-card py-0 shadow-sm ring-0 lg:col-span-7"
            >
              <div className="flex flex-col">
                {COLLAB_WORKFLOW_STEPS.map((step, index) => {
                  const Icon = step.icon;
                  return (
                    <div key={step.title}>
                      {index > 0 && <Separator className="bg-border-subtle" />}
                      <article className="flex items-start gap-4 p-5 sm:p-6">
                        <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-primary text-accent-foreground">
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
                    </div>
                  );
                })}
              </div>
            </Card>
          </div>
        </section>
      </main>

      <footer id="self-host" className="scroll-mt-16 bg-card">
        <div className="mx-auto max-w-[1280px] px-4 py-14 sm:px-6 lg:px-8">
          <Card className="rounded-3xl border border-border-subtle bg-background py-0 shadow-sm ring-0">
            <CardContent className="flex flex-col justify-between gap-6 p-6 sm:p-10 lg:flex-row lg:items-center">
              <div className="max-w-2xl">
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground sm:text-4xl">
                  Open-source, MIT licensed, and self-hostable.
                </h2>
                <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                  Keep full control over your writing stack. Deploy{' '}
                  <code className="font-mono text-foreground">apps/web/dist</code> to any static
                  host with no COOP or COEP headers, and use{' '}
                  <code className="font-mono text-foreground">VITE_TEXYS_*</code> variables to point
                  at your own bundles, WASM binaries, and CTAN proxy.
                </p>
              </div>

              <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center">
                <Link
                  to="/projects"
                  onPointerEnter={triggerPrefetchProjects}
                  onFocus={triggerPrefetchProjects}
                  className={cn(buttonVariants({ size: 'lg' }), 'px-5 text-sm font-semibold')}
                >
                  Open Projects
                </Link>

                {selfHostGuideUrl ? (
                  <a
                    href={selfHostGuideUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'lg' }),
                      'bg-card px-4 text-sm font-medium dark:bg-card',
                    )}
                  >
                    <BookOpen data-icon="inline-start" aria-hidden="true" />
                    <span>Self-Hosting Guide</span>
                    <ArrowSquareOut data-icon="inline-end" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="inline-flex h-10 items-center justify-center gap-2 rounded-4xl border border-border-subtle bg-card px-4 text-xs text-muted-foreground">
                    <BookOpen size={15} aria-hidden="true" />
                    <span>
                      Self-hosting guide in{' '}
                      <code className="font-mono text-foreground">docs/self-hosting.md</code>
                    </span>
                  </span>
                )}
              </div>
            </CardContent>
          </Card>

          <Separator className="mt-8 bg-border-subtle" />

          <div className="mt-6 flex flex-col gap-3 text-xs text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
            <p className="leading-relaxed">
              <strong className="font-semibold text-foreground">TeXys</strong> is released under the
              MIT License. Built on{' '}
              <a
                href="https://github.com/SiglumProject/siglum"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-foreground underline decoration-border underline-offset-4 hover:text-accent-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                SiglumProject/siglum
              </a>{' '}
              and{' '}
              <a
                href="https://github.com/dhitshine/texam"
                target="_blank"
                rel="noopener noreferrer"
                className="font-mono text-foreground underline decoration-border underline-offset-4 hover:text-accent-foreground focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                dhitshine/texam
              </a>
              .
            </p>
            <p className="shrink-0 leading-relaxed">
              Roadmap: OAuth cloud sync and optional native Turbo daemon.
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
