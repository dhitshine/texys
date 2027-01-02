import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsClockwise,
  CheckCircle,
  CloudCheck,
  FolderSimple,
  GitBranch,
  HardDrives,
  Key,
  Keyboard,
  RocketLaunch,
  ShieldCheck,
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
  onPrefetchEditor?: () => void;
  onPrefetchProjects?: () => void;
}

const NEW_REPO_URL = 'https://github.com/new';

const TOC_SPRING = { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 } as const;

const externalLinkClass =
  'inline-flex items-center gap-1 font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const DOCS_SECTIONS = [
  { id: 'quick-start', label: '1. Quick start' },
  { id: 'engines-fonts', label: '2. Engines and fonts' },
  { id: 'editor-shortcuts', label: '3. Editor and shortcuts' },
  { id: 'setup-pat', label: '4. GitHub access token' },
  { id: 'import-link', label: '5. Import or link a repo' },
  { id: 'team-workflow', label: '6. Working with branches' },
  { id: 'base-path', label: '7. Subfolders' },
  { id: 'conflicts', label: '8. Handling conflicts' },
  { id: 'safety', label: '9. File safety and WebDAV' },
  { id: 'self-host', label: '10. Self-hosting' },
] as const;

type DocsSectionId = (typeof DOCS_SECTIONS)[number]['id'];

const TEAM_STEPS = [
  {
    icon: ArrowsClockwise,
    title: 'Check for updates and pull first',
    body: 'When you open a linked project, TeXys checks if teammates pushed new edits. If you see Updates available, select Pull before writing.',
  },
  {
    icon: GitBranch,
    title: 'Create a branch for your edits',
    body: 'Create a branch for your edits in the GitHub panel. If you already made changes on main, they move to the new branch with you.',
  },
  {
    icon: CheckCircle,
    title: 'Review changes and push one clean update',
    body: 'TeXys only saves to GitHub when you press Push. Review changed files, write a short note, and send one clean update.',
  },
  {
    icon: UsersThree,
    title: 'Review and merge with a pull request',
    body: 'Open a pull request on GitHub so teammates can review changes and merge into main. Switching branches checks for unsaved edits and conflict copies first.',
  },
] as const;

const SELF_HOST_ENV_VARS = [
  {
    name: 'VITE_TEXYS_TEXAM_URL',
    detail: 'Base URL for TeXam manifest.json, split WASM engines, and base .fmt files.',
  },
  {
    name: 'VITE_TEXYS_RUNTIME_URL',
    detail: 'Siglum runtime discovery endpoint (defaults to packages.siglum.org).',
  },
  {
    name: 'VITE_TEXYS_BUNDLES_URL',
    detail: 'Overrides the lazy TeX Live 2026 bundle base URL.',
  },
  {
    name: 'VITE_TEXYS_CTAN_PROXY_URL',
    detail: 'Overrides the on-demand CTAN package proxy endpoint.',
  },
  {
    name: 'VITE_TEXYS_XZWASM_URL',
    detail: 'Overrides the xz WASM decompressor URL for CTAN extraction.',
  },
  {
    name: 'VITE_TEXYS_DISABLE_CTAN',
    detail: 'Set to true or 1 for static-only or air-gapped deployments.',
  },
  {
    name: 'VITE_TEXYS_REPO_URL',
    detail: 'Repository link URL, or none to hide GitHub links in private deployments.',
  },
  {
    name: 'VITE_TEXYS_SELF_HOST_URL',
    detail: 'Optional custom URL for Self-Hosting Guide links.',
  },
] as const;

function isDocsSectionId(value: string): value is DocsSectionId {
  return DOCS_SECTIONS.some((section) => section.id === value);
}

