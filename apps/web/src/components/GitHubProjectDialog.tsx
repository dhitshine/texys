import {
  ArrowDown,
  ArrowSquareOut,
  ArrowsClockwise,
  ArrowUp,
  GitBranch,
  Key,
  LinkBreak,
  LinkSimple,
  MagnifyingGlass,
  Plus,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { type ReactElement, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { MANAGE_PAT_REPOS_URL } from '../config/links';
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
import {
  BRANCH_FETCH_DEBOUNCE_MS,
  extractConflictProjectId,
  formatSkipReason,
  getWarnedSkippedFiles,
} from './github-dialog-helpers';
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

const EN_PLURAL_RULES = new Intl.PluralRules('en');

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${EN_PLURAL_RULES.select(count) === 'one' ? singular : plural}`;
}

function isNotFoundGitHubError(error: unknown, formattedMessage: string): boolean {
  return (
    (error instanceof GitHubApiError && error.code === 'not_found') ||
    /not found, or is inaccessible with your current PAT/i.test(formattedMessage)
  );
}

function formatPullSummary(result: GitHubPullResult): string {
  if (result.upToDate) return 'Already up to date.';
  const parts: string[] = [];
  if (result.downloaded.length > 0) parts.push(`${result.downloaded.length} downloaded`);
  if (result.deletedLocal.length > 0) parts.push(`${result.deletedLocal.length} deleted`);
  if (result.conflictCopies.length > 0) {
    parts.push(
      `${pluralize(result.conflictCopies.length, 'conflict copy', 'conflict copies')} created`,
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
}: GitHubProjectDialogProps): ReactElement {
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
  const [confirmUnlinkOpen, setConfirmUnlinkOpen] = useState(false);
  const [refreshedRemoteAhead, setRefreshedRemoteAhead] = useState<{
    key: string;
    value: boolean;
  } | null>(null);

  // Shared feedback state
  const [pending, setPending] = useState<PendingAction>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [invalidField, setInvalidField] = useState<'commitMessage' | 'newBranch' | null>(null);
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

  const urlInputRef = useRef<HTMLInputElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const commitInputRef = useRef<HTMLInputElement>(null);
  const newBranchInputRef = useRef<HTMLInputElement>(null);
  const unlinkTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelUnlinkRef = useRef<HTMLButtonElement>(null);
  const cancelSwitchRef = useRef<HTMLButtonElement>(null);
  const switchGuardFinalFocusRef = useRef<HTMLElement | null>(null);

  onCloseRef.current = onClose;
  onListReposRef.current = onListRepos;
  onListBranchesRef.current = onListBranches;
  branchRef.current = branch;
  busyRef.current = pending !== null;

  const clearBranchDebounce = useCallback(() => {
    if (branchDebounceTimerRef.current !== null) {
      clearTimeout(branchDebounceTimerRef.current);
      branchDebounceTimerRef.current = null;
    }
  }, []);

  const urlId = useId();
  const searchId = useId();
  const ownerId = useId();
  const repoId = useId();
  const branchId = useId();
  const basePathId = useId();
  const commitMessageId = useId();
  const switchBranchId = useId();
  const newBranchId = useId();
  const boundAlertId = useId();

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
      setConfirmUnlinkOpen(false);
      setRefreshedRemoteAhead(null);
      setPending(null);
      setAlert(null);
      setInvalidField(null);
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

  const unboundBranchItems = useMemo(
    () => unboundBranchOptions.map((name) => ({ value: name, label: name })),
    [unboundBranchOptions],
  );

  const boundBranchItems = useMemo(
    () => boundBranchOptions.map((name) => ({ value: name, label: name })),
    [boundBranchOptions],
  );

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
    setInvalidField(null);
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
      setInvalidField('commitMessage');
      commitInputRef.current?.focus();
      return;
    }
    setInvalidField(null);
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

  function handleConfirmUnlink() {
    setConfirmUnlinkOpen(false);
    void runAction('unlink', async () => {
      await onUnlink();
      setStatus('Repository unlinked.');
    });
  }

  function handleCreateBranch() {
    const trimmed = newBranchName.trim();
    if (!trimmed) {
      setAlert('Enter a branch name.');
      setInvalidField('newBranch');
      newBranchInputRef.current?.focus();
      return;
    }
    setInvalidField(null);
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
      switchGuardFinalFocusRef.current = null;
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
    switchGuardFinalFocusRef.current = null;
    setPendingSwitchBranch(null);
    setSkippedWarnings([]);
    void runAction('switchBranch', async () => {
      const result = (await onSwitchBranch(nextBranch, { discardLocalChanges: true })) || undefined;
      if (applyPullResult(result, () => `Switched to branch "${nextBranch}".`)) {
        commitMessageEditedRef.current = false;
      }
    });
  }

  const busy = pending !== null;
  const effectiveRemoteAhead =
    refreshedRemoteAhead?.key === statusKey ? refreshedRemoteAhead.value : remoteAhead;
  const hasConflictCopies = (localDiff?.conflictFiles.length ?? 0) > 0;
  const pushBlockedReadOnly = connection === null;
  const pushDisabled = busy || !localDiff?.isDirty || hasConflictCopies || pushBlockedReadOnly;

  return (
    <Dialog
      open={open}
      disablePointerDismissal={busy}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !busyRef.current) {
          onCloseRef.current();
        }
      }}
    >
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        initialFocus={binding === null ? urlInputRef : closeButtonRef}
        className="max-h-[90dvh] gap-4 overflow-y-auto overscroll-contain sm:max-w-lg"
      >
        <DialogHeader className="flex-row items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <GitBranch className="size-5 shrink-0 text-accent-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <DialogTitle className="truncate">GitHub repository</DialogTitle>
              <DialogDescription className="truncate text-xs">
                {project.meta.name}
              </DialogDescription>
            </div>
          </div>
          <Button
            ref={closeButtonRef}
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close dialog"
            disabled={busy}
            onClick={() => {
              if (!busy) onClose();
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value === 'repository' || value === 'connection') {
              setActiveTab(value);
            }
          }}
        >
          <TabsList
            variant="line"
            activateOnFocus
            aria-label="GitHub repository sections"
            className="w-full justify-start border-b border-border-subtle"
          >
            <TabsTrigger value="repository" className="flex-none text-xs">
              Repository
            </TabsTrigger>
            <TabsTrigger value="connection" className="flex-none text-xs">
              <Key className="size-3.5" aria-hidden="true" />
              GitHub Connection
            </TabsTrigger>
          </TabsList>

          <TabsContent value="connection" className="pt-3">
            <GitHubConnectionForm
              config={connection}
              onSave={onSaveConnection}
              onTestToken={onTestToken}
              onDisconnect={onDisconnectConnection}
            />
          </TabsContent>

          <TabsContent value="repository" className="flex flex-col gap-3 pt-3">
            {binding === null ? (
              <>
                {!connection && (
                  <Alert role="note" className="border-border-subtle bg-primary py-2.5">
                    <AlertDescription className="flex items-start justify-between gap-3 text-xs leading-relaxed text-muted-foreground">
                      <span>
                        No GitHub Connection configured. Public repositories can be linked in
                        read-only mode; connect a PAT for private repos or pushing.
                      </span>
                      <Button
                        type="button"
                        variant="link"
                        size="xs"
                        onClick={() => setActiveTab('connection')}
                        className="shrink-0 px-0"
                      >
                        Connect
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">
                    Link this Project to an existing GitHub repository.
                  </p>
                  <a
                    href="https://github.com/new"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 rounded-sm text-xs font-medium text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                  >
                    <span>Create new repo on GitHub</span>
                    <ArrowSquareOut className="size-3" aria-hidden="true" />
                  </a>
                </div>

                <FieldGroup className="gap-3">
                  <Field className="gap-1.5">
                    <FieldLabel htmlFor={urlId} className="text-xs font-medium">
                      GitHub URL or owner/repo
                    </FieldLabel>
                    <Input
                      ref={urlInputRef}
                      id={urlId}
                      type="text"
                      placeholder="https://github.com/owner/repo/tree/main/paper"
                      value={urlInput}
                      onChange={(event) => handleUrlChange(event.target.value)}
                      disabled={busy}
                      className="h-8 font-mono text-base sm:text-xs"
                    />
                  </Field>

                  {connection && (
                    <div className="flex flex-col gap-1.5 rounded-xl border border-border-subtle bg-primary/60 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <FieldLabel htmlFor={searchId} className="text-xs font-medium">
                          Your repositories
                        </FieldLabel>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Refresh repositories"
                          onClick={handleRefreshRepos}
                          disabled={loadingRepos || busy}
                        >
                          <ArrowsClockwise
                            className={loadingRepos ? 'animate-spin' : undefined}
                            aria-hidden="true"
                          />
                        </Button>
                      </div>
                      <InputGroup className="h-8">
                        <InputGroupAddon>
                          <MagnifyingGlass aria-hidden="true" />
                        </InputGroupAddon>
                        <InputGroupInput
                          id={searchId}
                          type="search"
                          aria-label="Search repositories"
                          placeholder="Filter repositories…"
                          value={repoQuery}
                          onChange={(event) => setRepoQuery(event.target.value)}
                          disabled={busy}
                          className="text-base sm:text-xs"
                        />
                      </InputGroup>
                      {reposError && (
                        <Alert variant="destructive" className="py-1.5">
                          <AlertDescription className="text-xs text-destructive-foreground">
                            {reposError}
                          </AlertDescription>
                        </Alert>
                      )}
                      {loadingRepos ? (
                        <div className="flex items-center gap-2 py-1 text-xs text-muted-foreground">
                          <Spinner className="size-3.5" />
                          <span>Loading repositories…</span>
                        </div>
                      ) : filteredRepos.length === 0 ? (
                        <p className="py-1 text-xs text-muted-foreground">
                          No matching repositories.
                        </p>
                      ) : (
                        <ul className="max-h-32 overflow-y-auto overscroll-contain rounded-lg border border-border-subtle bg-background">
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
                                  className={
                                    selected
                                      ? 'flex w-full cursor-pointer items-center justify-between gap-2 bg-secondary px-2.5 py-1.5 text-left text-xs font-medium text-foreground transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                                      : 'flex w-full cursor-pointer items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs text-foreground transition-colors duration-150 hover:bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                                  }
                                >
                                  <span className="truncate font-mono">{item.fullName}</span>
                                  <Badge variant="outline" className="shrink-0 text-[11px]">
                                    {item.private ? 'Private' : 'Public'}
                                  </Badge>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5">
                    <Field className="gap-1.5">
                      <FieldLabel htmlFor={ownerId} className="text-xs font-medium">
                        Owner
                      </FieldLabel>
                      <Input
                        id={ownerId}
                        type="text"
                        value={owner}
                        onChange={(event) => {
                          clearBranchDebounce();
                          activeRawTreeTailRef.current = null;
                          setOwner(event.target.value);
                        }}
                        disabled={busy}
                        className="h-8 font-mono text-base sm:text-xs"
                      />
                    </Field>
                    <Field className="gap-1.5">
                      <FieldLabel htmlFor={repoId} className="text-xs font-medium">
                        Repository
                      </FieldLabel>
                      <Input
                        id={repoId}
                        type="text"
                        value={repo}
                        onChange={(event) => {
                          clearBranchDebounce();
                          activeRawTreeTailRef.current = null;
                          setRepo(event.target.value);
                        }}
                        disabled={busy}
                        className="h-8 font-mono text-base sm:text-xs"
                      />
                    </Field>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <Field className="gap-1.5">
                      <div className="flex h-6 items-center justify-between">
                        <FieldLabel htmlFor={branchId} className="text-xs font-medium">
                          Branch
                        </FieldLabel>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label="Refresh branches"
                          onClick={() => {
                            clearBranchDebounce();
                            fetchBranchesFor(owner, repo, null, branch || undefined, {
                              bypassCache: true,
                            });
                          }}
                          disabled={loadingBranches || busy || !owner.trim() || !repo.trim()}
                        >
                          <ArrowsClockwise
                            className={loadingBranches ? 'animate-spin' : undefined}
                            aria-hidden="true"
                          />
                        </Button>
                      </div>
                      {unboundBranchOptions.length > 0 ? (
                        <Select
                          items={unboundBranchItems}
                          value={branch}
                          onValueChange={(value) => {
                            if (value !== null) {
                              activeRawTreeTailRef.current = null;
                              setBranch(value);
                            }
                          }}
                          disabled={busy}
                        >
                          <SelectTrigger
                            id={branchId}
                            size="sm"
                            className="w-full font-mono text-xs"
                          >
                            <SelectValue placeholder="Select branch" />
                          </SelectTrigger>
                          <SelectContent alignItemWithTrigger={false}>
                            <SelectGroup>
                              {unboundBranchOptions.map((name) => (
                                <SelectItem key={name} value={name} className="font-mono text-xs">
                                  {name}
                                </SelectItem>
                              ))}
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      ) : (
                        <Input
                          id={branchId}
                          type="text"
                          placeholder="main"
                          value={branch}
                          onChange={(event) => {
                            activeRawTreeTailRef.current = null;
                            setBranch(event.target.value);
                          }}
                          disabled={busy}
                          className="h-8 font-mono text-base sm:text-xs"
                        />
                      )}
                    </Field>

                    <Field className="gap-1.5">
                      <FieldLabel
                        htmlFor={basePathId}
                        className="flex h-6 items-center text-xs font-medium"
                      >
                        Base Path
                      </FieldLabel>
                      <Input
                        id={basePathId}
                        type="text"
                        placeholder="paper"
                        value={basePath}
                        onChange={(event) => {
                          activeRawTreeTailRef.current = null;
                          setBasePath(event.target.value);
                        }}
                        disabled={busy}
                        className="h-8 font-mono text-base sm:text-xs"
                      />
                      <FieldDescription className="text-[11px]">
                        Optional subfolder inside the repository.
                      </FieldDescription>
                    </Field>
                  </div>
                </FieldGroup>

                {alert && (
                  <Alert variant="destructive" className="py-2.5">
                    <WarningCircle className="size-4" aria-hidden="true" />
                    <AlertDescription className="flex flex-col gap-2 text-xs text-destructive-foreground">
                      <p>{alert}</p>
                      {conflictProjectId && onOpenExistingProject && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => onOpenExistingProject(conflictProjectId)}
                          className="self-start bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                        >
                          Open existing project
                        </Button>
                      )}
                      {showManagePatLink && connection && (
                        <p className="leading-relaxed text-muted-foreground">
                          If you just created a private repo with a Fine-grained PAT, add it under{' '}
                          <a
                            href={MANAGE_PAT_REPOS_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span>Manage PAT repositories on GitHub</span>
                            <ArrowSquareOut className="size-3" aria-hidden="true" />
                          </a>
                          .
                        </p>
                      )}
                    </AlertDescription>
                  </Alert>
                )}

                <p
                  role="status"
                  aria-live="polite"
                  className={status ? 'text-xs font-medium text-foreground' : 'sr-only'}
                >
                  {status ?? ''}
                </p>

                <DialogFooter className="pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={onClose}
                    disabled={busy}
                    className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                  >
                    <X data-icon="inline-start" aria-hidden="true" />
                    <span>Close</span>
                  </Button>
                  <Button type="button" size="sm" onClick={handleLink} disabled={busy}>
                    {pending === 'link' ? (
                      <SpinnerGap
                        data-icon="inline-start"
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <LinkSimple data-icon="inline-start" aria-hidden="true" />
                    )}
                    <span>{pending === 'link' ? 'Linking…' : 'Link repository'}</span>
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <>
                {/* Bound summary */}
                <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-primary p-3">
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
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={handleRefreshStatus}
                        disabled={busy}
                        className="h-7 rounded-md border-border-subtle bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary dark:bg-card dark:hover:bg-secondary"
                      >
                        <ArrowsClockwise
                          data-icon="inline-start"
                          className={pending === 'refresh' ? 'animate-spin' : undefined}
                          aria-hidden="true"
                        />
                        <span>Refresh status</span>
                      </Button>
                      <Button
                        ref={unlinkTriggerRef}
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setConfirmUnlinkOpen(true)}
                        disabled={busy}
                        className="h-7 rounded-md border-border-subtle bg-card px-2.5 text-xs font-medium text-destructive-foreground hover:bg-destructive/10 dark:bg-card dark:hover:bg-destructive/10"
                      >
                        <LinkBreak data-icon="inline-start" aria-hidden="true" />
                        <span>Unlink</span>
                      </Button>
                    </div>
                  </div>

                  {binding.lastCommitSha === null && (
                    <p className="text-xs text-muted-foreground">
                      Empty repository — push your initial commit to initialize this branch.
                    </p>
                  )}
                </div>

                {effectiveRemoteAhead && (
                  <Alert
                    role="status"
                    className="border-warning-foreground/30 bg-primary py-2 text-warning-foreground"
                  >
                    <WarningCircle weight="fill" className="size-4 shrink-0" aria-hidden="true" />
                    <AlertDescription className="text-xs text-warning-foreground">
                      Remote ahead — Pull recommended before pushing.
                    </AlertDescription>
                  </Alert>
                )}

                {/* Pull section */}
                <section className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-background p-3">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-foreground">Pull</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Retrieve remote changes and reconcile with local files.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handlePull}
                    disabled={busy}
                    className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                  >
                    {pending === 'pull' ? (
                      <SpinnerGap
                        data-icon="inline-start"
                        className="animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <ArrowDown data-icon="inline-start" aria-hidden="true" />
                    )}
                    <span>{pending === 'pull' ? 'Pulling…' : 'Pull'}</span>
                  </Button>
                </section>

                {/* Push section */}
                <section className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-background p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-foreground">Push</h3>
                    {localDiff && (
                      <Badge
                        variant="secondary"
                        className="font-mono text-[11px] font-medium tabular-nums"
                      >
                        {pluralize(localDiff.dirtyCount, 'change', 'changes')}
                      </Badge>
                    )}
                  </div>

                  {hasConflictCopies && localDiff && (
                    <Alert variant="destructive" className="py-2">
                      <WarningCircle weight="fill" className="size-4 shrink-0" aria-hidden="true" />
                      <AlertDescription className="flex flex-col gap-1 text-xs text-destructive-foreground">
                        <p>Resolve and remove Conflict Copy files before pushing:</p>
                        <ul className="list-inside list-disc font-mono text-[11px]">
                          {localDiff.conflictFiles.map((filePath) => (
                            <li key={filePath}>{filePath}</li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}

                  {pushBlockedReadOnly && (
                    <Alert
                      role="alert"
                      className="border-warning-foreground/30 bg-primary py-2 text-warning-foreground"
                    >
                      <AlertDescription className="flex items-start justify-between gap-2 text-xs text-warning-foreground">
                        <span>Read-only mode: connect a GitHub PAT to push changes.</span>
                        <Button
                          type="button"
                          variant="link"
                          size="xs"
                          onClick={() => setActiveTab('connection')}
                          className="shrink-0 px-0"
                        >
                          Connect
                        </Button>
                      </AlertDescription>
                    </Alert>
                  )}

                  {localDiff && localDiff.skippedLocalFiles.length > 0 && (
                    <Alert
                      role="status"
                      className="border-warning-foreground/30 bg-primary py-2 text-warning-foreground"
                    >
                      <WarningCircle weight="fill" className="size-4 shrink-0" aria-hidden="true" />
                      <AlertDescription className="flex flex-col gap-1 text-xs text-warning-foreground">
                        <p className="font-medium">
                          Skipped{' '}
                          {pluralize(
                            localDiff.skippedLocalFiles.length,
                            'local file',
                            'local files',
                          )}{' '}
                          (LFS pointer or &gt; 10 MB):
                        </p>
                        <ul className="list-inside list-disc gap-0.5 font-mono text-[11px]">
                          {localDiff.skippedLocalFiles.map((entry) => (
                            <li key={entry.path}>
                              {entry.path} ({formatSkipReason(entry.reason)})
                            </li>
                          ))}
                        </ul>
                      </AlertDescription>
                    </Alert>
                  )}

                  {localDiff && !localDiff.isDirty ? (
                    <p className="text-xs text-muted-foreground">No local changes to push.</p>
                  ) : (
                    localDiff && (
                      <div className="flex max-h-32 flex-col gap-2 overflow-y-auto overscroll-contain rounded-lg border border-border-subtle bg-card p-2 text-xs">
                        {localDiff.added.length > 0 && (
                          <div>
                            <p className="text-[11px] font-medium text-success tabular-nums">
                              Added ({localDiff.added.length})
                            </p>
                            <ul className="mt-0.5 flex flex-col gap-0.5 font-mono text-[11px] text-foreground">
                              {localDiff.added.map((path) => (
                                <li key={path}>{path}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {localDiff.modified.length > 0 && (
                          <div>
                            <p className="text-[11px] font-medium text-warning-foreground tabular-nums">
                              Modified ({localDiff.modified.length})
                            </p>
                            <ul className="mt-0.5 flex flex-col gap-0.5 font-mono text-[11px] text-foreground">
                              {localDiff.modified.map((path) => (
                                <li key={path}>{path}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {localDiff.deleted.length > 0 && (
                          <div>
                            <p className="text-[11px] font-medium text-destructive-foreground tabular-nums">
                              Deleted ({localDiff.deleted.length})
                            </p>
                            <ul className="mt-0.5 flex flex-col gap-0.5 font-mono text-[11px] text-foreground">
                              {localDiff.deleted.map((path) => (
                                <li key={path}>{path}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )
                  )}

                  <Field
                    className="gap-1.5"
                    data-invalid={invalidField === 'commitMessage' ? 'true' : undefined}
                  >
                    <FieldLabel htmlFor={commitMessageId} className="text-xs font-medium">
                      Commit message
                    </FieldLabel>
                    <div className="flex items-center gap-2">
                      <Input
                        ref={commitInputRef}
                        id={commitMessageId}
                        type="text"
                        placeholder="Update section 2 equations"
                        value={commitMessage}
                        onChange={(event) => {
                          commitMessageEditedRef.current = true;
                          setCommitMessage(event.target.value);
                          if (invalidField === 'commitMessage') setInvalidField(null);
                        }}
                        disabled={
                          busy || !localDiff?.isDirty || hasConflictCopies || pushBlockedReadOnly
                        }
                        aria-invalid={invalidField === 'commitMessage' ? true : undefined}
                        aria-describedby={
                          alert && invalidField === 'commitMessage' ? boundAlertId : undefined
                        }
                        className="h-8 text-base sm:text-xs"
                      />
                      <Button type="button" size="sm" onClick={handlePush} disabled={pushDisabled}>
                        {pending === 'push' ? (
                          <SpinnerGap
                            data-icon="inline-start"
                            className="animate-spin"
                            aria-hidden="true"
                          />
                        ) : (
                          <ArrowUp data-icon="inline-start" aria-hidden="true" />
                        )}
                        <span>{pending === 'push' ? 'Pushing…' : 'Push'}</span>
                      </Button>
                    </div>
                  </Field>
                </section>

                {/* Branches section */}
                <section className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-background p-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-foreground">Branches</h3>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label="Refresh branches"
                      onClick={() =>
                        fetchBranchesFor(binding.owner, binding.repo, null, binding.branch, {
                          bypassCache: true,
                        })
                      }
                      disabled={loadingBranches || busy}
                    >
                      <ArrowsClockwise
                        className={loadingBranches ? 'animate-spin' : undefined}
                        aria-hidden="true"
                      />
                    </Button>
                  </div>

                  <Field className="gap-1.5">
                    <FieldLabel htmlFor={switchBranchId} className="text-xs font-medium">
                      Switch branch
                    </FieldLabel>
                    <div className="flex items-center gap-2">
                      <Select
                        items={boundBranchItems}
                        value={targetBranch}
                        onValueChange={(value) => {
                          if (value !== null) {
                            setTargetBranch(value);
                          }
                        }}
                        disabled={busy}
                      >
                        <SelectTrigger
                          id={switchBranchId}
                          size="sm"
                          className="min-w-0 flex-1 font-mono text-xs"
                        >
                          <SelectValue placeholder="Select branch" />
                        </SelectTrigger>
                        <SelectContent alignItemWithTrigger={false}>
                          <SelectGroup>
                            {boundBranchOptions.map((name) => (
                              <SelectItem key={name} value={name} className="font-mono text-xs">
                                {name}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleRequestSwitchBranch}
                        disabled={busy || !targetBranch.trim() || targetBranch === binding.branch}
                        className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                      >
                        Switch branch
                      </Button>
                    </div>
                  </Field>

                  <Field
                    className="gap-1.5"
                    data-invalid={invalidField === 'newBranch' ? 'true' : undefined}
                  >
                    <FieldLabel htmlFor={newBranchId} className="text-xs font-medium">
                      New branch name
                    </FieldLabel>
                    <div className="flex items-center gap-2">
                      <Input
                        ref={newBranchInputRef}
                        id={newBranchId}
                        type="text"
                        placeholder="feat/revision-2"
                        value={newBranchName}
                        onChange={(event) => {
                          setNewBranchName(event.target.value);
                          if (invalidField === 'newBranch') setInvalidField(null);
                        }}
                        disabled={busy || connection === null || binding.lastCommitSha === null}
                        aria-invalid={invalidField === 'newBranch' ? true : undefined}
                        aria-describedby={
                          alert && invalidField === 'newBranch' ? boundAlertId : undefined
                        }
                        className="h-8 font-mono text-base sm:text-xs"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleCreateBranch}
                        disabled={busy || connection === null || binding.lastCommitSha === null}
                        className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                      >
                        <Plus data-icon="inline-start" aria-hidden="true" />
                        <span>Create branch</span>
                      </Button>
                    </div>
                    {binding.lastCommitSha === null && (
                      <p className="text-[11px] text-muted-foreground">
                        Push an initial commit before creating a branch.
                      </p>
                    )}
                  </Field>
                </section>

                {/* Shared feedback area */}
                {alert && (
                  <Alert id={boundAlertId} variant="destructive" className="py-2.5">
                    <WarningCircle className="size-4" aria-hidden="true" />
                    <AlertDescription className="flex flex-col gap-2 text-xs text-destructive-foreground">
                      <p>{alert}</p>
                      {conflictProjectId && onOpenExistingProject && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          onClick={() => onOpenExistingProject(conflictProjectId)}
                          className="self-start bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                        >
                          Open existing project
                        </Button>
                      )}
                      {showManagePatLink && connection && (
                        <p className="leading-relaxed text-muted-foreground">
                          If you just created a private repo with a Fine-grained PAT, add it under{' '}
                          <a
                            href={MANAGE_PAT_REPOS_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-accent-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <span>Manage PAT repositories on GitHub</span>
                            <ArrowSquareOut className="size-3" aria-hidden="true" />
                          </a>
                          .
                        </p>
                      )}
                    </AlertDescription>
                  </Alert>
                )}

                {skippedWarnings.length > 0 && (
                  <Alert
                    role="status"
                    className="border-warning-foreground/30 bg-primary py-2.5 text-warning-foreground"
                  >
                    <WarningCircle weight="fill" className="size-4 shrink-0" aria-hidden="true" />
                    <AlertDescription className="flex flex-col gap-1 text-xs text-warning-foreground">
                      <p className="font-medium">
                        Skipped {pluralize(skippedWarnings.length, 'file', 'files')} (LFS pointer or
                        &gt; 10 MB):
                      </p>
                      <ul className="list-inside list-disc gap-0.5 font-mono text-[11px]">
                        {skippedWarnings.map((entry) => (
                          <li key={entry.path}>
                            {entry.path} ({formatSkipReason(entry.reason)})
                          </li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                )}

                {pullWarning && (
                  <p role="status" className="text-xs text-warning-foreground">
                    {pullWarning}
                  </p>
                )}

                <p
                  role="status"
                  aria-live="polite"
                  className={status ? 'text-xs font-medium text-foreground' : 'sr-only'}
                >
                  {status ?? ''}
                </p>
              </>
            )}
          </TabsContent>
        </Tabs>

        {/* Risky branch switch guard */}
        <AlertDialog
          open={pendingSwitchBranch !== null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setPendingSwitchBranch(null);
          }}
        >
          <AlertDialogContent
            aria-modal="true"
            initialFocus={cancelSwitchRef}
            finalFocus={() => switchGuardFinalFocusRef.current ?? true}
            className="rounded-3xl"
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Uncommitted changes before switching</AlertDialogTitle>
              <AlertDialogDescription>
                Uncommitted local changes or Conflict Copy files exist. Choose how to proceed before
                switching to{' '}
                <span className="font-mono text-foreground">{pendingSwitchBranch ?? ''}</span>.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="flex-wrap sm:justify-start">
              <AlertDialogCancel
                ref={cancelSwitchRef}
                onClick={() => {
                  switchGuardFinalFocusRef.current = null;
                }}
                className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
              >
                Cancel
              </AlertDialogCancel>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={hasConflictCopies || pushBlockedReadOnly}
                onClick={() => {
                  switchGuardFinalFocusRef.current = commitInputRef.current;
                  setPendingSwitchBranch(null);
                  setStatus('Review and Push your changes before switching branches.');
                }}
                className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
              >
                Push first
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pushBlockedReadOnly || binding?.lastCommitSha === null}
                onClick={() => {
                  switchGuardFinalFocusRef.current = newBranchInputRef.current;
                  setPendingSwitchBranch(null);
                  setStatus('Create a new branch to keep your uncommitted local changes.');
                }}
                className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
              >
                Create new branch
              </Button>
              <AlertDialogAction variant="destructive" onClick={handleConfirmDiscardAndSwitch}>
                Discard local changes &amp; switch
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        {/* Unlink confirmation */}
        <AlertDialog
          open={confirmUnlinkOpen}
          onOpenChange={(nextOpen) => setConfirmUnlinkOpen(nextOpen)}
        >
          <AlertDialogContent
            aria-modal="true"
            initialFocus={cancelUnlinkRef}
            finalFocus={unlinkTriggerRef}
            className="rounded-3xl"
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Unlink GitHub repository?</AlertDialogTitle>
              <AlertDialogDescription>
                {binding
                  ? `This stops syncing this project with ${binding.owner}/${binding.repo}@${binding.branch}. Your local files and the remote repository remain untouched.`
                  : 'This removes the repository binding for this project.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                ref={cancelUnlinkRef}
                className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction variant="destructive" onClick={handleConfirmUnlink}>
                <LinkBreak data-icon="inline-start" aria-hidden="true" />
                <span>Unlink repository</span>
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
