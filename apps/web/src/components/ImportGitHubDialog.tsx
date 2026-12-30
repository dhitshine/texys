import {
  ArrowSquareOut,
  ArrowsClockwise,
  CloudArrowUp,
  GitBranch,
  Key,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  type ReactElement,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  formatGitHubErrorMessage,
  normalizeBasePath,
  parseGitHubTargetUrl,
  resolveTreeTailAgainstBranches,
} from '../services/github-config';
import {
  GitHubApiError,
  type GitHubBranchSummary,
  type GitHubConnectionConfig,
  type GitHubImportResult,
  type GitHubRepoSummary,
  type GitHubSkippedFile,
} from '../services/github-types';
import { GitHubConnectionForm, type GitHubConnectionFormProps } from './GitHubConnectionForm';

export interface GitHubTargetInput {
  owner: string;
  repo: string;
  branch: string;
  basePath: string;
}

export interface ImportGitHubDialogProps {
  open: boolean;
  connection: GitHubConnectionConfig | null;
  onClose: () => void;
  onSaveConnection: GitHubConnectionFormProps['onSave'];
  onDisconnectConnection: GitHubConnectionFormProps['onDisconnect'];
  onTestToken: GitHubConnectionFormProps['onTestToken'];
  onListRepos: () => Promise<GitHubRepoSummary[]>;
  onListBranches: (owner: string, repo: string) => Promise<GitHubBranchSummary[]>;
  onImport: (
    input: GitHubTargetInput & { projectName?: string; createIfMissingBasePath?: boolean },
  ) => Promise<GitHubImportResult | undefined> | Promise<void> | GitHubImportResult | void;
  onOpenExistingProject?: (projectId: string) => void;
}

type ActiveTab = 'import' | 'connection';

const BRANCH_FETCH_DEBOUNCE_MS = 300;

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const fieldClass = `h-8 w-full rounded-md border border-border-subtle bg-background px-2.5 text-xs text-foreground ${focusRingClass}`;

const secondaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const primaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const iconButtonClass = `inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

function extractConflictProjectId(error: unknown): string | null {
  if (error && typeof error === 'object') {
    const record = error as { existingProjectId?: unknown; conflictProjectId?: unknown };
    if (typeof record.existingProjectId === 'string' && record.existingProjectId.trim()) {
      return record.existingProjectId.trim();
    }
    if (typeof record.conflictProjectId === 'string' && record.conflictProjectId.trim()) {
      return record.conflictProjectId.trim();
    }
  }
  if (error instanceof Error) {
    const exactMatch = /already bound to local project "([^"]+)"/i.exec(error.message);
    if (exactMatch) return exactMatch[1];
    const overlapMatch = /overlaps existing binding .* on project "([^"]+)"/i.exec(error.message);
    if (overlapMatch) return overlapMatch[1];
  }
  return null;
}

function getWarnedSkippedFiles(skipped: readonly GitHubSkippedFile[]): GitHubSkippedFile[] {
  return skipped.filter((entry) => entry.reason === 'lfs' || entry.reason === 'too-large');
}

function formatSkipReason(reason: GitHubSkippedFile['reason']): string {
  return reason === 'lfs' ? 'LFS pointer' : '> 10 MB';
}

const MANAGE_PAT_REPOS_URL = 'https://github.com/settings/personal-access-tokens';

function extractMissingBasePath(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  const match = message.match(/^Base Path "([^"]+)" was not found on branch /);
  return match?.[1] ?? null;
}

function isNotFoundGitHubError(error: unknown, formattedMessage: string): boolean {
  return (
    (error instanceof GitHubApiError && error.code === 'not_found') ||
    /not found, or is inaccessible with your current PAT/i.test(formattedMessage)
  );
}

export function ImportGitHubDialog({
  open,
  connection,
  onClose,
  onSaveConnection,
  onDisconnectConnection,
  onTestToken,
  onListRepos,
  onListBranches,
  onImport,
  onOpenExistingProject,
}: ImportGitHubDialogProps): ReactElement | null {
  const [activeTab, setActiveTab] = useState<ActiveTab>('import');
  const [urlInput, setUrlInput] = useState('');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [basePath, setBasePath] = useState('');
  const [projectName, setProjectName] = useState('');

  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [repoQuery, setRepoQuery] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  const [branches, setBranches] = useState<GitHubBranchSummary[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);

  const [importing, setImporting] = useState(false);
  const [alert, setAlert] = useState<string | null>(null);
  const [conflictProjectId, setConflictProjectId] = useState<string | null>(null);
  const [missingBasePath, setMissingBasePath] = useState<string | null>(null);
  const [showManagePatLink, setShowManagePatLink] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [skippedWarnings, setSkippedWarnings] = useState<GitHubSkippedFile[]>([]);

  const wasOpenRef = useRef(false);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const importTabRef = useRef<HTMLButtonElement>(null);
  const connectionTabRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const onListReposRef = useRef(onListRepos);
  const onListBranchesRef = useRef(onListBranches);
  const reposLoadedTokenRef = useRef<string | null>(null);
  const branchRequestIdRef = useRef(0);
  const branchCacheRef = useRef<Map<string, GitHubBranchSummary[]>>(new Map());
  const branchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevConnectionTokenRef = useRef<string | null>(connection?.token ?? null);
  const importingRef = useRef(false);
  const activeRawTreeTailRef = useRef<string | null>(null);
  const branchRef = useRef('');

  onCloseRef.current = onClose;
  onListReposRef.current = onListRepos;
  onListBranchesRef.current = onListBranches;
  branchRef.current = branch;
  importingRef.current = importing;

  const clearBranchDebounce = useCallback(() => {
    if (branchDebounceTimerRef.current !== null) {
      clearTimeout(branchDebounceTimerRef.current);
      branchDebounceTimerRef.current = null;
    }
  }, []);

  const titleId = useId();
  const importTabId = useId();
  const connectionTabId = useId();
  const importPanelId = useId();
  const connectionPanelId = useId();
  const urlId = useId();
  const searchId = useId();
  const ownerId = useId();
  const repoId = useId();
  const branchId = useId();
  const basePathId = useId();
  const projectNameId = useId();

  const connectionToken = connection?.token ?? null;

  useEffect(() => {
    if (prevConnectionTokenRef.current !== connectionToken) {
      prevConnectionTokenRef.current = connectionToken;
      clearBranchDebounce();
      branchRequestIdRef.current += 1;
      branchCacheRef.current.clear();
    }
    if (open && !wasOpenRef.current) {
      clearBranchDebounce();
      branchCacheRef.current.clear();
      setActiveTab('import');
      setUrlInput('');
      setOwner('');
      setRepo('');
      setBranch('');
      setBasePath('');
      setProjectName('');
      setRepoQuery('');
      setReposError(null);
      setBranches([]);
      setLoadingBranches(false);
      setImporting(false);
      setAlert(null);
      setConflictProjectId(null);
      setMissingBasePath(null);
      setShowManagePatLink(false);
      setStatus(null);
      setSkippedWarnings([]);
      activeRawTreeTailRef.current = null;
      reposLoadedTokenRef.current = null;
    } else if (!open && wasOpenRef.current) {
      clearBranchDebounce();
      branchCacheRef.current.clear();
      branchRequestIdRef.current += 1;
      reposLoadedTokenRef.current = null;
    }
    wasOpenRef.current = open;
  }, [open, connectionToken, clearBranchDebounce]);

  useEffect(() => {
    return () => {
      clearBranchDebounce();
    };
  }, [clearBranchDebounce]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    urlInputRef.current?.focus();
    return () => {
      previous?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (importingRef.current) return;
        onCloseRef.current();
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open]);

  useEffect(() => {
    if (!open || !connection) {
      if (!connection) {
        setRepos([]);
        setReposError(null);
        reposLoadedTokenRef.current = null;
      }
      return;
    }
    if (reposLoadedTokenRef.current === connection.token) return;
    reposLoadedTokenRef.current = connection.token;
    let cancelled = false;
    setLoadingRepos(true);
    setReposError(null);
    void onListReposRef
      .current()
      .then((items) => {
        if (!cancelled) {
          setRepos(items);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setReposError(formatGitHubErrorMessage(error));
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingRepos(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, connection]);

  const filteredRepos = useMemo(() => {
    const query = repoQuery.trim().toLowerCase();
    if (!query) return repos;
    return repos.filter((item) => {
      const haystack = `${item.fullName} ${item.description ?? ''}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [repos, repoQuery]);

  const branchOptions = useMemo(() => {
    const names = branches.map((item) => item.name);
    if (branch && !names.includes(branch)) {
      return [branch, ...names];
    }
    return names;
  }, [branches, branch]);

  if (!open) return null;

  function fetchBranchesFor(
    targetOwner: string,
    targetRepo: string,
    rawTreeTail: string | null,
    defaultBranchHint?: string,
    options?: { bypassCache?: boolean },
  ) {
    const cleanOwner = targetOwner.trim();
    const cleanRepo = targetRepo.trim();
    if (!cleanOwner || !cleanRepo) return;

    const cacheKey = `${cleanOwner.toLowerCase()}/${cleanRepo.toLowerCase()}`;

    const applyBranchList = (list: GitHubBranchSummary[]) => {
      setBranches(list);
      const branchNames = list.map((item) => item.name);

      if (rawTreeTail && activeRawTreeTailRef.current === rawTreeTail) {
        const resolved = resolveTreeTailAgainstBranches(rawTreeTail, branchNames);
        if (resolved) {
          setBranch(resolved.branch);
          setBasePath(resolved.basePath);
        }
        return;
      }

      if (!branchRef.current && list.length > 0) {
        const preferred =
          (defaultBranchHint && branchNames.includes(defaultBranchHint)
            ? defaultBranchHint
            : null) ?? (branchNames.includes('main') ? 'main' : list[0].name);
        setBranch(preferred);
      }
    };

    if (!options?.bypassCache && branchCacheRef.current.has(cacheKey)) {
      branchRequestIdRef.current += 1;
      setLoadingBranches(false);
      applyBranchList(branchCacheRef.current.get(cacheKey) ?? []);
      return;
    }

    const requestId = branchRequestIdRef.current + 1;
    branchRequestIdRef.current = requestId;
    setLoadingBranches(true);

    void onListBranchesRef
      .current(cleanOwner, cleanRepo)
      .then((list) => {
        if (requestId !== branchRequestIdRef.current) return;
        branchCacheRef.current.set(cacheKey, list);
        applyBranchList(list);
      })
      .catch(() => {
        if (requestId !== branchRequestIdRef.current) return;
        setBranches([]);
      })
      .finally(() => {
        if (requestId === branchRequestIdRef.current) {
          setLoadingBranches(false);
        }
      });
  }

  function handleUrlChange(value: string) {
    clearBranchDebounce();
    setUrlInput(value);
    setAlert(null);
    setConflictProjectId(null);
    setStatus(null);
    setSkippedWarnings([]);

    if (!value.trim()) {
      activeRawTreeTailRef.current = null;
      return;
    }

    const parsed = parseGitHubTargetUrl(value);
    if (!parsed.target) {
      activeRawTreeTailRef.current = null;
      return;
    }

    const target = parsed.target;
    const repoChanged =
      target.owner.toLowerCase() !== owner.toLowerCase() ||
      target.repo.toLowerCase() !== repo.toLowerCase();
    const knownRepo = repos.find(
      (item) =>
        item.owner.toLowerCase() === target.owner.toLowerCase() &&
        item.name.toLowerCase() === target.repo.toLowerCase(),
    );

    setOwner(target.owner);
    setRepo(target.repo);
    if (repoChanged) {
      setBranches([]);
    }

    if (target.branch !== undefined) {
      branchRef.current = target.branch;
      setBranch(target.branch);
    } else if (repoChanged || !target.rawTreeTail) {
      const nextBranch = knownRepo?.defaultBranch ?? '';
      branchRef.current = nextBranch;
      setBranch(nextBranch);
    }

    setBasePath(target.basePath ?? '');

    const rawTreeTail = target.rawTreeTail ?? null;
    activeRawTreeTailRef.current = rawTreeTail;
    const targetOwner = target.owner;
    const targetRepo = target.repo;
    const defaultBranchHint = knownRepo?.defaultBranch;
    branchDebounceTimerRef.current = setTimeout(() => {
      branchDebounceTimerRef.current = null;
      fetchBranchesFor(targetOwner, targetRepo, rawTreeTail, defaultBranchHint);
    }, BRANCH_FETCH_DEBOUNCE_MS);
  }

  function handleSelectRepo(selected: GitHubRepoSummary) {
    clearBranchDebounce();
    activeRawTreeTailRef.current = null;
    setOwner(selected.owner);
    setRepo(selected.name);
    branchRef.current = selected.defaultBranch;
    setBranch(selected.defaultBranch);
    setBasePath('');
    setUrlInput(selected.htmlUrl);
    setAlert(null);
    setConflictProjectId(null);
    setMissingBasePath(null);
    setShowManagePatLink(false);
    setStatus(null);
    setSkippedWarnings([]);
    fetchBranchesFor(selected.owner, selected.name, null, selected.defaultBranch);
  }

  function handleRefreshRepos() {
    if (!connection || loadingRepos) return;
    reposLoadedTokenRef.current = connection.token;
    setLoadingRepos(true);
    setReposError(null);
    void onListReposRef
      .current()
      .then((items) => setRepos(items))
      .catch((error) => setReposError(formatGitHubErrorMessage(error)))
      .finally(() => setLoadingRepos(false));
  }

  async function handleImport(createIfMissingBasePath = false) {
    if (importing) return;
    setAlert(null);
    setConflictProjectId(null);
    setMissingBasePath(null);
    setShowManagePatLink(false);
    setStatus(null);
    setSkippedWarnings([]);

    const cleanOwner = owner.trim();
    const cleanRepo = repo.trim();
    const cleanBranch = branch.trim();
    const cleanName = projectName.trim();

    if (!cleanOwner || !cleanRepo) {
      setAlert('Enter a GitHub repository URL or owner and repository name.');
      return;
    }
    const normalizedBase = normalizeBasePath(basePath);
    if (normalizedBase.basePath === null) {
      setAlert(normalizedBase.error ?? 'Invalid Base Path.');
      return;
    }

    clearBranchDebounce();
    setImporting(true);
    try {
      const payload: GitHubTargetInput & {
        projectName?: string;
        createIfMissingBasePath?: boolean;
      } = {
        owner: cleanOwner,
        repo: cleanRepo,
        branch: cleanBranch,
        basePath: normalizedBase.basePath,
        ...(cleanName ? { projectName: cleanName } : {}),
        ...(createIfMissingBasePath ? { createIfMissingBasePath: true } : {}),
      };
      const result = await onImport(payload);
      const warned = result ? getWarnedSkippedFiles(result.skippedFiles) : [];
      setSkippedWarnings(warned);
      setStatus(
        result?.binding.lastCommitSha === null
          ? 'Initialized starter project from empty repository — open it and Push to create the first commit.'
          : createIfMissingBasePath && result?.binding.basePath
            ? `Initialized starter project in "${result.binding.basePath}" — open it and Push to create the folder on GitHub.`
            : warned.length > 0
              ? `Imported with ${warned.length} skipped file${warned.length === 1 ? '' : 's'}.`
              : 'Repository imported.',
      );
    } catch (error) {
      const formatted = formatGitHubErrorMessage(error);
      setAlert(formatted);
      setConflictProjectId(extractConflictProjectId(error));
      setMissingBasePath(
        !createIfMissingBasePath && connection ? extractMissingBasePath(error) : null,
      );
      setShowManagePatLink(Boolean(connection) && isNotFoundGitHubError(error, formatted));
    } finally {
      setImporting(false);
    }
  }

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const order: readonly ActiveTab[] = ['import', 'connection'];
    const currentIndex = order.indexOf(activeTab);
    let nextTab: ActiveTab | null = null;
    if (event.key === 'ArrowRight') {
      nextTab = order[(currentIndex + 1) % order.length];
    } else if (event.key === 'ArrowLeft') {
      nextTab = order[(currentIndex - 1 + order.length) % order.length];
    } else if (event.key === 'Home') {
      nextTab = order[0];
    } else if (event.key === 'End') {
      nextTab = order[order.length - 1];
    }
    if (!nextTab) return;
    event.preventDefault();
    setActiveTab(nextTab);
    if (nextTab === 'import') {
      importTabRef.current?.focus();
    } else {
      connectionTabRef.current?.focus();
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        disabled={importing}
        onClick={() => {
          if (!importing) onClose();
        }}
        className="fixed inset-0 bg-background/70"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border-subtle bg-card p-5 text-foreground shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitBranch size={20} className="shrink-0 text-accent-foreground" aria-hidden="true" />
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              Import from GitHub
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            disabled={importing}
            onClick={() => {
              if (!importing) onClose();
            }}
            className={iconButtonClass}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Import from GitHub sections"
          className="mt-4 flex items-center gap-1 border-b border-border-subtle"
        >
          <button
            ref={importTabRef}
            id={importTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'import'}
            aria-controls={importPanelId}
            tabIndex={activeTab === 'import' ? 0 : -1}
            onClick={() => setActiveTab('import')}
            onKeyDown={handleTabKeyDown}
            className={`cursor-pointer border-b-2 px-3 py-2 text-xs font-medium transition-colors duration-150 ${
              activeTab === 'import'
                ? 'border-accent text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            } ${focusRingClass}`}
          >
            Import repository
          </button>
          <button
            ref={connectionTabRef}
            id={connectionTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'connection'}
            aria-controls={connectionPanelId}
            tabIndex={activeTab === 'connection' ? 0 : -1}
            onClick={() => setActiveTab('connection')}
            onKeyDown={handleTabKeyDown}
            className={`inline-flex cursor-pointer items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-medium transition-colors duration-150 ${
              activeTab === 'connection'
                ? 'border-accent text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            } ${focusRingClass}`}
          >
            <Key size={13} aria-hidden="true" />
            <span>GitHub Connection</span>
          </button>
        </div>

        {activeTab === 'connection' ? (
          <div
            id={connectionPanelId}
            role="tabpanel"
            aria-labelledby={connectionTabId}
            className="mt-4"
          >
            <GitHubConnectionForm
              config={connection}
              onSave={onSaveConnection}
              onTestToken={onTestToken}
              onDisconnect={onDisconnectConnection}
            />
          </div>
        ) : (
          <div
            id={importPanelId}
            role="tabpanel"
            aria-labelledby={importTabId}
            className="mt-4 flex flex-col gap-3"
          >
            {!connection && (
              <div className="flex items-start justify-between gap-2 rounded-md border border-border-subtle bg-primary p-2.5 text-xs leading-relaxed text-muted-foreground">
                <p>
                  Public read-only mode. Connect a GitHub PAT to import private repositories or push
                  changes later.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('connection')}
                  className={`shrink-0 cursor-pointer text-xs font-medium text-accent-foreground hover:underline ${focusRingClass}`}
                >
                  Connect
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Import an existing repository or initialize an empty one.
              </p>
              <a
                href="https://github.com/new"
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium text-accent-foreground hover:underline ${focusRingClass}`}
              >
                <span>Create new repo on GitHub</span>
                <ArrowSquareOut size={12} aria-hidden="true" />
              </a>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={urlId} className="text-xs font-medium text-foreground">
                GitHub URL or owner/repo
              </label>
              <input
                ref={urlInputRef}
                id={urlId}
                type="text"
                placeholder="https://github.com/owner/repo/tree/main/paper"
                value={urlInput}
                onChange={(event) => handleUrlChange(event.target.value)}
                disabled={importing}
                className={`${fieldClass} font-mono`}
              />
            </div>

            {connection && (
              <div className="flex flex-col gap-1.5 rounded-md border border-border-subtle bg-primary/60 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={searchId} className="text-xs font-medium text-foreground">
                    Your repositories
                  </label>
                  <button
                    type="button"
                    aria-label="Refresh repositories"
                    onClick={handleRefreshRepos}
                    disabled={loadingRepos || importing}
                    className={iconButtonClass}
                  >
                    <ArrowsClockwise size={13} aria-hidden="true" />
                  </button>
                </div>
                <input
                  id={searchId}
                  type="search"
                  aria-label="Search repositories"
                  placeholder="Filter repositories..."
                  value={repoQuery}
                  onChange={(event) => setRepoQuery(event.target.value)}
                  disabled={importing}
                  className={fieldClass}
                />
                {reposError && (
                  <p role="alert" className="text-xs text-destructive-foreground">
                    {reposError}
                  </p>
                )}
                {loadingRepos ? (
                  <p className="py-1 text-xs text-muted-foreground">Loading repositories...</p>
                ) : filteredRepos.length === 0 ? (
                  <p className="py-1 text-xs text-muted-foreground">No matching repositories.</p>
                ) : (
                  <ul className="max-h-32 overflow-y-auto rounded-md border border-border-subtle bg-background">
                    {filteredRepos.map((item) => {
                      const selected =
                        item.owner.toLowerCase() === owner.toLowerCase() &&
                        item.name.toLowerCase() === repo.toLowerCase();
                      return (
                        <li
                          key={item.fullName}
                          className="border-b border-border-subtle last:border-b-0"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectRepo(item)}
                            disabled={importing}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ${
                              selected
                                ? 'bg-secondary font-medium text-foreground'
                                : 'text-foreground hover:bg-primary'
                            } ${focusRingClass}`}
                          >
                            <span className="truncate font-mono">{item.fullName}</span>
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {item.private ? 'Private' : 'Public'}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <label htmlFor={ownerId} className="text-xs font-medium text-foreground">
                  Owner
                </label>
                <input
                  id={ownerId}
                  type="text"
                  value={owner}
                  onChange={(event) => {
                    clearBranchDebounce();
                    activeRawTreeTailRef.current = null;
                    setOwner(event.target.value);
                  }}
                  disabled={importing}
                  className={`${fieldClass} font-mono`}
                />
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor={repoId} className="text-xs font-medium text-foreground">
                  Repository
                </label>
                <input
                  id={repoId}
                  type="text"
                  value={repo}
                  onChange={(event) => {
                    clearBranchDebounce();
                    activeRawTreeTailRef.current = null;
                    setRepo(event.target.value);
                  }}
                  disabled={importing}
                  className={`${fieldClass} font-mono`}
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <label htmlFor={branchId} className="text-xs font-medium text-foreground">
                    Branch
                  </label>
                  <button
                    type="button"
                    aria-label="Refresh branches"
                    onClick={() => {
                      clearBranchDebounce();
                      fetchBranchesFor(owner, repo, null, branch || undefined, {
                        bypassCache: true,
                      });
                    }}
                    disabled={loadingBranches || importing || !owner.trim() || !repo.trim()}
                    className={iconButtonClass}
                  >
                    <ArrowsClockwise size={12} aria-hidden="true" />
                  </button>
                </div>
                {branchOptions.length > 0 ? (
                  <select
                    id={branchId}
                    value={branch}
                    onChange={(event) => {
                      activeRawTreeTailRef.current = null;
                      setBranch(event.target.value);
                    }}
                    disabled={importing}
                    className={`${fieldClass} font-mono`}
                  >
                    {branchOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={branchId}
                    type="text"
                    placeholder="main"
                    value={branch}
                    onChange={(event) => {
                      activeRawTreeTailRef.current = null;
                      setBranch(event.target.value);
                    }}
                    disabled={importing}
                    className={`${fieldClass} font-mono`}
                  />
                )}
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor={basePathId}
                  className="flex h-7 items-center text-xs font-medium text-foreground"
                >
                  Base Path
                </label>
                <input
                  id={basePathId}
                  type="text"
                  placeholder="Optional subfolder (e.g. paper)"
                  value={basePath}
                  onChange={(event) => {
                    activeRawTreeTailRef.current = null;
                    setBasePath(event.target.value);
                    setMissingBasePath(null);
                  }}
                  disabled={importing}
                  className={`${fieldClass} font-mono`}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label htmlFor={projectNameId} className="text-xs font-medium text-foreground">
                Project name (optional)
              </label>
              <input
                id={projectNameId}
                type="text"
                placeholder="Defaults to repository or Base Path name"
                value={projectName}
                onChange={(event) => setProjectName(event.target.value)}
                disabled={importing}
                className={fieldClass}
              />
            </div>

            {alert && (
              <div className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2.5">
                <p role="alert" className="text-xs text-destructive-foreground">
                  {alert}
                </p>
                {conflictProjectId && onOpenExistingProject && (
                  <button
                    type="button"
                    onClick={() => onOpenExistingProject(conflictProjectId)}
                    className={`${secondaryButtonClass} self-start`}
                  >
                    Open existing project
                  </button>
                )}
                {missingBasePath && connection && (
                  <button
                    type="button"
                    disabled={importing}
                    onClick={() => void handleImport(true)}
                    className={`${secondaryButtonClass} self-start`}
                  >
                    Create starter project in &quot;{missingBasePath}&quot;
                  </button>
                )}
                {showManagePatLink && connection && (
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    If you just created a private repo with a Fine-grained PAT, add it under{' '}
                    <a
                      href={MANAGE_PAT_REPOS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`inline-flex items-center gap-1 font-medium text-accent-foreground hover:underline ${focusRingClass}`}
                    >
                      <span>Manage PAT repositories on GitHub</span>
                      <ArrowSquareOut size={12} aria-hidden="true" />
                    </a>
                    .
                  </p>
                )}
              </div>
            )}

            {skippedWarnings.length > 0 && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-md border border-warning-foreground/30 bg-primary p-2.5 text-xs text-warning-foreground"
              >
                <WarningCircle
                  size={14}
                  weight="fill"
                  className="mt-0.5 shrink-0"
                  aria-hidden="true"
                />
                <div className="flex flex-col gap-1">
                  <p className="font-medium">
                    Skipped {skippedWarnings.length} file{skippedWarnings.length === 1 ? '' : 's'}{' '}
                    (LFS pointer or &gt; 10 MB):
                  </p>
                  <ul className="list-inside list-disc space-y-0.5 font-mono text-[11px]">
                    {skippedWarnings.map((entry) => (
                      <li key={entry.path}>
                        {entry.path} ({formatSkipReason(entry.reason)})
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )}

            {status && skippedWarnings.length === 0 && (
              <p role="status" className="text-xs font-medium text-foreground">
                {status}
              </p>
            )}

            <div className="mt-1 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={importing}
                className={secondaryButtonClass}
              >
                <X size={14} aria-hidden="true" />
                <span>Close</span>
              </button>
              <button
                type="button"
                onClick={() => void handleImport()}
                disabled={importing}
                className={primaryButtonClass}
              >
                <CloudArrowUp size={14} aria-hidden="true" />
                <span>{importing ? 'Importing...' : 'Import repository'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
