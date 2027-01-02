import { ArrowClockwise, ArrowLeft, Desktop, SpinnerGap } from '@phosphor-icons/react';
import {
  type CacheStats,
  type CompileResult,
  parseSyncTex,
  type SyncTexDocument,
  syncTexForward,
  type TexEngine,
} from '@texys/compiler-core';
import { WasmCompilerAdapter } from '@texys/engine-wasm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrandWordmark } from '@/components/BrandWordmark';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/components/ui/empty';
import { pluralize } from '@/lib/pluralize';
import { AssetPreview } from '../components/AssetPreview';
import { DiagnosticsDrawer } from '../components/DiagnosticsDrawer';
import { EditorCommandPalette } from '../components/EditorCommandPalette';
import { type EditorJumpTarget, EditorPane } from '../components/EditorPane';
import { FileTree, type UploadedFileItem } from '../components/FileTree';
import { GitHubProjectDialog } from '../components/GitHubProjectDialog';
import type { GitHubTargetInput } from '../components/ImportGitHubDialog';
import { PdfPreviewPane, type SyncTexHighlightTarget } from '../components/PdfPreviewPane';
import { SplitWorkspace } from '../components/SplitWorkspace';
import { SyncDialog } from '../components/SyncDialog';
import { ToastProvider, useToast } from '../components/ToastProvider';
import { type ThemeMode, Toolbar } from '../components/Toolbar';
import { navigate } from '../router';
import { CompileScheduler, type CompileSchedulerSnapshot } from '../services/compile-scheduler';
import { createGitHubBindingStore } from '../services/github-binding-store';
import { createGitHubClient } from '../services/github-client';
import { clearGitHubConfig, loadGitHubConfig, saveGitHubConfig } from '../services/github-config';
import { computeLocalGitHubDiff, createGitHubSyncService } from '../services/github-sync';
import type { GitHubConnectionConfig, GitHubRepositoryBinding } from '../services/github-types';
import {
  createBlankProject,
  downloadBlob,
  exportProjectAsZip,
  importZipAsProject,
  readFileBytes,
  slugifyProjectName,
} from '../services/project-actions';
import { cacheRuntimeAssets } from '../services/service-worker';
import { clearSyncConfig, loadSyncConfig, saveSyncConfig } from '../services/sync-config';
import type { SyncSnapshot, SyncSummary, WebDavConfig } from '../services/sync-types';
import { createWebDavClient } from '../services/webdav-client';
import {
  createConfiguredWebDavSyncEngine,
  createDebouncedSyncScheduler,
  type DebouncedSyncScheduler,
  type WebDavSyncEngine,
} from '../services/webdav-sync';
import {
  createProjectStore,
  type ProjectData,
  type ProjectFileEntry,
  type ProjectMeta,
} from '../store/project-db';

export interface EditorPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  initialProjectId?: string;
  onNavigateHome: () => void;
  onOpenProjects?: () => void;
}

const BINARY_UPLOAD_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
  '.ico',
  '.pdf',
  '.eps',
  '.ttf',
  '.otf',
  '.ttc',
  '.woff',
  '.woff2',
  '.pfb',
  '.tfm',
  '.vf',
  '.zip',
  '.gz',
  '.svgz',
]);

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

const LAST_PROJECT_STORAGE_KEY = 'texys-last-project-id';
const SIDEBAR_COLLAPSED_STORAGE_KEY = 'texys-sidebar-collapsed';

function readSidebarCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(collapsed: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(collapsed));
  } catch {
    // Storage may be disabled in private/sandboxed browsing modes.
  }
}

function readLastProjectId(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(LAST_PROJECT_STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberLastProjectId(projectId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_PROJECT_STORAGE_KEY, projectId);
  } catch {
    // Storage may be disabled in private/sandboxed browsing modes.
  }
}

function normalizeProjectPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function getExtension(path: string): string {
  const slashIdx = path.lastIndexOf('/');
  const base = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? '' : base.slice(dotIdx).toLowerCase();
}

function isTexFile(path: string): boolean {
  return getExtension(path) === '.tex';
}

function pickInitialFile(project: ProjectData): string | null {
  if (project.files[project.meta.mainFile]) {
    return project.meta.mainFile;
  }
  const paths = Object.keys(project.files).sort((a, b) => a.localeCompare(b));
  return paths.find(isTexFile) ?? paths[0] ?? null;
}

function resolveMatchingPath(
  files: Record<string, ProjectFileEntry>,
  rawFile: string,
): string | null {
  if (files[rawFile]) return rawFile;
  const normalized = normalizeProjectPath(rawFile);
  if (files[normalized]) return normalized;

  const lowerNorm = normalized.toLowerCase();
  const keys = Object.keys(files);
  const exactInsensitive = keys.find(
    (key) => normalizeProjectPath(key).toLowerCase() === lowerNorm,
  );
  if (exactInsensitive) return exactInsensitive;

  const targetBase = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase();
  const suffixMatch = keys.find((key) => {
    const keyNorm = normalizeProjectPath(key).toLowerCase();
    return keyNorm.endsWith(`/${targetBase}`) || keyNorm === targetBase;
  });
  return suffixMatch ?? null;
}

function decodeUploadedFile(
  path: string,
  bytes: Uint8Array,
): { isBinary: true; content: Uint8Array } | { isBinary: false; content: string } {
  const ext = getExtension(path);
  if (BINARY_UPLOAD_EXTENSIONS.has(ext) || bytes.includes(0)) {
    return { isBinary: true, content: bytes };
  }
  try {
    return { isBinary: false, content: utf8FatalDecoder.decode(bytes) };
  } catch {
    return { isBinary: true, content: bytes };
  }
}

function readIsNarrowViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 1023px)').matches;
  }
  return window.innerWidth < 1024;
}

function sortProjectsByUpdated(list: ProjectMeta[]): ProjectMeta[] {
  return [...list].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.id.localeCompare(b.id);
  });
}

function computeProjectSyncStamp(
  projects: ProjectMeta[],
  activeProject: ProjectData | null,
): string {
  const byId = new Map<string, number>();
  for (const project of projects) {
    byId.set(project.id, project.updatedAt);
  }
  if (activeProject) {
    byId.set(activeProject.meta.id, activeProject.meta.updatedAt);
  }
  return Array.from(byId.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, updatedAt]) => `${id}:${updatedAt}`)
    .join('|');
}

function remapPath(path: string, oldPath: string, newPath: string): string {
  if (path === oldPath) return newPath;
  if (path.startsWith(`${oldPath}/`)) {
    return `${newPath}/${path.slice(oldPath.length + 1)}`;
  }
  return path;
}

const INITIAL_SCHEDULER_SNAPSHOT: CompileSchedulerSnapshot = {
  status: 'idle',
  stage: 'Ready',
  result: null,
  intermediatePdf: null,
};

const DISABLED_SYNC_SNAPSHOT: SyncSnapshot = {
  state: 'disabled',
  message: '',
  lastSyncedAt: null,
  conflictCount: 0,
};

