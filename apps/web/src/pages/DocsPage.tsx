import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsClockwise,
  CheckCircle,
  CloudCheck,
  Cpu,
  Database,
  FolderSimple,
  GitBranch,
  HardDrives,
  Key,
  Keyboard,
  Lightning,
  RocketLaunch,
  ShieldCheck,
  Stack,
  TextAa,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { m } from 'motion/react';
import { type ReactElement, useEffect, useState } from 'react';
import { SiteNavbar } from '@/components/SiteNavbar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Separator } from '@/components/ui/separator';
import { CLASSIC_PAT_URL, FINE_GRAINED_PAT_URL, resolveTeXysLinks } from '@/config/links';
import { cn } from '@/lib/utils';
import { Link } from '@/router';

export interface DocsPageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchProjects?: () => void;
}

const NEW_REPO_URL = 'https://github.com/new';
const TEXAM_REPO_URL = 'https://github.com/dhitshine/texam';

const TOC_SPRING = { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 } as const;

const externalLinkClass =
  'inline-flex items-center gap-1 font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const DOCS_SECTIONS = [
  { id: 'get-started', label: '1. Get started' },
  { id: 'how-it-works', label: '2. How it works' },
  { id: 'engines-fonts', label: '3. Engines and fonts' },
  { id: 'editor-shortcuts', label: '4. Editor and shortcuts' },
  { id: 'setup-pat', label: '5. GitHub access token' },
  { id: 'import-link', label: '6. Import or link' },
  { id: 'team-workflow', label: '7. Branches and pull requests' },
  { id: 'base-path', label: '8. Subfolders' },
  { id: 'conflicts', label: '9. Conflict copies' },
  { id: 'safety', label: '10. File safety and WebDAV' },
  { id: 'self-host', label: '11. Self-hosting' },
] as const;

type DocsSectionId = (typeof DOCS_SECTIONS)[number]['id'];

const HOW_IT_WORKS_CARDS = [
  {
    icon: Cpu,
    title: 'TeXam WebAssembly engines',
    body: [
      'TeXam splits TeX Live 2026 into four WebAssembly modules (pdftex, xetex, xdvipdfmx, and bibtex8) plus base .fmt files.',
      'TeXys runs each module in a standard Web Worker with --no-shell-escape and needs no COOP, COEP, or SharedArrayBuffer headers.',
    ],
  },
  {
    icon: Lightning,
    title: 'Fast repeat compiles',
    body: [
      'TeXys sends only changed files to the worker with SHA-256 deltas.',
      'For pdfLaTeX, TeXys caches your preamble as a .fmt file in RAM and browser storage.',
      'TeXys pads stripped preamble lines with % comments so error lines and SyncTeX stay exact.',
    ],
  },
  {
    icon: Stack,
    title: 'Smart passes and caching',
    body: [
      'TeXys caches up to 8 compiled PDFs by project hash so unchanged compiles finish in under 50 ms.',
      'The pass planner runs up to 3 TeX passes and skips BibTeX when citations do not change.',
      'For XeLaTeX, TeXys reuses warm .aux files and the fontconfig cache, then runs xdvipdfmx on the final pass.',
    ],
  },
  {
    icon: Database,
    title: 'On-demand bundles and storage',
    body: [
      'TeXys pairs TeXam with Siglum bundles for TeX Live 2026. TeXys downloads a bundle only when your document uses a package.',
      'Your browser stores projects in IndexedDB and caches bundles and .fmt files in OPFS (up to 250 MB each).',
      'A service worker caches the app and TeXam modules so you can reload and compile offline.',
    ],
  },
] as const;

const TEAM_STEPS = [
  {
    icon: ArrowsClockwise,
    title: 'Check for updates and pull first',
    body: 'When you open a linked project, TeXys checks for new edits on GitHub. If TeXys shows Updates available, select Pull before you edit.',
  },
  {
    icon: GitBranch,
    title: 'Create a branch for your edits',
    body: 'Create a branch in the GitHub panel before you edit. If you edited files on main, TeXys moves those edits to the new branch.',
  },
  {
    icon: CheckCircle,
    title: 'Review changes and push one update',
    body: 'TeXys sends changes to GitHub only when you select Push. Review the changed files. Enter a short commit message. Select Push.',
  },
  {
    icon: UsersThree,
    title: 'Merge changes with a pull request',
    body: 'Open a pull request on GitHub so teammates can review and merge your branch into main. Before TeXys switches branches, it checks for unsaved edits and conflict copies.',
  },
] as const;

