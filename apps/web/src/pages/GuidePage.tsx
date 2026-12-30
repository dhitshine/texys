import {
  ArrowLeft,
  ArrowSquareOut,
  ArrowsClockwise,
  BookOpen,
  CheckCircle,
  CloudCheck,
  FolderSimple,
  GitBranch,
  GithubLogo,
  Key,
  Lightning,
  Moon,
  ShieldCheck,
  Sun,
  UsersThree,
  WarningCircle,
} from '@phosphor-icons/react';
import { resolveTeXysLinks } from '../config/links';
import { Link } from '../router';

export interface GuidePageProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchEditor?: () => void;
  onPrefetchProjects?: () => void;
}

const FINE_GRAINED_PAT_URL = 'https://github.com/settings/personal-access-tokens/new';
const CLASSIC_PAT_URL = 'https://github.com/settings/tokens/new?scopes=repo&description=TeXys';
const NEW_REPO_URL = 'https://github.com/new';

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

const externalLinkClass = `inline-flex items-center gap-1 font-medium text-accent-foreground underline-offset-2 hover:underline ${focusRingClass}`;

const GUIDE_SECTIONS = [
  { id: 'setup-pat', label: '1. Create PAT' },
  { id: 'import-link', label: '2. Import or Link' },
  { id: 'team-workflow', label: '3. Branch & PR Workflow' },
  { id: 'base-path', label: '4. Base Path & Monorepos' },
  { id: 'conflicts', label: '5. Conflict Copies' },
  { id: 'safety', label: '6. Safety & WebDAV' },
] as const;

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