function EditorWorkspace({
  theme,
  onToggleTheme,
  initialProjectId,
  onNavigateHome,
  onOpenProjects,
}: EditorPageProps) {
  const { showToast } = useToast();

  const storeRef = useRef<ReturnType<typeof createProjectStore> | null>(null);
  if (!storeRef.current) {
    storeRef.current = createProjectStore();
  }

  const githubBindingStoreRef = useRef<ReturnType<typeof createGitHubBindingStore> | null>(null);
  if (!githubBindingStoreRef.current) {
    githubBindingStoreRef.current = createGitHubBindingStore();
  }

  const adapterRef = useRef<WasmCompilerAdapter | null>(null);
  const schedulerRef = useRef<CompileScheduler | null>(null);
  const activeProjectRef = useRef<ProjectData | null>(null);
  const lastProcessedResultRef = useRef<CompileResult | null>(null);
  const liveLogChunksRef = useRef<string[]>([]);
  const logSessionCounterRef = useRef(1);
  const editSeqRef = useRef<Map<string, number>>(new Map());
  const pendingWritesRef = useRef<Map<string, Promise<void>>>(new Map());
  const syncTexNonceRef = useRef(0);
  const editorJumpNonceRef = useRef(0);
  const pendingInitialCompileRef = useRef(false);

  const [projects, setProjects] = useState<ProjectMeta[]>([]);
  const [activeProject, setActiveProject] = useState<ProjectData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);

  const [schedulerSnapshot, setSchedulerSnapshot] = useState<CompileSchedulerSnapshot>(
    INITIAL_SCHEDULER_SNAPSHOT,
  );
  const [hasProjectResult, setHasProjectResult] = useState(false);
  const [lastValidPdf, setLastValidPdf] = useState<Uint8Array | null>(null);
  const [syncTexDoc, setSyncTexDoc] = useState<SyncTexDocument | null>(null);
  const [rawLogs, setRawLogs] = useState<string[]>([]);
  const [logSessionId, setLogSessionId] = useState(1);
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed);
  const [isWorkspaceResizing, setIsWorkspaceResizing] = useState(false);
  const showSidebarButtonRef = useRef<HTMLButtonElement | null>(null);
  const hideSidebarButtonRef = useRef<HTMLButtonElement | null>(null);
  const pendingSidebarFocusRef = useRef<'show' | 'hide' | null>(null);
  const [highlightTarget, setHighlightTarget] = useState<SyncTexHighlightTarget | null>(null);
  const cursorLineRef = useRef(1);
  const [jumpTarget, setJumpTarget] = useState<EditorJumpTarget | undefined>(undefined);
  const [syncConfig, setSyncConfig] = useState<WebDavConfig | null>(() => loadSyncConfig());
  const [syncSnapshot, setSyncSnapshot] = useState<SyncSnapshot>(DISABLED_SYNC_SNAPSHOT);
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [githubConfig, setGithubConfig] = useState<GitHubConnectionConfig | null>(() =>
    loadGitHubConfig(),
  );
  const [githubBinding, setGithubBinding] = useState<GitHubRepositoryBinding | null>(null);
  const [githubRemoteAhead, setGithubRemoteAhead] = useState(false);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);

  const syncEngineRef = useRef<WebDavSyncEngine | null>(null);
  const syncSchedulerRef = useRef<DebouncedSyncScheduler | null>(null);
  const syncRunRef = useRef<{ engine: WebDavSyncEngine; promise: Promise<void> } | null>(null);
  const suppressedSyncStampRef = useRef<string | null>(null);
  const githubConfigRef = useRef<GitHubConnectionConfig | null>(githubConfig);
  const githubStatusCheckSeqRef = useRef(0);

  activeProjectRef.current = activeProject;
  githubConfigRef.current = githubConfig;

  useEffect(() => {
    writeSidebarCollapsed(sidebarCollapsed);
  }, [sidebarCollapsed]);

  useEffect(() => {
    const target = pendingSidebarFocusRef.current;
    if (!target) return;
    pendingSidebarFocusRef.current = null;
    if (target === 'show' && sidebarCollapsed) {
      showSidebarButtonRef.current?.focus();
    } else if (target === 'hide' && !sidebarCollapsed) {
      hideSidebarButtonRef.current?.focus();
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.isComposing || event.repeat) return;
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        !event.shiftKey &&
        event.key.toLowerCase() === 'b'
      ) {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          return;
        }
        event.preventDefault();
        setSidebarCollapsed((prev) => {
          const next = !prev;
          const activeEl = document.activeElement;
          if (next && activeEl?.closest('aside[aria-label="Project files"]')) {
            pendingSidebarFocusRef.current = 'show';
          } else if (!next && activeEl === showSidebarButtonRef.current) {
            pendingSidebarFocusRef.current = 'hide';
          }
          return next;
        });
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const hasPendingWrites = useCallback((projectId: string): boolean => {
    const prefix = `${projectId}:`;
    for (const key of pendingWritesRef.current.keys()) {
      if (key.startsWith(prefix)) return true;
    }
    return false;
  }, []);

  const flushPendingWrites = useCallback(async (projectId: string): Promise<void> => {
    const prefix = `${projectId}:`;
    while (true) {
      const pending: Promise<void>[] = [];
      for (const [key, promise] of pendingWritesRef.current) {
        if (key.startsWith(prefix)) {
          pending.push(promise);
        }
      }
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  }, []);

  const refreshCacheStats = useCallback(async () => {
    const adapter = adapterRef.current;
    if (!adapter) return;
    try {
      const stats = await adapter.getCacheStats();
      if (adapterRef.current === adapter) {
        setCacheStats(stats);
      }
    } catch {
      // Cache stats may not be ready until worker initializes.
    }
  }, []);

  const resetProjectRuntimeState = useCallback(() => {
    setHasProjectResult(false);
    setLastValidPdf(null);
    setSyncTexDoc(null);
    setHighlightTarget(null);
    setJumpTarget(undefined);
    liveLogChunksRef.current = [];
    logSessionCounterRef.current += 1;
    setLogSessionId(logSessionCounterRef.current);
    setRawLogs([]);
  }, []);

  const applyLoadedProject = useCallback(
    (data: ProjectData, shouldCompile: boolean) => {
      const initialPath = pickInitialFile(data);
      rememberLastProjectId(data.meta.id);
      activeProjectRef.current = data;
      setActiveProject(data);
      setOpenTabs(initialPath ? [initialPath] : []);
      setActivePath(initialPath);
      resetProjectRuntimeState();

      if (shouldCompile && data.meta.autoCompile) {
        if (schedulerRef.current) {
          schedulerRef.current.compileNow(data);
        } else {
          pendingInitialCompileRef.current = true;
        }
      }
    },
    [resetProjectRuntimeState],
  );

  const refreshAfterSync = useCallback(
    async (summary: SyncSummary) => {
      if (summary.changedProjectIds.length === 0) return;
      const store = storeRef.current;
      if (!store) return;

      const activeId = activeProjectRef.current?.meta.id ?? null;
      if (activeId) await flushPendingWrites(activeId);
      if ((activeProjectRef.current?.meta.id ?? null) !== activeId) return;

      const list = await store.listProjects();
      if ((activeProjectRef.current?.meta.id ?? null) !== activeId) return;

      if (activeId && !list.some((project) => project.id === activeId)) {
        const nextId = list[0]?.id;
        if (nextId) {
          const next = await store.getProject(nextId);
          if ((activeProjectRef.current?.meta.id ?? null) !== activeId) return;
          suppressedSyncStampRef.current = computeProjectSyncStamp(
            list,
            next ?? activeProjectRef.current,
          );
          setProjects(list);
          if (next) applyLoadedProject(next, false);
          return;
        }
        const fallback = await createBlankProject(1);
        await store.saveProject(fallback);
        if ((activeProjectRef.current?.meta.id ?? null) !== activeId) return;
        suppressedSyncStampRef.current = computeProjectSyncStamp([fallback.meta], fallback);
        setProjects([fallback.meta]);
        applyLoadedProject(fallback, false);
        return;
      }

      if (activeId && summary.changedProjectIds.includes(activeId)) {
        await flushPendingWrites(activeId);
        if ((activeProjectRef.current?.meta.id ?? null) !== activeId) return;
        const loaded = await store.getProject(activeId);
        if ((activeProjectRef.current?.meta.id ?? null) !== activeId) return;
        suppressedSyncStampRef.current = computeProjectSyncStamp(
          list,
          loaded ?? activeProjectRef.current,
        );
        setProjects(list);
        if (loaded) applyLoadedProject(loaded, false);
        return;
      }

      suppressedSyncStampRef.current = computeProjectSyncStamp(list, activeProjectRef.current);
      setProjects(list);
    },
    [applyLoadedProject, flushPendingWrites],
  );

  const runSync = useCallback(async () => {
    const engine = syncEngineRef.current;
    if (!engine) return;
    const existing = syncRunRef.current;
    if (existing && existing.engine === engine) {
      await existing.promise;
      return;
    }

    let promise!: Promise<void>;
    promise = (async () => {
      try {
        const activeId = activeProjectRef.current?.meta.id;
        if (activeId) await flushPendingWrites(activeId);
        if (syncEngineRef.current !== engine) return;
        const summary = await engine.syncAll();
        if (syncEngineRef.current !== engine) return;
        await refreshAfterSync(summary);
        if (syncEngineRef.current !== engine) return;
        if (summary.errors.length > 0) {
          const errorCount = summary.errors.length;
          showToast({
            message: `${errorCount} sync ${pluralize(errorCount, 'error', 'errors')}. Open WebDAV sync settings to check your connection.`,
            variant: 'error',
          });
        } else {
          const conflictText =
            summary.conflictCount > 0
              ? `, ${summary.conflictCount} ${pluralize(summary.conflictCount, 'conflict', 'conflicts')}`
              : '';
          showToast({
            message: `Synced: ${summary.pushedProjects} pushed, ${summary.pulledProjects} pulled${conflictText}.`,
            variant: 'success',
          });
        }
      } catch (err) {
        if (syncEngineRef.current !== engine) return;
        const detail = err instanceof Error ? err.message : String(err);
        const separator = detail.endsWith('.') ? ' ' : '. ';
        showToast({
          message: `Sync failed: ${detail}${separator}Open WebDAV sync settings to check your connection.`,
          variant: 'error',
        });
      } finally {
        if (syncRunRef.current?.promise === promise) syncRunRef.current = null;
      }
    })();
    syncRunRef.current = { engine, promise };
    await promise;
  }, [flushPendingWrites, refreshAfterSync, showToast]);

  // Recreate the sync engine whenever saved config changes; cleanup cancels timers and listeners.
  useEffect(() => {
    suppressedSyncStampRef.current = null;
    if (!syncConfig) {
      syncSchedulerRef.current?.cancel();
      syncSchedulerRef.current = null;
      const previous = syncEngineRef.current;
      syncEngineRef.current = null;
      previous?.dispose();
      setSyncSnapshot(DISABLED_SYNC_SNAPSHOT);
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
      setSyncSnapshot(engine.getSnapshot());
    });

    return () => {
      scheduler.cancel();
      unsubscribe();
      engine.dispose();
      if (syncEngineRef.current === engine) syncEngineRef.current = null;
      if (syncSchedulerRef.current === scheduler) syncSchedulerRef.current = null;
    };
  }, [runSync, syncConfig]);

  const projectSyncStamp = useMemo(
    () => computeProjectSyncStamp(projects, activeProject),
    [activeProject, projects],
  );
  const hasActiveProject = activeProject !== null;

  // Syncs on open when autoSync is enabled, then after any local project metadata/content change.
  useEffect(() => {
    if (!syncConfig?.autoSync || !syncSchedulerRef.current || !hasActiveProject) return;
    if (suppressedSyncStampRef.current === projectSyncStamp) {
      suppressedSyncStampRef.current = null;
      return;
    }
    suppressedSyncStampRef.current = null;
    syncSchedulerRef.current.schedule();
  }, [hasActiveProject, projectSyncStamp, syncConfig]);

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

  const createGitHubService = useCallback(() => {
    const store = storeRef.current;
    const bindingStore = githubBindingStoreRef.current;
    if (!store || !bindingStore) {
      throw new Error('Project storage is not initialized.');
    }
    const client = createGitHubClient({ token: githubConfigRef.current?.token ?? null });
    return createGitHubSyncService({ store, bindingStore, client });
  }, []);

  const reloadProjectAfterGitHub = useCallback(
    async (projectId: string) => {
      const store = storeRef.current;
      if (!store) return;
      const [list, loaded] = await Promise.all([store.listProjects(), store.getProject(projectId)]);
      if (activeProjectRef.current?.meta.id !== projectId) return;
      suppressedSyncStampRef.current = computeProjectSyncStamp(
        list,
        loaded ?? activeProjectRef.current,
      );
      setProjects(list);
      if (loaded) {
        applyLoadedProject(loaded, true);
      }
    },
    [applyLoadedProject],
  );

  const activeProjectId = activeProject?.meta.id ?? null;

  // Load Repository Binding and passively check remote status when opening or switching projects.
  useEffect(() => {
    const bindingStore = githubBindingStoreRef.current;
    if (!activeProjectId || !bindingStore) {
      setGithubBinding(null);
      setGithubRemoteAhead(false);
      return;
    }

    let cancelled = false;
    const seq = ++githubStatusCheckSeqRef.current;
    setGithubBinding(null);
    setGithubRemoteAhead(false);

    void (async () => {
      let binding: GitHubRepositoryBinding | null = null;
      try {
        binding = await bindingStore.get(activeProjectId);
      } catch {
        return;
      }
      if (
        cancelled ||
        seq !== githubStatusCheckSeqRef.current ||
        activeProjectRef.current?.meta.id !== activeProjectId
      ) {
        return;
      }
      setGithubBinding(binding);
      if (!binding) return;

      try {
        const service = createGitHubService();
        const status = await service.checkRemoteStatus(activeProjectId);
        const refreshedBinding = await bindingStore.get(activeProjectId);
        if (
          cancelled ||
          seq !== githubStatusCheckSeqRef.current ||
          activeProjectRef.current?.meta.id !== activeProjectId
        ) {
          return;
        }
        setGithubRemoteAhead(status.remoteAhead);
        if (refreshedBinding) {
          setGithubBinding(refreshedBinding);
        }
      } catch {
        // Passive remote-ahead checks fail silently on open.
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeProjectId, createGitHubService]);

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

  const refreshGitHubBindingAfterError = useCallback(async (projectId: string) => {
    const bindingStore = githubBindingStoreRef.current;
    if (!bindingStore) return;
    try {
      const latestBinding = await bindingStore.get(projectId);
      if (activeProjectRef.current?.meta.id !== projectId) return;
      setGithubBinding(latestBinding);
    } catch {
      // Preserve existing state if reading persisted binding metadata fails.
    }
  }, []);

  const handleLinkGitHub = useCallback(
    async (input: GitHubTargetInput) => {
      const current = activeProjectRef.current;
      if (!current) return undefined;
      const projectId = current.meta.id;
      await flushPendingWrites(projectId);
      if (activeProjectRef.current?.meta.id !== projectId) return undefined;
      githubStatusCheckSeqRef.current += 1;
      const service = createGitHubService();
      try {
        const result = await service.linkProject({
          projectId,
          owner: input.owner,
          repo: input.repo,
          branch: input.branch,
          basePath: input.basePath,
        });
        if (activeProjectRef.current?.meta.id !== projectId) return result;
        setGithubBinding(result.binding);
        setGithubRemoteAhead(false);
        if (
          result.pullResult &&
          !result.pullResult.upToDate &&
          !result.pullResult.abortedEmptyDeletion
        ) {
          await reloadProjectAfterGitHub(projectId);
        }
        return result;
      } catch (error) {
        await refreshGitHubBindingAfterError(projectId);
        throw error;
      }
    },
    [
      createGitHubService,
      flushPendingWrites,
      refreshGitHubBindingAfterError,
      reloadProjectAfterGitHub,
    ],
  );

  const handleUnlinkGitHub = useCallback(async () => {
    const current = activeProjectRef.current;
    if (!current) return;
    const projectId = current.meta.id;
    githubStatusCheckSeqRef.current += 1;
    const service = createGitHubService();
    await service.unlinkProject(projectId);
    if (activeProjectRef.current?.meta.id !== projectId) return;
    setGithubBinding(null);
    setGithubRemoteAhead(false);
    showToast({ message: 'Unlinked GitHub repository.', variant: 'info' });
  }, [createGitHubService, showToast]);

  const handlePullGitHub = useCallback(async () => {
    const current = activeProjectRef.current;
    if (!current) return undefined;
    const projectId = current.meta.id;
    await flushPendingWrites(projectId);
    if (activeProjectRef.current?.meta.id !== projectId) return undefined;
    githubStatusCheckSeqRef.current += 1;
    const service = createGitHubService();
    try {
      const result = await service.pullProject(projectId);
      if (activeProjectRef.current?.meta.id !== projectId) return result;
      if (result.abortedEmptyDeletion) {
        return result;
      }
      setGithubBinding(result.binding);
      setGithubRemoteAhead(false);
      if (!result.upToDate) {
        await reloadProjectAfterGitHub(projectId);
      }
      return result;
    } catch (error) {
      await refreshGitHubBindingAfterError(projectId);
      throw error;
    }
  }, [
    createGitHubService,
    flushPendingWrites,
    refreshGitHubBindingAfterError,
    reloadProjectAfterGitHub,
  ]);

  const handlePushGitHub = useCallback(
    async (commitMessage: string) => {
      const current = activeProjectRef.current;
      if (!current) return undefined;
      const projectId = current.meta.id;
      await flushPendingWrites(projectId);
      if (activeProjectRef.current?.meta.id !== projectId) return undefined;
      githubStatusCheckSeqRef.current += 1;
      const service = createGitHubService();
      try {
        const result = await service.pushProject(projectId, commitMessage);
        if (activeProjectRef.current?.meta.id !== projectId) return result;
        setGithubBinding(result.binding);
        setGithubRemoteAhead(false);
        return result;
      } catch (error) {
        await refreshGitHubBindingAfterError(projectId);
        throw error;
      }
    },
    [createGitHubService, flushPendingWrites, refreshGitHubBindingAfterError],
  );

  const handleRefreshGitHubStatus = useCallback(async () => {
    const current = activeProjectRef.current;
    const bindingStore = githubBindingStoreRef.current;
    if (!current || !bindingStore) return undefined;
    const projectId = current.meta.id;
    const seq = ++githubStatusCheckSeqRef.current;
    const service = createGitHubService();
    const status = await service.checkRemoteStatus(projectId);
    const updatedBinding = await bindingStore.get(projectId);
    if (
      seq !== githubStatusCheckSeqRef.current ||
      activeProjectRef.current?.meta.id !== projectId
    ) {
      return status;
    }
    setGithubRemoteAhead(status.remoteAhead);
    if (updatedBinding) {
      setGithubBinding(updatedBinding);
    }
    return status;
  }, [createGitHubService]);

  const handleCreateGitHubBranch = useCallback(
    async (newBranch: string) => {
      const current = activeProjectRef.current;
      if (!current) return undefined;
      const projectId = current.meta.id;
      await flushPendingWrites(projectId);
      if (activeProjectRef.current?.meta.id !== projectId) return undefined;
      githubStatusCheckSeqRef.current += 1;
      const service = createGitHubService();
      try {
        const binding = await service.createBranch(projectId, newBranch);
        if (activeProjectRef.current?.meta.id !== projectId) return binding;
        setGithubBinding(binding);
        setGithubRemoteAhead(false);
        return binding;
      } catch (error) {
        await refreshGitHubBindingAfterError(projectId);
        throw error;
      }
    },
    [createGitHubService, flushPendingWrites, refreshGitHubBindingAfterError],
  );

  const handleSwitchGitHubBranch = useCallback(
    async (targetBranch: string, options?: { discardLocalChanges?: boolean }) => {
      const current = activeProjectRef.current;
      if (!current) return undefined;
      const projectId = current.meta.id;
      await flushPendingWrites(projectId);
      if (activeProjectRef.current?.meta.id !== projectId) return undefined;
      githubStatusCheckSeqRef.current += 1;
      const service = createGitHubService();
      try {
        const result = await service.switchBranch(projectId, targetBranch, options);
        if (activeProjectRef.current?.meta.id !== projectId) return result;
        setGithubBinding(result.binding);
        setGithubRemoteAhead(false);
        if (!result.abortedEmptyDeletion) {
          await reloadProjectAfterGitHub(projectId);
        }
        return result;
      } catch (error) {
        await refreshGitHubBindingAfterError(projectId);
        throw error;
      }
    },
    [
      createGitHubService,
      flushPendingWrites,
      refreshGitHubBindingAfterError,
      reloadProjectAfterGitHub,
    ],
  );

  // Instantiate WasmCompilerAdapter and CompileScheduler once per workspace mount (StrictMode-safe).
  useEffect(() => {
    let disposed = false;
    const adapter = new WasmCompilerAdapter();
    adapterRef.current = adapter;

    const scheduler = new CompileScheduler(adapter, {
      onCompileStart: () => {
        if (disposed) return;
        liveLogChunksRef.current = [];
        logSessionCounterRef.current += 1;
        setLogSessionId(logSessionCounterRef.current);
        setRawLogs([]);
      },
      onLog: (chunk) => {
        if (disposed) return;
        liveLogChunksRef.current.push(chunk);
        setRawLogs((prev) => [...prev, chunk]);
      },
    });
    schedulerRef.current = scheduler;

    const unsubscribe = scheduler.subscribe(() => {
      if (disposed) return;
      const snap = scheduler.getSnapshot();
      setSchedulerSnapshot(snap);

      if (snap.result && snap.result !== lastProcessedResultRef.current) {
        lastProcessedResultRef.current = snap.result;
        setHasProjectResult(true);

        if (liveLogChunksRef.current.length === 0 && snap.result.log) {
          setRawLogs([snap.result.log]);
        }

        if (snap.result.pdf) {
          setLastValidPdf(snap.result.pdf);
          if (snap.result.syncTexRaw) {
            try {
              setSyncTexDoc(parseSyncTex(snap.result.syncTexRaw));
            } catch {
              setSyncTexDoc(null);
            }
          } else {
            setSyncTexDoc(null);
          }
        }

        void refreshCacheStats();
      }
    });

    void adapter
      .init()
      .then(() => {
        if (!disposed) {
          void refreshCacheStats();
          void cacheRuntimeAssets(
            adapter.getRuntimeWarmupUrls(activeProjectRef.current?.meta.engine),
          );
        }
      })
      .catch(() => {
        // CompileScheduler surfaces init errors when compiling.
      });

    if (pendingInitialCompileRef.current && activeProjectRef.current?.meta.autoCompile) {
      pendingInitialCompileRef.current = false;
      scheduler.compileNow(activeProjectRef.current);
    }

    return () => {
      disposed = true;
      unsubscribe();
      scheduler.dispose();
      adapter.dispose();
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
      if (adapterRef.current === adapter) adapterRef.current = null;
    };
  }, [refreshCacheStats]);

  // Load projects from IndexedDB and seed starter projects on first visit.
  useEffect(() => {
    let cancelled = false;
    const store = storeRef.current;
    if (!store || loadAttempt < 0) return;

    void (async () => {
      try {
        const list = await store.ensureSeeded();
        if (cancelled) return;
        setProjects(list);

        const lastProjectId = readLastProjectId();
        const preferredId =
          [initialProjectId, lastProjectId].find(
            (candidate): candidate is string =>
              Boolean(candidate) && list.some((proj) => proj.id === candidate),
          ) ?? list[0]?.id;

        if (!preferredId) {
          const fallback = await createBlankProject(1);
          await store.saveProject(fallback);
          if (cancelled) return;
          setProjects([fallback.meta]);
          if (activeProjectRef.current) {
            await schedulerRef.current?.cancel();
            if (cancelled) return;
          }
          applyLoadedProject(fallback, true);
          return;
        }

        const loaded = await store.getProject(preferredId);
        if (cancelled) return;
        if (!loaded) {
          setLoadError('Could not load the selected project from local storage.');
          return;
        }
        if (activeProjectRef.current) {
          await schedulerRef.current?.cancel();
          if (cancelled) return;
        }
        applyLoadedProject(loaded, true);
      } catch (err) {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : 'Failed to initialize project storage.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyLoadedProject, initialProjectId, loadAttempt]);

  const updateProjectMeta = useCallback(
    async (
      updater: (meta: ProjectMeta) => ProjectMeta,
      options?: { compileIfAuto?: boolean; forceCompile?: boolean },
    ) => {
      const current = activeProjectRef.current;
      const store = storeRef.current;
      if (!current || !store) return;

      const projectId = current.meta.id;
      if (hasPendingWrites(projectId)) {
        await flushPendingWrites(projectId);
      }
      const latest = activeProjectRef.current;
      if (!latest || latest.meta.id !== projectId) return;

      const updatedMeta = { ...updater(latest.meta), updatedAt: Date.now() };
      const updatedProject: ProjectData = {
        meta: updatedMeta,
        files: latest.files,
      };
      activeProjectRef.current = updatedProject;
      setActiveProject(updatedProject);
      setProjects((prev) =>
        sortProjectsByUpdated(prev.map((p) => (p.id === updatedMeta.id ? updatedMeta : p))),
      );

      await store.saveProject(updatedProject);

      if (options?.forceCompile) {
        if (hasPendingWrites(projectId)) {
          await flushPendingWrites(projectId);
        }
        const postSave = activeProjectRef.current;
        if (postSave && postSave.meta.id === projectId) {
          schedulerRef.current?.compileNow(postSave);
        }
      } else if (
        options?.compileIfAuto &&
        updatedMeta.autoCompile &&
        !hasPendingWrites(projectId)
      ) {
        schedulerRef.current?.scheduleAutoCompile(updatedProject);
      }
    },
    [flushPendingWrites, hasPendingWrites],
  );

  const handleSelectProject = useCallback(
    async (projectId: string) => {
      if (projectId === activeProjectRef.current?.meta.id) return;
      const store = storeRef.current;
      if (!store) return;

      await schedulerRef.current?.cancel();
      const loaded = await store.getProject(projectId);
      if (!loaded) {
        showToast({ message: 'Selected project could not be loaded.', variant: 'error' });
        return;
      }
      applyLoadedProject(loaded, true);
    },
    [applyLoadedProject, showToast],
  );

  const handleCreateProject = useCallback(async () => {
    const store = storeRef.current;
    if (!store) return;
    await schedulerRef.current?.cancel();
    const project = await createBlankProject(projects.length + 1);
    await store.saveProject(project);
    const list = await store.listProjects();
    setProjects(list);
    applyLoadedProject(project, true);
    showToast({ message: `Created "${project.meta.name}".`, variant: 'success' });
  }, [applyLoadedProject, projects.length, showToast]);

  const handleRenameProject = useCallback(
    (newName: string) => {
      void updateProjectMeta((meta) => ({ ...meta, name: newName }));
    },
    [updateProjectMeta],
  );

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      const store = storeRef.current;
      if (!store || projects.length <= 1) return;
      const deleted = projects.find((proj) => proj.id === projectId);
      await schedulerRef.current?.cancel();
      await store.deleteProject(projectId);

      let bindingDeleteFailed = false;
      try {
        await githubBindingStoreRef.current?.delete(projectId);
      } catch {
        bindingDeleteFailed = true;
      }

      if (activeProjectRef.current?.meta.id === projectId) {
        githubStatusCheckSeqRef.current += 1;
        setGithubBinding(null);
        setGithubRemoteAhead(false);
      }
      const remaining = await store.listProjects();
      setProjects(remaining);
      if (remaining[0]) {
        const nextProject = await store.getProject(remaining[0].id);
        if (nextProject) {
          applyLoadedProject(nextProject, true);
        }
      }
      if (deleted) {
        showToast(
          bindingDeleteFailed
            ? {
                message: `Deleted "${deleted.name}", but could not clear its saved GitHub link.`,
                variant: 'warning',
              }
            : { message: `Deleted "${deleted.name}".`, variant: 'info' },
        );
      }
    },
    [applyLoadedProject, projects, showToast],
  );

  const handleImportZip = useCallback(
    async (file: File) => {
      const store = storeRef.current;
      if (!store) return;
      try {
        const project = await importZipAsProject(file);
        await schedulerRef.current?.cancel();
        await store.saveProject(project);
        const list = await store.listProjects();
        setProjects(list);
        applyLoadedProject(project, true);
        showToast({
          message: `Imported "${project.meta.name}" (${project.meta.engine}).`,
          variant: 'success',
        });
      } catch (err) {
        showToast({
          message: `ZIP import failed: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      }
    },
    [applyLoadedProject, showToast],
  );

  const handleExportZip = useCallback(() => {
    const current = activeProjectRef.current;
    if (!current) return;
    try {
      exportProjectAsZip(current);
      showToast({ message: 'Exported project .zip archive.', variant: 'success' });
    } catch (err) {
      showToast({
        message: `ZIP export failed: ${err instanceof Error ? err.message : String(err)}`,
        variant: 'error',
      });
    }
  }, [showToast]);

  const handleDownloadPdf = useCallback(() => {
    const current = activeProjectRef.current;
    const pdf = schedulerSnapshot.intermediatePdf ?? lastValidPdf;
    if (!current || !pdf) return;
    downloadBlob(pdf, `${slugifyProjectName(current.meta.name)}.pdf`, 'application/pdf');
  }, [lastValidPdf, schedulerSnapshot.intermediatePdf]);

  const handleSelectFile = useCallback((path: string) => {
    const file = activeProjectRef.current?.files[path];
    if (!file) return;
    setActivePath(path);
    if (!file.isBinary) {
      setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
    }
  }, []);

  const handleCloseTab = useCallback(
    (path: string) => {
      setOpenTabs((prev) => {
        const idx = prev.indexOf(path);
        const next = prev.filter((item) => item !== path);
        if (activePath === path) {
          const fallback = next[idx] ?? next[idx - 1] ?? null;
          setActivePath(fallback);
        }
        return next;
      });
    },
    [activePath],
  );

  const handleFileContentChange = useCallback(
    (path: string, text: string) => {
      const current = activeProjectRef.current;
      const store = storeRef.current;
      if (!current || !store) return;

      const projectId = current.meta.id;
      const seqKey = `${projectId}:${path}`;
      const seq = (editSeqRef.current.get(seqKey) ?? 0) + 1;
      editSeqRef.current.set(seqKey, seq);

      const existing = current.files[path];
      if (existing) {
        const optimisticProject: ProjectData = {
          meta: { ...current.meta, updatedAt: Date.now() },
          files: {
            ...current.files,
            [path]: { ...existing, content: text, isBinary: false },
          },
        };
        activeProjectRef.current = optimisticProject;
        setActiveProject(optimisticProject);
      }

      let writePromise!: Promise<void>;
      writePromise = store
        .upsertFile(projectId, path, text, false)
        .then((entry) => {
          if (pendingWritesRef.current.get(seqKey) === writePromise) {
            pendingWritesRef.current.delete(seqKey);
          }
          if (editSeqRef.current.get(seqKey) !== seq) return;
          const latest = activeProjectRef.current;
          if (!latest || latest.meta.id !== projectId || !latest.files[path]) return;

          const nextMeta = { ...latest.meta, updatedAt: Date.now() };
          const nextProject: ProjectData = {
            meta: nextMeta,
            files: {
              ...latest.files,
              [path]: entry,
            },
          };
          activeProjectRef.current = nextProject;
          setActiveProject(nextProject);
          setProjects((prev) =>
            sortProjectsByUpdated(prev.map((p) => (p.id === nextMeta.id ? nextMeta : p))),
          );
          if (nextMeta.autoCompile && !hasPendingWrites(projectId)) {
            schedulerRef.current?.scheduleAutoCompile(nextProject);
          }
        })
        .catch(async (err) => {
          showToast({
            message: `Failed to save ${path}: ${err instanceof Error ? err.message : String(err)}`,
            variant: 'error',
          });
          if (editSeqRef.current.get(seqKey) !== seq) return;
          const persistedProject = await store.getProject(projectId).catch(() => null);
          const authoritativeEntry = persistedProject?.files[path] ?? existing;
          if (
            editSeqRef.current.get(seqKey) !== seq ||
            !authoritativeEntry ||
            activeProjectRef.current?.meta.id !== projectId ||
            !activeProjectRef.current.files[path]
          ) {
            return;
          }
          const revertedProject: ProjectData = {
            meta: activeProjectRef.current.meta,
            files: {
              ...activeProjectRef.current.files,
              [path]: authoritativeEntry,
            },
          };
          activeProjectRef.current = revertedProject;
          setActiveProject(revertedProject);
        })
        .finally(() => {
          if (pendingWritesRef.current.get(seqKey) === writePromise) {
            pendingWritesRef.current.delete(seqKey);
          }
        });

      pendingWritesRef.current.set(seqKey, writePromise);
    },
    [hasPendingWrites, showToast],
  );

  const handleCreateFile = useCallback(
    async (path: string) => {
      const current = activeProjectRef.current;
      const store = storeRef.current;
      if (!current || !store) return;
      try {
        const entry = await store.upsertFile(current.meta.id, path, '', false);
        const latest = activeProjectRef.current;
        if (!latest || latest.meta.id !== current.meta.id) return;
        const nextMeta = { ...latest.meta, updatedAt: Date.now() };
        const nextProject: ProjectData = {
          meta: nextMeta,
          files: { ...latest.files, [path]: entry },
        };
        activeProjectRef.current = nextProject;
        setActiveProject(nextProject);
        setProjects((prev) =>
          sortProjectsByUpdated(prev.map((p) => (p.id === nextMeta.id ? nextMeta : p))),
        );
        setOpenTabs((prev) => (prev.includes(path) ? prev : [...prev, path]));
        setActivePath(path);
      } catch (err) {
        showToast({
          message: `Could not create ${path}: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      }
    },
    [showToast],
  );

  const handleCreateFolder = useCallback(() => {
    // Empty folders are tracked locally inside FileTree until a file is created inside them.
  }, []);

  const handleRenamePath = useCallback(
    async (oldPath: string, newPath: string) => {
      const current = activeProjectRef.current;
      const store = storeRef.current;
      if (!current || !store) return;

      const projectId = current.meta.id;
      if (hasPendingWrites(projectId)) {
        await flushPendingWrites(projectId);
      }
      const latestBefore = activeProjectRef.current;
      if (!latestBefore || latestBefore.meta.id !== projectId) return;

      const hasMatchingFile = Object.keys(latestBefore.files).some(
        (key) => key === oldPath || key.startsWith(`${oldPath}/`),
      );
      if (!hasMatchingFile) {
        return;
      }

      try {
        await store.renamePath(projectId, oldPath, newPath);
        const latest = activeProjectRef.current;
        if (!latest || latest.meta.id !== projectId) return;

        const nextFiles: Record<string, ProjectFileEntry> = {};
        for (const [key, entry] of Object.entries(latest.files)) {
          nextFiles[remapPath(key, oldPath, newPath)] = entry;
        }
        const nextMainFile = remapPath(latest.meta.mainFile, oldPath, newPath);
        const nextMeta = { ...latest.meta, mainFile: nextMainFile, updatedAt: Date.now() };
        const nextProject: ProjectData = { meta: nextMeta, files: nextFiles };

        activeProjectRef.current = nextProject;
        setActiveProject(nextProject);
        setProjects((prev) =>
          sortProjectsByUpdated(prev.map((p) => (p.id === nextMeta.id ? nextMeta : p))),
        );
        setOpenTabs((prev) => prev.map((tab) => remapPath(tab, oldPath, newPath)));
        setActivePath((prev) => (prev ? remapPath(prev, oldPath, newPath) : prev));

        if (nextMeta.autoCompile && !hasPendingWrites(nextMeta.id)) {
          schedulerRef.current?.scheduleAutoCompile(nextProject);
        }
      } catch (err) {
        showToast({
          message: `Rename failed: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      }
    },
    [flushPendingWrites, hasPendingWrites, showToast],
  );

  const handleDeletePath = useCallback(
    async (targetPath: string) => {
      const current = activeProjectRef.current;
      const store = storeRef.current;
      if (!current || !store) return;

      const projectId = current.meta.id;
      if (hasPendingWrites(projectId)) {
        await flushPendingWrites(projectId);
      }
      const latestBefore = activeProjectRef.current;
      if (!latestBefore || latestBefore.meta.id !== projectId) return;

      const affectedPaths = Object.keys(latestBefore.files).filter(
        (key) => key === targetPath || key.startsWith(`${targetPath}/`),
      );
      if (affectedPaths.length === 0) {
        return;
      }

      const backupEntries: Array<[string, ProjectFileEntry]> = affectedPaths.map((path) => [
        path,
        latestBefore.files[path],
      ]);
      const previousMainFile = latestBefore.meta.mainFile;

      try {
        for (const path of affectedPaths) {
          await store.deleteFile(projectId, path);
        }

        const latest = activeProjectRef.current;
        if (!latest || latest.meta.id !== projectId) return;

        const nextFiles = { ...latest.files };
        for (const path of affectedPaths) {
          delete nextFiles[path];
        }

        let nextMainFile = latest.meta.mainFile;
        if (!nextFiles[nextMainFile]) {
          const remaining = Object.keys(nextFiles).sort((a, b) => a.localeCompare(b));
          nextMainFile = remaining.find(isTexFile) ?? remaining[0] ?? nextMainFile;
        }

        const nextMeta = { ...latest.meta, mainFile: nextMainFile, updatedAt: Date.now() };
        const nextProject: ProjectData = { meta: nextMeta, files: nextFiles };
        if (nextMainFile !== latest.meta.mainFile) {
          await store.saveProject(nextProject);
        }

        activeProjectRef.current = nextProject;
        setActiveProject(nextProject);
        setProjects((prev) =>
          sortProjectsByUpdated(prev.map((p) => (p.id === nextMeta.id ? nextMeta : p))),
        );
        const affectedSet = new Set(affectedPaths);
        setOpenTabs((prev) => prev.filter((tab) => !affectedSet.has(tab)));
        setActivePath((prev) => {
          if (!prev || !affectedSet.has(prev)) return prev;
          const remainingText = Object.keys(nextFiles).find((key) => !nextFiles[key].isBinary);
          return remainingText ?? Object.keys(nextFiles)[0] ?? null;
        });

        if (nextMeta.autoCompile && !hasPendingWrites(nextMeta.id)) {
          schedulerRef.current?.scheduleAutoCompile(nextProject);
        }

        showToast({
          message: `Deleted "${targetPath}".`,
          variant: 'info',
          durationMs: 6000,
          action: {
            label: 'Undo',
            onClick: () => {
              void (async () => {
                const latestNow = activeProjectRef.current;
                if (!latestNow || latestNow.meta.id !== projectId) return;
                const restoredFiles = { ...latestNow.files };
                for (const [restoredPath, entry] of backupEntries) {
                  restoredFiles[restoredPath] = entry;
                }
                const shouldRestoreMainFile =
                  (previousMainFile !== nextMainFile && latestNow.meta.mainFile === nextMainFile) ||
                  !restoredFiles[latestNow.meta.mainFile];
                const restoredMainFile = shouldRestoreMainFile
                  ? previousMainFile
                  : latestNow.meta.mainFile;
                const restoredProject: ProjectData = {
                  meta: { ...latestNow.meta, mainFile: restoredMainFile, updatedAt: Date.now() },
                  files: restoredFiles,
                };
                await store.saveProject(restoredProject);
                activeProjectRef.current = restoredProject;
                setActiveProject(restoredProject);
                if (restoredProject.meta.autoCompile && !hasPendingWrites(projectId)) {
                  schedulerRef.current?.scheduleAutoCompile(restoredProject);
                }
              })();
            },
          },
        });
      } catch (err) {
        showToast({
          message: `Delete failed: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      }
    },
    [flushPendingWrites, hasPendingWrites, showToast],
  );

  const handleUploadFiles = useCallback(
    async (items: UploadedFileItem[]) => {
      const current = activeProjectRef.current;
      const store = storeRef.current;
      if (!current || !store || items.length === 0) return;

      try {
        const added: Record<string, ProjectFileEntry> = {};
        for (const item of items) {
          const bytes = await readFileBytes(item.file);
          const decoded = decodeUploadedFile(item.path, bytes);
          const entry = await store.upsertFile(
            current.meta.id,
            item.path,
            decoded.content,
            decoded.isBinary,
          );
          added[item.path] = entry;
        }

        const latest = activeProjectRef.current;
        if (!latest || latest.meta.id !== current.meta.id) return;

        const nextMeta = { ...latest.meta, updatedAt: Date.now() };
        const nextProject: ProjectData = {
          meta: nextMeta,
          files: { ...latest.files, ...added },
        };
        activeProjectRef.current = nextProject;
        setActiveProject(nextProject);
        setProjects((prev) =>
          sortProjectsByUpdated(prev.map((p) => (p.id === nextMeta.id ? nextMeta : p))),
        );
        if (nextMeta.autoCompile && !hasPendingWrites(nextMeta.id)) {
          schedulerRef.current?.scheduleAutoCompile(nextProject);
        }
        showToast({
          message: `Uploaded ${items.length} ${pluralize(items.length, 'file', 'files')}.`,
          variant: 'success',
        });
      } catch (err) {
        showToast({
          message: `Upload failed: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      }
    },
    [hasPendingWrites, showToast],
  );

  const handleCompile = useCallback(
    (forceFullRebuild = false) => {
      const current = activeProjectRef.current;
      if (!current || !schedulerRef.current) return;
      const projectId = current.meta.id;
      if (!hasPendingWrites(projectId)) {
        schedulerRef.current.compileNow(current, { forceFullRebuild });
        return;
      }
      void flushPendingWrites(projectId).then(() => {
        const latest = activeProjectRef.current;
        if (!latest || latest.meta.id !== projectId || !schedulerRef.current) return;
        schedulerRef.current.compileNow(latest, { forceFullRebuild });
      });
    },
    [flushPendingWrites, hasPendingWrites],
  );

  const handleCancelCompile = useCallback(() => {
    void schedulerRef.current?.cancel();
  }, []);

  const jumpToSource = useCallback(
    (file: string, line: number) => {
      const current = activeProjectRef.current;
      if (!current) return;
      const matched = resolveMatchingPath(current.files, file);
      if (!matched) {
        showToast({ message: `Source file not found: ${file}`, variant: 'warning' });
        return;
      }
      const entry = current.files[matched];
      if (!entry.isBinary) {
        setOpenTabs((prev) => (prev.includes(matched) ? prev : [...prev, matched]));
        setActivePath(matched);
        setJumpTarget({
          file: matched,
          line,
          nonce: ++editorJumpNonceRef.current,
        });
      } else {
        setActivePath(matched);
      }
    },
    [showToast],
  );

  const handleSyncTexForward = useCallback(
    (file: string, line: number) => {
      if (!syncTexDoc) {
        showToast({ message: 'Compile once first to jump to the PDF.', variant: 'info' });
        return;
      }
      const box = syncTexForward(syncTexDoc, normalizeProjectPath(file), line);
      if (!box) {
        showToast({ message: `No PDF position found for ${file}:${line}.`, variant: 'info' });
        return;
      }
      setHighlightTarget({
        box,
        nonce: ++syncTexNonceRef.current,
      });
    },
    [showToast, syncTexDoc],
  );

  const handleClearCache = useCallback(
    async (scope: 'formats' | 'all') => {
      const adapter = adapterRef.current;
      if (!adapter) return;
      try {
        await adapter.clearCache(scope);
        await refreshCacheStats();
        showToast({
          message: scope === 'formats' ? 'Preamble cache reset.' : 'All saved data cleared.',
          variant: 'success',
        });
      } catch (err) {
        showToast({
          message: `Failed to clear cache: ${err instanceof Error ? err.message : String(err)}`,
          variant: 'error',
        });
      }
    },
    [refreshCacheStats, showToast],
  );

  const activeEntry = activePath && activeProject ? activeProject.files[activePath] : null;
  const displayedPdf = schedulerSnapshot.intermediatePdf ?? lastValidPdf;
  const displayedResult = hasProjectResult ? schedulerSnapshot.result : null;
  const diagnostics = useMemo(() => displayedResult?.diagnostics ?? [], [displayedResult]);
  const errorCount = useMemo(
    () => diagnostics.filter((diag) => diag.severity === 'error').length,
    [diagnostics],
  );
  const projectFilePaths = useMemo(
    () => (activeProject ? Object.keys(activeProject.files) : []),
    [activeProject],
  );
  const isCompiling =
    schedulerSnapshot.status === 'warming' || schedulerSnapshot.status === 'compiling';
  const githubLocalDiff = useMemo(
    () =>
      activeProject && githubBinding ? computeLocalGitHubDiff(activeProject, githubBinding) : null,
    [activeProject, githubBinding],
  );
  const githubStatusTone = useMemo<'idle' | 'dirty' | 'remote-ahead' | 'conflict'>(() => {
    if (!githubBinding) return 'idle';
    if (githubLocalDiff && githubLocalDiff.conflictFiles.length > 0) return 'conflict';
    if (githubRemoteAhead) return 'remote-ahead';
    if (githubLocalDiff?.isDirty) return 'dirty';
    return 'idle';
  }, [githubBinding, githubLocalDiff, githubRemoteAhead]);

  if (loadError) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 py-12 text-foreground">
        <Card className="w-full max-w-md rounded-3xl border border-border-subtle bg-card shadow-[var(--shadow-lg)] ring-0">
          <CardContent className="p-2">
            <Empty className="border-none p-6">
              <EmptyHeader>
                <BrandWordmark variant="navbar" />
                <EmptyTitle className="font-display text-2xl font-normal tracking-[-0.02em]">
                  <h1>Could not open editor</h1>
                </EmptyTitle>
                <EmptyDescription>{loadError}</EmptyDescription>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  Allow browser storage and free some space, then retry.
                </p>
              </EmptyHeader>
              <EmptyContent className="sm:flex-row sm:justify-center">
                <Button
                  type="button"
                  size="lg"
                  onClick={() => {
                    setLoadError(null);
                    setLoadAttempt((attempt) => attempt + 1);
                  }}
                >
                  <ArrowClockwise data-icon="inline-start" aria-hidden="true" />
                  <span>Retry</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={onNavigateHome}
                  className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                >
                  <ArrowLeft data-icon="inline-start" aria-hidden="true" />
                  <span>Back to Home</span>
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!activeProject) {
    return (
      <main
        role="status"
        aria-live="polite"
        className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background text-foreground"
      >
        <BrandWordmark variant="navbar" className="text-lg" />
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <SpinnerGap
            size={15}
            className="animate-spin text-accent-foreground"
            aria-hidden="true"
          />
          <span>Loading local projects…</span>
        </div>
      </main>
    );
  }

  const centerPane = (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <h1 className="sr-only">{activeProject.meta.name}, TeXys editor</h1>
      {activePath && activeEntry?.isBinary && activeEntry.content instanceof Uint8Array ? (
        <div className="min-h-0 flex-1 overflow-hidden">
          <AssetPreview
            path={activePath}
            content={activeEntry.content}
            sidebarCollapsed={sidebarCollapsed}
            onShowSidebar={() => {
              pendingSidebarFocusRef.current = 'hide';
              setSidebarCollapsed(false);
            }}
            showSidebarButtonRef={showSidebarButtonRef}
          />
        </div>
      ) : (
        <EditorPane
          openTabs={openTabs}
          activePath={activeEntry && !activeEntry.isBinary ? activePath : null}
          content={activeEntry && !activeEntry.isBinary ? (activeEntry.content as string) : ''}
          projectFiles={activeProject.files}
          diagnostics={diagnostics}
          theme={theme}
          jumpTarget={jumpTarget}
          onChange={handleFileContentChange}
          onSelectTab={handleSelectFile}
          onCloseTab={handleCloseTab}
          onCompileShortcut={() => handleCompile(false)}
          onSyncTexForward={handleSyncTexForward}
          onCursorLineChange={(line) => {
            cursorLineRef.current = line;
          }}
          sidebarCollapsed={sidebarCollapsed}
          onShowSidebar={() => {
            pendingSidebarFocusRef.current = 'hide';
            setSidebarCollapsed(false);
          }}
          showSidebarButtonRef={showSidebarButtonRef}
        />
      )}

      <DiagnosticsDrawer
        diagnostics={diagnostics}
        rawLogs={rawLogs}
        logSessionId={logSessionId}
        cacheStats={cacheStats}
        isOpen={drawerOpen}
        onToggle={() => setDrawerOpen((open) => !open)}
        onJumpToDiagnostic={jumpToSource}
        onClearCache={(scope) => void handleClearCache(scope)}
      />
    </div>
  );

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
      <Toolbar
        projects={projects}
        activeProject={activeProject.meta}
        projectFiles={projectFilePaths}
        compileStatus={schedulerSnapshot.status}
        compileStage={schedulerSnapshot.stage}
        compileStats={displayedResult?.stats ?? null}
        errorCount={errorCount}
        theme={theme}
        onBrandClick={onNavigateHome}
        onSelectProject={(projectId) => void handleSelectProject(projectId)}
        onCreateProject={() => void handleCreateProject()}
        onRenameProject={handleRenameProject}
        onDeleteProject={(projectId) => void handleDeleteProject(projectId)}
        onImportZip={(file) => void handleImportZip(file)}
        onExportZip={handleExportZip}
        onEngineChange={(engine: TexEngine) => {
          void updateProjectMeta((meta) => ({ ...meta, engine }), { forceCompile: true });
        }}
        onMainFileChange={(mainFile) => {
          void updateProjectMeta((meta) => ({ ...meta, mainFile }), { forceCompile: true });
        }}
        onAutoCompileChange={(autoCompile) => {
          void updateProjectMeta((meta) => ({ ...meta, autoCompile }));
        }}
        onCompile={(forceFullRebuild) => handleCompile(forceFullRebuild)}
        onCancel={handleCancelCompile}
        onToggleTheme={onToggleTheme}
        syncSnapshot={syncSnapshot}
        syncUsername={syncConfig?.username}
        onOpenSync={() => setSyncDialogOpen(true)}
        githubBinding={githubBinding}
        githubStatusTone={githubStatusTone}
        onOpenGitHub={() => setGithubDialogOpen(true)}
        onOpenProjects={onOpenProjects}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
      />

      <SplitWorkspace
        leftCollapsed={sidebarCollapsed}
        onResizingChange={setIsWorkspaceResizing}
        leftPane={
          <FileTree
            key={activeProject.meta.id}
            files={activeProject.files}
            activePath={activePath}
            mainFile={activeProject.meta.mainFile}
            onSelectFile={handleSelectFile}
            onCreateFile={handleCreateFile}
            onCreateFolder={handleCreateFolder}
            onRenamePath={handleRenamePath}
            onDeletePath={handleDeletePath}
            onUploadFiles={handleUploadFiles}
            onSetMainFile={(mainFile) => {
              void updateProjectMeta((meta) => ({ ...meta, mainFile }), { forceCompile: true });
            }}
            onCollapseSidebar={() => {
              pendingSidebarFocusRef.current = 'show';
              setSidebarCollapsed(true);
            }}
            hideSidebarButtonRef={hideSidebarButtonRef}
          />
        }
        centerPane={centerPane}
        rightPane={
          <PdfPreviewPane
            pdfBytes={displayedPdf}
            syncTexDoc={syncTexDoc}
            highlightTarget={highlightTarget}
            isCompiling={isCompiling}
            isResizing={isWorkspaceResizing}
            onInverseJump={jumpToSource}
            onDownloadPdf={handleDownloadPdf}
            onRetryCompile={() => handleCompile(false)}
          />
        }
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

      <GitHubProjectDialog
        open={githubDialogOpen}
        project={activeProject}
        binding={githubBinding}
        connection={githubConfig}
        remoteAhead={githubRemoteAhead}
        onClose={() => setGithubDialogOpen(false)}
        onSaveConnection={handleSaveGitHubConnection}
        onDisconnectConnection={handleDisconnectGitHubConnection}
        onTestToken={handleTestGitHubToken}
        onListRepos={handleListGitHubRepos}
        onListBranches={handleListGitHubBranches}
        onLink={handleLinkGitHub}
        onUnlink={handleUnlinkGitHub}
        onPull={handlePullGitHub}
        onPush={handlePushGitHub}
        onRefreshStatus={handleRefreshGitHubStatus}
        onCreateBranch={handleCreateGitHubBranch}
        onSwitchBranch={handleSwitchGitHubBranch}
        onOpenExistingProject={(projectId) => {
          setGithubDialogOpen(false);
          void handleSelectProject(projectId);
        }}
      />

      <EditorCommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        files={projectFilePaths}
        projects={projects}
        activeProjectId={activeProject.meta.id}
        engine={activeProject.meta.engine}
        theme={theme}
        onSelectFile={handleSelectFile}
        onSelectProject={(projectId) => void handleSelectProject(projectId)}
        onEngineChange={(engine) => {
          void updateProjectMeta((meta) => ({ ...meta, engine }), { forceCompile: true });
        }}
        onCompile={(forceFullRebuild) => handleCompile(forceFullRebuild)}
        onJumpToPdf={() => {
          if (activePath) {
            handleSyncTexForward(activePath, cursorLineRef.current);
          }
        }}
        onOpenGitHub={() => setGithubDialogOpen(true)}
        onOpenSync={() => setSyncDialogOpen(true)}
        onToggleDiagnostics={() => setDrawerOpen((open) => !open)}
        onToggleSidebar={() => setSidebarCollapsed((prev) => !prev)}
        onToggleTheme={onToggleTheme}
        onNavigate={(path) => {
          if (path === '/') onNavigateHome();
          else if (path === '/projects') {
            if (onOpenProjects) onOpenProjects();
            else navigate('/projects');
          } else navigate('/docs');
        }}
      />
    </div>
  );
}

export function EditorPage(props: EditorPageProps) {
  const [isNarrowViewport, setIsNarrowViewport] = useState<boolean>(readIsNarrowViewport);
  const [continueOnNarrow, setContinueOnNarrow] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const query = window.matchMedia('(max-width: 1023px)');
    const handleChange = () => {
      setIsNarrowViewport(query.matches);
    };
    handleChange();
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  if (isNarrowViewport && !continueOnNarrow) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 py-12 text-foreground">
        <Card className="w-full max-w-md rounded-3xl border border-border-subtle bg-card shadow-[var(--shadow-lg)] ring-0">
          <CardContent className="p-2">
            <Empty className="border-none p-6">
              <EmptyHeader>
                <EmptyMedia
                  variant="icon"
                  className="size-12 rounded-2xl border border-border-subtle bg-primary text-accent-foreground"
                >
                  <Desktop weight="duotone" className="size-6" aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle className="font-display text-2xl font-normal tracking-[-0.02em]">
                  <h1>Use a wider screen</h1>
                </EmptyTitle>
                <EmptyDescription>
                  TeXys shows your files, code, and PDF side by side. It works best on screens 1024
                  px wide or larger.
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent className="sm:flex-row sm:justify-center">
                <Button type="button" size="lg" onClick={props.onNavigateHome}>
                  <ArrowLeft data-icon="inline-start" aria-hidden="true" />
                  <span>Back to Home</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  onClick={() => setContinueOnNarrow(true)}
                  className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                >
                  Continue anyway
                </Button>
              </EmptyContent>
            </Empty>
          </CardContent>
        </Card>
      </main>
    );
  }

  return (
    <ToastProvider>
      <EditorWorkspace {...props} />
    </ToastProvider>
  );
}

export default EditorPage;
