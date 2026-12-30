import {
  ArrowDown,
  ArrowSquareOut,
  ArrowsClockwise,
  ArrowUp,
  GitBranch,
  Key,
  LinkBreak,
  LinkSimple,
  Plus,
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
import { computeLocalGitHubDiff } from '../services/github-sync';
import {
  GitHubApiError,
  type GitHubBranchSummary,
  type GitHubConnectionConfig,
  type GitHubLinkResult,
  type GitHubPullResult,
  type GitHubPushResult,
  type GitHubRemoteStatus,
  type GitHubRepoSummary,
  type GitHubRepositoryBinding,
  type GitHubSkippedFile,
} from '../services/github-types';
import type { ProjectData } from '../store/project-db';
import { GitHubConnectionForm, type GitHubConnectionFormProps } from './GitHubConnectionForm';
import type { GitHubTargetInput } from './ImportGitHubDialog';

export interface GitHubProjectDialogProps {
  open: boolean;
  project: ProjectData;
  binding: GitHubRepositoryBinding | null;
  connection: GitHubConnectionConfig | null;
  remoteAhead: boolean;
  onClose: () => void;
  onSaveConnection: GitHubConnectionFormProps['onSave'];
  onDisconnectConnection: GitHubConnectionFormProps['onDisconnect'];
  onTestToken: GitHubConnectionFormProps['onTestToken'];
  onListRepos: () => Promise<GitHubRepoSummary[]>;
  onListBranches: (owner: string, repo: string) => Promise<GitHubBranchSummary[]>;
  onLink: (
    input: GitHubTargetInput,
  ) => Promise<GitHubLinkResult | undefined> | Promise<void> | GitHubLinkResult | void;
  onUnlink: () => Promise<void> | void;
  onPull: () => Promise<GitHubPullResult | undefined> | Promise<void> | GitHubPullResult | void;
  onPush: (
    commitMessage: string,
  ) => Promise<GitHubPushResult | undefined> | Promise<void> | GitHubPushResult | void;
  onRefreshStatus: () =>
    | Promise<GitHubRemoteStatus | undefined>
    | Promise<void>
    | GitHubRemoteStatus
    | void;
  onCreateBranch: (
    newBranch: string,
  ) =>
    | Promise<GitHubRepositoryBinding | undefined>
    | Promise<void>
    | GitHubRepositoryBinding
    | void;
  onSwitchBranch: (
    targetBranch: string,
    options?: { discardLocalChanges?: boolean },
  ) => Promise<GitHubPullResult | undefined> | Promise<void> | GitHubPullResult | void;
  onOpenExistingProject?: (projectId: string) => void;
}

type ActiveTab = 'repository' | 'connection';
type PendingAction =
  'link' | 'unlink' | 'pull' | 'push' | 'refresh' | 'createBranch' | 'switchBranch' | null;

const BRANCH_FETCH_DEBOUNCE_MS = 300;

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const fieldClass = `h-8 w-full rounded-md border border-border-subtle bg-background px-2.5 text-xs text-foreground ${focusRingClass}`;

const secondaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const primaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const destructiveButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-destructive-foreground transition-colors duration-150 hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const iconButtonClass = `inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const MANAGE_PAT_REPOS_URL = 'https://github.com/settings/personal-access-tokens';

function isNotFoundGitHubError(error: unknown, formattedMessage: string): boolean {
  return (
    (error instanceof GitHubApiError && error.code === 'not_found') ||
    /not found, or is inaccessible with your current PAT/i.test(formattedMessage)
  );
}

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

function formatPullSummary(result: GitHubPullResult): string {
  if (result.upToDate) return 'Already up to date.';
  const parts: string[] = [];
  if (result.downloaded.length > 0) parts.push(`${result.downloaded.length} downloaded`);
  if (result.deletedLocal.length > 0) parts.push(`${result.deletedLocal.length} deleted`);
  if (result.conflictCopies.length > 0) {
    parts.push(
      `${result.conflictCopies.length} conflict cop${result.conflictCopies.length === 1 ? 'y' : 'ies'} created`,
    );
  }
  if (parts.length === 0) return 'Pull complete.';
  return `Pull complete: ${parts.join(', ')}.`;
}

export function GitHubProjectDialog({
  open,
  project,
  binding,
  connection,
  remoteAhead,
  onClose,
  onSaveConnection,
  onDisconnectConnection,
  onTestToken,
  onListRepos,
  onListBranches,
  onLink,
  onUnlink,
  onPull,
  onPush,
  onRefreshStatus,
  onCreateBranch,
  onSwitchBranch,
  onOpenExistingProject,
}: GitHubProjectDialogProps): ReactElement | null {
  const [activeTab, setActiveTab] = useState<ActiveTab>('repository');

  // Unbound Link form state
  const [urlInput, setUrlInput] = useState('');
  const [owner, setOwner] = useState('');
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [basePath, setBasePath] = useState('');
  const [repos, setRepos] = useState<GitHubRepoSummary[]>([]);
  const [repoQuery, setRepoQuery] = useState('');
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [reposError, setReposError] = useState<string | null>(null);

  // Shared branches list (unbound picker + bound switcher)
  const [branches, setBranches] = useState<GitHubBranchSummary[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);

  // Bound workflow state
  const [commitMessage, setCommitMessage] = useState('');
  const [targetBranch, setTargetBranch] = useState(binding?.branch ?? '');
  const [newBranchName, setNewBranchName] = useState('');
  const [pendingSwitchBranch, setPendingSwitchBranch] = useState<string | null>(null);
  const [refreshedRemoteAhead, setRefreshedRemoteAhead] = useState<{
    key: string;
    value: boolean;
  } | null>(null);

  // Shared feedback state
  const [pending, setPending] = useState<PendingAction>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [conflictProjectId, setConflictProjectId] = useState<string | null>(null);
  const [showManagePatLink, setShowManagePatLink] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [skippedWarnings, setSkippedWarnings] = useState<GitHubSkippedFile[]>([]);
  const [pullWarning, setPullWarning] = useState<string | null>(null);

  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  const onListReposRef = useRef(onListRepos);
  const onListBranchesRef = useRef(onListBranches);
  const reposLoadedTokenRef = useRef<string | null>(null);
  const branchRequestIdRef = useRef(0);
  const branchCacheRef = useRef<Map<string, GitHubBranchSummary[]>>(new Map());
  const branchDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevConnectionTokenRef = useRef<string | null>(connection?.token ?? null);
  const boundBranchesTokenRef = useRef<string | null>(connection?.token ?? null);
  const busyRef = useRef(false);
  const activeRawTreeTailRef = useRef<string | null>(null);
  const branchRef = useRef('');
  const commitMessageEditedRef = useRef(false);
  const pendingSwitchBranchRef = useRef<string | null>(null);

  const urlInputRef = useRef<HTMLInputElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const commitInputRef = useRef<HTMLInputElement>(null);
  const newBranchInputRef = useRef<HTMLInputElement>(null);
  const repositoryTabRef = useRef<HTMLButtonElement>(null);
  const connectionTabRef = useRef<HTMLButtonElement>(null);

  onCloseRef.current = onClose;
  onListReposRef.current = onListRepos;
  onListBranchesRef.current = onListBranches;
  branchRef.current = branch;
  pendingSwitchBranchRef.current = pendingSwitchBranch;
  busyRef.current = pending !== null;

  const clearBranchDebounce = useCallback(() => {
    if (branchDebounceTimerRef.current !== null) {
      clearTimeout(branchDebounceTimerRef.current);
      branchDebounceTimerRef.current = null;
    }
  }, []);

  const titleId = useId();
  const repositoryTabId = useId();
  const connectionTabId = useId();
  const repositoryPanelId = useId();
  const connectionPanelId = useId();
  const urlId = useId();
  const searchId = useId();
  const ownerId = useId();
  const repoId = useId();
  const branchId = useId();
  const basePathId = useId();
  const commitMessageId = useId();
  const switchBranchId = useId();
  const newBranchId = useId();
  const switchGuardTitleId = useId();

  const localDiff = useMemo(
    () => (binding ? computeLocalGitHubDiff(project, binding) : null),
    [project, binding],
  );

  const boundOwner = binding?.owner ?? null;
  const boundRepo = binding?.repo ?? null;
  const boundBranch = binding?.branch ?? null;
  const statusKey = `${binding?.projectId ?? ''}:${boundBranch ?? ''}:${binding?.lastCommitSha ?? ''}:${remoteAhead}`;

  const connectionToken = connection?.token ?? null;

  // Reset transient state only on open transition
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
      setActiveTab('repository');
      setUrlInput('');
      setOwner('');
      setRepo('');
      setBranch('');
      setBasePath('');
      setRepoQuery('');
      setReposError(null);
      setBranches([]);
      setLoadingBranches(false);
      setNewBranchName('');
      setPendingSwitchBranch(null);
      setRefreshedRemoteAhead(null);
      setPending(null);
      setAlert(null);
      setConflictProjectId(null);
      setShowManagePatLink(false);
      setStatus(null);
      setSkippedWarnings([]);
      setPullWarning(null);
      activeRawTreeTailRef.current = null;
      reposLoadedTokenRef.current = null;
      commitMessageEditedRef.current = false;
      setTargetBranch(binding?.branch ?? '');
      setCommitMessage(
        binding ? computeLocalGitHubDiff(project, binding).suggestedCommitMessage : '',
      );
    } else if (!open && wasOpenRef.current) {
      clearBranchDebounce();
      branchCacheRef.current.clear();
      branchRequestIdRef.current += 1;
      reposLoadedTokenRef.current = null;
    }
    wasOpenRef.current = open;
  }, [open, binding, project, connectionToken, clearBranchDebounce]);

  useEffect(() => {
    return () => {
      clearBranchDebounce();
    };
  }, [clearBranchDebounce]);

  // Keep commit message pre-filled unless user edited it manually
  useEffect(() => {
    if (!open || !binding || !localDiff) return;
    if (!localDiff.isDirty) {
      commitMessageEditedRef.current = false;
      setCommitMessage('');
      return;
    }
    if (!commitMessageEditedRef.current) {
      setCommitMessage(localDiff.suggestedCommitMessage);
    }
  }, [open, binding, localDiff]);

  // Keep branch switcher synced when bound branch changes
  useEffect(() => {
    setTargetBranch(boundBranch ?? '');
  }, [boundBranch]);

  // Focus management on open/close
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (urlInputRef.current) {
      urlInputRef.current.focus();
    } else {
      closeButtonRef.current?.focus();
    }
    return () => {
      previous?.focus();
    };
  }, [open]);

  // Escape closes dirty-switch guard first, then dialog
  useEffect(() => {
    if (!open) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (busyRef.current) return;
        if (pendingSwitchBranchRef.current !== null) {
          setPendingSwitchBranch(null);
          return;
        }
        onCloseRef.current();
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open]);

  // Load repositories when unbound + connected
  useEffect(() => {
    if (!open || binding !== null || !connection) {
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
        if (!cancelled) setRepos(items);
      })
      .catch((error) => {
        if (!cancelled) setReposError(formatGitHubErrorMessage(error));
      })
      .finally(() => {
        if (!cancelled) setLoadingRepos(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, binding, connection]);

  // Load branches when bound
  useEffect(() => {
    if (!open || !boundOwner || !boundRepo) return;
    if (boundBranchesTokenRef.current !== connectionToken) {
      boundBranchesTokenRef.current = connectionToken;
      branchCacheRef.current.clear();
    }
    const cacheKey = `${boundOwner.toLowerCase()}/${boundRepo.toLowerCase()}`;
    const cached = branchCacheRef.current.get(cacheKey);
    if (cached) {
      setBranches(cached);
      setLoadingBranches(false);
      return;
    }
    const requestId = branchRequestIdRef.current + 1;
    branchRequestIdRef.current = requestId;
    setLoadingBranches(true);
    void onListBranchesRef
      .current(boundOwner, boundRepo)
      .then((list) => {
        if (requestId === branchRequestIdRef.current) {
          branchCacheRef.current.set(cacheKey, list);
          setBranches(list);
        }
      })
      .catch(() => {
        if (requestId === branchRequestIdRef.current) {
          setBranches([]);
        }
      })
      .finally(() => {
        if (requestId === branchRequestIdRef.current) {
          setLoadingBranches(false);
        }
      });
  }, [open, boundOwner, boundRepo, connectionToken]);

  const filteredRepos = useMemo(() => {
    const query = repoQuery.trim().toLowerCase();
    if (!query) return repos;
    return repos.filter((item) => {
      const haystack = `${item.fullName} ${item.description ?? ''}`.toLowerCase();
      return haystack.includes(query);
    });
  }, [repos, repoQuery]);

  const unboundBranchOptions = useMemo(() => {
    const names = branches.map((item) => item.name);
    if (branch && !names.includes(branch)) {
      return [branch, ...names];
    }
    return names;
  }, [branches, branch]);

  const boundBranchOptions = useMemo(() => {
    const names = branches.map((item) => item.name);
    if (binding?.branch && !names.includes(binding.branch)) {
      return [binding.branch, ...names];
    }
    return names;
  }, [branches, binding?.branch]);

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
    setPullWarning(null);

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
    setShowManagePatLink(false);
    setStatus(null);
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

  async function runAction(action: Exclude<PendingAction, null>, task: () => Promise<void> | void) {
    if (pending) return;
    setPending(action);
    setAlert(null);
    setConflictProjectId(null);
    setShowManagePatLink(false);
    setStatus(null);
    setPullWarning(null);
    try {
      await task();
    } catch (error) {
      const formatted = formatGitHubErrorMessage(error);
      setAlert(formatted);
      setConflictProjectId(extractConflictProjectId(error));
      setShowManagePatLink(Boolean(connection) && isNotFoundGitHubError(error, formatted));
    } finally {
      setPending(null);
    }
  }

  function handleLink() {
    const cleanOwner = owner.trim();
    const cleanRepo = repo.trim();
    const cleanBranch = branch.trim();
    if (!cleanOwner || !cleanRepo) {
      setAlert('Enter a GitHub repository URL or owner and repository name.');
      return;
    }
    if (!cleanBranch) {
      setAlert('Enter a branch name.');
      return;
    }
    const normalizedBase = normalizeBasePath(basePath);
    if (normalizedBase.basePath === null) {
      setAlert(normalizedBase.error ?? 'Invalid Base Path.');
      return;
    }
    clearBranchDebounce();
    setSkippedWarnings([]);
    void runAction('link', async () => {
      const result = await onLink({
        owner: cleanOwner,
        repo: cleanRepo,
        branch: cleanBranch,
        basePath: normalizedBase.basePath ?? '',
      });
      if (result?.pullResult) {
        const warned = getWarnedSkippedFiles(result.pullResult.skippedFiles);
        setSkippedWarnings(warned);
        if (result.pullResult.warning && warned.length === 0) {
          setPullWarning(result.pullResult.warning);
        }
      }
      setStatus('Repository linked.');
    });
  }

  function handleRefreshStatus() {
    void runAction('refresh', async () => {
      const result = await onRefreshStatus();
      if (result) {
        setRefreshedRemoteAhead({ key: statusKey, value: result.remoteAhead });
        setStatus(
          result.remoteAhead ? 'Remote branch has new commits.' : 'Up to date with remote.',
        );
      } else {
        setStatus('Status refreshed.');
      }
    });
  }

  function applyPullResult(
    result: GitHubPullResult | undefined,
    formatSuccess: (res: GitHubPullResult | undefined) => string,
  ): boolean {
    if (!result) {
      setRefreshedRemoteAhead({ key: statusKey, value: false });
      setStatus(formatSuccess(result));
      return true;
    }
    if (result.abortedEmptyDeletion) {
      setAlert(result.warning ?? 'Pull aborted because it would leave the project empty.');
      return false;
    }
    const warned = getWarnedSkippedFiles(result.skippedFiles);
    setSkippedWarnings(warned);
    if (result.warning && warned.length === 0) {
      setPullWarning(result.warning);
    }
    setRefreshedRemoteAhead({ key: statusKey, value: false });
    setStatus(formatSuccess(result));
    return true;
  }

  function handlePull() {
    setSkippedWarnings([]);
    void runAction('pull', async () => {
      const result = (await onPull()) || undefined;
      applyPullResult(result, (res) => (res ? formatPullSummary(res) : 'Pull complete.'));
    });
  }

  function handlePush() {
    const trimmed = commitMessage.trim();
    if (!trimmed) {
      setAlert('Commit message is required.');
      return;
    }
    void runAction('push', async () => {
      const result = await onPush(trimmed);
      commitMessageEditedRef.current = false;
      setCommitMessage('');
      setRefreshedRemoteAhead({ key: statusKey, value: false });
      setStatus(
        result?.commitSha ? `Pushed commit ${result.commitSha.slice(0, 7)}.` : 'Push complete.',
      );
    });
  }

  function handleUnlink() {
    void runAction('unlink', async () => {
      await onUnlink();
      setStatus('Repository unlinked.');
    });
  }

  function handleCreateBranch() {
    const trimmed = newBranchName.trim();
    if (!trimmed) {
      setAlert('Enter a branch name.');
      return;
    }
    void runAction('createBranch', async () => {
      await onCreateBranch(trimmed);
      setNewBranchName('');
      setStatus(`Created and switched to branch "${trimmed}".`);
      if (binding) {
        fetchBranchesFor(binding.owner, binding.repo, null, trimmed, { bypassCache: true });
      }
    });
  }

  function handleRequestSwitchBranch() {
    if (!binding || !localDiff) return;
    const nextBranch = targetBranch.trim();
    if (!nextBranch || nextBranch === binding.branch) return;
    if (localDiff.isDirty || localDiff.conflictFiles.length > 0) {
      setPendingSwitchBranch(nextBranch);
      return;
    }
    setSkippedWarnings([]);
    void runAction('switchBranch', async () => {
      const result = (await onSwitchBranch(nextBranch)) || undefined;
      applyPullResult(result, () => `Switched to branch "${nextBranch}".`);
    });
  }

  function handleConfirmDiscardAndSwitch() {
    const nextBranch = pendingSwitchBranch;
    if (!nextBranch) return;
    setPendingSwitchBranch(null);
    setSkippedWarnings([]);
    void runAction('switchBranch', async () => {
      const result = (await onSwitchBranch(nextBranch, { discardLocalChanges: true })) || undefined;
      if (applyPullResult(result, () => `Switched to branch "${nextBranch}".`)) {
        commitMessageEditedRef.current = false;
      }
    });
  }

  function handleTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    const order: readonly ActiveTab[] = ['repository', 'connection'];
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
    if (nextTab === 'repository') {
      repositoryTabRef.current?.focus();
    } else {
      connectionTabRef.current?.focus();
    }
  }

  const busy = pending !== null;
  const effectiveRemoteAhead =
    refreshedRemoteAhead?.key === statusKey ? refreshedRemoteAhead.value : remoteAhead;
  const hasConflictCopies = (localDiff?.conflictFiles.length ?? 0) > 0;
  const pushBlockedReadOnly = connection === null;
  const pushDisabled =
    busy ||
    !localDiff?.isDirty ||
    hasConflictCopies ||
    pushBlockedReadOnly ||
    !commitMessage.trim();

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        disabled={busy}
        onClick={() => {
          if (!busy) onClose();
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
          <div className="flex min-w-0 items-center gap-2">
            <GitBranch size={20} className="shrink-0 text-accent-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <h2 id={titleId} className="truncate text-sm font-semibold text-foreground">
                GitHub repository
              </h2>
              <p className="truncate text-xs text-muted-foreground">{project.meta.name}</p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Close dialog"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose();
            }}
            className={iconButtonClass}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div
          role="tablist"
          aria-label="GitHub repository sections"
          className="mt-4 flex items-center gap-1 border-b border-border-subtle"
        >
          <button
            ref={repositoryTabRef}
            id={repositoryTabId}
            type="button"
            role="tab"
            aria-selected={activeTab === 'repository'}
            aria-controls={repositoryPanelId}
            tabIndex={activeTab === 'repository' ? 0 : -1}
            onClick={() => setActiveTab('repository')}
            onKeyDown={handleTabKeyDown}
            className={`cursor-pointer border-b-2 px-3 py-2 text-xs font-medium transition-colors duration-150 ${
              activeTab === 'repository'
                ? 'border-accent text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            } ${focusRingClass}`}
          >
            Repository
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
        ) : binding === null ? (
          <div
            id={repositoryPanelId}
            role="tabpanel"
            aria-labelledby={repositoryTabId}
            className="mt-4 flex flex-col gap-3"
          >
            {!connection && (
              <div className="flex items-start justify-between gap-2 rounded-md border border-border-subtle bg-primary p-2.5 text-xs leading-relaxed text-muted-foreground">
                <p>
                  No GitHub Connection configured. Public repositories can be linked in read-only
                  mode; connect a PAT for private repos or pushing.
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

            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Link this Project to an existing GitHub repository.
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
                disabled={busy}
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
                    disabled={loadingRepos || busy}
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
                  disabled={busy}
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
                            disabled={busy}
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
                  disabled={busy}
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
                  disabled={busy}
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
                    disabled={loadingBranches || busy || !owner.trim() || !repo.trim()}
                    className={iconButtonClass}
                  >
                    <ArrowsClockwise size={12} aria-hidden="true" />
                  </button>
                </div>
                {unboundBranchOptions.length > 0 ? (
                  <select
                    id={branchId}
                    value={branch}
                    onChange={(event) => {
                      activeRawTreeTailRef.current = null;
                      setBranch(event.target.value);
                    }}
                    disabled={busy}
                    className={`${fieldClass} font-mono`}
                  >
                    {unboundBranchOptions.map((name) => (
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
                    disabled={busy}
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
                  }}
                  disabled={busy}
                  className={`${fieldClass} font-mono`}
                />
              </div>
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

            {status && (
              <p role="status" className="text-xs font-medium text-foreground">
                {status}
              </p>
            )}

            <div className="mt-1 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className={secondaryButtonClass}
              >
                <X size={14} aria-hidden="true" />
                <span>Close</span>
              </button>
              <button
                type="button"
                onClick={handleLink}
                disabled={busy}
                className={primaryButtonClass}
              >
                <LinkSimple size={14} aria-hidden="true" />
                <span>{pending === 'link' ? 'Linking...' : 'Link repository'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div
            id={repositoryPanelId}
            role="tabpanel"
            aria-labelledby={repositoryTabId}
            className="mt-4 flex flex-col gap-4"
          >
            {/* Bound summary */}
            <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-primary p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-mono text-xs font-semibold text-foreground">
                    {binding.owner}/{binding.repo}@{binding.branch}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Base Path:{' '}
                    <span className="font-mono text-foreground">{binding.basePath || '/'}</span>
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleRefreshStatus}
                    disabled={busy}
                    className={secondaryButtonClass}
                  >
                    <ArrowsClockwise size={13} aria-hidden="true" />
                    <span>Refresh status</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleUnlink}
                    disabled={busy}
                    className={destructiveButtonClass}
                  >
                    <LinkBreak size={13} aria-hidden="true" />
                    <span>Unlink</span>
                  </button>
                </div>
              </div>

              {binding.lastCommitSha === null && (
                <p className="text-xs text-muted-foreground">
                  Empty repository — push your initial commit to initialize this branch.
                </p>
              )}
            </div>

            {effectiveRemoteAhead && (
              <div
                role="status"
                className="flex items-center gap-2 rounded-md border border-warning-foreground/30 bg-primary px-3 py-2 text-xs text-warning-foreground"
              >
                <WarningCircle size={14} weight="fill" className="shrink-0" aria-hidden="true" />
                <span>Remote ahead — Pull recommended before pushing.</span>
              </div>
            )}

            {/* Pull section */}
            <section className="flex items-center justify-between gap-3 rounded-md border border-border-subtle bg-background p-3">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-foreground">Pull</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Retrieve remote changes and reconcile with local files.
                </p>
              </div>
              <button
                type="button"
                onClick={handlePull}
                disabled={busy}
                className={secondaryButtonClass}
              >
                <ArrowDown size={13} aria-hidden="true" />
                <span>{pending === 'pull' ? 'Pulling...' : 'Pull'}</span>
              </button>
            </section>

            {/* Push section */}
            <section className="flex flex-col gap-2.5 rounded-md border border-border-subtle bg-background p-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-foreground">Push</h3>
                {localDiff && (
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {localDiff.dirtyCount} change{localDiff.dirtyCount === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              {hasConflictCopies && localDiff && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive-foreground"
                >
                  <WarningCircle
                    size={14}
                    weight="fill"
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex flex-col gap-1">
                    <p>Resolve and remove Conflict Copy files before pushing:</p>
                    <ul className="list-inside list-disc font-mono text-[11px]">
                      {localDiff.conflictFiles.map((filePath) => (
                        <li key={filePath}>{filePath}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {pushBlockedReadOnly && (
                <div
                  role="alert"
                  className="flex items-start justify-between gap-2 rounded-md border border-warning-foreground/30 bg-primary p-2 text-xs text-warning-foreground"
                >
                  <p>Read-only mode: connect a GitHub PAT to push changes.</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('connection')}
                    className={`shrink-0 cursor-pointer font-medium text-accent-foreground hover:underline ${focusRingClass}`}
                  >
                    Connect
                  </button>
                </div>
              )}

              {localDiff && localDiff.skippedLocalFiles.length > 0 && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-md border border-warning-foreground/30 bg-primary p-2 text-xs text-warning-foreground"
                >
                  <WarningCircle
                    size={14}
                    weight="fill"
                    className="mt-0.5 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="flex flex-col gap-1">
                    <p className="font-medium">
                      Skipped {localDiff.skippedLocalFiles.length} local file
                      {localDiff.skippedLocalFiles.length === 1 ? '' : 's'} (LFS pointer or &gt; 10
                      MB):
                    </p>
                    <ul className="list-inside list-disc space-y-0.5 font-mono text-[11px]">
                      {localDiff.skippedLocalFiles.map((entry) => (
                        <li key={entry.path}>
                          {entry.path} ({formatSkipReason(entry.reason)})
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              {localDiff && !localDiff.isDirty ? (
                <p className="text-xs text-muted-foreground">No local changes to push.</p>
              ) : (
                localDiff && (
                  <div className="flex max-h-32 flex-col gap-2 overflow-y-auto rounded-md border border-border-subtle bg-card p-2 text-xs">
                    {localDiff.added.length > 0 && (
                      <div>
                        <p className="text-[11px] font-medium text-accent-foreground">
                          Added ({localDiff.added.length})
                        </p>
                        <ul className="mt-0.5 space-y-0.5 font-mono text-[11px] text-foreground">
                          {localDiff.added.map((path) => (
                            <li key={path}>{path}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {localDiff.modified.length > 0 && (
                      <div>
                        <p className="text-[11px] font-medium text-warning-foreground">
                          Modified ({localDiff.modified.length})
                        </p>
                        <ul className="mt-0.5 space-y-0.5 font-mono text-[11px] text-foreground">
                          {localDiff.modified.map((path) => (
                            <li key={path}>{path}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {localDiff.deleted.length > 0 && (
                      <div>
                        <p className="text-[11px] font-medium text-destructive-foreground">
                          Deleted ({localDiff.deleted.length})
                        </p>
                        <ul className="mt-0.5 space-y-0.5 font-mono text-[11px] text-foreground">
                          {localDiff.deleted.map((path) => (
                            <li key={path}>{path}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor={commitMessageId} className="text-xs font-medium text-foreground">
                  Commit message
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={commitInputRef}
                    id={commitMessageId}
                    type="text"
                    placeholder="Describe your changes..."
                    value={commitMessage}
                    onChange={(event) => {
                      commitMessageEditedRef.current = true;
                      setCommitMessage(event.target.value);
                    }}
                    disabled={
                      busy || !localDiff?.isDirty || hasConflictCopies || pushBlockedReadOnly
                    }
                    className={fieldClass}
                  />
                  <button
                    type="button"
                    onClick={handlePush}
                    disabled={pushDisabled}
                    className={primaryButtonClass}
                  >
                    <ArrowUp size={13} aria-hidden="true" />
                    <span>{pending === 'push' ? 'Pushing...' : 'Push'}</span>
                  </button>
                </div>
              </div>
            </section>

            {/* Branches section */}
            <section className="flex flex-col gap-2.5 rounded-md border border-border-subtle bg-background p-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-foreground">Branches</h3>
                <button
                  type="button"
                  aria-label="Refresh branches"
                  onClick={() =>
                    fetchBranchesFor(binding.owner, binding.repo, null, binding.branch, {
                      bypassCache: true,
                    })
                  }
                  disabled={loadingBranches || busy}
                  className={iconButtonClass}
                >
                  <ArrowsClockwise size={12} aria-hidden="true" />
                </button>
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={switchBranchId} className="text-xs font-medium text-foreground">
                  Switch branch
                </label>
                <div className="flex items-center gap-2">
                  <select
                    id={switchBranchId}
                    value={targetBranch}
                    onChange={(event) => setTargetBranch(event.target.value)}
                    disabled={busy}
                    className={`${fieldClass} font-mono`}
                  >
                    {boundBranchOptions.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleRequestSwitchBranch}
                    disabled={busy || !targetBranch.trim() || targetBranch === binding.branch}
                    className={secondaryButtonClass}
                  >
                    Switch branch
                  </button>
                </div>
              </div>

              {pendingSwitchBranch && (
                <div
                  role="alertdialog"
                  aria-labelledby={switchGuardTitleId}
                  className="flex flex-col gap-2 rounded-md border border-warning-foreground/30 bg-primary p-2.5 text-xs"
                >
                  <p id={switchGuardTitleId} className="font-medium text-warning-foreground">
                    Uncommitted local changes or Conflict Copy files exist. Choose how to proceed
                    before switching to{' '}
                    <span className="font-mono text-foreground">{pendingSwitchBranch}</span>:
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={hasConflictCopies || pushBlockedReadOnly}
                      onClick={() => {
                        setPendingSwitchBranch(null);
                        setStatus('Review and Push your changes before switching branches.');
                        commitInputRef.current?.focus();
                      }}
                      className={secondaryButtonClass}
                    >
                      Push first
                    </button>
                    <button
                      type="button"
                      disabled={pushBlockedReadOnly || binding.lastCommitSha === null}
                      onClick={() => {
                        setPendingSwitchBranch(null);
                        setStatus('Create a new branch to keep your uncommitted local changes.');
                        newBranchInputRef.current?.focus();
                      }}
                      className={secondaryButtonClass}
                    >
                      Create new branch
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDiscardAndSwitch}
                      className={destructiveButtonClass}
                    >
                      Discard local changes &amp; switch
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingSwitchBranch(null)}
                      className={secondaryButtonClass}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor={newBranchId} className="text-xs font-medium text-foreground">
                  New branch name
                </label>
                <div className="flex items-center gap-2">
                  <input
                    ref={newBranchInputRef}
                    id={newBranchId}
                    type="text"
                    placeholder="feat/revision-2"
                    value={newBranchName}
                    onChange={(event) => setNewBranchName(event.target.value)}
                    disabled={busy || connection === null || binding.lastCommitSha === null}
                    className={`${fieldClass} font-mono`}
                  />
                  <button
                    type="button"
                    onClick={handleCreateBranch}
                    disabled={
                      busy ||
                      connection === null ||
                      binding.lastCommitSha === null ||
                      !newBranchName.trim()
                    }
                    className={secondaryButtonClass}
                  >
                    <Plus size={13} aria-hidden="true" />
                    <span>Create branch</span>
                  </button>
                </div>
                {binding.lastCommitSha === null && (
                  <p className="text-[11px] text-muted-foreground">
                    Push an initial commit before creating a branch.
                  </p>
                )}
              </div>
            </section>

            {/* Shared feedback area */}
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

            {pullWarning && (
              <p role="status" className="text-xs text-warning-foreground">
                {pullWarning}
              </p>
            )}

            {status && (
              <p role="status" className="text-xs font-medium text-foreground">
                {status}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
