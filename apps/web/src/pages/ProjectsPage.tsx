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
  DotsThree,
  Export,
  FileZip,
  FolderOpen,
  GearSix,
  GitBranch,
  House,
  ListBullets,
  MagnifyingGlass,
  Moon,
  PencilSimple,
  Plus,
  SpinnerGap,
  SquaresFour,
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
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/components/ui/input-group';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@/components/ui/item';
import { Kbd } from '@/components/ui/kbd';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarSeparator,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { Spinner } from '@/components/ui/spinner';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { TooltipProvider } from '@/components/ui/tooltip';
import { BrandWordmark } from '../components/BrandWordmark';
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

type ViewMode = 'grid' | 'list';

const VIEW_MODE_STORAGE_KEY = 'texys-projects-view-mode';

const DISABLED_SYNC_SNAPSHOT: SyncSnapshot = {
  state: 'disabled',
  message: '',
  lastSyncedAt: null,
  conflictCount: 0,
};

const EN_PLURAL_RULES = new Intl.PluralRules('en');

function pluralize(count: number, singular: string, plural: string): string {
  return `${count} ${EN_PLURAL_RULES.select(count) === 'one' ? singular : plural}`;
}

const SORT_OPTIONS: ReadonlyArray<{ value: DashboardSort; label: string }> = [
  { value: 'updated-desc', label: 'Recently updated' },
  { value: 'name-asc', label: 'Name (A–Z)' },
  { value: 'synced-desc', label: 'Recently synced' },
];

const ENGINE_OPTIONS: ReadonlyArray<{ value: TexEngine; label: string }> = [
  { value: 'pdflatex', label: 'pdfLaTeX' },
  { value: 'xelatex', label: 'XeLaTeX' },
];

