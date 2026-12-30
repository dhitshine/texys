import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsClockwise,
  CheckCircle,
  CloudCheck,
  FolderSimple,
  GitBranch,
  Key,
  ShieldCheck,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { m } from 'motion/react';
import { useEffect, useState } from 'react';
import { SiteNavbar } from '@/components/SiteNavbar';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';
import { Link } from '@/router';

export interface GuidePageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchEditor?: () => void;
  onPrefetchProjects?: () => void;
}

const FINE_GRAINED_PAT_URL = 'https://github.com/settings/personal-access-tokens/new';
const CLASSIC_PAT_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=TeXys';
const NEW_REPO_URL = 'https://github.com/new';

const TOC_SPRING = { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 } as const;

const externalLinkClass =
  'inline-flex items-center gap-1 font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const GUIDE_SECTIONS = [
  { id: 'setup-pat', label: '1. Create PAT' },
  { id: 'import-link', label: '2. Import or Link' },
  { id: 'team-workflow', label: '3. Branch & PR Workflow' },
  { id: 'base-path', label: '4. Base Path & Monorepos' },
  { id: 'conflicts', label: '5. Conflict Copies' },
  { id: 'safety', label: '6. Safety & WebDAV' },
] as const;

type GuideSectionId = (typeof GUIDE_SECTIONS)[number]['id'];

const TEAM_STEPS = [
  {
    icon: ArrowsClockwise,
    title: 'Check remote status and Pull first',
    body: 'Whenever you open a bound project in /editor, TeXys runs a lightweight ETag check to see if a collaborator pushed newer commits. If you see a Remote ahead indicator, open the GitBranch panel and click Pull before writing.',
  },
  {
    icon: GitBranch,
    title: 'Create a branch for your edits',
    body: 'Keep main clean or protected by creating a feature branch (such as section/method or fix/figures) right from the GitHub panel. If you already started typing on main, Create branch carries all unpushed local edits onto your new branch automatically.',
  },
  {
    icon: CheckCircle,
    title: 'Review changes and Push one atomic commit',
    body: 'TeXys never spams auto-commits on every keystroke. Open the GitHub panel, inspect the Added, Modified, and Deleted file summary, edit the commit message, and click Push to publish a single atomic commit attributed to your GitHub account.',
  },
  {
    icon: UsersThree,
    title: 'Review and merge via Pull Request on GitHub',
    body: 'Open a Pull Request on GitHub so co-authors can review LaTeX diffs, comment line by line, and merge into main. Switching to another existing branch in TeXys is guarded whenever you have unpushed local edits or unresolved conflict copies.',
  },
] as const;

function isGuideSectionId(value: string): value is GuideSectionId {
  return GUIDE_SECTIONS.some((section) => section.id === value);
}