const SELF_HOST_ENV_VARS = [
  {
    name: 'VITE_TEXYS_TEXAM_URL',
    detail: 'Sets the base URL for TeXam manifest.json, WebAssembly engines, and base .fmt files.',
  },
  {
    name: 'VITE_TEXYS_RUNTIME_URL',
    detail: 'Sets the endpoint for Siglum runtime discovery (default: packages.siglum.org).',
  },
  {
    name: 'VITE_TEXYS_BUNDLES_URL',
    detail: 'Sets a custom base URL for TeX Live 2026 bundles.',
  },
  {
    name: 'VITE_TEXYS_CTAN_PROXY_URL',
    detail: 'Sets a custom endpoint for the CTAN package proxy.',
  },
  {
    name: 'VITE_TEXYS_XZWASM_URL',
    detail: 'Sets a custom URL for the xz WebAssembly decompressor.',
  },
  {
    name: 'VITE_TEXYS_DISABLE_CTAN',
    detail: 'Set to true or 1 to disable CTAN requests in air-gapped deployments.',
  },
  {
    name: 'VITE_TEXYS_REPO_URL',
    detail: 'Sets the repository URL, or set to none to hide GitHub links.',
  },
  {
    name: 'VITE_TEXYS_SELF_HOST_URL',
    detail: 'Sets a custom URL for the Self-Hosting Guide link.',
  },
] as const;

function isDocsSectionId(value: string): value is DocsSectionId {
  return DOCS_SECTIONS.some((section) => section.id === value);
}