export function DocsPage({
  theme,
  onToggleTheme,
  onPrefetchEditor,
  onPrefetchProjects,
}: DocsPageProps): ReactElement {
  const [activeSection, setActiveSection] = useState<DocsSectionId>('quick-start');
  const { repoUrl, selfHostGuideUrl } = resolveTeXysLinks();

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const elements = DOCS_SECTIONS.map((section) => document.getElementById(section.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const topEntry = visible[0];
        if (topEntry && isDocsSectionId(topEntry.target.id)) {
          setActiveSection(topEntry.target.id);
        }
      },
      { rootMargin: '-20% 0px -65% 0px', threshold: [0.05, 0.25] },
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
        onPrefetchEditor={onPrefetchEditor}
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
            Learn how to start a project, pick an engine, add fonts, collaborate on GitHub, and host
            TeXys yourself.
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
            <section id="quick-start" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <RocketLaunch size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Quick start
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys compiles LaTeX on your device and saves your work in your browser. You do not
                need an account or an install.
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
              >
                <CardContent>
                  <ol className="texys-ordered-list flex flex-col gap-2.5 text-sm leading-relaxed text-muted-foreground">
                    <li>
                      Go to <code className="font-mono text-foreground">/projects</code>. Select{' '}
                      <strong className="font-semibold text-foreground">Create project</strong>,{' '}
                      <strong className="font-semibold text-foreground">Import .zip</strong>, or{' '}
                      <strong className="font-semibold text-foreground">Import from GitHub</strong>.
                    </li>
                    <li>
                      Edit your files. TeXys saves your latest edits before every compile so the PDF
                      always matches your code.
                    </li>
                    <li>
                      After the first build, edits in{' '}
                      <code className="font-mono text-foreground">pdfLaTeX</code> rebuild fast
                      because TeXys remembers your preamble setup.
                    </li>
                    <li>
                      Export a <code className="font-mono text-foreground">.zip</code> backup
                      anytime, turn on WebDAV sync, or link a GitHub repository.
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
                      Default engine for standard papers and templates.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Best for most papers and templates. TeXys saves your preamble after the first
                      build so later text edits finish quickly, while keeping line numbers exact.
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
                      Full Unicode support with <code className="font-mono">fontspec</code> and your
                      own font files.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Best for custom fonts and non-Latin scripts. Upload{' '}
                      <code className="font-mono text-foreground">.ttf</code>,{' '}
                      <code className="font-mono text-foreground">.otf</code>,{' '}
                      <code className="font-mono text-foreground">.ttc</code>, or{' '}
                      <code className="font-mono text-foreground">.pfb</code> font files to your
                      project folder and reference them with{' '}
                      <code className="font-mono text-foreground">fontspec</code>.
                    </p>
                  </CardContent>
                </Card>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                Packages download only when your paper uses them, then stay saved on your device for
                offline use. Pin an engine in any shared repository with{' '}
                <code className="font-mono text-foreground">% !TEX program = xelatex</code> or{' '}
                <code className="font-mono text-foreground">% !TEX program = pdflatex</code> at the
                top of your main <code className="font-mono">.tex</code> file.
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
                The editor shows line and column numbers, word count, line wrap, and zoom controls
                in the status bar. Use these shortcuts while writing.
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card py-0 shadow-sm ring-0"
              >
                <div className="flex flex-col divide-y divide-border-subtle text-sm">
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">Command palette</span>
                    <KbdGroup>
                      <Kbd>Ctrl</Kbd>
                      <span>/</span>
                      <Kbd>Cmd</Kbd>
                      <span>+</span>
                      <Kbd>K</Kbd>
                    </KbdGroup>
                  </div>
                  <div className="flex flex-col gap-1.5 p-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                    <span className="font-medium text-foreground">Show or hide file tree</span>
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
                      Document Outline
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Open <strong className="font-semibold text-foreground">Outline</strong> in the
                      editor bar to jump directly to{' '}
                      <code className="font-mono text-foreground">\part</code>,{' '}
                      <code className="font-mono text-foreground">\chapter</code>,{' '}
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
                      PDF Hyperlinks &amp; Zoom Presets
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Click internal <code className="font-mono text-foreground">\ref</code>,{' '}
                      <code className="font-mono text-foreground">\cite</code>, and
                      table-of-contents links to jump directly to the destination, or open safe
                      external <code className="font-mono text-foreground">\href</code> links in a
                      new tab. Use the PDF zoom menu for{' '}
                      <strong className="font-semibold">Fit width</strong>,{' '}
                      <strong className="font-semibold">Fit page</strong>, or presets from 50% to
                      200%.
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
                <AlertTitle>Token stays in this browser</AlertTitle>
                <AlertDescription>
                  Your GitHub access token stays only in this browser. You only need a token for
                  private repos or pushing changes. Public repos open read-only without one.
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
                      Limit access to the repos you pick. Covers one personal account or one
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
                        <strong className="font-semibold text-foreground">Resource owner</strong>{' '}
                        and choose{' '}
                        <code className="font-mono text-foreground">Only select repositories</code>.
                      </li>
                      <li>
                        Under{' '}
                        <strong className="font-semibold text-foreground">
                          Repository permissions
                        </strong>
                        , set <code className="font-mono text-foreground">Contents</code> to{' '}
                        <code className="font-mono text-foreground">Read and write</code> (Metadata
                        stays Read-only).
                      </li>
                      <li>
                        Click{' '}
                        <strong className="font-semibold text-foreground">Generate token</strong>,
                        open <strong className="font-semibold text-foreground">GitHub</strong> in{' '}
                        <code className="font-mono text-foreground">/projects</code> or the{' '}
                        <code className="font-mono text-foreground">/editor</code> toolbar, paste{' '}
                        <code className="font-mono text-foreground">github_pat_...</code>, and click{' '}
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
                      Use this if you collaborate across both personal repositories and multiple
                      GitHub Organizations from the same browser.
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
                        </a>{' '}
                        (pre-fills description{' '}
                        <code className="font-mono text-foreground">TeXys</code> and selects the{' '}
                        <code className="font-mono text-foreground">repo</code> scope).
                      </li>
                      <li>Set an expiration window and generate the token.</li>
                      <li>
                        Paste the <code className="font-mono text-foreground">ghp_...</code> token
                        in the{' '}
                        <strong className="font-semibold text-foreground">GitHub Connection</strong>{' '}
                        panel and click{' '}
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
                      Lead author: create repo &amp; link project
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
                        </a>{' '}
                        (personal or Organization).
                      </li>
                      <li>
                        Add co-authors on GitHub under{' '}
                        <strong className="font-semibold text-foreground">
                          Settings → Collaborators
                        </strong>{' '}
                        (or via an Organization team).
                      </li>
                      <li>
                        Open your project in{' '}
                        <code className="font-mono text-foreground">/editor</code>, click the{' '}
                        <strong className="font-semibold text-foreground">GitHub repository</strong>{' '}
                        toolbar button, choose your repository, and click{' '}
                        <strong className="font-semibold text-foreground">Link</strong>.
                      </li>
                      <li>
                        Click <strong className="font-semibold text-foreground">Push</strong>. TeXys
                        creates the first commit in an empty repository.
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
                      Co-author: import existing repository
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <ol className="texys-ordered-list flex flex-col gap-2 text-sm leading-relaxed text-muted-foreground">
                      <li>
                        Accept the GitHub repository invitation and connect your PAT in TeXys.
                      </li>
                      <li>
                        Open <code className="font-mono text-foreground">/projects</code> and click{' '}
                        <strong className="font-semibold text-foreground">
                          Import from GitHub
                        </strong>
                        .
                      </li>
                      <li>
                        Paste a GitHub URL (for example{' '}
                        <code className="break-all font-mono text-foreground">
                          https://github.com/lab-ai/icml-2026/tree/main/paper
                        </code>
                        ) or select the repository and branch from the dropdown pickers.
                      </li>
                      <li>
                        Click <strong className="font-semibold text-foreground">Import</strong>.
                        TeXys auto-detects the main file and engine from{' '}
                        <code className="font-mono text-foreground">% !TEX</code> magic comments or
                        document heuristics.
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
                  Branch &amp; PR workflow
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
                  Working inside a subfolder
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Leave <strong className="font-semibold text-foreground">Subfolder</strong> empty to
                sync a full repo, or enter a folder like{' '}
                <code className="font-mono text-foreground">paper</code> to sync only that folder.
                Files outside it stay untouched.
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
                      Code and paper repo, subfolder <code className="font-mono">paper</code>
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <section
                      // biome-ignore lint/a11y/noNoninteractiveTabindex: WCAG 2.1.1 horizontally scrollable code region requires keyboard focus
                      tabIndex={0}
                      aria-label="Code and paper monorepo directory layout"
                      className="overflow-x-auto rounded-xl border border-border-subtle bg-primary p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                    >
                      <pre className="font-mono text-xs leading-relaxed text-foreground">
                        {`lab-ai/icml-2026
├── src/               # untouched by TeXys
├── experiments/       # untouched by TeXys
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
                      Personal repo with separate folders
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
                Tip: TeXys never adds proprietary <code className="font-mono">.texys.json</code>{' '}
                config files to your repository. To pin an engine or main file for every co-author
                using standard LaTeX conventions, add magic comments at the top of your{' '}
                <code className="font-mono">.tex</code> file:{' '}
                <code className="font-mono text-foreground">% !TEX program = xelatex</code> and{' '}
                <code className="font-mono text-foreground">% !TEX root = main.tex</code>.
              </p>
            </section>

            <Separator className="bg-border-subtle" />

            <section id="conflicts" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-warning-foreground">
                  <WarningCircle size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  Resolving conflict copies
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys never overwrites a teammate&apos;s work. If you both edit the same file:
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
              >
                <CardContent>
                  <ol className="texys-ordered-list flex flex-col gap-2.5 text-sm leading-relaxed text-muted-foreground">
                    <li>
                      Select <strong className="font-semibold text-foreground">Push</strong> and
                      TeXys asks you to{' '}
                      <strong className="font-semibold text-foreground">Pull</strong> first.
                    </li>
                    <li>
                      Pull updates the file with the version from GitHub and saves your edits beside
                      it as a conflict copy.
                    </li>
                    <li>
                      <strong className="font-semibold text-foreground">Push</strong> stays paused
                      until you delete the conflict copy, so temporary files are never pushed to
                      GitHub.
                    </li>
                    <li>
                      Merge the paragraphs you want from the conflict copy into{' '}
                      <code className="font-mono text-foreground">main.tex</code>, delete the
                      conflict copy in the file tree (or from{' '}
                      <code className="font-mono">/projects</code>), then{' '}
                      <strong className="font-semibold text-foreground">Push</strong>.
                    </li>
                  </ol>
                </CardContent>
              </Card>

              <Alert variant="destructive" className="mt-4 rounded-2xl">
                <WarningCircle weight="fill" aria-hidden="true" />
                <AlertTitle>Push guard &amp; review tip</AlertTitle>
                <AlertDescription className="text-sm">
                  Push stays disabled while conflict files remain in the project. Press{' '}
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <span>/</span>
                    <Kbd>Cmd</Kbd>
                    <span>+</span>
                    <Kbd>J</Kbd>
                  </KbdGroup>{' '}
                  in the editor to jump straight to the rendered PDF line while merging changes.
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
                      Repository files TeXys protects
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Settings folders like{' '}
                      <code className="font-mono text-foreground">.github/</code> and{' '}
                      <code className="font-mono text-foreground">.vscode/</code>, huge files over
                      10 MB, and temporary build files are skipped on pull and{' '}
                      <strong className="font-semibold text-foreground">never deleted</strong> on
                      push. PDF figures still sync normally.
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
                        Using WebDAV sync alongside GitHub
                      </h3>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Each project uses either GitHub or WebDAV sync, never both at once. Older
                      WebDAV backups stay safe. Deleting a local project never deletes your GitHub
                      repo.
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
                TeXys builds into a purely static SPA at{' '}
                <code className="font-mono text-foreground">apps/web/dist</code> with no server-side
                compilation and <strong className="font-semibold text-foreground">zero</strong>{' '}
                COOP, COEP, or <code className="font-mono text-foreground">SharedArrayBuffer</code>{' '}
                headers required. Configure your static host to fall back to{' '}
                <code className="font-mono text-foreground">/index.html</code> (HTTP{' '}
                <code className="font-mono text-foreground">200</code>) for{' '}
                <code className="font-mono text-foreground">/</code>,{' '}
                <code className="font-mono text-foreground">/projects</code>,{' '}
                <code className="font-mono text-foreground">/docs</code>, and{' '}
                <code className="font-mono text-foreground">/editor</code> (legacy{' '}
                <code className="font-mono text-foreground">/guide</code> redirects client-side to{' '}
                <code className="font-mono text-foreground">/docs</code>).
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
                Runtime and bundle <code className="font-mono text-foreground">VITE_TEXYS_*</code>{' '}
                URLs are embedded at build time and hashed into cached{' '}
                <code className="font-mono text-foreground">.fmt</code> keys so runtime changes
                invalidate stale formats automatically. Serve{' '}
                <code className="font-mono text-foreground">/sw.js</code> with{' '}
                <code className="font-mono text-foreground">Cache-Control: no-cache</code> for
                offline reload updates.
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
                    Full configuration guide in{' '}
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
                    Start your first paper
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