export function GuidePage({
  theme,
  onToggleTheme,
  onPrefetchEditor,
  onPrefetchProjects,
}: GuidePageProps) {
  const [activeSection, setActiveSection] = useState<GuideSectionId>('setup-pat');

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const elements = GUIDE_SECTIONS.map((section) => document.getElementById(section.id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    if (elements.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        const topEntry = visible[0];
        if (topEntry && isGuideSectionId(topEntry.target.id)) {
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
        active="guide"
        theme={theme}
        onToggleTheme={onToggleTheme}
        onPrefetchEditor={onPrefetchEditor}
        onPrefetchProjects={onPrefetchProjects}
      />

      <main className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Home</span>
        </Link>

        <header className="mt-5 max-w-3xl">
          <Badge
            variant="outline"
            className="h-6 rounded-full border-border bg-card px-2.5 text-xs font-medium text-muted-foreground"
          >
            GitHub Collaboration Guide
          </Badge>
          <h1 className="mt-4 font-display text-4xl leading-[1.06] font-normal tracking-[-0.02em] text-foreground sm:text-5xl lg:text-6xl">
            Collaborate on LaTeX projects with GitHub.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
            TeXys syncs directly from your browser to standard GitHub repositories — personal or
            organization, public or private. Co-authors work on branches, review Pull Requests on
            GitHub, and compile locally in WebAssembly with no compile server or proprietary config
            files.
          </p>
        </header>

        <nav aria-label="Guide sections mobile" className="mt-6 flex flex-wrap gap-2 lg:hidden">
          {GUIDE_SECTIONS.map((section) => {
            const isActive = activeSection === section.id;
            return (
              <a
                key={section.id}
                href={`#${section.id}`}
                onClick={() => setActiveSection(section.id)}
                aria-current={isActive ? 'location' : undefined}
                className={cn(
                  'inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
            <nav aria-label="Guide sections" className="sticky top-24 flex flex-col gap-1">
              <p className="mb-1 px-3 text-xs font-semibold text-muted-foreground">On this page</p>
              {GUIDE_SECTIONS.map((section) => {
                const isActive = activeSection === section.id;
                return (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    onClick={() => setActiveSection(section.id)}
                    aria-current={isActive ? 'location' : undefined}
                    className={cn(
                      'relative flex h-9 items-center rounded-xl px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {isActive && (
                      <m.span
                        layoutId="guide-toc-pill"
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
            <section id="setup-pat" className="scroll-mt-24">
              <div className="flex items-center gap-3">
                <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-card text-accent-foreground">
                  <Key size={18} aria-hidden="true" />
                </span>
                <h2 className="font-display text-3xl font-normal tracking-[-0.02em] text-foreground">
                  1. Create and connect a GitHub PAT
                </h2>
              </div>

              <Alert className="mt-5 rounded-2xl border-border-subtle bg-card">
                <ShieldCheck aria-hidden="true" />
                <AlertTitle>Local-only token storage</AlertTitle>
                <AlertDescription>
                  Because TeXys runs as a static app with no backend server, write access and
                  private repositories use a GitHub Personal Access Token (PAT) stored only in your
                  browser <code className="font-mono text-foreground">localStorage</code>. Public
                  repositories can be imported read-only without any token.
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
                        Fine-grained PAT
                      </h3>
                      <Badge variant="default">Recommended</Badge>
                    </div>
                    <CardDescription className="text-xs leading-relaxed">
                      Best for scoping access strictly to your LaTeX repositories. Covers one
                      resource owner (your personal account or a single organization).
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                    <CardDescription className="text-xs leading-relaxed">
                      Use this if you collaborate across both personal repositories and multiple
                      GitHub Organizations from the same browser.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                  2. Invite collaborators and import or link a repository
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
                    <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                        <strong className="font-semibold text-foreground">GitBranch</strong> toolbar
                        icon, choose your repository, and click{' '}
                        <strong className="font-semibold text-foreground">Link</strong>.
                      </li>
                      <li>
                        Click <strong className="font-semibold text-foreground">Push</strong> —
                        TeXys bootstraps an empty repository automatically on the first commit.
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
                    <ol className="list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                        <code className="font-mono text-foreground">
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
                  3. Day-to-day team workflow (branches &amp; PRs)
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
                            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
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
                  4. Organizing papers with Base Path
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Leave <strong className="font-semibold text-foreground">Base Path</strong> empty to
                sync a dedicated repository root, or set a relative subfolder path to bind only one
                folder inside a larger repository. Files outside your Base Path are never imported
                or touched on Push.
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
                      Code + paper monorepo (<code className="font-mono">basePath: paper</code>)
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <pre className="overflow-x-auto rounded-xl border border-border-subtle bg-primary p-3 font-mono text-xs leading-relaxed text-foreground">
                      {`lab-ai/icml-2026
├── src/               # untouched by TeXys
├── experiments/       # untouched by TeXys
└── paper/             # Base Path -> TeXys root
    ├── main.tex
    ├── refs.bib
    └── figures/arch.pdf`}
                    </pre>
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
                      Personal multi-document repo (sibling Base Paths)
                    </h3>
                  </CardHeader>
                  <CardContent>
                    <pre className="overflow-x-auto rounded-xl border border-border-subtle bg-primary p-3 font-mono text-xs leading-relaxed text-foreground">
                      {`you/personal-latex
├── cv/                # Project 1 (basePath: cv)
│   ├── cv.tex
│   └── fonts/Inter.ttf
└── cover-letter/      # Project 2 (basePath: cover-letter)
    └── main.tex`}
                    </pre>
                  </CardContent>
                </Card>
              </div>

              <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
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
                  5. Resolving Conflict Copies
                </h2>
              </div>

              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                TeXys never force-pushes over a collaborator&apos;s commit. If both you and a
                teammate changed the same file since your last sync:
              </p>

              <Card
                size="sm"
                className="mt-5 rounded-2xl border border-border-subtle bg-card shadow-sm ring-0"
              >
                <CardContent>
                  <ol className="list-decimal space-y-2.5 pl-4 text-xs leading-relaxed text-muted-foreground">
                    <li>
                      Clicking <strong className="font-semibold text-foreground">Push</strong>{' '}
                      rejects with a reminder to{' '}
                      <strong className="font-semibold text-foreground">Pull</strong> first.
                    </li>
                    <li>
                      Running <strong className="font-semibold text-foreground">Pull</strong> writes
                      the incoming remote version to the original path (for example{' '}
                      <code className="font-mono text-foreground">main.tex</code>) and preserves
                      your local edits in a{' '}
                      <code className="font-mono text-foreground">
                        main.conflict-YYYYMMDDHHMMSS.tex
                      </code>{' '}
                      Conflict Copy.
                    </li>
                    <li>
                      <strong className="font-semibold text-foreground">Push</strong> stays blocked
                      while any <code className="font-mono text-foreground">*.conflict-*</code> file
                      exists so conflict files never pollute your team&apos;s Git history.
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
                <AlertDescription className="text-xs">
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
                  6. Ignore-and-Preserve &amp; WebDAV coexistence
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
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Dotfiles and CI workflows (
                      <code className="font-mono text-foreground">.github/</code>,{' '}
                      <code className="font-mono text-foreground">.gitignore</code>,{' '}
                      <code className="font-mono text-foreground">.vscode/</code>), Git submodules,
                      symlinks, Git LFS pointers, files over 10 MB, and temporary LaTeX build files
                      (<code className="font-mono text-foreground">.aux</code>,{' '}
                      <code className="font-mono text-foreground">.log</code>,{' '}
                      <code className="font-mono text-foreground">.synctex.gz</code>) are ignored on
                      Pull and{' '}
                      <strong className="font-semibold text-foreground">never deleted</strong> on
                      Push. Vector <code className="font-mono text-foreground">.pdf</code> figures
                      and <code className="font-mono text-foreground">.bbl</code> files remain fully
                      synced.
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
                        Using WebDAV Sync alongside GitHub
                      </h3>
                    </div>
                  </CardHeader>
                  <CardContent>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      WebDAV Sync and GitHub Repository Binding are mutually exclusive per project.
                      Projects linked to GitHub are automatically skipped by WebDAV Sync without
                      deleting prior WebDAV backups — so personal drafts can sync to Nextcloud while
                      team papers sync to GitHub in the same browser. Deleting a local project never
                      deletes the remote GitHub repository.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </section>

            <Card className="rounded-3xl border border-border-subtle bg-card py-0 shadow-sm ring-0">
              <CardContent className="flex flex-col justify-between gap-5 p-6 sm:flex-row sm:items-center sm:p-8">
                <div>
                  <h2 className="font-display text-2xl font-normal tracking-[-0.02em] text-foreground sm:text-3xl">
                    Ready to connect your repository?
                  </h2>
                  <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                    Import a repository from the Projects dashboard or link an existing draft inside
                    the editor.
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2.5">
                  <Link
                    to="/projects"
                    onPointerEnter={() => onPrefetchProjects?.()}
                    onFocus={() => onPrefetchProjects?.()}
                    className={cn(
                      buttonVariants({ variant: 'outline', size: 'lg' }),
                      'bg-background px-4 text-xs font-semibold dark:bg-background',
                    )}
                  >
                    Open Projects
                  </Link>
                  <Link
                    to="/editor"
                    onPointerEnter={() => onPrefetchEditor?.()}
                    onFocus={() => onPrefetchEditor?.()}
                    className={cn(buttonVariants({ size: 'lg' }), 'px-5 text-xs font-semibold')}
                  >
                    Open Editor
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

export default GuidePage;
