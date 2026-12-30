import {
  ArrowSquareOut,
  ArrowsClockwise,
  CloudArrowUp,
  GitBranch,
  Key,
  MagnifyingGlass,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { type ReactElement, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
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
const MANAGE_PAT_REPOS_URL = 'https://github.com/settings/personal-access-tokens';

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
}: ImportGitHubDialogProps): ReactElement {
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

  const branchItems = useMemo(
    () => branchOptions.map((name) => ({ value: name, label: name })),
    [branchOptions],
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

  return (
    <Dialog
      open={open}
      disablePointerDismissal={importing}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !importingRef.current) {
          onCloseRef.current();
        }
      }}
    >
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        initialFocus={urlInputRef}
        className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader className="flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitBranch className="size-5 shrink-0 text-accent-foreground" aria-hidden="true" />
            <DialogTitle>Import from GitHub</DialogTitle>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close dialog"
            disabled={importing}
            onClick={() => {
              if (!importing) onClose();
            }}
          >
            <X aria-hidden="true" />
          </Button>
          <DialogDescription className="sr-only">
            Import a LaTeX project from a GitHub repository or configure your PAT connection.
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value === 'import' || value === 'connection') {
              setActiveTab(value);
            }
          }}
        >
          <TabsList
            variant="line"
            activateOnFocus
            aria-label="Import from GitHub sections"
            className="w-full justify-start border-b border-border-subtle"
          >
            <TabsTrigger value="import" className="flex-none text-xs">
              Import repository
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

          <TabsContent value="import" className="flex flex-col gap-3 pt-3">
            {!connection && (
              <Alert role="note" className="border-border-subtle bg-primary py-2.5">
                <AlertDescription className="flex items-start justify-between gap-3 text-xs leading-relaxed text-muted-foreground">
                  <span>
                    Public read-only mode. Connect a GitHub PAT to import private repositories or
                    push changes later.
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
                Import an existing repository or initialize an empty one.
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
                  disabled={importing}
                  className="h-8 font-mono text-xs"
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
                      disabled={loadingRepos || importing}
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
                      placeholder="Filter repositories..."
                      value={repoQuery}
                      onChange={(event) => setRepoQuery(event.target.value)}
                      disabled={importing}
                      className="text-xs"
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
                      <span>Loading repositories...</span>
                    </div>
                  ) : filteredRepos.length === 0 ? (
                    <p className="py-1 text-xs text-muted-foreground">No matching repositories.</p>
                  ) : (
                    <ul className="max-h-32 overflow-y-auto rounded-lg border border-border-subtle bg-background">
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
                    disabled={importing}
                    className="h-8 font-mono text-xs"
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
                    disabled={importing}
                    className="h-8 font-mono text-xs"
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
                      disabled={loadingBranches || importing || !owner.trim() || !repo.trim()}
                    >
                      <ArrowsClockwise
                        className={loadingBranches ? 'animate-spin' : undefined}
                        aria-hidden="true"
                      />
                    </Button>
                  </div>
                  {branchOptions.length > 0 ? (
                    <Select
                      items={branchItems}
                      value={branch}
                      onValueChange={(value) => {
                        if (value !== null) {
                          activeRawTreeTailRef.current = null;
                          setBranch(value);
                        }
                      }}
                      disabled={importing}
                    >
                      <SelectTrigger id={branchId} size="sm" className="w-full font-mono text-xs">
                        <SelectValue placeholder="Select branch" />
                      </SelectTrigger>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          {branchOptions.map((name) => (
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
                      disabled={importing}
                      className="h-8 font-mono text-xs"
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
                    placeholder="Optional subfolder (e.g. paper)"
                    value={basePath}
                    onChange={(event) => {
                      activeRawTreeTailRef.current = null;
                      setBasePath(event.target.value);
                      setMissingBasePath(null);
                    }}
                    disabled={importing}
                    className="h-8 font-mono text-xs"
                  />
                </Field>
              </div>

              <Field className="gap-1.5">
                <FieldLabel htmlFor={projectNameId} className="text-xs font-medium">
                  Project name (optional)
                </FieldLabel>
                <Input
                  id={projectNameId}
                  type="text"
                  placeholder="Defaults to repository or Base Path name"
                  value={projectName}
                  onChange={(event) => setProjectName(event.target.value)}
                  disabled={importing}
                  className="h-8 text-xs"
                />
              </Field>
            </FieldGroup>

            {alert && (
              <Alert variant="destructive" className="py-2.5">
                <AlertDescription className="flex flex-col gap-2 text-xs text-destructive-foreground">
                  <span>{alert}</span>
                  {conflictProjectId && onOpenExistingProject && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => onOpenExistingProject(conflictProjectId)}
                      className="self-start bg-card text-foreground dark:bg-card"
                    >
                      Open existing project
                    </Button>
                  )}
                  {missingBasePath && connection && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={importing}
                      onClick={() => void handleImport(true)}
                      className="self-start bg-card text-foreground dark:bg-card"
                    >
                      Create starter project in &quot;{missingBasePath}&quot;
                    </Button>
                  )}
                  {showManagePatLink && connection && (
                    <span className="leading-relaxed text-muted-foreground">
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
                    </span>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {skippedWarnings.length > 0 && (
              <Alert
                role="status"
                className="border-warning-foreground/30 bg-primary py-2.5 text-warning-foreground"
              >
                <WarningCircle weight="fill" aria-hidden="true" />
                <AlertDescription className="flex flex-col gap-1 text-xs text-warning-foreground">
                  <p className="font-medium">
                    Skipped {skippedWarnings.length} file{skippedWarnings.length === 1 ? '' : 's'}{' '}
                    (LFS pointer or &gt; 10 MB):
                  </p>
                  <ul className="flex list-inside list-disc flex-col gap-0.5 font-mono text-[11px]">
                    {skippedWarnings.map((entry) => (
                      <li key={entry.path}>
                        {entry.path} ({formatSkipReason(entry.reason)})
                      </li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}

            {status && skippedWarnings.length === 0 && (
              <p role="status" className="text-xs font-medium text-foreground">
                {status}
              </p>
            )}

            <DialogFooter className="pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onClose}
                disabled={importing}
                className="bg-card dark:bg-card"
              >
                <X aria-hidden="true" data-icon="inline-start" />
                Close
              </Button>
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={() => void handleImport()}
                disabled={importing}
              >
                {importing ? (
                  <SpinnerGap
                    className="animate-spin"
                    aria-hidden="true"
                    data-icon="inline-start"
                  />
                ) : (
                  <CloudArrowUp aria-hidden="true" data-icon="inline-start" />
                )}
                {importing ? 'Importing...' : 'Import repository'}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