export function DocsPage({
  theme,
  onToggleTheme,
  onPrefetchProjects,
}: DocsPageProps): ReactElement {
  const [activeSection, setActiveSection] = useState<DocsSectionId>('get-started');
  const { repoUrl, selfHostGuideUrl } = resolveTeXysLinks();

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const elements = DOCS_SECTIONS.map((section) => document.getElementById(section.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (elements.length === 0) return;

    const intersecting = new Set<DocsSectionId>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.id;
          if (!isDocsSectionId(id)) continue;
          if (entry.isIntersecting) {
            intersecting.add(id);
          } else {
            intersecting.delete(id);
          }
        }
        const activeId = [...DOCS_SECTIONS]
          .reverse()
          .find((section) => intersecting.has(section.id))?.id;
        if (activeId) {
          setActiveSection(activeId);
        }
      },
      { rootMargin: '-15% 0px -65% 0px', threshold: 0 },
    );

    for (const el of elements) {
      observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <SiteNavbar
        active="docs"
        theme={theme}
        onToggleTheme={onToggleTheme}
        onPrefetchProjects={onPrefetchProjects}
      />

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-[1280px] px-4 py-10 outline-none sm:px-6 sm:py-14 lg:px-8"
      >
        <Link
          to="/"
          className="inline-flex min-h-6 items-center gap-1.5 rounded-md py-0.5 text-xs font-medium text-muted-foreground transition-[color] duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to home</span>
        </Link>

        <header className="mt-5 max-w-3xl">
          <Badge
            variant="outline"
            className="h-6 rounded-full border-border bg-card px-2.5 text-xs font-medium text-muted-foreground"
          >
            Docs
          </Badge>
          <h1 className="mt-4 font-display text-4xl leading-[1.06] font-normal tracking-[-0.02em] text-foreground sm:text-5xl lg:text-6xl">
            TeXys docs
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
            Learn how to start a project, how TeXys compiles LaTeX, and how to sync files or host
            TeXys.
          </p>
        </header>

        <nav aria-label="Docs sections mobile" className="mt-6 flex flex-wrap gap-2 lg:hidden">
          {DOCS_SECTIONS.map((section) => {
            const isActive = activeSection === section.id;
            return (
              <a
                key={section.id}
                href={`#${section.id}`}
                onClick={() => setActiveSection(section.id)}
                aria-current={isActive ? 'location' : undefined}
                className={cn(
                  'inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-[color,background-color,border-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  isActive
                    ? 'border-border bg-secondary text-foreground'
                    : 'border-border-subtle bg-card text-muted-foreground hover:border-border hover:text-foreground',
                )}
              >
                {section.label}
              </a>
            );
          })}
        </nav>

        <Separator className="mt-8 bg-border-subtle" />

        <div className="mt-10 grid grid-cols-1 gap-10 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-14">
          <aside className="hidden lg:block">
            <nav aria-label="Docs sections" className="sticky top-24 flex flex-col gap-1">
              <p className="mb-1 px-3 text-xs font-semibold text-muted-foreground">On this page</p>
              {DOCS_SECTIONS.map((section) => {
                const isActive = activeSection === section.id;
                return (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    onClick={() => setActiveSection(section.id)}
                    aria-current={isActive ? 'location' : undefined}
                    className={cn(
                      'relative flex h-9 items-center rounded-xl px-3 text-xs font-medium transition-[color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {isActive && (
                      <m.span
                        layoutId="docs-toc-indicator"
                        aria-hidden="true"
                        transition={TOC_SPRING}
                        className="absolute inset-0 rounded-xl bg-secondary"
                      />
                    )}
                    <span className="relative z-10 truncate">{section.label}</span>
                  </a>
                );
              })}
            </nav>
          </aside>

          <div className="flex min-w-0 max-w-[72ch] flex-col gap-12">
            <section id="get-started" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <RocketLaunch size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Get started
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys compiles LaTeX on your device and stores your projects in your browser. You do
                not need an account or a local install.
              </p>

              <div className="mt-5 flex flex-col gap-4">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Requirements
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <ul className="flex list-disc flex-col gap-2 pl-5 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Use Chrome 112+, Firefox 121+, Edge 112+, or Safari 18.2+ with WebAssembly
                        tail-call support.
                      </li>
                      <li>Use a screen at least 1024 px wide for the three-pane editor.</li>
                      <li>
                        Connect to the internet for your first compile so TeXys can download needed
                        packages.
                      </li>
                    </ul>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Create and compile your first project
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <ol className="texys-ordered-list flex flex-col gap-2.5 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Open <code className="font-mono text-foreground">/projects</code>.
                      </li>
                      <li>
                        Select{' '}
                        <strong className="font-semibold text-foreground">Create project</strong>,{' '}
                        <strong className="font-semibold text-foreground">Import .zip</strong>, or{' '}
                        <strong className="font-semibold text-foreground">
                          Import from GitHub
                        </strong>
                        .
                      </li>
                      <li>
                        Edit your <code className="font-mono text-foreground">.tex</code> files in
                        the editor. TeXys saves your changes to the browser before each compile.
                      </li>
                      <li>
                        View the PDF preview on the right. Open{' '}
                        <strong className="font-semibold text-foreground">Diagnostics</strong> at
                        the bottom to read TeX errors and logs.
                      </li>
                      <li>
                        Export a <code className="font-mono text-foreground">.zip</code> file at any
                        time. You can also enable WebDAV sync or link a GitHub repository.
                      </li>
                    </ol>
                  </CardContent>
                </Card>
              </div>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="how-it-works" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <Cpu size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  How it works
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys runs TeX Live 2026 in your browser with{' '}
                <a
                  href={TEXAM_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={externalLinkClass}
                >
                  <span>TeXam</span>
                  <ArrowSquareOut size={12} aria-hidden="true" />
                </a>
                , a split WebAssembly runtime. No compile server processes your files.
              </p>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                {HOW_IT_WORKS_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <Card
                      key={card.title}
                      size="sm"
                      className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                    >
                      <CardHeader>
                        <div className="flex items-center gap-2">
                          <Icon
                            size={16}
                            className="shrink-0 text-accent-foreground"
                            aria-hidden="true"
                          />
                          <h3
                            data-slot="card-title"
                            className="font-heading text-sm font-semibold text-foreground"
                          >
                            {card.title}
                          </h3>
                        </div>
                      </CardHeader>
                      <CardContent>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          {card.body.join(' ')}
                        </p>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>

              <Card
                size="sm"
                className="mt-4 rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
              >
                <CardHeader>
                  <h3
                    data-slot="card-title"
                    className="font-heading text-sm font-semibold text-foreground"
                  >
                    Compile flow
                  </h3>
                </CardHeader>
                <CardContent>
                  <ol className="texys-ordered-list flex flex-col gap-2.5 text-sm leading-relaxed text-muted-foreground">
                    <li>
                      You edit a file. The scheduler waits 350 ms and merges rapid keystrokes into
                      one compile request.
                    </li>
                    <li>
                      TeXys writes your files to IndexedDB and sends only the changed file delta to
                      the Web Worker.
                    </li>
                    <li>
                      The worker checks the PDF cache, loads cached{' '}
                      <code className="font-mono text-foreground">.fmt</code> or bundle data, and
                      runs TeXam in memory.
                    </li>
                    <li>
                      The preview renders each PDF page offscreen with PDF.js and swaps the canvas
                      with no white flash.
                    </li>
                  </ol>
                </CardContent>
              </Card>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="engines-fonts" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <TextAa size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Engines and custom fonts
                </h2>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3
                        data-slot="card-title"
                        className="font-heading text-sm font-semibold text-foreground"
                      >
                        pdfLaTeX
                      </h3>
                      <Badge variant="default">Fast rebuilds</Badge>
                    </div>
                    <CardDescription className="text-sm leading-relaxed">
                      Use pdfLaTeX as the default engine for standard documents and templates.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      After the first compile, TeXys caches your preamble as a{' '}
                      <code className="font-mono text-foreground">.fmt</code> file. Later body edits
                      compile faster while line numbers stay exact.
                    </p>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3
                        data-slot="card-title"
                        className="font-heading text-sm font-semibold text-foreground"
                      >
                        XeLaTeX
                      </h3>
                      <Badge variant="secondary">Custom fonts</Badge>
                    </div>
                    <CardDescription className="text-sm leading-relaxed">
                      Use XeLaTeX for Unicode text, <code className="font-mono">fontspec</code>, and
                      custom font files.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Upload <code className="font-mono text-foreground">.ttf</code>,{' '}
                      <code className="font-mono text-foreground">.otf</code>,{' '}
                      <code className="font-mono text-foreground">.ttc</code>, or{' '}
                      <code className="font-mono text-foreground">.pfb</code> font files to your
                      project folder. Load those fonts in your{' '}
                      <code className="font-mono text-foreground">.tex</code> file with{' '}
                      <code className="font-mono text-foreground">fontspec</code>.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                TeXys downloads packages only when your document uses them, then stores them on your
                device for offline use. Add{' '}
                <code className="font-mono text-foreground">% !TEX program = xelatex</code> or{' '}
                <code className="font-mono text-foreground">% !TEX program = pdflatex</code> at the
                top of your main <code className="font-mono text-foreground">.tex</code> file. This
                comment sets the engine for every co-author in a shared repository.
              </p>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="editor-shortcuts" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <Keyboard size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Editor and shortcuts
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                The editor status bar shows line and column numbers, word count, line wrap, and font
                size. Use these keyboard shortcuts in the editor.
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card py-0 shadow-sm ring-0"
              >
                <div className="flex flex-col divide-y divide-border-subtle text-sm">
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">Open the command palette</span>
                    <KbdGroup>
                      <Kbd>Ctrl</Kbd>
                      <span>/</span>
                      <Kbd>Cmd</Kbd>
                      <span>+</span>
                      <Kbd>K</Kbd>
                    </KbdGroup>
                  </div>
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">Show or hide the file tree</span>
                    <KbdGroup>
                      <Kbd>Ctrl</Kbd>
                      <span>/</span>
                      <Kbd>Cmd</Kbd>
                      <span>+</span>
                      <Kbd>B</Kbd>
                    </KbdGroup>
                  </div>
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">Jump from code to PDF</span>
                    <KbdGroup>
                      <Kbd>Ctrl</Kbd>
                      <span>/</span>
                      <Kbd>Cmd</Kbd>
                      <span>+</span>
                      <Kbd>J</Kbd>
                    </KbdGroup>
                  </div>
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">Jump from PDF to code</span>
                    <span className="font-mono text-muted-foreground">Double-click PDF</span>
                  </div>
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">
                      Zoom editor or PDF separately
                    </span>
                    <KbdGroup>
                      <Kbd>Ctrl</Kbd>
                      <span>/</span>
                      <Kbd>Cmd</Kbd>
                      <span>+</span>
                      <Kbd>Scroll</Kbd>
                      <span>or</span>
                      <Kbd>+</Kbd>
                      <Kbd>-</Kbd>
                      <Kbd>0</Kbd>
                    </KbdGroup>
                  </div>
                </div>
              </Card>

              <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Document outline
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Open <strong className="font-semibold text-foreground">Outline</strong> in the
                      editor bar to jump to <code className="font-mono text-foreground">\part</code>
                      , <code className="font-mono text-foreground">\chapter</code>,{' '}
                      <code className="font-mono text-foreground">\section</code>,{' '}
                      <code className="font-mono text-foreground">\subsection</code>, and{' '}
                      <code className="font-mono text-foreground">\subsubsection</code> headings in
                      the active file.
                    </p>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      PDF hyperlinks and zoom presets
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Select internal <code className="font-mono text-foreground">\ref</code>,{' '}
                      <code className="font-mono text-foreground">\cite</code>, and
                      table-of-contents links to jump to the target page. Select external{' '}
                      <code className="font-mono text-foreground">\href</code> links to open safe
                      URLs in a new tab. Open the PDF zoom menu to select{' '}
                      <strong className="font-semibold text-foreground">Fit width</strong>,{' '}
                      <strong className="font-semibold text-foreground">Fit page</strong>, or a
                      preset from 50% to 200%.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="setup-pat" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <Key size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Create and connect a GitHub PAT
                </h2>
              </div>

              <Alert className="mt-5 rounded-2xl border-border-subtle bg-card">
                <ShieldCheck aria-hidden="true" />
                <AlertTitle>Your token stays in this browser</AlertTitle>
                <AlertDescription>
                  TeXys stores your GitHub Personal Access Token (PAT) only in this browser. You
                  need a token only for private repositories or to push changes. Public repositories
                  open read-only without a token.
                </AlertDescription>
              </Alert>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3
                        data-slot="card-title"
                        className="font-heading text-sm font-semibold text-foreground"
                      >
                        Fine-grained token
                      </h3>
                      <Badge variant="default">Recommended</Badge>
                    </div>
                    <CardDescription className="text-sm leading-relaxed">
                      Limit access to specific repositories in one personal account or one
                      organization.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ol className="texys-ordered-list flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Open{' '}
                        <a
                          href={FINE_GRAINED_PAT_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={externalLinkClass}
                        >
                          <span>GitHub Fine-grained tokens</span>
                          <ArrowSquareOut size={12} aria-hidden="true" />
                        </a>
                        .
                      </li>
                      <li>
                        Select your{' '}
                        <strong className="font-semibold text-foreground">Resource owner</strong>.
                        Select{' '}
                        <code className="font-mono text-foreground">Only select repositories</code>.
                      </li>
                      <li>
                        Open{' '}
                        <strong className="font-semibold text-foreground">
                          Repository permissions
                        </strong>
                        . Set <code className="font-mono text-foreground">Contents</code> to{' '}
                        <code className="font-mono text-foreground">Read and write</code>. Leave{' '}
                        <code className="font-mono text-foreground">Metadata</code> as Read-only.
                      </li>
                      <li>
                        Select{' '}
                        <strong className="font-semibold text-foreground">Generate token</strong>.
                        Copy the <code className="font-mono text-foreground">github_pat_...</code>{' '}
                        value.
                      </li>
                      <li>
                        Open <strong className="font-semibold text-foreground">GitHub</strong> in{' '}
                        <code className="font-mono text-foreground">/projects</code> or the{' '}
                        <code className="font-mono text-foreground">/editor</code> toolbar. Paste
                        the token. Select{' '}
                        <strong className="font-semibold text-foreground">Save</strong>.
                      </li>
                    </ol>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3
                        data-slot="card-title"
                        className="font-heading text-sm font-semibold text-foreground"
                      >
                        Classic PAT
                      </h3>
                      <Badge variant="secondary">Multi-org</Badge>
                    </div>
                    <CardDescription className="text-sm leading-relaxed">
                      Use a classic token if you edit repositories across personal accounts and
                      multiple GitHub organizations.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ol className="texys-ordered-list flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Open{' '}
                        <a
                          href={CLASSIC_PAT_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={externalLinkClass}
                        >
                          <span>GitHub Classic tokens</span>
                          <ArrowSquareOut size={12} aria-hidden="true" />
                        </a>
                        . This link sets the description to{' '}
                        <code className="font-mono text-foreground">TeXys</code> and selects the{' '}
                        <code className="font-mono text-foreground">repo</code> scope.
                      </li>
                      <li>
                        Select an expiration date. Select{' '}
                        <strong className="font-semibold text-foreground">Generate token</strong>.
                      </li>
                      <li>
                        Open the{' '}
                        <strong className="font-semibold text-foreground">GitHub Connection</strong>{' '}
                        panel. Paste the <code className="font-mono text-foreground">ghp_...</code>{' '}
                        token. Select{' '}
                        <strong className="font-semibold text-foreground">Save</strong>.
                      </li>
                    </ol>
                  </CardContent>
                </Card>
              </div>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="import-link" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <UsersThree size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Import or link a repository
                </h2>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Lead author: create and link a repository
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <ol className="texys-ordered-list flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Create an empty private or public repository on{' '}
                        <a
                          href={NEW_REPO_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={externalLinkClass}
                        >
                          <span>github.com/new</span>
                          <ArrowSquareOut size={12} aria-hidden="true" />
                        </a>
                        .
                      </li>
                      <li>
                        Add co-authors on GitHub under{' '}
                        <strong className="font-semibold text-foreground">
                          Settings → Collaborators
                        </strong>{' '}
                        or through an organization team.
                      </li>
                      <li>
                        Open your project in{' '}
                        <code className="font-mono text-foreground">/editor</code>. Select the{' '}
                        <strong className="font-semibold text-foreground">GitHub repository</strong>{' '}
                        button in the toolbar.
                      </li>
                      <li>
                        Select your repository from the list. Select{' '}
                        <strong className="font-semibold text-foreground">Link</strong>.
                      </li>
                      <li>
                        Select <strong className="font-semibold text-foreground">Push</strong>.
                        TeXys creates the first commit in the empty repository.
                      </li>
                    </ol>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Co-author: import a repository
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <ol className="texys-ordered-list flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Accept the invitation to the GitHub repository. Connect your PAT in TeXys.
                      </li>
                      <li>
                        Open <code className="font-mono text-foreground">/projects</code>. Select{' '}
                        <strong className="font-semibold text-foreground">
                          Import from GitHub
                        </strong>
                        .
                      </li>
                      <li>
                        Paste a GitHub URL such as{' '}
                        <code className="break-all font-mono text-foreground">
                          https://github.com/lab-ai/icml-2026/tree/main/paper
                        </code>
                        , or select the repository and branch from the menus.
                      </li>
                      <li>
                        Select <strong className="font-semibold text-foreground">Import</strong>.
                        TeXys detects the main file and engine from{' '}
                        <code className="font-mono text-foreground">% !TEX</code> comments or
                        document commands.
                      </li>
                    </ol>
                  </CardContent>
                </Card>
              </div>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="team-workflow" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <GitBranch size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Branches and pull requests
                </h2>
              </div>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card py-0 shadow-sm ring-0"
              >
                <div className="flex flex-col">
                  {TEAM_STEPS.map((step, index) => {
                    const Icon = step.icon;
                    return (
                      <div key={step.title}>
                        {index > 0 && <Separator className="bg-border-subtle" />}
                        <article className="flex items-start gap-4 p-5">
                          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-primary text-accent-foreground">
                            <Icon size={16} aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <h3 className="text-sm font-semibold text-foreground">
                              {index + 1}. {step.title}
                            </h3>
                            <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                              {step.body}
                            </p>
                          </div>
                        </article>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="base-path" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <FolderSimple size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Subfolders
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Leave <strong className="font-semibold text-foreground">Subfolder</strong> empty to
                sync a full repository. Enter a folder name such as{' '}
                <code className="font-mono text-foreground">paper</code> to sync only that folder.
                TeXys never changes files outside that folder.
              </p>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Code and document repository with subfolder{' '}
                      <code className="font-mono">paper</code>
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <section
                      // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 horizontally scrollable code region requires keyboard focus
                      tabIndex={0}
                      aria-label="Code and document repository directory layout"
                      className="overflow-x-auto rounded-xl border border-border-subtle bg-primary p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                    >
                      <pre className="font-mono text-xs leading-relaxed text-foreground">
                        {`lab-ai/icml-2026
├── src/               # unchanged by TeXys
├── experiments/       # unchanged by TeXys
└── paper/             # Subfolder -> TeXys root
    ├── main.tex
    ├── refs.bib
    └── figures/arch.pdf`}
                      </pre>
                    </section>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Personal repository with separate folders
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <section
                      // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 horizontally scrollable code region requires keyboard focus
                      tabIndex={0}
                      aria-label="Personal multi-document repository directory layout"
                      className="overflow-x-auto rounded-xl border border-border-subtle bg-primary p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                    >
                      <pre className="font-mono text-xs leading-relaxed text-foreground">
                        {`you/personal-latex
├── cv/                # Project 1 (basePath: cv)
│   ├── cv.tex
│   └── fonts/Inter.ttf
└── cover-letter/      # Project 2 (basePath: cover-letter)
    └── main.tex`}
                      </pre>
                    </section>
                  </CardContent>
                </Card>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                TeXys never adds custom{' '}
                <code className="font-mono text-foreground">.texys.json</code> files to your
                repository. Add{' '}
                <code className="font-mono text-foreground">% !TEX program = xelatex</code> or{' '}
                <code className="font-mono text-foreground">% !TEX root = main.tex</code> at the top
                of your <code className="font-mono text-foreground">.tex</code> file. These comments
                set the engine and main file for all co-authors.
              </p>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="conflicts" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-warning-foreground">
                  <WarningCircle size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Conflict copies
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys never overwrites work from a teammate. Follow these steps when two authors
                edit the same file:
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
              >
                <CardContent>
                  <ol className="texys-ordered-list flex flex-col gap-2.5 text-sm leading-relaxed text-muted-foreground">
                    <li>
                      Select <strong className="font-semibold text-foreground">Push</strong>. If
                      GitHub has newer commits, TeXys asks you to select{' '}
                      <strong className="font-semibold text-foreground">Pull</strong> first.
                    </li>
                    <li>
                      Select <strong className="font-semibold text-foreground">Pull</strong>. TeXys
                      updates the file from GitHub and saves your local edits beside it as a
                      conflict copy.
                    </li>
                    <li>Merge the lines you want from the conflict copy into your target file.</li>
                    <li>
                      Delete the conflict copy in the file tree or in{' '}
                      <code className="font-mono text-foreground">/projects</code>.
                    </li>
                    <li>
                      Select <strong className="font-semibold text-foreground">Push</strong> to send
                      your merged changes to GitHub.
                    </li>
                  </ol>
                </CardContent>
              </Card>

              <Alert variant="destructive" className="mt-4 rounded-2xl">
                <WarningCircle weight="fill" aria-hidden="true" />
                <AlertTitle>Push guard and review tip</AlertTitle>
                <AlertDescription className="text-sm">
                  TeXys blocks Push while any conflict copy remains in the project. Press{' '}
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <span>/</span>
                    <Kbd>Cmd</Kbd>
                    <span>+</span>
                    <Kbd>J</Kbd>
                  </KbdGroup>{' '}
                  in the editor to jump to the PDF line when you merge changes.
                </AlertDescription>
              </Alert>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="safety" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <ShieldCheck size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  File safety and WebDAV
                </h2>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <h3
                      data-slot="card-title"
                      className="font-heading text-sm font-semibold text-foreground"
                    >
                      Repository files that TeXys protects
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      TeXys skips settings folders (
                      <code className="font-mono text-foreground">.github/</code>,{' '}
                      <code className="font-mono text-foreground">.vscode/</code>), files over 10
                      MB, and temporary build files when you pull. TeXys{' '}
                      <strong className="font-semibold text-foreground">never deletes</strong> those
                      files when you push. Vector{' '}
                      <code className="font-mono text-foreground">.pdf</code> figures and{' '}
                      <code className="font-mono text-foreground">.bbl</code> files sync normally.
                    </p>
                  </CardContent>
                </Card>

                <Card
                  size="sm"
                  className="rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
                >
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <CloudCheck
                        size={16}
                        className="shrink-0 text-accent-foreground"
                        aria-hidden="true"
                      />
                      <h3
                        data-slot="card-title"
                        className="font-heading text-sm font-semibold text-foreground"
                      >
                        WebDAV sync and GitHub
                      </h3>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Each project uses either GitHub or WebDAV sync, never both at once. TeXys
                      skips GitHub-linked projects during WebDAV sync so older WebDAV backups stay
                      safe. If you delete a local project in TeXys, your GitHub repository stays
                      intact.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="self-host" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <HardDrives size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Self-hosting
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys builds into a static single-page app in{' '}
                <code className="font-mono text-foreground">apps/web/dist</code> with no compile
                server. Your static host does not need COOP, COEP, or{' '}
                <code className="font-mono text-foreground">SharedArrayBuffer</code> headers.
                Configure your static host to serve{' '}
                <code className="font-mono text-foreground">/index.html</code> (HTTP{' '}
                <code className="font-mono text-foreground">200</code>) for{' '}
                <code className="font-mono text-foreground">/</code>,{' '}
                <code className="font-mono text-foreground">/projects</code>,{' '}
                <code className="font-mono text-foreground">/docs</code>, and{' '}
                <code className="font-mono text-foreground">/editor</code>. TeXys redirects{' '}
                <code className="font-mono text-foreground">/guide</code> to{' '}
                <code className="font-mono text-foreground">/docs</code> in the browser.
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card py-0 shadow-sm ring-0"
              >
                <div className="flex flex-col divide-y divide-border-subtle text-sm">
                  {SELF_HOST_ENV_VARS.map((entry) => (
                    <div
                      key={entry.name}
                      className="flex flex-col gap-1 p-4 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
                    >
                      <code className="shrink-0 font-mono font-medium text-foreground">
                        {entry.name}
                      </code>
                      <span className="leading-relaxed text-muted-foreground sm:text-end">
                        {entry.detail}
                      </span>
                    </div>
                  ))}
                </div>
              </Card>

              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                Vite embeds <code className="font-mono text-foreground">VITE_TEXYS_*</code> URLs
                when you build the app. TeXys hashes these URLs into{' '}
                <code className="font-mono text-foreground">.fmt</code> cache keys so runtime
                changes invalidate old formats. Serve{' '}
                <code className="font-mono text-foreground">/sw.js</code> with{' '}
                <code className="font-mono text-foreground">Cache-Control: no-cache</code> so
                browsers detect offline updates.
              </p>

              <div className="mt-4 flex flex-wrap items-center gap-4 text-sm">
                {selfHostGuideUrl ? (
                  <a
                    href={selfHostGuideUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(externalLinkClass, 'min-h-6 py-0.5')}
                  >
                    <span>Self-Hosting Guide</span>
                    <ArrowSquareOut size={12} aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-muted-foreground">
                    Read the full configuration guide in{' '}
                    <code className="font-mono text-foreground">docs/self-hosting.md</code>.
                  </span>
                )}

                {repoUrl && (
                  <a
                    href={repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={cn(externalLinkClass, 'min-h-6 py-0.5')}
                  >
                    <span>GitHub repository</span>
                    <ArrowSquareOut size={12} aria-hidden="true" />
                  </a>
                )}
              </div>
            </section>

            <Card className="rounded-3xl border border-border-subtle bg-card py-0 shadow-sm ring-0">
              <CardContent className="flex flex-col justify-between gap-5 p-6 sm:flex-row sm:items-center sm:p-8">
                <div>
                  <h2 className="font-display text-2xl font-normal tracking-[-0.02em] text-foreground sm:text-3xl">
                    Start your first project
                  </h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                    Create a project, import a .zip file, or open a GitHub repository.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2.5">
                  <Link
                    to="/projects"
                    onPointerEnter={() => onPrefetchProjects?.()}
                    onFocus={() => onPrefetchProjects?.()}
                    className={cn(buttonVariants({ size: 'lg' }), 'px-5 text-xs font-semibold')}
                  >
                    Open projects
                  </Link>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}

export default DocsPage;
