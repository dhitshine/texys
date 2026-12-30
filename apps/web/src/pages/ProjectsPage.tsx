import {
  ArrowClockwise,
  ArrowRight,
  BookOpen,
  Check,
  CloudArrowUp,
  CloudCheck,
  CloudSlash,
  Copy,
  Desktop,
  Export,
  FileZip,
  FolderOpen,
  GearSix,
  GitBranch,
  Lightning,
  MagnifyingGlass,
  Moon,
  PencilSimple,
  Plus,
  SpinnerGap,
  Sun,
  Trash,
  UserCircle,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react';
import type { TexEngine } from '@texys/compiler-core';
import {
  type ChangeEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { GitHubConnectionForm } from '../components/GitHubConnectionForm';
import { type GitHubTargetInput, ImportGitHubDialog } from '../components/ImportGitHubDialog';
import { SyncDialog } from '../components/SyncDialog';
import { ToastProvider, useToast } from '../components/ToastProvider';
import type { ThemeMode } from '../components/Toolbar';
import { Link } from '../router';
import {
  createGitHubBindingStore,
  type GitHubBindingStore,
} from '../services/github-binding-store';
import { createGitHubClient } from '../services/github-client';
import { clearGitHubConfig, loadGitHubConfig, saveGitHubConfig } from '../services/github-config';
import { createGitHubSyncService } from '../services/github-sync';
import type { GitHubConnectionConfig, GitHubRepositoryBinding } from '../services/github-types';
import {
  createBlankProject,
  duplicateProjectData,
  exportProjectAsZip,
  importZipAsProject,
} from '../services/project-actions';
import {
  type DashboardFilter,
  type DashboardSort,
  deriveProjectSyncStatus,
  deriveSyncAccount,
  filterAndSortDashboardProjects,
  type ProjectDashboardItem,
  type ProjectSyncBadgeState,
  summarizeDashboardSync,
} from '../services/project-sync-status';
import { clearSyncConfig, loadSyncConfig, saveSyncConfig } from '../services/sync-config';
import { createSyncStateStore, type SyncStateStore } from '../services/sync-state';
import type { ProjectSyncState, SyncSnapshot, WebDavConfig } from '../services/sync-types';
import { createWebDavClient } from '../services/webdav-client';
import {
  createConfiguredWebDavSyncEngine,
  createDebouncedSyncScheduler,
  type DebouncedSyncScheduler,
  type WebDavSyncEngine,
} from '../services/webdav-sync';
import { createProjectStore, type ProjectData, type ProjectStore } from '../store/project-db';

export interface ProjectsPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenProject: (projectId: string) => void;
  onNavigateHome: () => void;
}

const DISABLED_SYNC_SNAPSHOT: SyncSnapshot = {
  state: 'disabled',
  message: '',
  lastSyncedAt: null,
  conflictCount: 0,
};

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const secondaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const iconButtonClass = `inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

function formatTimestamp(timestamp: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(timestamp));
  } catch {
    return new Date(timestamp).toISOString().slice(0, 16).replace('T', ' ');
  }
}

function syncBadgePresentation(
  state: ProjectSyncBadgeState,
  conflictCount: number,
): {
  label: string;
  className: string;
} {
  switch (state) {
    case 'synced':
      return {
        label: 'Synced',
        className: 'border-accent/35 bg-primary text-accent-foreground',
      };
    case 'unsynced':
      return {
        label: 'Unsynced',
        className: 'border-ring/35 bg-primary text-foreground',
      };
    case 'conflict':
      return {
        label: `Conflict (${conflictCount})`,
        className: 'border-warning-foreground/40 bg-primary text-warning-foreground',
      };
    case 'error':
      return {
        label: 'Sync error',
        className: 'border-destructive/40 bg-destructive/10 text-destructive-foreground',
      };
    case 'local-only':
      return {
        label: 'Local only',
        className: 'border-border-subtle bg-primary text-muted-foreground',
      };
  }
}

function githubBadgePresentation(item: ProjectDashboardItem): {
  label: string;
  className: string;
} {
  if (item.syncState === 'error') {
    return {
      label: 'GitHub · Error',
      className: 'border-destructive/40 bg-destructive/10 text-destructive-foreground',
    };
  }
  if (item.syncState === 'conflict') {
    return {
      label: `GitHub · Conflict (${item.conflictFiles.length})`,
      className: 'border-warning-foreground/40 bg-primary text-warning-foreground',
    };
  }
  if (item.githubRemoteAhead) {
    return {
      label: item.githubReadOnly ? 'GitHub · Remote ahead (read-only)' : 'GitHub · Remote ahead',
      className: 'border-warning-foreground/40 bg-primary text-warning-foreground',
    };
  }
  if (item.syncState === 'unsynced') {
    return {
      label: item.githubReadOnly ? 'GitHub · Unsynced (read-only)' : 'GitHub · Unsynced',
      className: 'border-ring/35 bg-primary text-foreground',
    };
  }
  if (item.githubReadOnly) {
    return {
      label: 'GitHub · Read-only',
      className: 'border-border-subtle bg-primary text-muted-foreground',
    };
  }
  return {
    label: 'GitHub · Up to date',
    className: 'border-accent/35 bg-primary text-accent-foreground',
  };
}

function formatGitHubTargetLabel(binding: GitHubRepositoryBinding): string {
  const base = `${binding.owner}/${binding.repo}@${binding.branch}`;
  return binding.basePath ? `${base}:${binding.basePath}` : base;
}

function SyncBadgeIcon({ state }: { state: ProjectSyncBadgeState }) {
  switch (state) {
    case 'synced':
      return <CloudCheck size={13} weight="fill" className="shrink-0" aria-hidden="true" />;
    case 'unsynced':
      return <CloudArrowUp size={13} className="shrink-0" aria-hidden="true" />;
    case 'conflict':
      return <WarningCircle size={13} weight="fill" className="shrink-0" aria-hidden="true" />;
    case 'error':
      return <XCircle size={13} weight="fill" className="shrink-0" aria-hidden="true" />;
    case 'local-only':
      return <Desktop size={13} className="shrink-0" aria-hidden="true" />;
  }
}

function ProjectsDashboard({
  theme,
  onToggleTheme,
  onOpenProject,
  onNavigateHome,
}: ProjectsPageProps) {
  const { showToast } = useToast();

  const storeRef = useRef<ProjectStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = createProjectStore();
  }
  const stateStoreRef = useRef<SyncStateStore | null>(null);
  if (!stateStoreRef.current) {
    stateStoreRef.current = createSyncStateStore();
  }
  const githubBindingStoreRef = useRef<GitHubBindingStore | null>(null);
  if (!githubBindingStoreRef.current) {
    githubBindingStoreRef.current = createGitHubBindingStore();
  }

  const [projects, setProjects] = useState<ProjectData[]>([]);
  const [syncStates, setSyncStates] = useState<Map<string, ProjectSyncState>>(() => new Map());
  const [githubBindings, setGithubBindings] = useState<Map<string, GitHubRepositoryBinding>>(
    () => new Map(),
  );
  const [projectErrors, setProjectErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [syncConfig, setSyncConfig] = useState<WebDavConfig | null>(() => loadSyncConfig());
  const [syncSnapshot, setSyncSnapshot] = useState<SyncSnapshot>(DISABLED_SYNC_SNAPSHOT);
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);

  const [githubConfig, setGithubConfig] = useState<GitHubConnectionConfig | null>(() =>
    loadGitHubConfig(),
  );
  const [githubConnectionDialogOpen, setGithubConnectionDialogOpen] = useState(false);
  const [importGitHubDialogOpen, setImportGitHubDialogOpen] = useState(false);
  const githubConfigRef = useRef<GitHubConnectionConfig | null>(githubConfig);
  githubConfigRef.current = githubConfig;

  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<DashboardFilter>('all');
  const [sortBy, setSortBy] = useState<DashboardSort>('updated-desc');

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectEngine, setNewProjectEngine] = useState<TexEngine>('pdflatex');
  const [creating, setCreating] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProjectDashboardItem | null>(null);

  const loadSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const syncEngineRef = useRef<WebDavSyncEngine | null>(null);
  const syncSchedulerRef = useRef<DebouncedSyncScheduler | null>(null);
  const syncRunRef = useRef<{
    engine: WebDavSyncEngine;
    promise: Promise<void>;
    rerunRequested: boolean;
  } | null>(null);
  const renameTriggerRef = useRef<HTMLButtonElement | null>(null);

  const zipInputRef = useRef<HTMLInputElement>(null);
  const newNameInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);
  const githubCloseBtnRef = useRef<HTMLButtonElement>(null);

  const createTitleId = useId();
  const createNameId = useId();
  const createEngineId = useId();
  const deleteTitleId = useId();
  const deleteDescId = useId();
  const githubConnectionTitleId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshWorkspace = useCallback(async (seedIfEmpty = false) => {
    const store = storeRef.current;
    const stateStore = stateStoreRef.current;
    const githubBindingStore = githubBindingStoreRef.current;
    if (!store || !stateStore || !githubBindingStore) return;

    const seq = ++loadSeqRef.current;
    try {
      const metas = seedIfEmpty ? await store.ensureSeeded() : await store.listProjects();
      const [loadedProjects, storedSyncStates, storedGitHubBindings] = await Promise.all([
        Promise.all(metas.map((meta) => store.getProject(meta.id))),
        stateStore.list().catch(() => [] as ProjectSyncState[]),
        githubBindingStore.list().catch(() => [] as GitHubRepositoryBinding[]),
      ]);

      if (!mountedRef.current || seq !== loadSeqRef.current) return;

      const validProjects = loadedProjects.filter(
        (project): project is ProjectData => project !== null,
      );
      const stateMap = new Map<string, ProjectSyncState>();
      for (const record of storedSyncStates) {
        stateMap.set(record.projectId, record);
      }
      const bindingMap = new Map<string, GitHubRepositoryBinding>();
      for (const binding of storedGitHubBindings) {
        bindingMap.set(binding.projectId, binding);
      }
      setProjects(validProjects);
      setSyncStates(stateMap);
      setGithubBindings(bindingMap);
      setLoadError(null);
    } catch (err) {
      if (!mountedRef.current || seq !== loadSeqRef.current) return;
      setLoadError(err instanceof Error ? err.message : 'Failed to load local projects.');
    } finally {
      if (mountedRef.current && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace(true);
  }, [refreshWorkspace]);

  const scheduleAutoSyncIfEnabled = useCallback(() => {
    if (syncConfig?.autoSync && syncSchedulerRef.current) {
      syncSchedulerRef.current.schedule();
    }
  }, [syncConfig]);

  const runSync = useCallback(async () => {
    const engine = syncEngineRef.current;
    if (!engine) return;
    const existing = syncRunRef.current;
    if (existing && existing.engine === engine) {
      existing.rerunRequested = true;
      await existing.promise;
      return;
    }

    const runState = {
      engine,
      promise: Promise.resolve(),
      rerunRequested: false,
    };

    runState.promise = (async () => {
      try {
        while (mountedRef.current && syncEngineRef.current === engine) {
          runState.rerunRequested = false;
          const summary = await engine.syncAll();
          if (!mountedRef.current || syncEngineRef.current !== engine) return;

          const nextErrors: Record<string, string> = {};
          for (const err of summary.errors) {
            nextErrors[err.projectId] = err.message;
          }
          setProjectErrors(nextErrors);
          await refreshWorkspace(false);
          if (!mountedRef.current || syncEngineRef.current !== engine) return;

          if (runState.rerunRequested) {
            continue;
          }

          if (summary.errors.length > 0) {
            showToast({ message: `${summary.errors.length} sync error(s).`, variant: 'error' });
          } else {
            const conflictText =
              summary.conflictCount > 0 ? `, ${summary.conflictCount} conflict(s)` : '';
            showToast({
              message: `Synced: ${summary.pushedProjects} pushed, ${summary.pulledProjects} pulled${conflictText}.`,
              variant: 'success',
            });
          }
          return;
        }
      } catch (err) {
        if (!mountedRef.current || syncEngineRef.current !== engine) return;
        showToast({
          message: `Sync failed: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      } finally {
        if (syncRunRef.current === runState) syncRunRef.current = null;
      }
    })();

    syncRunRef.current = runState;
    await runState.promise;
  }, [refreshWorkspace, showToast]);

  useEffect(() => {
    if (!syncConfig) {
      syncSchedulerRef.current?.cancel();
      syncSchedulerRef.current = null;
      const previous = syncEngineRef.current;
      syncEngineRef.current = null;
      previous?.dispose();
      setSyncSnapshot(DISABLED_SYNC_SNAPSHOT);
      setProjectErrors({});
      return;
    }

    const store = storeRef.current;
    if (!store) return;

    const engine = createConfiguredWebDavSyncEngine(store, syncConfig);
    const scheduler = createDebouncedSyncScheduler(() => runSync(), 1500);
    syncEngineRef.current = engine;
    syncSchedulerRef.current = scheduler;
    setSyncSnapshot(engine.getSnapshot());
    const unsubscribe = engine.subscribe(() => {
      if (mountedRef.current && syncEngineRef.current === engine) {
        setSyncSnapshot(engine.getSnapshot());
      }
    });

    if (syncConfig.autoSync) {
      scheduler.schedule();
    }

    return () => {
      scheduler.cancel();
      unsubscribe();
      engine.dispose();
      if (syncEngineRef.current === engine) syncEngineRef.current = null;
      if (syncSchedulerRef.current === scheduler) syncSchedulerRef.current = null;
    };
  }, [runSync, syncConfig]);

  useEffect(() => {
    if (!createDialogOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    newNameInputRef.current?.focus();
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !creating) {
        event.preventDefault();
        setCreateDialogOpen(false);
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
      if (previous?.isConnected) previous.focus();
    };
  }, [createDialogOpen, creating]);

  useEffect(() => {
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

  useEffect(() => {
    if (!deleteTarget) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelDeleteBtnRef.current?.focus();
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDeleteTarget(null);
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
      if (previous?.isConnected) previous.focus();
    };
  }, [deleteTarget]);

  useEffect(() => {
    if (!githubConnectionDialogOpen) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    githubCloseBtnRef.current?.focus();
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setGithubConnectionDialogOpen(false);
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('keydown', handleEscape);
      if (previous?.isConnected) previous.focus();
    };
  }, [githubConnectionDialogOpen]);

  const account = useMemo(() => deriveSyncAccount(syncConfig), [syncConfig]);

  const dashboardItems = useMemo(
    () =>
      projects.map((project) =>
        deriveProjectSyncStatus({
          project,
          syncConfig,
          syncRecord: syncStates.get(project.meta.id) ?? null,
          syncError: projectErrors[project.meta.id] ?? null,
          githubBinding: githubBindings.get(project.meta.id) ?? null,
          hasGitHubConnection: Boolean(githubConfig),
        }),
      ),
    [githubBindings, githubConfig, projectErrors, projects, syncConfig, syncStates],
  );

  const hasGitHubProjects = useMemo(
    () => dashboardItems.some((item) => item.syncProvider === 'github'),
    [dashboardItems],
  );

  const summaryCounts = useMemo(() => summarizeDashboardSync(dashboardItems), [dashboardItems]);

  const visibleItems = useMemo(
    () =>
      filterAndSortDashboardProjects(dashboardItems, {
        query: searchQuery,
        filter: activeFilter,
        sort: sortBy,
      }),
    [activeFilter, dashboardItems, searchQuery, sortBy],
  );

  const latestSyncedAt = useMemo(() => {
    let latest = syncSnapshot.lastSyncedAt ?? 0;
    for (const item of dashboardItems) {
      if (item.lastSyncedAt && item.lastSyncedAt > latest) {
        latest = item.lastSyncedAt;
      }
    }
    return latest > 0 ? latest : null;
  }, [dashboardItems, syncSnapshot.lastSyncedAt]);

  const handleSaveSyncConfig = useCallback(
    (config: WebDavConfig) => {
      saveSyncConfig(config);
      setSyncConfig(config);
      showToast({ message: 'WebDAV sync settings saved.', variant: 'success' });
    },
    [showToast],
  );

  const handleTestConnection = useCallback(async (config: WebDavConfig) => {
    const client = createWebDavClient({
      url: config.url,
      username: config.username,
      password: config.password,
    });
    await client.testConnection();
  }, []);

  const handleSyncNow = useCallback(async () => {
    await runSync();
  }, [runSync]);

  const handleDisconnect = useCallback(() => {
    clearSyncConfig();
    setSyncConfig(null);
    showToast({ message: 'WebDAV sync disconnected.', variant: 'success' });
  }, [showToast]);

  const handleSaveGitHubConnection = useCallback(
    async (token: string) => {
      const client = createGitHubClient({ token });
      const identity = await client.validateToken();
      const config: GitHubConnectionConfig = {
        token,
        username: identity.username,
        ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}),
        validatedAt: Date.now(),
      };
      saveGitHubConfig(config);
      githubConfigRef.current = config;
      setGithubConfig(config);
      showToast({ message: `Connected to GitHub as @${config.username}.`, variant: 'success' });
      return config;
    },
    [showToast],
  );

  const handleTestGitHubToken = useCallback(async (token: string) => {
    const client = createGitHubClient({ token });
    return client.validateToken();
  }, []);

  const handleDisconnectGitHubConnection = useCallback(() => {
    clearGitHubConfig();
    githubConfigRef.current = null;
    setGithubConfig(null);
    showToast({ message: 'GitHub Connection disconnected.', variant: 'success' });
  }, [showToast]);

  const handleListGitHubRepos = useCallback(async () => {
    const client = createGitHubClient({ token: githubConfigRef.current?.token ?? null });
    return client.listUserRepos();
  }, []);

  const handleListGitHubBranches = useCallback(async (owner: string, repo: string) => {
    const client = createGitHubClient({ token: githubConfigRef.current?.token ?? null });
    return client.listBranches(owner, repo);
  }, []);

  const handleImportGitHub = useCallback(
    async (
      input: GitHubTargetInput & { projectName?: string; createIfMissingBasePath?: boolean },
    ) => {
      const store = storeRef.current;
      const bindingStore = githubBindingStoreRef.current;
      if (!store || !bindingStore) {
        throw new Error('Project store is not ready.');
      }
      const client = createGitHubClient({ token: githubConfigRef.current?.token ?? null });
      const service = createGitHubSyncService({ store, bindingStore, client });
      const result = await service.importRepository({
        owner: input.owner,
        repo: input.repo,
        branch: input.branch,
        basePath: input.basePath,
        projectName: input.projectName,
        createIfMissingBasePath: input.createIfMissingBasePath,
      });
      await refreshWorkspace(false);
      showToast({
        message:
          result.binding.lastCommitSha === null
            ? `Initialized "${result.meta.name}" for empty repo ${result.binding.owner}/${result.binding.repo}@${result.binding.branch}. Open it and Push to create the first commit.`
            : input.createIfMissingBasePath && result.binding.basePath
              ? `Initialized "${result.meta.name}" in "${result.binding.basePath}" for ${result.binding.owner}/${result.binding.repo}@${result.binding.branch}. Open it and Push to create the folder.`
              : `Imported "${result.meta.name}" from ${result.binding.owner}/${result.binding.repo}@${result.binding.branch}.`,
        variant: 'success',
      });
      return result;
    },
    [refreshWorkspace, showToast],
  );

  const handleOpenExistingProject = useCallback(
    (projectId: string) => {
      setImportGitHubDialogOpen(false);
      onOpenProject(projectId);
    },
    [onOpenProject],
  );

  async function handleCreateSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const store = storeRef.current;
    if (!store || creating) return;

    setCreating(true);
    try {
      const project = await createBlankProject(projects.length + 1, {
        name: newProjectName.trim() || undefined,
        engine: newProjectEngine,
      });
      await store.saveProject(project);
      setCreateDialogOpen(false);
      setNewProjectName('');
      setNewProjectEngine('pdflatex');
      await refreshWorkspace(false);
      scheduleAutoSyncIfEnabled();
      showToast({ message: `Created "${project.meta.name}".`, variant: 'success' });
      onOpenProject(project.meta.id);
    } catch (err) {
      showToast({
        message: `Could not create project: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    } finally {
      setCreating(false);
    }
  }

  async function handleImportZipChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    const store = storeRef.current;
    if (!file || !store) return;

    try {
      const imported = await importZipAsProject(file);
      await store.saveProject(imported);
      await refreshWorkspace(false);
      scheduleAutoSyncIfEnabled();
      showToast({
        message: `Imported "${imported.meta.name}" (${imported.meta.engine}).`,
        variant: 'success',
      });
    } catch (err) {
      showToast({
        message: `ZIP import failed: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    }
  }

  async function handleRenameSubmit(projectId: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const store = storeRef.current;
    const trimmed = renameDraft.trim();
    if (!store || !trimmed) return;

    try {
      const loaded = await store.getProject(projectId);
      if (!loaded) return;
      await store.saveProject({
        meta: { ...loaded.meta, name: trimmed, updatedAt: Date.now() },
        files: loaded.files,
      });
      setRenamingId(null);
      await refreshWorkspace(false);
      scheduleAutoSyncIfEnabled();
      showToast({ message: `Renamed project to "${trimmed}".`, variant: 'success' });
    } catch (err) {
      showToast({
        message: `Rename failed: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    }
  }

  async function handleDuplicateProject(projectId: string) {
    const store = storeRef.current;
    if (!store) return;

    try {
      const source = await store.getProject(projectId);
      if (!source) return;
      const copy = duplicateProjectData(source);
      await store.saveProject(copy);
      await refreshWorkspace(false);
      scheduleAutoSyncIfEnabled();
      showToast({ message: `Duplicated as "${copy.meta.name}".`, variant: 'success' });
    } catch (err) {
      showToast({
        message: `Duplicate failed: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    }
  }

  async function handleExportProject(projectId: string) {
    const store = storeRef.current;
    if (!store) return;
    try {
      const loaded = await store.getProject(projectId);
      if (!loaded) return;
      exportProjectAsZip(loaded);
      showToast({ message: `Exported "${loaded.meta.name}.zip".`, variant: 'success' });
    } catch (err) {
      showToast({
        message: `ZIP export failed: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    }
  }

  async function handleConfirmDelete() {
    const store = storeRef.current;
    if (!store || !deleteTarget || projects.length <= 1) return;

    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      await store.deleteProject(target.meta.id);
    } catch (err) {
      showToast({
        message: `Delete failed: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
      return;
    }

    let bindingDeleteFailed = false;
    try {
      await githubBindingStoreRef.current?.delete(target.meta.id);
    } catch {
      bindingDeleteFailed = true;
    }

    setProjectErrors((prev) => {
      if (!(target.meta.id in prev)) return prev;
      const next = { ...prev };
      delete next[target.meta.id];
      return next;
    });
    try {
      await refreshWorkspace(false);
    } catch (err) {
      showToast({
        message: `Deleted "${target.meta.name}", but failed to refresh projects: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
      return;
    }
    scheduleAutoSyncIfEnabled();
    if (bindingDeleteFailed) {
      showToast({
        message: `Deleted "${target.meta.name}", but failed to remove its local GitHub binding metadata.`,
        variant: 'warning',
      });
    } else {
      showToast({ message: `Deleted "${target.meta.name}".`, variant: 'info' });
    }
  }

  async function handleDismissConflictFile(projectId: string, conflictPath: string) {
    const store = storeRef.current;
    if (!store) return;
    try {
      const loaded = await store.getProject(projectId);
      if (!loaded?.files[conflictPath]) return;

      if (loaded.meta.mainFile === conflictPath) {
        const nextFiles = { ...loaded.files };
        delete nextFiles[conflictPath];
        const remaining = Object.keys(nextFiles).sort((a, b) => a.localeCompare(b));
        const nextMainFile =
          remaining.find((path) => path.toLowerCase().endsWith('.tex')) ??
          remaining[0] ??
          loaded.meta.mainFile;
        await store.saveProject({
          meta: { ...loaded.meta, mainFile: nextMainFile, updatedAt: Date.now() },
          files: nextFiles,
        });
      } else {
        await store.deleteFile(projectId, conflictPath);
      }
      await refreshWorkspace(false);
      scheduleAutoSyncIfEnabled();
      showToast({ message: `Removed conflict copy "${conflictPath}".`, variant: 'info' });
    } catch (err) {
      showToast({
        message: `Could not remove conflict file: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    }
  }

  const isSyncing = syncSnapshot.state === 'syncing';
  const canDeleteProjects = projects.length > 1;

  const filterButtons = useMemo<
    ReadonlyArray<{ id: DashboardFilter; label: string; count: number }>
  >(
    () => [
      { id: 'all', label: 'All', count: summaryCounts.total },
      ...(account || hasGitHubProjects
        ? [
            { id: 'synced' as const, label: 'Synced', count: summaryCounts.synced },
            { id: 'unsynced' as const, label: 'Unsynced', count: summaryCounts.unsynced },
          ]
        : []),
      ...(!account
        ? [{ id: 'local-only' as const, label: 'Local only', count: summaryCounts.localOnly }]
        : []),
      { id: 'conflict', label: 'Conflicts', count: summaryCounts.conflicts },
      ...(summaryCounts.errors > 0
        ? [{ id: 'error' as const, label: 'Errors', count: summaryCounts.errors }]
        : []),
      {
        id: 'pdflatex',
        label: 'pdfLaTeX',
        count: dashboardItems.filter((i) => i.meta.engine === 'pdflatex').length,
      },
      {
        id: 'xelatex',
        label: 'XeLaTeX',
        count: dashboardItems.filter((i) => i.meta.engine === 'xelatex').length,
      },
    ],
    [account, dashboardItems, hasGitHubProjects, summaryCounts],
  );

  useEffect(() => {
    if (!filterButtons.some((btn) => btn.id === activeFilter)) {
      setActiveFilter('all');
    }
  }, [activeFilter, filterButtons]);

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b border-border-subtle bg-card/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={onNavigateHome}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-sm font-semibold tracking-tight text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
            >
              <Lightning
                size={16}
                weight="fill"
                className="text-accent-foreground"
                aria-hidden="true"
              />
              <span>TeXys</span>
            </button>
            <div className="h-4 w-px shrink-0 bg-border-subtle" aria-hidden="true" />
            <span className="truncate text-xs font-semibold text-muted-foreground">Projects</span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/guide"
              title="GitHub collaboration guide"
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`}
            >
              <BookOpen size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="hidden sm:inline">Guide</span>
            </Link>

            <button
              type="button"
              onClick={() => setGithubConnectionDialogOpen(true)}
              aria-label={
                githubConfig ? `GitHub connection (@${githubConfig.username})` : undefined
              }
              className={`inline-flex h-8 max-w-[180px] cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`}
            >
              <GitBranch
                size={15}
                className={
                  githubConfig
                    ? 'shrink-0 text-accent-foreground'
                    : 'shrink-0 text-muted-foreground'
                }
                aria-hidden="true"
              />
              <span className="truncate font-mono">
                {githubConfig ? `@${githubConfig.username}` : 'GitHub'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSyncDialogOpen(true)}
              className={`inline-flex h-8 max-w-[220px] cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary ${focusRingClass}`}
            >
              {account ? (
                <>
                  <UserCircle
                    size={15}
                    weight="fill"
                    className="shrink-0 text-accent-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate font-mono">{account.username}</span>
                </>
              ) : (
                <>
                  <CloudSlash
                    size={15}
                    className="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate">Connect sync</span>
                </>
              )}
            </button>

            {account && (
              <button
                type="button"
                onClick={() => void handleSyncNow()}
                disabled={isSyncing}
                aria-label="Sync all projects"
                className={secondaryButtonClass}
              >
                <ArrowClockwise
                  size={14}
                  className={isSyncing ? 'animate-spin text-ring' : undefined}
                  aria-hidden="true"
                />
                <span className="hidden sm:inline">{isSyncing ? 'Syncing...' : 'Sync now'}</span>
              </button>
            )}

            <button
              type="button"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={onToggleTheme}
              className={iconButtonClass}
            >
              {theme === 'dark' ? (
                <Sun size={16} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col gap-6 px-4 py-6 sm:px-6 lg:px-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="font-mono text-2xl font-bold tracking-tight text-foreground">
              Projects
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {account
                ? `Synced workspace for ${account.username} on ${account.host}. Local IndexedDB remains primary.`
                : 'Local-first IndexedDB workspace. Connect a WebDAV account to sync projects across devices.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setImportGitHubDialogOpen(true)}
              className={secondaryButtonClass}
            >
              <GitBranch size={14} aria-hidden="true" />
              <span>Import from GitHub</span>
            </button>
            <button
              type="button"
              onClick={() => zipInputRef.current?.click()}
              className={secondaryButtonClass}
            >
              <FileZip size={14} aria-hidden="true" />
              <span>Import .zip</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setNewProjectName('');
                setNewProjectEngine('pdflatex');
                setCreateDialogOpen(true);
              }}
              className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
            >
              <Plus size={14} weight="bold" aria-hidden="true" />
              <span>New project</span>
            </button>
            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              tabIndex={-1}
              aria-label="Import project ZIP file"
              onChange={(event) => void handleImportZipChange(event)}
            />
          </div>
        </div>

        <section
          aria-label="Sync account summary"
          className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-card p-4 shadow-[var(--shadow-sm)] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-primary text-accent-foreground">
              {account ? (
                <UserCircle size={22} weight="duotone" aria-hidden="true" />
              ) : (
                <CloudArrowUp size={20} weight="duotone" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-foreground">
                  {account ? account.username : 'Local workspace'}
                </h2>
                <span className="rounded-md border border-border-subtle bg-primary px-2 py-0.5 font-mono text-[11px] font-medium text-muted-foreground">
                  {account ? account.host : 'Offline-first IndexedDB'}
                </span>
                {account && (
                  <span className="rounded-md border border-border-subtle bg-primary px-2 py-0.5 font-mono text-[11px] font-medium text-foreground">
                    {account.autoSync ? 'Auto-sync on' : 'Manual sync'}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                {summaryCounts.total} project{summaryCounts.total === 1 ? '' : 's'}
                {account
                  ? ` · ${summaryCounts.synced} synced · ${summaryCounts.unsynced} pending`
                  : ''}
                {summaryCounts.conflicts > 0 ? ` · ${summaryCounts.conflicts} conflict` : ''}
                {summaryCounts.errors > 0 ? ` · ${summaryCounts.errors} error` : ''}
                {latestSyncedAt ? ` · Last synced ${formatTimestamp(latestSyncedAt)}` : ''}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSyncDialogOpen(true)}
              className={secondaryButtonClass}
            >
              <GearSix size={14} aria-hidden="true" />
              <span>{account ? 'Sync settings' : 'Connect WebDAV'}</span>
            </button>
          </div>
        </section>

        <section
          aria-label="Filter and search projects"
          className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between"
        >
          <fieldset className="flex flex-wrap items-center gap-1.5" aria-label="Project filters">
            {filterButtons.map((btn) => {
              const selected = activeFilter === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setActiveFilter(btn.id)}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors duration-150 tabular-nums ${
                    selected
                      ? 'border-accent bg-accent text-on-accent'
                      : 'border-border-subtle bg-card text-foreground hover:border-border hover:bg-primary'
                  } ${focusRingClass}`}
                >
                  <span>{btn.label}</span>
                  <span
                    className={`font-mono text-[11px] ${
                      selected ? 'text-on-accent' : 'text-muted-foreground'
                    }`}
                  >
                    {btn.count}
                  </span>
                </button>
              );
            })}
          </fieldset>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
              <MagnifyingGlass
                size={14}
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search projects"
                placeholder="Search projects..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className={`h-8 w-full rounded-md border border-border-subtle bg-card pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground ${focusRingClass}`}
              />
            </div>

            <select
              aria-label="Sort projects"
              value={sortBy}
              onChange={(event) => setSortBy(event.target.value as DashboardSort)}
              className={`h-8 cursor-pointer rounded-md border border-border-subtle bg-card px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border ${focusRingClass}`}
            >
              <option value="updated-desc">Recently updated</option>
              <option value="name-asc">Name (A-Z)</option>
              <option value="synced-desc">Recently synced</option>
            </select>
          </div>
        </section>

        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground"
          >
            <SpinnerGap size={16} className="animate-spin text-ring" aria-hidden="true" />
            <span>Loading projects...</span>
          </div>
        ) : loadError ? (
          <div
            role="alert"
            className="rounded-xl border border-destructive/40 bg-card p-6 text-center shadow-[var(--shadow-sm)]"
          >
            <p className="text-sm font-semibold text-destructive-foreground">
              Failed to load projects
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{loadError}</p>
            <button
              type="button"
              onClick={() => void refreshWorkspace(true)}
              className={`${secondaryButtonClass} mt-4`}
            >
              Retry
            </button>
          </div>
        ) : projects.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-card p-10 text-center shadow-[var(--shadow-sm)]">
            <FolderOpen size={28} className="mx-auto text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-semibold text-foreground">No projects yet</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Create a new LaTeX project, import a .zip archive, or sync from WebDAV to get started.
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setNewProjectName('');
                  setNewProjectEngine('pdflatex');
                  setCreateDialogOpen(true);
                }}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3.5 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
              >
                <Plus size={14} weight="bold" aria-hidden="true" />
                <span>New project</span>
              </button>
              {account && (
                <button
                  type="button"
                  onClick={() => void handleSyncNow()}
                  disabled={isSyncing}
                  className={secondaryButtonClass}
                >
                  <ArrowClockwise size={14} aria-hidden="true" />
                  <span>Sync now</span>
                </button>
              )}
            </div>
          </div>
        ) : visibleItems.length === 0 ? (
          <div className="rounded-xl border border-border-subtle bg-card p-10 text-center shadow-[var(--shadow-sm)]">
            <FolderOpen size={28} className="mx-auto text-muted-foreground" aria-hidden="true" />
            <h2 className="mt-3 text-sm font-semibold text-foreground">No matching projects</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Adjust your search or filter, create a new project, or sync from WebDAV.
            </p>
            {(searchQuery || activeFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setActiveFilter('all');
                }}
                className={`${secondaryButtonClass} mt-4`}
              >
                Reset filters
              </button>
            )}
          </div>
        ) : (
          <section
            aria-label="Project list"
            className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
          >
            {visibleItems.map((item) => {
              const isGitHubBound = item.syncProvider === 'github' && item.githubBinding !== null;
              const badge = isGitHubBound
                ? githubBadgePresentation(item)
                : syncBadgePresentation(item.syncState, item.conflictFiles.length);
              const githubTargetLabel = item.githubBinding
                ? formatGitHubTargetLabel(item.githubBinding)
                : null;
              const isRenaming = renamingId === item.meta.id;

              return (
                <article
                  key={item.meta.id}
                  className="flex flex-col justify-between gap-4 rounded-xl border border-border-subtle bg-card p-4 shadow-[var(--shadow-sm)] transition-colors duration-150 hover:border-border"
                >
                  <div className="flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      {isRenaming ? (
                        <form
                          onSubmit={(event) => void handleRenameSubmit(item.meta.id, event)}
                          className="flex min-w-0 flex-1 items-center gap-1.5"
                        >
                          <input
                            ref={renameInputRef}
                            type="text"
                            aria-label="Rename project"
                            value={renameDraft}
                            onChange={(event) => setRenameDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (event.key === 'Escape') {
                                event.preventDefault();
                                setRenamingId(null);
                                const trigger = renameTriggerRef.current;
                                queueMicrotask(() => {
                                  if (trigger?.isConnected) trigger.focus();
                                });
                              }
                            }}
                            className={`h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground ${focusRingClass}`}
                          />
                          <button
                            type="submit"
                            aria-label="Save project name"
                            disabled={!renameDraft.trim()}
                            className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md bg-accent text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50 ${focusRingClass}`}
                          >
                            <Check size={14} weight="bold" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            aria-label="Cancel rename"
                            onClick={() => {
                              setRenamingId(null);
                              const trigger = renameTriggerRef.current;
                              queueMicrotask(() => {
                                if (trigger?.isConnected) trigger.focus();
                              });
                            }}
                            className={iconButtonClass}
                          >
                            <X size={14} aria-hidden="true" />
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenProject(item.meta.id)}
                          className={`min-w-0 flex-1 cursor-pointer rounded-sm text-left ${focusRingClass}`}
                        >
                          <h2 className="truncate font-mono text-sm font-semibold text-foreground hover:text-accent-foreground">
                            {item.meta.name}
                          </h2>
                        </button>
                      )}

                      <span
                        className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                      >
                        {isGitHubBound ? (
                          <GitBranch size={13} className="shrink-0" aria-hidden="true" />
                        ) : (
                          <SyncBadgeIcon state={item.syncState} />
                        )}
                        <span>{badge.label}</span>
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                      <span className="rounded-sm border border-border-subtle bg-primary px-1.5 py-0.5 text-foreground">
                        {item.meta.engine === 'xelatex' ? 'XeLaTeX' : 'pdfLaTeX'}
                      </span>
                      {githubTargetLabel && (
                        <span
                          title={githubTargetLabel}
                          className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-sm border border-border-subtle bg-primary px-1.5 py-0.5 text-foreground"
                        >
                          <GitBranch
                            size={12}
                            className="shrink-0 text-accent-foreground"
                            aria-hidden="true"
                          />
                          <span className="truncate">{githubTargetLabel}</span>
                        </span>
                      )}
                      <span className="truncate">{item.meta.mainFile}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {item.fileCount} file{item.fileCount === 1 ? '' : 's'}
                      </span>
                    </div>

                    {item.syncError && (
                      <div
                        role="alert"
                        className="rounded-md border border-destructive/35 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive-foreground"
                      >
                        {item.syncError}
                      </div>
                    )}

                    {item.conflictFiles.length > 0 && (
                      <div className="rounded-md border border-warning-foreground/30 bg-primary p-2.5 text-xs">
                        <p className="font-medium text-warning-foreground">
                          Conflict copies detected
                        </p>
                        <ul className="mt-1.5 space-y-1">
                          {item.conflictFiles.map((conflictPath) => (
                            <li
                              key={conflictPath}
                              className="flex items-center justify-between gap-2 font-mono text-[11px] text-foreground"
                            >
                              <span className="truncate" title={conflictPath}>
                                {conflictPath}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void handleDismissConflictFile(item.meta.id, conflictPath)
                                }
                                aria-label={`Remove conflict copy ${conflictPath}`}
                                className={`shrink-0 cursor-pointer rounded-sm px-1.5 py-0.5 font-sans text-[11px] font-medium text-destructive-foreground hover:bg-destructive/10 ${focusRingClass}`}
                              >
                                Remove
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                      <span>Updated {formatTimestamp(item.meta.updatedAt)}</span>
                      {item.lastSyncedAt && (
                        <span>Synced {formatTimestamp(item.lastSyncedAt)}</span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-border-subtle pt-3">
                    <button
                      type="button"
                      onClick={() => onOpenProject(item.meta.id)}
                      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
                    >
                      <span>Open</span>
                      <ArrowRight size={13} weight="bold" aria-hidden="true" />
                    </button>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Rename ${item.meta.name}`}
                        title="Rename project"
                        onClick={(event) => {
                          renameTriggerRef.current = event.currentTarget;
                          setRenamingId(item.meta.id);
                          setRenameDraft(item.meta.name);
                        }}
                        className={iconButtonClass}
                      >
                        <PencilSimple size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Duplicate ${item.meta.name}`}
                        title="Duplicate project"
                        onClick={() => void handleDuplicateProject(item.meta.id)}
                        className={iconButtonClass}
                      >
                        <Copy size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Export ${item.meta.name} as ZIP`}
                        title="Export .zip"
                        onClick={() => void handleExportProject(item.meta.id)}
                        className={iconButtonClass}
                      >
                        <Export size={14} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${item.meta.name}`}
                        title={
                          canDeleteProjects ? 'Delete project' : 'At least one project is required'
                        }
                        disabled={!canDeleteProjects}
                        onClick={() => setDeleteTarget(item)}
                        className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-primary text-destructive-foreground transition-colors duration-150 hover:border-destructive/40 hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-40 ${focusRingClass}`}
                      >
                        <Trash size={14} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </main>

      {createDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close dialog"
            tabIndex={-1}
            onClick={() => {
              if (!creating) setCreateDialogOpen(false);
            }}
            className="fixed inset-0 bg-background/70"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={createTitleId}
            className="relative z-10 w-full max-w-sm rounded-lg border border-border-subtle bg-card p-5 text-foreground shadow-[var(--shadow-lg)]"
          >
            <h2 id={createTitleId} className="text-sm font-semibold text-foreground">
              New LaTeX project
            </h2>
            <form
              onSubmit={(event) => void handleCreateSubmit(event)}
              className="mt-4 flex flex-col gap-3"
            >
              <div className="flex flex-col gap-1">
                <label htmlFor={createNameId} className="text-xs font-medium text-foreground">
                  Project name
                </label>
                <input
                  ref={newNameInputRef}
                  id={createNameId}
                  type="text"
                  placeholder={`Untitled Project ${projects.length + 1}`}
                  value={newProjectName}
                  onChange={(event) => setNewProjectName(event.target.value)}
                  className={`h-8 w-full rounded-md border border-border-subtle bg-background px-2.5 text-xs text-foreground ${focusRingClass}`}
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor={createEngineId} className="text-xs font-medium text-foreground">
                  TeX engine
                </label>
                <select
                  id={createEngineId}
                  value={newProjectEngine}
                  onChange={(event) => setNewProjectEngine(event.target.value as TexEngine)}
                  className={`h-8 w-full cursor-pointer rounded-md border border-border-subtle bg-background px-2.5 font-mono text-xs text-foreground ${focusRingClass}`}
                >
                  <option value="pdflatex">pdfLaTeX</option>
                  <option value="xelatex">XeLaTeX</option>
                </select>
              </div>

              <div className="mt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setCreateDialogOpen(false)}
                  className={secondaryButtonClass}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:opacity-50 ${focusRingClass}`}
                >
                  <Plus size={14} weight="bold" aria-hidden="true" />
                  <span>Create &amp; Open</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close dialog"
            tabIndex={-1}
            onClick={() => setDeleteTarget(null)}
            className="fixed inset-0 bg-background/70"
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={deleteTitleId}
            aria-describedby={deleteDescId}
            className="relative z-10 w-full max-w-sm rounded-lg border border-border-subtle bg-card p-4 text-foreground shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-start gap-2.5">
              <WarningCircle
                size={20}
                weight="fill"
                className="mt-0.5 shrink-0 text-destructive-foreground"
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h2 id={deleteTitleId} className="text-sm font-semibold text-foreground">
                  Delete project?
                </h2>
                <p
                  id={deleteDescId}
                  className="mt-1.5 text-xs leading-relaxed text-muted-foreground"
                >
                  All files in{' '}
                  <span className="font-mono text-foreground">{deleteTarget.meta.name}</span> will
                  be removed from this browser
                  {deleteTarget.syncProvider === 'github'
                    ? '. The remote GitHub repository will not be affected.'
                    : account
                      ? ' and tombstoned on WebDAV during the next sync.'
                      : '.'}
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                ref={cancelDeleteBtnRef}
                type="button"
                onClick={() => setDeleteTarget(null)}
                className={secondaryButtonClass}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-destructive px-3 text-xs font-semibold text-on-destructive transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
              >
                <Trash size={14} aria-hidden="true" />
                <span>Delete project</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {githubConnectionDialogOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close dialog"
            tabIndex={-1}
            onClick={() => setGithubConnectionDialogOpen(false)}
            className="fixed inset-0 bg-background/70"
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={githubConnectionTitleId}
            className="relative z-10 max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg border border-border-subtle bg-card p-5 text-foreground shadow-[var(--shadow-lg)]"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <GitBranch
                  size={20}
                  className="shrink-0 text-accent-foreground"
                  aria-hidden="true"
                />
                <h2 id={githubConnectionTitleId} className="text-sm font-semibold text-foreground">
                  GitHub Connection
                </h2>
              </div>
              <button
                ref={githubCloseBtnRef}
                type="button"
                aria-label="Close dialog"
                onClick={() => setGithubConnectionDialogOpen(false)}
                className={iconButtonClass}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
            <GitHubConnectionForm
              config={githubConfig}
              onSave={handleSaveGitHubConnection}
              onTestToken={handleTestGitHubToken}
              onDisconnect={handleDisconnectGitHubConnection}
            />
          </div>
        </div>
      )}

      <ImportGitHubDialog
        open={importGitHubDialogOpen}
        connection={githubConfig}
        onClose={() => setImportGitHubDialogOpen(false)}
        onSaveConnection={handleSaveGitHubConnection}
        onDisconnectConnection={handleDisconnectGitHubConnection}
        onTestToken={handleTestGitHubToken}
        onListRepos={handleListGitHubRepos}
        onListBranches={handleListGitHubBranches}
        onImport={handleImportGitHub}
        onOpenExistingProject={handleOpenExistingProject}
      />

      <SyncDialog
        open={syncDialogOpen}
        config={syncConfig}
        snapshot={syncSnapshot}
        onClose={() => setSyncDialogOpen(false)}
        onSave={handleSaveSyncConfig}
        onTestConnection={handleTestConnection}
        onSyncNow={handleSyncNow}
        onDisconnect={handleDisconnect}
      />
    </div>
  );
}

export function ProjectsPage(props: ProjectsPageProps) {
  return (
    <ToastProvider>
      <ProjectsDashboard {...props} />
    </ToastProvider>
  );
}

export default ProjectsPage;