export function GuidePage({
  theme,
  onToggleTheme,
  onPrefetchEditor,
  onPrefetchProjects,
}: GuidePageProps) {
  const { repoUrl } = resolveTeXysLinks();

  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-background/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              to="/"
              className={`inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
            >
              <Lightning
                size={16}
                weight="fill"
                className="text-accent-foreground"
                aria-hidden="true"
              />
              <span className="font-mono text-sm font-semibold tracking-tight">TeXys</span>
            </Link>
            <div className="h-4 w-px shrink-0 bg-border-subtle" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 truncate text-xs font-semibold text-muted-foreground">
              <BookOpen size={14} aria-hidden="true" />
              <span>GitHub Collaboration Guide</span>
            </span>
          </div>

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
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border border-border-subtle bg-card px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-primary ${focusRingClass}`}
            >
              Projects
            </Link>

            <Link
              to="/editor"
              onPointerEnter={() => onPrefetchEditor?.()}
              onFocus={() => onPrefetchEditor?.()}
              className={`texys-press-btn inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md bg-accent px-3.5 text-xs font-semibold text-on-accent hover:opacity-95 ${focusRingClass}`}
            >
              Open Editor
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[960px] px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
        <Link
          to="/"
          className={`inline-flex items-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground ${focusRingClass}`}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>Back to Home</span>
        </Link>

        <header className="mt-6 border-b border-border-subtle pb-10">
          <h1 className="font-[family-name:var(--font-display)] text-4xl font-normal leading-[1.06] tracking-[-0.02em] text-foreground sm:text-6xl">
            Collaborate on LaTeX projects with GitHub.
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed text-muted-foreground">
            TeXys syncs directly from your browser to standard GitHub repositories — personal or
            organization, public or private. Co-authors work on branches, review Pull Requests on
            GitHub, and compile locally in WebAssembly with no compile server or proprietary config
            files.
          </p>

          <nav aria-label="Guide sections" className="mt-6 flex flex-wrap gap-2">
            {GUIDE_SECTIONS.map((section) => (
              <a
                key={section.id}
                href={`#${section.id}`}
                className={`inline-flex h-8 items-center rounded-md border border-border-subtle bg-card px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-primary ${focusRingClass}`}
              >
                {section.label}
              </a>
            ))}
          </nav>
        </header>

        <div className="divide-y divide-border-subtle">
          <section id="setup-pat" className="scroll-mt-20 py-12">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                <Key size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground">
                1. Create and connect a GitHub PAT
              </h2>
            </div>

            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Because TeXys runs as a static app with no backend server, write access and private
              repositories use a GitHub Personal Access Token (PAT) stored only in your browser{' '}
              <code className="font-mono text-foreground">localStorage</code>. Public repositories
              can be imported read-only without any token.
            </p>

            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Fine-grained PAT (recommended)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Best for scoping access strictly to your LaTeX repositories. Covers one resource
                  owner (your personal account or a single organization).
                </p>
                <ol className="mt-4 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                    <strong className="font-semibold text-foreground">Resource owner</strong> and
                    choose{' '}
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
                    Click <strong className="font-semibold text-foreground">Generate token</strong>,
                    open <strong className="font-semibold text-foreground">GitHub</strong> in{' '}
                    <code className="font-mono text-foreground">/projects</code> or the{' '}
                    <code className="font-mono text-foreground">/editor</code> toolbar, paste{' '}
                    <code className="font-mono text-foreground">github_pat_...</code>, and click{' '}
                    <strong className="font-semibold text-foreground">Save</strong>.
                  </li>
                </ol>
              </article>

              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Classic PAT (personal + multiple organizations)
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                  Use this if you collaborate across both personal repositories and multiple GitHub
                  Organizations from the same browser.
                </p>
                <ol className="mt-4 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                    (pre-fills description <code className="font-mono text-foreground">TeXys</code>{' '}
                    and selects the <code className="font-mono text-foreground">repo</code> scope).
                  </li>
                  <li>Set an expiration window and generate the token.</li>
                  <li>
                    Paste the <code className="font-mono text-foreground">ghp_...</code> token in
                    the <strong className="font-semibold text-foreground">GitHub Connection</strong>{' '}
                    panel and click <strong className="font-semibold text-foreground">Save</strong>.
                  </li>
                </ol>
              </article>
            </div>
          </section>

          <section id="import-link" className="scroll-mt-20 py-12">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                <UsersThree size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground">
                2. Invite collaborators and import or link a repository
              </h2>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Lead author: create repo &amp; link project
                </h3>
                <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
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
                    Open your project in <code className="font-mono text-foreground">/editor</code>,
                    click the <strong className="font-semibold text-foreground">GitBranch</strong>{' '}
                    toolbar icon, choose your repository, and click{' '}
                    <strong className="font-semibold text-foreground">Link</strong>.
                  </li>
                  <li>
                    Click <strong className="font-semibold text-foreground">Push</strong> — TeXys
                    bootstraps an empty repository automatically on the first commit.
                  </li>
                </ol>
              </article>

              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Co-author: import existing repository
                </h3>
                <ol className="mt-3 list-decimal space-y-2 pl-4 text-xs leading-relaxed text-muted-foreground">
                  <li>Accept the GitHub repository invitation and connect your PAT in TeXys.</li>
                  <li>
                    Open <code className="font-mono text-foreground">/projects</code> and click{' '}
                    <strong className="font-semibold text-foreground">Import from GitHub</strong>.
                  </li>
                  <li>
                    Paste a GitHub URL (for example{' '}
                    <code className="font-mono text-foreground">
                      https://github.com/lab-ai/icml-2026/tree/main/paper
                    </code>
                    ) or select the repository and branch from the dropdown pickers.
                  </li>
                  <li>
                    Click <strong className="font-semibold text-foreground">Import</strong>. TeXys
                    auto-detects the main file and engine from{' '}
                    <code className="font-mono text-foreground">% !TEX</code> magic comments or
                    document heuristics.
                  </li>
                </ol>
              </article>
            </div>
          </section>

          <section id="team-workflow" className="scroll-mt-20 py-12">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                <GitBranch size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground">
                3. Day-to-day team workflow (branches &amp; PRs)
              </h2>
            </div>

            <div className="mt-6 divide-y divide-border-subtle rounded-xl border border-border-subtle bg-card">
              {TEAM_STEPS.map((step, index) => {
                const Icon = step.icon;
                return (
                  <article key={step.title} className="flex items-start gap-4 p-5">
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-primary text-accent-foreground">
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
                );
              })}
            </div>
          </section>

          <section id="base-path" className="scroll-mt-20 py-12">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                <FolderSimple size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground">
                4. Organizing papers with Base Path
              </h2>
            </div>

            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              Leave <strong className="font-semibold text-foreground">Base Path</strong> empty to
              sync a dedicated repository root, or set a relative subfolder path to bind only one
              folder inside a larger repository. Files outside your Base Path are never imported or
              touched on Push.
            </p>

            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Code + paper monorepo (<code className="font-mono">basePath: paper</code>)
                </h3>
                <pre className="mt-3 overflow-x-auto rounded-lg border border-border-subtle bg-primary p-3 font-mono text-xs leading-relaxed text-foreground">
                  {`lab-ai/icml-2026
├── src/               # untouched by TeXys
├── experiments/       # untouched by TeXys
└── paper/             # Base Path -> TeXys root
    ├── main.tex
    ├── refs.bib
    └── figures/arch.pdf`}
                </pre>
              </article>

              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Personal multi-document repo (sibling Base Paths)
                </h3>
                <pre className="mt-3 overflow-x-auto rounded-lg border border-border-subtle bg-primary p-3 font-mono text-xs leading-relaxed text-foreground">
                  {`you/personal-latex
├── cv/                # Project 1 (basePath: cv)
│   ├── cv.tex
│   └── fonts/Inter.ttf
└── cover-letter/      # Project 2 (basePath: cover-letter)
    └── main.tex`}
                </pre>
              </article>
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

          <section id="conflicts" className="scroll-mt-20 py-12">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-card text-warning-foreground">
                <WarningCircle size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground">
                5. Resolving Conflict Copies
              </h2>
            </div>

            <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
              TeXys never force-pushes over a collaborator&apos;s commit. If both you and a teammate
              changed the same file since your last sync:
            </p>

            <ol className="mt-5 list-decimal space-y-2.5 rounded-xl border border-border-subtle bg-card p-5 pl-9 text-xs leading-relaxed text-muted-foreground">
              <li>
                Clicking <strong className="font-semibold text-foreground">Push</strong> rejects
                with a reminder to <strong className="font-semibold text-foreground">Pull</strong>{' '}
                first.
              </li>
              <li>
                Running <strong className="font-semibold text-foreground">Pull</strong> writes the
                incoming remote version to the original path (for example{' '}
                <code className="font-mono text-foreground">main.tex</code>) and preserves your
                local edits in a{' '}
                <code className="font-mono text-foreground">main.conflict-YYYYMMDDHHMMSS.tex</code>{' '}
                Conflict Copy.
              </li>
              <li>
                <strong className="font-semibold text-foreground">Push</strong> stays blocked while
                any <code className="font-mono text-foreground">*.conflict-*</code> file exists so
                conflict files never pollute your team&apos;s Git history.
              </li>
              <li>
                Merge the paragraphs you want from the conflict copy into{' '}
                <code className="font-mono text-foreground">main.tex</code>, delete the conflict
                copy in the file tree (or from <code className="font-mono">/projects</code>), then{' '}
                <strong className="font-semibold text-foreground">Push</strong>.
              </li>
            </ol>
          </section>

          <section id="safety" className="scroll-mt-20 py-12">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border-subtle bg-card text-accent-foreground">
                <ShieldCheck size={16} aria-hidden="true" />
              </span>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-normal tracking-[-0.02em] text-foreground">
                6. Ignore-and-Preserve &amp; WebDAV coexistence
              </h2>
            </div>

            <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <h3 className="text-sm font-semibold text-foreground">
                  Repository files TeXys protects
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Dotfiles and CI workflows (
                  <code className="font-mono text-foreground">.github/</code>,{' '}
                  <code className="font-mono text-foreground">.gitignore</code>,{' '}
                  <code className="font-mono text-foreground">.vscode/</code>), Git submodules,
                  symlinks, Git LFS pointers, files over 10 MB, and temporary LaTeX build files (
                  <code className="font-mono text-foreground">.aux</code>,{' '}
                  <code className="font-mono text-foreground">.log</code>,{' '}
                  <code className="font-mono text-foreground">.synctex.gz</code>) are ignored on
                  Pull and <strong className="font-semibold text-foreground">never deleted</strong>{' '}
                  on Push. Vector <code className="font-mono text-foreground">.pdf</code> figures
                  and <code className="font-mono text-foreground">.bbl</code> files remain fully
                  synced.
                </p>
              </article>

              <article className="rounded-xl border border-border-subtle bg-card p-5">
                <div className="flex items-center gap-2">
                  <CloudCheck
                    size={16}
                    className="shrink-0 text-accent-foreground"
                    aria-hidden="true"
                  />
                  <h3 className="text-sm font-semibold text-foreground">
                    Using WebDAV Sync alongside GitHub
                  </h3>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  WebDAV Sync and GitHub Repository Binding are mutually exclusive per project.
                  Projects linked to GitHub are automatically skipped by WebDAV Sync without
                  deleting prior WebDAV backups — so personal drafts can sync to Nextcloud while
                  team papers sync to GitHub in the same browser. Deleting a local project never
                  deletes the remote GitHub repository.
                </p>
              </article>
            </div>
          </section>
        </div>

        <section className="mt-4 flex flex-col justify-between gap-5 rounded-2xl border border-border-subtle bg-card p-6 sm:flex-row sm:items-center sm:p-8">
          <div>
            <h2 className="font-[family-name:var(--font-display)] text-2xl font-normal tracking-[-0.02em] text-foreground sm:text-3xl">
              Ready to connect your repository?
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Import a repository from the Projects dashboard or link an existing draft inside the
              editor.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2.5">
            <Link
              to="/projects"
              onPointerEnter={() => onPrefetchProjects?.()}
              onFocus={() => onPrefetchProjects?.()}
              className={`texys-press-btn inline-flex h-10 cursor-pointer items-center justify-center rounded-lg border border-border bg-primary px-4 text-xs font-semibold text-foreground hover:bg-secondary ${focusRingClass}`}
            >
              Open Projects
            </Link>
            <Link
              to="/editor"
              onPointerEnter={() => onPrefetchEditor?.()}
              onFocus={() => onPrefetchEditor?.()}
              className={`texys-press-btn inline-flex h-10 cursor-pointer items-center justify-center rounded-lg bg-accent px-5 text-xs font-semibold text-on-accent hover:opacity-95 ${focusRingClass}`}
            >
              Open Editor
            </Link>
          </div>
        </section>
      </main>
    </div>
  );
}

export default GuidePage;