function loadInitialViewMode(): ViewMode {
  try {
    const stored = window.localStorage.getItem(VIEW_MODE_STORAGE_KEY);
    return stored === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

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
  variant: 'default' | 'secondary' | 'destructive' | 'outline';
  className?: string;
} {
  switch (state) {
    case 'synced':
      return {
        label: 'Synced',
        variant: 'outline',
        className: 'border-success/40 bg-success/10 text-success',
      };
    case 'unsynced':
      return {
        label: 'Unsynced',
        variant: 'outline',
        className: 'border-ring/40 bg-primary text-foreground',
      };
    case 'conflict':
      return {
        label: `Conflict (${conflictCount})`,
        variant: 'outline',
        className: 'border-warning-foreground/40 bg-primary text-warning-foreground',
      };
    case 'error':
      return {
        label: 'Sync error',
        variant: 'destructive',
      };
    case 'local-only':
      return {
        label: 'Local only',
        variant: 'secondary',
        className: 'text-muted-foreground',
      };
  }
}

function githubBadgePresentation(item: ProjectDashboardItem): {
  label: string;
  variant: 'default' | 'secondary' | 'destructive' | 'outline';
  className?: string;
} {
  if (item.syncState === 'error') {
    return {
      label: 'GitHub · Error',
      variant: 'destructive',
    };
  }
  if (item.syncState === 'conflict') {
    return {
      label: `GitHub · Conflict (${item.conflictFiles.length})`,
      variant: 'outline',
      className: 'border-warning-foreground/40 bg-primary text-warning-foreground',
    };
  }
  if (item.githubRemoteAhead) {
    return {
      label: item.githubReadOnly ? 'GitHub · Remote ahead (read-only)' : 'GitHub · Remote ahead',
      variant: 'outline',
      className: 'border-warning-foreground/40 bg-primary text-warning-foreground',
    };
  }
  if (item.syncState === 'unsynced') {
    return {
      label: item.githubReadOnly ? 'GitHub · Unsynced (read-only)' : 'GitHub · Unsynced',
      variant: 'outline',
      className: 'border-ring/40 bg-primary text-foreground',
    };
  }
  if (item.githubReadOnly) {
    return {
      label: 'GitHub · Read-only',
      variant: 'secondary',
      className: 'text-muted-foreground',
    };
  }
  return {
    label: 'GitHub · Up to date',
    variant: 'outline',
    className: 'border-success/40 bg-success/10 text-success',
  };
}

function formatGitHubTargetLabel(binding: GitHubRepositoryBinding): string {
  const base = `${binding.owner}/${binding.repo}@${binding.branch}`;
  return binding.basePath ? `${base}:${binding.basePath}` : base;
}

function SyncBadgeIcon({ state }: { state: ProjectSyncBadgeState }) {
  switch (state) {
    case 'synced':
      return <CloudCheck weight="fill" aria-hidden="true" />;
    case 'unsynced':
      return <CloudArrowUp aria-hidden="true" />;
    case 'conflict':
      return <WarningCircle weight="fill" aria-hidden="true" />;
    case 'error':
      return <XCircle weight="fill" aria-hidden="true" />;
    case 'local-only':
      return <Desktop aria-hidden="true" />;
  }
}

function filterLabel(filter: DashboardFilter): string {
  switch (filter) {
    case 'all':
      return 'All projects';
    case 'local-only':
      return 'Local only';
    case 'synced':
      return 'Synced';
    case 'unsynced':
      return 'Unsynced';
    case 'conflict':
      return 'Conflicts';
    case 'error':
      return 'Errors';
    case 'github':
      return 'GitHub bound';
    case 'pdflatex':
      return 'pdfLaTeX';
    case 'xelatex':
      return 'XeLaTeX';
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
  const [viewMode, setViewMode] = useState<ViewMode>(() => loadInitialViewMode());

  const [createDialogOpen, setCreateDialogOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectEngine, setNewProjectEngine] = useState<TexEngine>('pdflatex');
  const [creating, setCreating] = useState(false);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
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

  const actionsButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const renameTriggerRef = useRef<HTMLButtonElement | null>(null);
  const deleteTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const newNameInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);
  const githubCloseBtnRef = useRef<HTMLButtonElement>(null);

  const createNameId = useId();
  const createEngineId = useId();
  const renameErrorId = useId();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_MODE_STORAGE_KEY, viewMode);
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [viewMode]);

  useEffect(() => {
    function handleSlashShortcut(event: KeyboardEvent) {
      if (
        event.key !== '/' ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        createDialogOpen ||
        deleteTarget ||
        githubConnectionDialogOpen ||
        importGitHubDialogOpen ||
        syncDialogOpen
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
    }
    window.addEventListener('keydown', handleSlashShortcut);
    return () => window.removeEventListener('keydown', handleSlashShortcut);
  }, [
    createDialogOpen,
    deleteTarget,
    githubConnectionDialogOpen,
    importGitHubDialogOpen,
    syncDialogOpen,
  ]);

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
    void refreshWorkspace(false);
  }, [refreshWorkspace]);

  const openCreateDialog = useCallback(() => {
    setNewProjectName('');
    setNewProjectEngine('pdflatex');
    setCreateDialogOpen(true);
  }, []);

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
            showToast({
              message: `${pluralize(summary.errors.length, 'sync error', 'sync errors')}. Open WebDAV sync settings to check your connection.`,
              variant: 'error',
            });
          } else {
            const conflictText =
              summary.conflictCount > 0
                ? `, ${pluralize(summary.conflictCount, 'conflict', 'conflicts')}`
                : '';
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
    if (renamingId) {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [renamingId]);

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

  const remoteAheadCount = useMemo(
    () => dashboardItems.filter((item) => item.githubRemoteAhead).length,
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
    if (!store) return;
    const trimmed = renameDraft.trim();
    if (!trimmed) {
      setRenameError('Enter a project name.');
      renameInputRef.current?.focus();
      return;
    }

    try {
      const loaded = await store.getProject(projectId);
      if (!loaded) return;
      await store.saveProject({
        meta: { ...loaded.meta, name: trimmed, updatedAt: Date.now() },
        files: loaded.files,
      });
      setRenamingId(null);
      setRenameError(null);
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

  const syncFilterButtons = useMemo<
    ReadonlyArray<{ id: DashboardFilter; label: string; count: number }>
  >(
    () => [
      { id: 'all', label: 'All', count: summaryCounts.total },
      ...(!account
        ? [{ id: 'local-only' as const, label: 'Local only', count: summaryCounts.localOnly }]
        : []),
      ...(account || hasGitHubProjects
        ? [
            { id: 'synced' as const, label: 'Synced', count: summaryCounts.synced },
            { id: 'unsynced' as const, label: 'Unsynced', count: summaryCounts.unsynced },
          ]
        : []),
      { id: 'conflict', label: 'Conflicts', count: summaryCounts.conflicts },
      ...(summaryCounts.errors > 0
        ? [{ id: 'error' as const, label: 'Errors', count: summaryCounts.errors }]
        : []),
      { id: 'github', label: 'GitHub bound', count: summaryCounts.githubBound },
    ],
    [account, hasGitHubProjects, summaryCounts],
  );

  const engineFilterButtons = useMemo<
    ReadonlyArray<{ id: DashboardFilter; label: string; count: number }>
  >(
    () => [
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
    [dashboardItems],
  );

  const allVisibleFilters = useMemo(
    () => [...syncFilterButtons, ...engineFilterButtons],
    [engineFilterButtons, syncFilterButtons],
  );

  useEffect(() => {
    if (!allVisibleFilters.some((btn) => btn.id === activeFilter)) {
      setActiveFilter('all');
    }
  }, [activeFilter, allVisibleFilters]);

  const attentionCount = summaryCounts.conflicts + summaryCounts.errors + remoteAheadCount;

  function renderProjectActionsMenu(item: ProjectDashboardItem) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger
          ref={(el) => {
            actionsButtonRefs.current.set(item.meta.id, el);
          }}
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={`Actions for ${item.meta.name}`}
            />
          }
        >
          <DotsThree weight="bold" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuGroup>
            <DropdownMenuItem onClick={() => onOpenProject(item.meta.id)}>
              <ArrowRight aria-hidden="true" />
              Open
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                renameTriggerRef.current = actionsButtonRefs.current.get(item.meta.id) ?? null;
                setRenamingId(item.meta.id);
                setRenameDraft(item.meta.name);
                setRenameError(null);
              }}
            >
              <PencilSimple aria-hidden="true" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void handleDuplicateProject(item.meta.id)}>
              <Copy aria-hidden="true" />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void handleExportProject(item.meta.id)}>
              <Export aria-hidden="true" />
              Export .zip
            </DropdownMenuItem>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuItem
              variant="destructive"
              disabled={!canDeleteProjects}
              onClick={() => {
                deleteTriggerRef.current = actionsButtonRefs.current.get(item.meta.id) ?? null;
                setDeleteTarget(item);
              }}
            >
              <Trash aria-hidden="true" />
              Delete
            </DropdownMenuItem>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  function renderRenameForm(item: ProjectDashboardItem) {
    return (
      <form
        onSubmit={(event) => void handleRenameSubmit(item.meta.id, event)}
        className="flex min-w-0 flex-1 flex-col gap-1"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <Input
            ref={renameInputRef}
            type="text"
            aria-label="Rename project"
            aria-invalid={renameError ? true : undefined}
            aria-describedby={renameError ? renameErrorId : undefined}
            value={renameDraft}
            onChange={(event) => {
              setRenameDraft(event.target.value);
              if (renameError) setRenameError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                setRenamingId(null);
                setRenameError(null);
                const trigger = renameTriggerRef.current;
                queueMicrotask(() => {
                  if (trigger?.isConnected) trigger.focus();
                });
              }
            }}
            className="h-8 min-w-0 flex-1 text-base font-medium sm:text-xs"
          />
          <Button type="submit" variant="default" size="icon-sm" aria-label="Save project name">
            <Check weight="bold" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            aria-label="Cancel rename"
            onClick={() => {
              setRenamingId(null);
              setRenameError(null);
              const trigger = renameTriggerRef.current;
              queueMicrotask(() => {
                if (trigger?.isConnected) trigger.focus();
              });
            }}
            className="bg-card dark:bg-card"
          >
            <X aria-hidden="true" />
          </Button>
        </div>
        {renameError && (
          <p id={renameErrorId} role="alert" className="text-xs text-destructive-foreground">
            {renameError}
          </p>
        )}
      </form>
    );
  }

  function renderConflictList(item: ProjectDashboardItem) {
    if (item.conflictFiles.length === 0) return null;
    return (
      <div className="rounded-xl border border-warning-foreground/30 bg-primary p-2.5 text-xs">
        <p className="font-medium text-warning-foreground">Conflict copies detected</p>
        <ul className="mt-1.5 flex flex-col gap-1">
          {item.conflictFiles.map((conflictPath) => (
            <li
              key={conflictPath}
              className="flex items-center justify-between gap-2 font-mono text-[11px] text-foreground"
            >
              <span className="truncate" title={conflictPath}>
                {conflictPath}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => void handleDismissConflictFile(item.meta.id, conflictPath)}
                aria-label={`Remove conflict copy ${conflictPath}`}
                className="shrink-0 font-sans text-destructive-foreground hover:bg-destructive/10 hover:text-destructive-foreground"
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <TooltipProvider>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <SidebarProvider>
        <Sidebar collapsible="offcanvas" className="border-r border-sidebar-border">
          <SidebarHeader className="gap-3 p-3">
            <div className="flex items-center justify-between px-1">
              <button
                type="button"
                onClick={onNavigateHome}
                className="cursor-pointer rounded-md px-1 py-0.5 text-left transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="TeXys Home"
              >
                <BrandWordmark variant="navbar" />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <Button
                type="button"
                variant="default"
                size="sm"
                onClick={openCreateDialog}
                className="w-full justify-start"
              >
                <Plus weight="bold" aria-hidden="true" data-icon="inline-start" />
                New project
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => zipInputRef.current?.click()}
                className="w-full justify-start bg-card dark:bg-card"
              >
                <FileZip aria-hidden="true" data-icon="inline-start" />
                Import .zip
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setImportGitHubDialogOpen(true)}
                className="w-full justify-start bg-card dark:bg-card"
              >
                <GitBranch aria-hidden="true" data-icon="inline-start" />
                Import from GitHub
              </Button>
            </div>

            <input
              ref={zipInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              tabIndex={-1}
              aria-label="Import project ZIP file"
              onChange={(event) => void handleImportZipChange(event)}
            />
          </SidebarHeader>

          <SidebarSeparator />

          <SidebarContent>
            <fieldset aria-label="Project filters" className="contents">
              <SidebarGroup>
                <SidebarGroupLabel>Sync</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {syncFilterButtons.map((btn) => {
                      const selected = activeFilter === btn.id;
                      return (
                        <SidebarMenuItem key={btn.id}>
                          <SidebarMenuButton
                            type="button"
                            size="sm"
                            isActive={selected}
                            aria-pressed={selected}
                            tooltip={btn.label}
                            onClick={() => setActiveFilter(btn.id)}
                          >
                            {btn.id === 'github' ? (
                              <GitBranch aria-hidden="true" />
                            ) : btn.id === 'conflict' ? (
                              <WarningCircle aria-hidden="true" />
                            ) : btn.id === 'error' ? (
                              <XCircle aria-hidden="true" />
                            ) : btn.id === 'synced' ? (
                              <CloudCheck aria-hidden="true" />
                            ) : btn.id === 'unsynced' ? (
                              <CloudArrowUp aria-hidden="true" />
                            ) : btn.id === 'local-only' ? (
                              <Desktop aria-hidden="true" />
                            ) : (
                              <FolderOpen aria-hidden="true" />
                            )}
                            <span>{btn.label}</span>
                            <Badge
                              variant={selected ? 'default' : 'secondary'}
                              className="ml-auto font-mono text-[11px] tabular-nums"
                            >
                              {btn.count}
                            </Badge>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>

              <SidebarGroup>
                <SidebarGroupLabel>Engine</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu>
                    {engineFilterButtons.map((btn) => {
                      const selected = activeFilter === btn.id;
                      return (
                        <SidebarMenuItem key={btn.id}>
                          <SidebarMenuButton
                            type="button"
                            size="sm"
                            isActive={selected}
                            aria-pressed={selected}
                            tooltip={btn.label}
                            onClick={() => setActiveFilter(btn.id)}
                          >
                            <span className="font-mono text-[11px]" aria-hidden="true">
                              TeX
                            </span>
                            <span>{btn.label}</span>
                            <Badge
                              variant={selected ? 'default' : 'secondary'}
                              className="ml-auto font-mono text-[11px] tabular-nums"
                            >
                              {btn.count}
                            </Badge>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>
            </fieldset>

            <SidebarSeparator />

            <SidebarGroup>
              <SidebarGroupLabel>Navigate</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  <SidebarMenuItem>
                    <SidebarMenuButton size="sm" tooltip="Docs" render={<Link to="/docs" />}>
                      <BookOpen aria-hidden="true" />
                      <span>Docs</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                  <SidebarMenuItem>
                    <SidebarMenuButton
                      type="button"
                      size="sm"
                      tooltip="Back to Home"
                      onClick={onNavigateHome}
                    >
                      <House aria-hidden="true" />
                      <span>Back to Home</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>

          <SidebarSeparator />

          <SidebarFooter className="gap-2 p-3">
            <div className="flex flex-col gap-1.5 rounded-xl border border-border-subtle bg-primary/60 p-2.5">
              <div className="flex items-center gap-2">
                {account ? (
                  <UserCircle
                    weight="fill"
                    className="size-4 shrink-0 text-accent-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <CloudSlash
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-foreground">
                    {account ? account.username : 'Local workspace'}
                  </p>
                  <p className="truncate font-mono text-[11px] text-muted-foreground">
                    {account ? account.host : 'Offline-first IndexedDB'}
                  </p>
                </div>
                {isSyncing && <Spinner className="size-3.5 shrink-0 text-accent-foreground" />}
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => setSyncDialogOpen(true)}
                  className="flex-1 bg-card dark:bg-card"
                >
                  <GearSix aria-hidden="true" data-icon="inline-start" />
                  {account ? 'Sync settings' : 'Connect sync'}
                </Button>
                {account && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-xs"
                    onClick={() => void handleSyncNow()}
                    disabled={isSyncing}
                    aria-label="Sync all projects"
                    className="bg-card dark:bg-card"
                  >
                    <ArrowClockwise
                      className={isSyncing ? 'animate-spin text-accent-foreground' : undefined}
                      aria-hidden="true"
                    />
                  </Button>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setGithubConnectionDialogOpen(true)}
                aria-label={
                  githubConfig ? `GitHub connection (@${githubConfig.username})` : undefined
                }
                className="w-full justify-start bg-card dark:bg-card"
              >
                <GitBranch
                  className={githubConfig ? 'text-accent-foreground' : 'text-muted-foreground'}
                  aria-hidden="true"
                  data-icon="inline-start"
                />
                <span className="truncate font-mono text-xs">
                  {githubConfig ? `@${githubConfig.username}` : 'GitHub'}
                </span>
              </Button>
            </div>
          </SidebarFooter>
        </Sidebar>

        <SidebarInset id="main-content" tabIndex={-1} className="min-w-0 outline-none">
          <header className="sticky top-0 z-20 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-background/90 px-4 py-2 backdrop-blur-md sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <SidebarTrigger />
              <Separator orientation="vertical" className="mr-1 h-4" />
              <Breadcrumb>
                <BreadcrumbList>
                  <BreadcrumbItem>
                    <BreadcrumbLink
                      render={<button type="button" onClick={onNavigateHome} />}
                      className="inline-flex min-h-6 cursor-pointer items-center rounded-sm px-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      Home
                    </BreadcrumbLink>
                  </BreadcrumbItem>
                  <BreadcrumbSeparator />
                  <BreadcrumbItem>
                    <BreadcrumbPage className="text-xs font-medium">
                      {activeFilter === 'all' ? 'Projects' : filterLabel(activeFilter)}
                    </BreadcrumbPage>
                  </BreadcrumbItem>
                </BreadcrumbList>
              </Breadcrumb>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <InputGroup className="h-8 w-44 sm:w-60">
                <InputGroupAddon>
                  <MagnifyingGlass aria-hidden="true" />
                </InputGroupAddon>
                <InputGroupInput
                  ref={searchInputRef}
                  type="search"
                  aria-label="Search projects"
                  placeholder="Search projects…"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="text-base sm:text-xs"
                />
                <InputGroupAddon align="inline-end">
                  {searchQuery ? (
                    <InputGroupButton
                      size="icon-xs"
                      aria-label="Clear search"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                    >
                      <X aria-hidden="true" />
                    </InputGroupButton>
                  ) : (
                    <Kbd className="hidden sm:inline-flex">/</Kbd>
                  )}
                </InputGroupAddon>
              </InputGroup>

              <Select
                items={SORT_OPTIONS}
                value={sortBy}
                onValueChange={(value) => {
                  if (value === 'updated-desc' || value === 'name-asc' || value === 'synced-desc') {
                    setSortBy(value);
                  }
                }}
              >
                <SelectTrigger aria-label="Sort projects" size="sm" className="min-w-36 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end" alignItemWithTrigger={false}>
                  <SelectGroup>
                    {SORT_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value} className="text-xs">
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>

              <ToggleGroup
                value={[viewMode]}
                spacing={0}
                variant="outline"
                size="sm"
                aria-label="Project layout view"
                onValueChange={(values) => {
                  const next = values[0];
                  if (next === 'grid' || next === 'list') {
                    setViewMode(next);
                  }
                }}
              >
                <ToggleGroupItem
                  value="grid"
                  aria-label="Grid view"
                  className="aria-pressed:bg-secondary aria-pressed:text-foreground"
                >
                  <SquaresFour aria-hidden="true" />
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="list"
                  aria-label="List view"
                  className="aria-pressed:bg-secondary aria-pressed:text-foreground"
                >
                  <ListBullets aria-hidden="true" />
                </ToggleGroupItem>
              </ToggleGroup>

              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                onClick={onToggleTheme}
                className="bg-card dark:bg-card"
              >
                {theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
              </Button>

              {!loading &&
                (projects.length === 0 ? (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={openCreateDialog}
                    className="hidden sm:inline-flex"
                  >
                    <Plus weight="bold" aria-hidden="true" data-icon="inline-start" />
                    New project
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    onClick={() => {
                      const latest = projects[0];
                      if (latest) onOpenProject(latest.meta.id);
                    }}
                    className="hidden sm:inline-flex"
                  >
                    Open Editor
                  </Button>
                ))}
            </div>
          </header>

          <div className="mx-auto flex w-full max-w-[1360px] flex-1 flex-col gap-5 px-4 py-6 sm:px-6 lg:px-8">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h1 className="font-display text-3xl font-semibold tracking-tight text-foreground">
                  Projects
                </h1>
                <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                  {pluralize(summaryCounts.total, 'project', 'projects')}
                  {account
                    ? ` · ${summaryCounts.synced} synced · ${summaryCounts.unsynced} pending`
                    : ''}
                  {summaryCounts.githubBound > 0
                    ? ` · ${summaryCounts.githubBound} GitHub bound`
                    : ''}
                  {summaryCounts.conflicts > 0
                    ? ` · ${pluralize(summaryCounts.conflicts, 'conflict', 'conflicts')}`
                    : ''}
                  {summaryCounts.errors > 0
                    ? ` · ${pluralize(summaryCounts.errors, 'error', 'errors')}`
                    : ''}
                  {latestSyncedAt ? ` · Last synced ${formatTimestamp(latestSyncedAt)}` : ''}
                </p>
              </div>
              {account && (
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="font-mono text-[11px]">
                    {account.autoSync ? 'Auto-sync on' : 'Manual sync'}
                  </Badge>
                  {isSyncing && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Spinner className="size-3.5 text-accent-foreground" />
                      Syncing…
                    </span>
                  )}
                </div>
              )}
            </div>

            {attentionCount > 0 && (
              <Alert
                variant={summaryCounts.errors > 0 ? 'destructive' : 'default'}
                role="status"
                className={
                  summaryCounts.errors > 0
                    ? undefined
                    : 'border-warning-foreground/40 bg-card text-warning-foreground'
                }
              >
                <WarningCircle weight="fill" aria-hidden="true" />
                <AlertTitle>Attention needed</AlertTitle>
                <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="tabular-nums">
                    {[
                      summaryCounts.errors > 0
                        ? pluralize(summaryCounts.errors, 'sync error', 'sync errors')
                        : null,
                      summaryCounts.conflicts > 0
                        ? `${pluralize(summaryCounts.conflicts, 'project', 'projects')} with conflict copies`
                        : null,
                      remoteAheadCount > 0
                        ? `${pluralize(remoteAheadCount, 'GitHub repo', 'GitHub repos')} behind remote`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {summaryCounts.conflicts > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setActiveFilter('conflict')}
                        className="bg-card text-foreground dark:bg-card"
                      >
                        View conflicts
                      </Button>
                    )}
                    {summaryCounts.errors > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setActiveFilter('error')}
                        className="bg-card text-foreground dark:bg-card"
                      >
                        View errors
                      </Button>
                    )}
                  </div>
                </AlertDescription>
              </Alert>
            )}

            {loading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-xs text-muted-foreground">
                <Spinner className="text-accent-foreground" />
                <span>Loading projects…</span>
              </div>
            ) : loadError ? (
              <Alert variant="destructive" className="mx-auto max-w-lg">
                <XCircle weight="fill" aria-hidden="true" />
                <AlertTitle>Failed to load projects</AlertTitle>
                <AlertDescription className="flex flex-col items-start gap-3 text-xs">
                  <span>{loadError}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void refreshWorkspace(false)}
                    className="bg-card text-foreground dark:bg-card"
                  >
                    Retry
                  </Button>
                </AlertDescription>
              </Alert>
            ) : projects.length === 0 ? (
              <Empty className="border border-border-subtle bg-card">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <FolderOpen aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>
                    <h2>No projects yet</h2>
                  </EmptyTitle>
                  <EmptyDescription>
                    Create a new LaTeX project, import a .zip archive, or connect GitHub / WebDAV to
                    get started.
                  </EmptyDescription>
                </EmptyHeader>
                <EmptyContent className="max-w-lg flex-row flex-wrap justify-center gap-2">
                  <Button type="button" variant="default" size="sm" onClick={openCreateDialog}>
                    <Plus weight="bold" aria-hidden="true" data-icon="inline-start" />
                    New project
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => zipInputRef.current?.click()}
                    className="bg-card dark:bg-card"
                  >
                    <FileZip aria-hidden="true" data-icon="inline-start" />
                    Import .zip
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setImportGitHubDialogOpen(true)}
                    className="bg-card dark:bg-card"
                  >
                    <GitBranch aria-hidden="true" data-icon="inline-start" />
                    Import from GitHub
                  </Button>
                  {account && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void handleSyncNow()}
                      disabled={isSyncing}
                      className="bg-card dark:bg-card"
                    >
                      <ArrowClockwise aria-hidden="true" data-icon="inline-start" />
                      Sync now
                    </Button>
                  )}
                </EmptyContent>
              </Empty>
            ) : visibleItems.length === 0 ? (
              <Empty className="border border-border-subtle bg-card">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <MagnifyingGlass aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>
                    <h2>No matching projects</h2>
                  </EmptyTitle>
                  <EmptyDescription>
                    Adjust your search or filter, create a new project, or sync from WebDAV.
                  </EmptyDescription>
                </EmptyHeader>
                {(searchQuery || activeFilter !== 'all') && (
                  <EmptyContent>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSearchQuery('');
                        setActiveFilter('all');
                      }}
                      className="bg-card dark:bg-card"
                    >
                      Reset filters
                    </Button>
                  </EmptyContent>
                )}
              </Empty>
            ) : viewMode === 'grid' ? (
              <section
                aria-label="Project list"
                className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3"
              >
                {visibleItems.map((item) => {
                  const isGitHubBound =
                    item.syncProvider === 'github' && item.githubBinding !== null;
                  const badge = isGitHubBound
                    ? githubBadgePresentation(item)
                    : syncBadgePresentation(item.syncState, item.conflictFiles.length);
                  const githubTargetLabel = item.githubBinding
                    ? formatGitHubTargetLabel(item.githubBinding)
                    : null;
                  const isRenaming = renamingId === item.meta.id;

                  return (
                    <article key={item.meta.id} className="h-full">
                      <Card
                        size="sm"
                        className="h-full justify-between transition-shadow duration-150 hover:shadow-lg"
                      >
                        <CardHeader>
                          <div className="min-w-0">
                            {isRenaming ? (
                              renderRenameForm(item)
                            ) : (
                              <CardTitle>
                                <h2 className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => onOpenProject(item.meta.id)}
                                    className="w-full cursor-pointer truncate rounded-sm text-left font-display text-lg font-semibold text-foreground hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    {item.meta.name}
                                  </button>
                                </h2>
                              </CardTitle>
                            )}
                            <div className="mt-2 flex flex-wrap items-center gap-1.5">
                              <Badge variant={badge.variant} className={badge.className}>
                                {isGitHubBound ? (
                                  <GitBranch aria-hidden="true" />
                                ) : (
                                  <SyncBadgeIcon state={item.syncState} />
                                )}
                                {badge.label}
                              </Badge>
                              <Badge variant="secondary" className="font-mono text-[11px]">
                                {item.meta.engine === 'xelatex' ? 'XeLaTeX' : 'pdfLaTeX'}
                              </Badge>
                            </div>
                          </div>
                          <CardAction>{renderProjectActionsMenu(item)}</CardAction>
                        </CardHeader>

                        <CardContent className="flex flex-col gap-2.5">
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
                            {githubTargetLabel && (
                              <Badge
                                variant="outline"
                                title={githubTargetLabel}
                                className="max-w-full font-mono text-[11px]"
                              >
                                <GitBranch className="text-accent-foreground" aria-hidden="true" />
                                <span className="truncate">{githubTargetLabel}</span>
                              </Badge>
                            )}
                            <span className="truncate">{item.meta.mainFile}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {pluralize(item.fileCount, 'file', 'files')}
                            </span>
                          </div>

                          {item.syncError && (
                            <Alert variant="destructive" className="py-1.5">
                              <AlertDescription className="text-xs text-destructive-foreground">
                                {item.syncError}
                              </AlertDescription>
                            </Alert>
                          )}

                          {renderConflictList(item)}

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                            <span>Updated {formatTimestamp(item.meta.updatedAt)}</span>
                            {item.lastSyncedAt && (
                              <span>Synced {formatTimestamp(item.lastSyncedAt)}</span>
                            )}
                          </div>
                        </CardContent>

                        <CardFooter className="border-t border-border-subtle">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenProject(item.meta.id)}
                            className="bg-card dark:bg-card"
                          >
                            Open
                            <ArrowRight weight="bold" aria-hidden="true" data-icon="inline-end" />
                          </Button>
                        </CardFooter>
                      </Card>
                    </article>
                  );
                })}
              </section>
            ) : (
              <section aria-label="Project list" className="flex flex-col gap-2">
                {visibleItems.map((item) => {
                  const isGitHubBound =
                    item.syncProvider === 'github' && item.githubBinding !== null;
                  const badge = isGitHubBound
                    ? githubBadgePresentation(item)
                    : syncBadgePresentation(item.syncState, item.conflictFiles.length);
                  const githubTargetLabel = item.githubBinding
                    ? formatGitHubTargetLabel(item.githubBinding)
                    : null;
                  const isRenaming = renamingId === item.meta.id;

                  return (
                    <article key={item.meta.id}>
                      <Item
                        variant="outline"
                        size="sm"
                        className="border-border-subtle bg-card hover:border-border"
                      >
                        <ItemMedia
                          variant="icon"
                          className={
                            isGitHubBound ? 'text-accent-foreground' : 'text-muted-foreground'
                          }
                        >
                          {isGitHubBound ? (
                            <GitBranch aria-hidden="true" />
                          ) : (
                            <SyncBadgeIcon state={item.syncState} />
                          )}
                        </ItemMedia>

                        <ItemContent className="min-w-0">
                          {isRenaming ? (
                            renderRenameForm(item)
                          ) : (
                            <ItemTitle className="flex-wrap overflow-visible">
                              <h2 className="min-w-0 max-w-full">
                                <button
                                  type="button"
                                  onClick={() => onOpenProject(item.meta.id)}
                                  className="max-w-full cursor-pointer truncate rounded-sm text-left font-display text-base font-semibold text-foreground hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  {item.meta.name}
                                </button>
                              </h2>
                              <Badge variant={badge.variant} className={badge.className}>
                                {badge.label}
                              </Badge>
                              <Badge variant="secondary" className="font-mono text-[11px]">
                                {item.meta.engine === 'xelatex' ? 'XeLaTeX' : 'pdfLaTeX'}
                              </Badge>
                            </ItemTitle>
                          )}

                          <ItemDescription className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px]">
                            {githubTargetLabel && (
                              <span title={githubTargetLabel} className="truncate text-foreground">
                                {githubTargetLabel}
                              </span>
                            )}
                            <span>{item.meta.mainFile}</span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {pluralize(item.fileCount, 'file', 'files')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Updated {formatTimestamp(item.meta.updatedAt)}
                            </span>
                            {item.lastSyncedAt && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  Synced {formatTimestamp(item.lastSyncedAt)}
                                </span>
                              </>
                            )}
                          </ItemDescription>

                          {item.syncError && (
                            <Alert variant="destructive" className="mt-1.5 py-1.5">
                              <AlertDescription className="text-xs text-destructive-foreground">
                                {item.syncError}
                              </AlertDescription>
                            </Alert>
                          )}

                          {item.conflictFiles.length > 0 && (
                            <div className="mt-1.5">{renderConflictList(item)}</div>
                          )}
                        </ItemContent>

                        <ItemActions>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenProject(item.meta.id)}
                            className="bg-card dark:bg-card"
                          >
                            Open
                            <ArrowRight weight="bold" aria-hidden="true" data-icon="inline-end" />
                          </Button>
                          {renderProjectActionsMenu(item)}
                        </ItemActions>
                      </Item>
                    </article>
                  );
                })}
              </section>
            )}
          </div>
        </SidebarInset>

        <Dialog
          open={createDialogOpen}
          disablePointerDismissal={creating}
          onOpenChange={(nextOpen) => {
            if (!nextOpen && !creating) {
              setCreateDialogOpen(false);
            }
          }}
        >
          <DialogContent
            aria-modal="true"
            showCloseButton={false}
            initialFocus={newNameInputRef}
            className="gap-4 sm:max-w-sm"
          >
            <DialogHeader>
              <DialogTitle>New LaTeX project</DialogTitle>
              <DialogDescription className="sr-only">
                Create a blank local LaTeX project and choose its default TeX engine.
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(event) => void handleCreateSubmit(event)}
              className="flex flex-col gap-4"
            >
              <FieldGroup className="gap-3">
                <Field className="gap-1.5">
                  <FieldLabel htmlFor={createNameId} className="text-xs font-medium">
                    Project name
                  </FieldLabel>
                  <Input
                    ref={newNameInputRef}
                    id={createNameId}
                    type="text"
                    placeholder={`Untitled Project ${projects.length + 1}`}
                    value={newProjectName}
                    onChange={(event) => setNewProjectName(event.target.value)}
                    className="h-8 text-base sm:text-xs"
                  />
                </Field>

                <Field className="gap-1.5">
                  <FieldLabel htmlFor={createEngineId} className="text-xs font-medium">
                    TeX engine
                  </FieldLabel>
                  <Select
                    items={ENGINE_OPTIONS}
                    value={newProjectEngine}
                    onValueChange={(value) => {
                      if (value === 'pdflatex' || value === 'xelatex') {
                        setNewProjectEngine(value);
                      }
                    }}
                  >
                    <SelectTrigger
                      id={createEngineId}
                      size="sm"
                      className="w-full font-mono text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent alignItemWithTrigger={false}>
                      <SelectGroup>
                        {ENGINE_OPTIONS.map((option) => (
                          <SelectItem
                            key={option.value}
                            value={option.value}
                            className="font-mono text-xs"
                          >
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              </FieldGroup>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={creating}
                  onClick={() => setCreateDialogOpen(false)}
                  className="bg-card dark:bg-card"
                >
                  Cancel
                </Button>
                <Button type="submit" variant="default" size="sm" disabled={creating}>
                  {creating ? (
                    <SpinnerGap
                      className="animate-spin"
                      aria-hidden="true"
                      data-icon="inline-start"
                    />
                  ) : (
                    <Plus weight="bold" aria-hidden="true" data-icon="inline-start" />
                  )}
                  Create &amp; Open
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <AlertDialog
          open={deleteTarget !== null}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setDeleteTarget(null);
            }
          }}
        >
          <AlertDialogContent
            initialFocus={cancelDeleteBtnRef}
            finalFocus={deleteTriggerRef}
            size="sm"
          >
            <AlertDialogHeader>
              <AlertDialogMedia className="bg-destructive/10 text-destructive-foreground">
                <WarningCircle weight="fill" aria-hidden="true" />
              </AlertDialogMedia>
              <AlertDialogTitle>Delete project?</AlertDialogTitle>
              <AlertDialogDescription>
                {deleteTarget && (
                  <>
                    All files in{' '}
                    <span className="font-mono text-foreground">{deleteTarget.meta.name}</span> will
                    be removed from this browser
                    {deleteTarget.syncProvider === 'github'
                      ? '. The remote GitHub repository will not be affected.'
                      : account
                        ? ' and removed from your WebDAV folder during the next sync.'
                        : '.'}
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                ref={cancelDeleteBtnRef}
                size="sm"
                className="bg-card dark:bg-card"
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                size="sm"
                onClick={() => void handleConfirmDelete()}
                className="bg-destructive text-on-destructive hover:bg-destructive/90"
              >
                <Trash aria-hidden="true" data-icon="inline-start" />
                Delete project
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Dialog
          open={githubConnectionDialogOpen}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) {
              setGithubConnectionDialogOpen(false);
            }
          }}
        >
          <DialogContent
            aria-modal="true"
            showCloseButton={false}
            initialFocus={githubCloseBtnRef}
            className="max-h-[90dvh] gap-4 overflow-y-auto overscroll-contain sm:max-w-md"
          >
            <DialogHeader className="flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <GitBranch className="size-5 shrink-0 text-accent-foreground" aria-hidden="true" />
                <DialogTitle>GitHub Connection</DialogTitle>
              </div>
              <Button
                ref={githubCloseBtnRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close dialog"
                onClick={() => setGithubConnectionDialogOpen(false)}
              >
                <X aria-hidden="true" />
              </Button>
              <DialogDescription className="sr-only">
                Manage your GitHub Personal Access Token for private repositories and pushing
                changes.
              </DialogDescription>
            </DialogHeader>
            <GitHubConnectionForm
              config={githubConfig}
              onSave={handleSaveGitHubConnection}
              onTestToken={handleTestGitHubToken}
              onDisconnect={handleDisconnectGitHubConnection}
            />
          </DialogContent>
        </Dialog>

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
      </SidebarProvider>
    </TooltipProvider>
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
