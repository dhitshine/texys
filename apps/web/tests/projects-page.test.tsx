// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { sha256Hex } from '@texys/compiler-core';
import { strToU8, zipSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubBindingStore } from '../src/services/github-binding-store';
import type { GitHubImportResult, GitHubRepositoryBinding } from '../src/services/github-types';
import type { SyncStateStore } from '../src/services/sync-state';
import type { ProjectSyncState, SyncSnapshot, SyncSummary } from '../src/services/sync-types';
import type {
  ProjectData,
  ProjectFileEntry,
  ProjectMeta,
  ProjectStore,
} from '../src/store/project-db';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const SYNC_CONFIG_KEY = 'texys-webdav-config-v1';
const GITHUB_CONFIG_KEY = 'texys-github-config-v1';

const storeState = vi.hoisted(() => ({
  projects: new Map<string, ProjectData>(),
  syncStates: new Map<string, ProjectSyncState>(),
  githubBindings: new Map<string, GitHubRepositoryBinding>(),
  listProjectsSpy: vi.fn(),
  ensureSeededSpy: vi.fn(),
}));

const githubMocks = vi.hoisted(() => ({
  validateToken: vi.fn(),
  listUserRepos: vi.fn(),
  listBranches: vi.fn(),
  importRepository: vi.fn(),
  bindingDelete: vi.fn(),
}));

const syncMocks = vi.hoisted(() => ({
  snapshot: {
    state: 'idle' as SyncSnapshot['state'],
    message: '',
    lastSyncedAt: null as number | null,
    conflictCount: 0,
  },
  listeners: new Set<() => void>(),
  engineSyncAll: vi.fn(),
  engineDispose: vi.fn(),
  schedulerSchedule: vi.fn(),
  schedulerCancel: vi.fn(),
  testConnection: vi.fn(),
}));

vi.mock('../src/store/project-db', () => ({
  createProjectStore: (): ProjectStore => ({
    async listProjects(): Promise<ProjectMeta[]> {
      storeState.listProjectsSpy();
      return Array.from(storeState.projects.values())
        .map((p) => ({ ...p.meta }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
    async getProject(id: string): Promise<ProjectData | null> {
      const found = storeState.projects.get(id);
      if (!found) return null;
      return { meta: { ...found.meta }, files: { ...found.files } };
    },
    async saveProject(project: ProjectData): Promise<void> {
      storeState.projects.set(project.meta.id, {
        meta: { ...project.meta },
        files: { ...project.files },
      });
    },
    async upsertFile(projectId, path, content, isBinary = false): Promise<ProjectFileEntry> {
      const entry: ProjectFileEntry = {
        content,
        hash: await sha256Hex(content),
        isBinary,
      };
      const proj = storeState.projects.get(projectId);
      if (proj) {
        proj.files[path] = entry;
        proj.meta.updatedAt = Date.now();
      }
      return entry;
    },
    async deleteFile(projectId, path): Promise<void> {
      const proj = storeState.projects.get(projectId);
      if (proj) {
        delete proj.files[path];
        proj.meta.updatedAt = Date.now();
      }
    },
    async renamePath(): Promise<void> {},
    async deleteProject(id: string): Promise<void> {
      storeState.projects.delete(id);
    },
    async ensureSeeded(): Promise<ProjectMeta[]> {
      storeState.ensureSeededSpy();
      return Array.from(storeState.projects.values())
        .map((p) => ({ ...p.meta }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
  }),
}));

vi.mock('../src/services/sync-state', () => ({
  createSyncStateStore: (): SyncStateStore => ({
    async get(projectId) {
      return storeState.syncStates.get(projectId) ?? null;
    },
    async put(state) {
      storeState.syncStates.set(state.projectId, {
        ...state,
        syncedHashes: { ...state.syncedHashes },
      });
    },
    async delete(projectId) {
      storeState.syncStates.delete(projectId);
    },
    async list() {
      return Array.from(storeState.syncStates.values()).map((s) => ({
        ...s,
        syncedHashes: { ...s.syncedHashes },
      }));
    },
    async clear() {
      storeState.syncStates.clear();
    },
  }),
}));

vi.mock('../src/services/github-binding-store', () => ({
  createGitHubBindingStore: (): GitHubBindingStore => ({
    async get(projectId) {
      const found = storeState.githubBindings.get(projectId);
      return found ? { ...found, syncedHashes: { ...found.syncedHashes } } : null;
    },
    async put(binding) {
      storeState.githubBindings.set(binding.projectId, {
        ...binding,
        syncedHashes: { ...binding.syncedHashes },
      });
    },
    async delete(projectId) {
      githubMocks.bindingDelete(projectId);
      storeState.githubBindings.delete(projectId);
    },
    async list() {
      return Array.from(storeState.githubBindings.values()).map((b) => ({
        ...b,
        syncedHashes: { ...b.syncedHashes },
      }));
    },
    async listBoundProjectIds() {
      return new Set(storeState.githubBindings.keys());
    },
    async findConflict() {
      return null;
    },
    async clear() {
      storeState.githubBindings.clear();
    },
  }),
}));

vi.mock('../src/services/github-client', () => ({
  createGitHubClient: vi.fn(() => ({
    hasToken: () => true,
    validateToken: () => githubMocks.validateToken(),
    listUserRepos: () => githubMocks.listUserRepos(),
    listBranches: (owner: string, repo: string) => githubMocks.listBranches(owner, repo),
  })),
}));

vi.mock('../src/services/github-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/github-sync')>();
  return {
    ...actual,
    createGitHubSyncService: vi.fn(() => ({
      importRepository: (input: {
        owner: string;
        repo: string;
        branch: string;
        basePath?: string;
        projectName?: string;
      }) => githubMocks.importRepository(input),
    })),
  };
});

vi.mock('../src/services/webdav-client', () => ({
  createWebDavClient: vi.fn(() => ({
    testConnection: () => syncMocks.testConnection(),
    ensureDirectory: vi.fn(),
    getText: vi.fn(),
    getBytes: vi.fn(),
    putFile: vi.fn(),
    deleteFile: vi.fn(),
  })),
}));

vi.mock('../src/services/webdav-sync', () => ({
  createConfiguredWebDavSyncEngine: vi.fn(() => ({
    getSnapshot: () => syncMocks.snapshot,
    subscribe: (listener: () => void) => {
      syncMocks.listeners.add(listener);
      return () => syncMocks.listeners.delete(listener);
    },
    syncAll: () => syncMocks.engineSyncAll(),
    dispose: () => syncMocks.engineDispose(),
  })),
  createDebouncedSyncScheduler: vi.fn(() => ({
    schedule: () => syncMocks.schedulerSchedule(),
    cancel: () => syncMocks.schedulerCancel(),
  })),
}));

import { ProjectsPage } from '../src/pages/ProjectsPage';

function installMemoryLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (key: string) => store.get(key) ?? null,
      key: (index: number) => Array.from(store.keys())[index] ?? null,
      removeItem: (key: string) => {
        store.delete(key);
      },
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
    },
  });
  return store;
}

const EMPTY_SUMMARY: SyncSummary = {
  pushedProjects: 0,
  pulledProjects: 0,
  conflictCount: 0,
  errors: [],
  changedProjectIds: [],
  syncedAt: 5000,
};

async function seedDashboardData() {
  storeState.projects.clear();
  storeState.syncStates.clear();
  storeState.githubBindings.clear();

  const paperTex = '\\documentclass{article}\n\\begin{document}\nPaper\n\\end{document}\n';
  const paperHash = await sha256Hex(paperTex);
  storeState.projects.set('proj-synced', {
    meta: {
      id: 'proj-synced',
      name: 'Synced Paper',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 1000,
      updatedAt: 3000,
    },
    files: {
      'main.tex': { content: paperTex, hash: paperHash, isBinary: false },
    },
  });
  storeState.syncStates.set('proj-synced', {
    projectId: 'proj-synced',
    syncedHashes: { 'main.tex': paperHash },
    lastSyncedAt: 4000,
  });

  const draftTex = '\\documentclass{article}\n\\begin{document}\nDraft\n\\end{document}\n';
  const draftHash = await sha256Hex(draftTex);
  storeState.projects.set('proj-unsynced', {
    meta: {
      id: 'proj-unsynced',
      name: 'Unicode Monograph',
      engine: 'xelatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 1000,
      updatedAt: 2000,
    },
    files: {
      'main.tex': { content: draftTex, hash: draftHash, isBinary: false },
    },
  });

  const conflictTex = '\\documentclass{article}\n\\begin{document}\nConflict\n\\end{document}\n';
  const conflictHash = await sha256Hex(conflictTex);
  storeState.projects.set('proj-conflict', {
    meta: {
      id: 'proj-conflict',
      name: 'Diverged Notes',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 1000,
      updatedAt: 2500,
    },
    files: {
      'main.tex': { content: conflictTex, hash: conflictHash, isBinary: false },
      'main.conflict-20261228140000.tex': {
        content: conflictTex,
        hash: conflictHash,
        isBinary: false,
      },
    },
  });
  storeState.syncStates.set('proj-conflict', {
    projectId: 'proj-conflict',
    syncedHashes: {
      'main.tex': conflictHash,
      'main.conflict-20261228140000.tex': conflictHash,
    },
    lastSyncedAt: 3500,
  });
}

function installMatchMediaStub(): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  installMemoryLocalStorage();
  installMatchMediaStub();
  syncMocks.listeners.clear();
  syncMocks.snapshot = { state: 'idle', message: '', lastSyncedAt: null, conflictCount: 0 };
  syncMocks.engineSyncAll.mockReset();
  syncMocks.engineSyncAll.mockResolvedValue(EMPTY_SUMMARY);
  syncMocks.testConnection.mockResolvedValue(undefined);
  githubMocks.validateToken.mockReset();
  githubMocks.validateToken.mockResolvedValue({ username: 'octocat' });
  githubMocks.listUserRepos.mockReset();
  githubMocks.listUserRepos.mockResolvedValue([]);
  githubMocks.listBranches.mockReset();
  githubMocks.listBranches.mockResolvedValue([{ name: 'main', sha: 'abc123', protected: false }]);
  githubMocks.importRepository.mockReset();
  githubMocks.bindingDelete.mockReset();
  await seedDashboardData();
});

afterEach(() => {
  cleanup();
});

async function openCardMenuAction(
  user: ReturnType<typeof userEvent.setup>,
  projectName: string,
  actionName: string | RegExp,
): Promise<void> {
  await user.click(screen.getByRole('button', { name: `Actions for ${projectName}` }));
  await user.click(await screen.findByRole('menuitem', { name: actionName }));
}

describe('ProjectsPage', () => {
  it('renders connected WebDAV user identity, per-project sync states, and accessible UI with zero emojis or raw hex', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/remote.php/dav/files/alice',
        username: 'alice',
        password: 'app-password',
        autoSync: false,
      }),
    );

    const onOpenProject = vi.fn();
    const { container } = render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={onOpenProject}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Synced Paper')).toBeInTheDocument();
    });

    // Connected account identity displayed
    expect(screen.getAllByText('alice').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('cloud.example')).toBeInTheDocument();

    // Per-project sync status badges
    const articles = screen.getAllByRole('article');
    expect(articles).toHaveLength(3);
    expect(within(articles[0]!).getByText('Synced')).toBeInTheDocument();
    expect(within(articles[1]!).getByText('Conflict (1)')).toBeInTheDocument();
    expect(within(articles[2]!).getByText('Unsynced')).toBeInTheDocument();

    // Clicking Open launches the chosen project in editor
    fireEvent.click(within(articles[0]!).getByRole('button', { name: /open/i }));
    expect(onOpenProject).toHaveBeenCalledWith('proj-synced');

    // Zero emojis and explicit aria-label on every icon-only button
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);
    for (const btn of container.querySelectorAll('button')) {
      if (!(btn.textContent ?? '').trim()) {
        expect((btn.getAttribute('aria-label') ?? '').trim().length).toBeGreaterThan(0);
      }
    }

    // Zero raw hex literals in ProjectsPage source
    const source = readFileSync(resolve(process.cwd(), 'src/pages/ProjectsPage.tsx'), 'utf8');
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('supports filtering, searching, sorting, and removing conflict copies', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-password',
        autoSync: false,
      }),
    );

    render(
      <ProjectsPage
        theme="dark"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Diverged Notes')).toBeInTheDocument();
    });

    // Filter by Conflicts
    const filterGroup = screen.getByRole('group', { name: 'Project filters' });
    await user.click(within(filterGroup).getByRole('button', { name: /conflicts/i }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText('main.conflict-20261228140000.tex')).toBeInTheDocument();

    // Remove the conflict copy
    await user.click(
      screen.getByRole('button', {
        name: /remove conflict copy main\.conflict-20261228140000\.tex/i,
      }),
    );
    await waitFor(() => {
      expect(
        storeState.projects.get('proj-conflict')!.files['main.conflict-20261228140000.tex'],
      ).toBeUndefined();
    });

    // Reset filter & search
    await user.click(screen.getByRole('button', { name: /reset filters/i }));
    expect(screen.getAllByRole('article')).toHaveLength(3);

    await user.type(screen.getByLabelText('Search projects'), 'monograph');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByText('Unicode Monograph')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    await user.click(screen.getByLabelText('Sort projects'));
    await user.click(await screen.findByRole('option', { name: 'Name (A–Z)' }));
    const orderedHeadings = screen
      .getAllByRole('article')
      .map((card) => within(card).getByRole('heading', { level: 2 }).textContent);
    expect(orderedHeadings).toEqual(['Diverged Notes', 'Synced Paper', 'Unicode Monograph']);
  });

  it('supports creating, renaming, duplicating, importing ZIP, and deleting projects', async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={onOpenProject}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Synced Paper')).toBeInTheDocument();
    });

    // Local-only mode shows Local workspace
    expect(screen.getByText('Local workspace')).toBeInTheDocument();

    // Create new XeLaTeX project
    await user.click(screen.getByRole('button', { name: /new project/i }));
    await user.type(screen.getByLabelText('Project name'), 'Quantum Thesis');
    await user.click(screen.getByLabelText('TeX engine'));
    await user.click(await screen.findByRole('option', { name: 'XeLaTeX' }));
    await user.click(screen.getByRole('button', { name: /create & open/i }));

    await waitFor(() => {
      expect(onOpenProject).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Quantum Thesis')).toBeInTheDocument();
    });

    // Rename inline via card actions menu
    await openCardMenuAction(user, 'Synced Paper', 'Rename');
    const renameInput = screen.getByLabelText('Rename project');
    await user.clear(renameInput);
    await user.type(renameInput, 'Final Paper');
    await user.click(screen.getByRole('button', { name: 'Save project name' }));
    await waitFor(() => {
      expect(screen.getByText('Final Paper')).toBeInTheDocument();
    });

    // Duplicate project
    await openCardMenuAction(user, 'Final Paper', 'Duplicate');
    await waitFor(() => {
      expect(screen.getByText('Final Paper (Copy)')).toBeInTheDocument();
    });

    // Import ZIP
    const zipBytes = zipSync({
      'imported-lab/main.tex': strToU8(
        '\\documentclass{article}\n\\begin{document}\nLab\n\\end{document}\n',
      ),
    });
    const zipFile = new File([new Uint8Array(zipBytes)], 'imported-lab.zip', {
      type: 'application/zip',
    });
    await user.upload(screen.getByLabelText('Import project ZIP file'), zipFile);
    await waitFor(() => {
      expect(screen.getByText('imported-lab')).toBeInTheDocument();
    });

    // Delete with confirmation dialog
    await openCardMenuAction(user, 'imported-lab', 'Delete');
    const dialog = screen.getByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: /delete project/i }));
    await waitFor(() => {
      expect(screen.queryByText('imported-lab')).not.toBeInTheDocument();
    });
  });

  it('runs manual sync, surfaces per-project sync errors, and disconnects cleanly via SyncDialog', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-password',
        autoSync: false,
      }),
    );

    syncMocks.engineSyncAll.mockResolvedValueOnce({
      ...EMPTY_SUMMARY,
      pushedProjects: 1,
      errors: [{ projectId: 'proj-unsynced', message: 'HTTP 500 on manifest PUT' }],
    });

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Unicode Monograph')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync all projects' }));
    });

    await waitFor(() => {
      expect(screen.getByText('HTTP 500 on manifest PUT')).toBeInTheDocument();
      expect(screen.getByText('Sync error')).toBeInTheDocument();
    });

    // Open SyncDialog and disconnect
    await user.click(screen.getByRole('button', { name: /sync settings/i }));
    expect(screen.getByRole('heading', { name: 'WebDAV sync' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const disconnectDialog = await screen.findByRole('alertdialog');
    await user.click(within(disconnectDialog).getByRole('button', { name: 'Disconnect WebDAV' }));

    await waitFor(() => {
      expect(window.localStorage.getItem(SYNC_CONFIG_KEY)).toBeNull();
      expect(screen.getByText('Local workspace')).toBeInTheDocument();
    });
  });

  it('resets hidden filters on connect/disconnect, repairs mainFile on conflict removal, and manages modal/rename focus', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-password',
        autoSync: false,
      }),
    );

    // Point proj-conflict mainFile directly at its conflict copy
    const conflicted = storeState.projects.get('proj-conflict')!;
    conflicted.meta.mainFile = 'main.conflict-20261228140000.tex';

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Synced Paper')).toBeInTheDocument();
    });

    // Removing conflict copy that was mainFile repairs meta.mainFile back to main.tex
    await user.click(
      screen.getByRole('button', {
        name: /remove conflict copy main\.conflict-20261228140000\.tex/i,
      }),
    );
    await waitFor(() => {
      expect(storeState.projects.get('proj-conflict')!.meta.mainFile).toBe('main.tex');
    });

    // Filter by Synced, then disconnect -> filter resets to All instead of stranding on empty state
    const filterGroup = screen.getByRole('group', { name: 'Project filters' });
    await user.click(within(filterGroup).getByRole('button', { name: /^synced/i }));
    expect(screen.getAllByRole('article')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /sync settings/i }));
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const disconnectDialog = await screen.findByRole('alertdialog');
    await user.click(within(disconnectDialog).getByRole('button', { name: 'Disconnect WebDAV' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(3);
    });

    // Inline rename Escape cancels and returns focus to the card actions menu trigger
    const actionsTrigger = screen.getByRole('button', { name: 'Actions for Synced Paper' });
    await openCardMenuAction(user, 'Synced Paper', 'Rename');
    expect(screen.getByLabelText('Rename project')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByLabelText('Rename project')).not.toBeInTheDocument();
      expect(actionsTrigger).toHaveFocus();
    });

    // New project dialog Escape restores focus to trigger
    const newProjectBtn = screen.getByRole('button', { name: /new project/i });
    await user.click(newProjectBtn);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(newProjectBtn).toHaveFocus();
    });

    // Delete dialog Escape restores focus to the card actions menu trigger
    await openCardMenuAction(user, 'Synced Paper', 'Delete');
    expect(screen.getByRole('alertdialog')).toHaveAttribute('aria-modal', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(actionsTrigger).toHaveFocus();
    });

    // Deleting a synced project preserves SyncStateStore so remote tombstones fire on next sync
    await openCardMenuAction(user, 'Synced Paper', 'Delete');
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: /delete project/i }),
    );
    await waitFor(() => {
      expect(storeState.projects.has('proj-synced')).toBe(false);
    });
    expect(storeState.syncStates.has('proj-synced')).toBe(true);

    // Export button triggers download without error
    await openCardMenuAction(user, 'Diverged Notes', 'Export .zip');
    await waitFor(() => {
      expect(screen.getByText(/Exported "Diverged Notes\.zip"/i)).toBeInTheDocument();
    });

    // Deleting down to 1 remaining project disables the final Delete menu item
    await openCardMenuAction(user, 'Diverged Notes', 'Delete');
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: /delete project/i }),
    );
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(1);
    });
    await user.click(screen.getByRole('button', { name: 'Actions for Unicode Monograph' }));
    expect(await screen.findByRole('menuitem', { name: 'Delete' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
  });

  it('shows empty workspace state when sync removes all local projects and ignores stale sync after disconnect', async () => {
    const user = userEvent.setup();
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-password',
        autoSync: false,
      }),
    );

    syncMocks.engineSyncAll.mockImplementationOnce(async () => {
      storeState.projects.clear();
      storeState.syncStates.clear();
      return {
        ...EMPTY_SUMMARY,
        changedProjectIds: ['proj-synced', 'proj-unsynced', 'proj-conflict'],
      };
    });

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Synced Paper')).toBeInTheDocument();
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sync all projects' }));
    });

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: 'No projects yet' }),
      ).toBeInTheDocument();
    });

    // Stale in-flight sync after disconnect must not display toasts or errors
    let resolveSync!: (summary: SyncSummary) => void;
    syncMocks.engineSyncAll.mockReturnValueOnce(
      new Promise<SyncSummary>((res) => {
        resolveSync = res;
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Sync all projects' }));
    await user.click(screen.getByRole('button', { name: /sync settings/i }));
    await user.click(screen.getByRole('button', { name: 'Disconnect' }));
    const disconnectDialog = await screen.findByRole('alertdialog');
    await user.click(within(disconnectDialog).getByRole('button', { name: 'Disconnect WebDAV' }));

    await act(async () => {
      resolveSync({ ...EMPTY_SUMMARY, errors: [{ projectId: 'p1', message: 'Stale error' }] });
    });
    expect(screen.queryByText('Stale error')).not.toBeInTheDocument();
  });

  it('renders Import from GitHub next to Import .zip and New project, imports a repo, shows distinct GitHub badge, and opens existing project on conflict', async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();

    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-password',
        autoSync: false,
      }),
    );
    window.localStorage.setItem(
      GITHUB_CONFIG_KEY,
      JSON.stringify({
        token: 'ghp_test',
        username: 'octocat',
        validatedAt: 1000,
      }),
    );

    const importedTex = '\\documentclass{article}\n\\begin{document}\nGitHub\n\\end{document}\n';
    const importedHash = await sha256Hex(importedTex);
    githubMocks.importRepository.mockImplementationOnce(
      async (input: {
        owner: string;
        repo: string;
        branch: string;
        basePath?: string;
        projectName?: string;
      }): Promise<GitHubImportResult> => {
        const meta: ProjectMeta = {
          id: 'proj-gh-imported',
          name: input.projectName || input.repo,
          engine: 'pdflatex',
          mainFile: 'main.tex',
          autoCompile: true,
          createdAt: 6000,
          updatedAt: 6000,
        };
        const binding: GitHubRepositoryBinding = {
          projectId: meta.id,
          owner: input.owner,
          repo: input.repo,
          branch: input.branch,
          basePath: input.basePath ?? '',
          lastCommitSha: 'sha-1',
          lastCheckedRemoteSha: 'sha-1',
          syncedHashes: { 'main.tex': importedHash },
          lastSyncedAt: 6000,
        };
        storeState.projects.set(meta.id, {
          meta,
          files: { 'main.tex': { content: importedTex, hash: importedHash, isBinary: false } },
        });
        storeState.githubBindings.set(meta.id, binding);
        return {
          meta,
          binding,
          importedFiles: ['main.tex'],
          skippedFiles: [],
        };
      },
    );

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={onOpenProject}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Synced Paper')).toBeInTheDocument();
    });

    const importGitHubBtn = screen.getByRole('button', { name: /import from github/i });
    const importZipBtn = screen.getByRole('button', { name: /import \.zip/i });
    const newProjectBtn = screen.getByRole('button', { name: /new project/i });
    expect(importGitHubBtn.parentElement).toBe(importZipBtn.parentElement);
    expect(importZipBtn.parentElement).toBe(newProjectBtn.parentElement);

    await user.click(importGitHubBtn);
    const dialog = screen.getByRole('dialog');
    await user.type(
      within(dialog).getByLabelText(/github url or owner\/repo/i),
      'https://github.com/acme/paper-repo',
    );
    await waitFor(() => {
      expect(githubMocks.listBranches).toHaveBeenCalledWith('acme', 'paper-repo');
    });
    await user.click(within(dialog).getByRole('button', { name: /import repository/i }));

    await waitFor(() => {
      expect(githubMocks.importRepository).toHaveBeenCalledWith({
        owner: 'acme',
        repo: 'paper-repo',
        branch: 'main',
        basePath: '',
      });
      expect(within(dialog).getByRole('status')).toHaveTextContent(/repository imported/i);
    });

    await user.click(within(dialog).getByRole('button', { name: 'Close' }));

    await waitFor(() => {
      expect(screen.getByText('paper-repo')).toBeInTheDocument();
    });

    const ghCard = screen.getByRole('heading', { level: 2, name: 'paper-repo' }).closest('article');
    expect(ghCard).not.toBeNull();
    expect(within(ghCard!).getByText('acme/paper-repo@main')).toBeInTheDocument();
    expect(within(ghCard!).getByText('GitHub · Up to date')).toBeInTheDocument();
    expect(within(ghCard!).queryByText('Synced')).not.toBeInTheDocument();

    const webdavCard = screen
      .getByRole('heading', { level: 2, name: 'Synced Paper' })
      .closest('article');
    expect(webdavCard).not.toBeNull();
    expect(within(webdavCard!).getByText('Synced')).toBeInTheDocument();
    expect(within(webdavCard!).queryByText(/GitHub ·/)).not.toBeInTheDocument();

    // Conflict during import offers Open existing project, closing dialog and navigating
    githubMocks.importRepository.mockRejectedValueOnce(
      new Error('"acme/paper-repo@main" is already bound to local project "proj-synced".'),
    );
    await user.click(importGitHubBtn);
    const conflictDialog = screen.getByRole('dialog');
    await user.type(
      within(conflictDialog).getByLabelText(/github url or owner\/repo/i),
      'https://github.com/acme/paper-repo',
    );
    await waitFor(() => {
      expect(within(conflictDialog).getByLabelText('Branch')).toHaveTextContent('main');
    });
    await user.click(within(conflictDialog).getByRole('button', { name: /import repository/i }));

    const openExistingBtn = await within(conflictDialog).findByRole('button', {
      name: /open existing project/i,
    });
    await user.click(openExistingBtn);
    expect(onOpenProject).toHaveBeenCalledWith('proj-synced');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens GitHub Connection modal from the header alongside Connect sync and renders all GitHub badge states', async () => {
    const user = userEvent.setup();

    const baseTex = '\\documentclass{article}\n\\begin{document}\nBase\n\\end{document}\n';
    const baseHash = await sha256Hex(baseTex);
    const dirtyTex = '\\documentclass{article}\n\\begin{document}\nEdited\n\\end{document}\n';
    const dirtyHash = await sha256Hex(dirtyTex);

    storeState.projects.clear();
    storeState.syncStates.clear();
    storeState.projects.set('gh-clean', {
      meta: {
        id: 'gh-clean',
        name: 'Clean Repo',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 5000,
      },
      files: { 'main.tex': { content: baseTex, hash: baseHash, isBinary: false } },
    });
    storeState.githubBindings.set('gh-clean', {
      projectId: 'gh-clean',
      owner: 'org',
      repo: 'clean',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-1',
      syncedHashes: { 'main.tex': baseHash },
      lastSyncedAt: 4000,
    });

    storeState.projects.set('gh-dirty', {
      meta: {
        id: 'gh-dirty',
        name: 'Dirty Repo',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 4000,
      },
      files: { 'main.tex': { content: dirtyTex, hash: dirtyHash, isBinary: false } },
    });
    storeState.githubBindings.set('gh-dirty', {
      projectId: 'gh-dirty',
      owner: 'org',
      repo: 'dirty',
      branch: 'feat/draft',
      basePath: '',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-1',
      syncedHashes: { 'main.tex': baseHash },
      lastSyncedAt: 3000,
    });

    storeState.projects.set('gh-ahead', {
      meta: {
        id: 'gh-ahead',
        name: 'Ahead Repo',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 3000,
      },
      files: { 'main.tex': { content: baseTex, hash: baseHash, isBinary: false } },
    });
    storeState.githubBindings.set('gh-ahead', {
      projectId: 'gh-ahead',
      owner: 'org',
      repo: 'ahead',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-2',
      syncedHashes: { 'main.tex': baseHash },
      lastSyncedAt: 2000,
    });

    storeState.projects.set('gh-conflict', {
      meta: {
        id: 'gh-conflict',
        name: 'Conflict Repo',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 2000,
      },
      files: {
        'main.tex': { content: baseTex, hash: baseHash, isBinary: false },
        'main.conflict-20261229120000.tex': { content: dirtyTex, hash: dirtyHash, isBinary: false },
      },
    });
    storeState.githubBindings.set('gh-conflict', {
      projectId: 'gh-conflict',
      owner: 'org',
      repo: 'conflict',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-1',
      syncedHashes: { 'main.tex': baseHash },
      lastSyncedAt: 1500,
    });

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Clean Repo')).toBeInTheDocument();
    });

    // Sidebar footer has GitHub connection button alongside WebDAV Connect sync
    const sidebarFooter = document.querySelector('[data-slot="sidebar-footer"]') as HTMLElement;
    expect(sidebarFooter).not.toBeNull();
    expect(
      within(sidebarFooter).getByRole('button', { name: /connect sync/i }),
    ).toBeInTheDocument();
    const ghButton = within(sidebarFooter).getByRole('button', { name: /^github$/i });

    // Without PAT, read-only GitHub cards preserve Unsynced and Remote ahead visibility alongside Read-only
    const cleanCard = screen
      .getByRole('heading', { level: 2, name: 'Clean Repo' })
      .closest('article')!;
    const dirtyCard = screen
      .getByRole('heading', { level: 2, name: 'Dirty Repo' })
      .closest('article')!;
    const aheadCard = screen
      .getByRole('heading', { level: 2, name: 'Ahead Repo' })
      .closest('article')!;
    const conflictCard = screen
      .getByRole('heading', { level: 2, name: 'Conflict Repo' })
      .closest('article')!;
    expect(within(cleanCard).getByText('GitHub · Read-only')).toBeInTheDocument();
    expect(within(dirtyCard).getByText('GitHub · Unsynced (read-only)')).toBeInTheDocument();
    expect(within(aheadCard).getByText('GitHub · Remote ahead (read-only)')).toBeInTheDocument();
    expect(within(conflictCard).getByText('GitHub · Conflict (1)')).toBeInTheDocument();

    // Connect GitHub PAT via modal
    await user.click(ghButton);
    const modal = screen.getByRole('dialog');
    expect(within(modal).getByRole('heading', { name: /github connection/i })).toBeInTheDocument();
    await user.type(within(modal).getByLabelText(/personal access token/i), 'github_pat_secret');
    await user.click(within(modal).getByRole('button', { name: /^save$/i }));

    await waitFor(() => {
      expect(window.localStorage.getItem(GITHUB_CONFIG_KEY)).toContain('octocat');
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    // All GitHub badge states render distinctly
    expect(within(cleanCard).getByText('GitHub · Up to date')).toBeInTheDocument();
    expect(within(cleanCard).getByText('org/clean@main')).toBeInTheDocument();
    expect(within(dirtyCard).getByText('GitHub · Unsynced')).toBeInTheDocument();
    expect(within(dirtyCard).getByText('org/dirty@feat/draft')).toBeInTheDocument();
    expect(within(aheadCard).getByText('GitHub · Remote ahead')).toBeInTheDocument();
    expect(within(aheadCard).getByText('org/ahead@main:paper')).toBeInTheDocument();
    expect(within(conflictCard).getByText('GitHub · Conflict (1)')).toBeInTheDocument();

    // Disconnect clears localStorage config and reverts cards to Read-only
    await user.click(
      within(sidebarFooter).getByRole('button', { name: /github connection \(@octocat\)/i }),
    );
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }),
    );
    const disconnectGitHubDialog = await screen.findByRole('alertdialog');
    await user.click(
      within(disconnectGitHubDialog).getByRole('button', { name: 'Disconnect GitHub' }),
    );
    await waitFor(() => {
      expect(window.localStorage.getItem(GITHUB_CONFIG_KEY)).toBeNull();
      expect(within(cleanCard).getByText('GitHub · Read-only')).toBeInTheDocument();
    });
  });

  it('duplicates a GitHub-bound project as an unbound local copy and deletes its binding only locally', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const boundTex = '\\documentclass{article}\n\\begin{document}\nBound\n\\end{document}\n';
    const boundHash = await sha256Hex(boundTex);
    storeState.projects.set('proj-gh', {
      meta: {
        id: 'proj-gh',
        name: 'Thesis Repo',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 5000,
      },
      files: { 'main.tex': { content: boundTex, hash: boundHash, isBinary: false } },
    });
    storeState.githubBindings.set('proj-gh', {
      projectId: 'proj-gh',
      owner: 'alice',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-1',
      syncedHashes: { 'main.tex': boundHash },
      lastSyncedAt: 5000,
    });

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Thesis Repo')).toBeInTheDocument();
    });

    await openCardMenuAction(user, 'Thesis Repo', 'Duplicate');
    await waitFor(() => {
      expect(screen.getByText('Thesis Repo (Copy)')).toBeInTheDocument();
    });

    const copyCard = screen
      .getByRole('heading', { level: 2, name: 'Thesis Repo (Copy)' })
      .closest('article')!;
    expect(within(copyCard).getByText('Local only')).toBeInTheDocument();
    expect(within(copyCard).queryByText(/alice\/thesis@main/)).not.toBeInTheDocument();
    expect(storeState.githubBindings.size).toBe(1);

    await openCardMenuAction(user, 'Thesis Repo', 'Delete');
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent(/remote GitHub repository will not be affected/i);
    await user.click(within(dialog).getByRole('button', { name: /delete project/i }));

    await waitFor(() => {
      expect(storeState.projects.has('proj-gh')).toBe(false);
      expect(storeState.githubBindings.has('proj-gh')).toBe(false);
    });
    expect(githubMocks.bindingDelete).toHaveBeenCalledWith('proj-gh');
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('refreshes local UI and shows warning toast when deleting a project succeeds but bindingStore.delete rejects', async () => {
    const user = userEvent.setup();
    githubMocks.bindingDelete.mockImplementationOnce(() => {
      throw new Error('Binding DB unavailable');
    });

    const tex = '\\documentclass{article}\n\\begin{document}\nBound\n\\end{document}\n';
    const hash = await sha256Hex(tex);
    storeState.projects.set('proj-gh-fail', {
      meta: {
        id: 'proj-gh-fail',
        name: 'Failing Binding Delete',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 5000,
      },
      files: { 'main.tex': { content: tex, hash, isBinary: false } },
    });
    storeState.githubBindings.set('proj-gh-fail', {
      projectId: 'proj-gh-fail',
      owner: 'alice',
      repo: 'paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-1',
      syncedHashes: { 'main.tex': hash },
      lastSyncedAt: 5000,
    });

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Failing Binding Delete')).toBeInTheDocument();
    });

    await openCardMenuAction(user, 'Failing Binding Delete', 'Delete');
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: /delete project/i }),
    );

    await waitFor(() => {
      expect(screen.queryByText('Failing Binding Delete')).not.toBeInTheDocument();
      expect(
        screen.getByText(/failed to remove its local GitHub binding metadata/i),
      ).toBeInTheDocument();
    });
    expect(storeState.projects.has('proj-gh-fail')).toBe(false);
  });

  it('filters by GitHub bound sidebar bucket and toggles between Grid and List views', async () => {
    const user = userEvent.setup();

    const tex = '\\documentclass{article}\n\\begin{document}\nGH\n\\end{document}\n';
    const hash = await sha256Hex(tex);
    storeState.projects.set('proj-gh-bound', {
      meta: {
        id: 'proj-gh-bound',
        name: 'GitHub Paper',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 5000,
      },
      files: { 'main.tex': { content: tex, hash, isBinary: false } },
    });
    storeState.githubBindings.set('proj-gh-bound', {
      projectId: 'proj-gh-bound',
      owner: 'octo',
      repo: 'gh-paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      lastCheckedRemoteSha: 'sha-1',
      syncedHashes: { 'main.tex': hash },
      lastSyncedAt: 5000,
    });

    render(
      <ProjectsPage
        theme="dark"
        onToggleTheme={vi.fn()}
        onOpenProject={vi.fn()}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('GitHub Paper')).toBeInTheDocument();
    });

    // Grid view default, switch to List view and verify Item rows + persistence
    const gridToggle = screen.getByRole('button', { name: 'Grid view' });
    const listToggle = screen.getByRole('button', { name: 'List view' });
    expect(gridToggle).toHaveAttribute('aria-pressed', 'true');
    await user.click(listToggle);
    expect(listToggle).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('texys-projects-view-mode')).toBe('list');
    expect(document.querySelectorAll('[data-slot="item"]')).toHaveLength(4);

    // Filter by GitHub bound sidebar button
    const filterGroup = screen.getByRole('group', { name: 'Project filters' });
    await user.click(within(filterGroup).getByRole('button', { name: /github bound/i }));
    const visibleArticles = screen.getAllByRole('article');
    expect(visibleArticles).toHaveLength(1);
    expect(within(visibleArticles[0]!).getByText('GitHub Paper')).toBeInTheDocument();
    expect(within(visibleArticles[0]!).getByText('octo/gh-paper@main')).toBeInTheDocument();

    // Switch back to Grid view and verify Card layout
    await user.click(gridToggle);
    expect(gridToggle).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('texys-projects-view-mode')).toBe('grid');
    expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(1);

    // Slash shortcut focuses search input
    await user.keyboard('/');
    expect(screen.getByLabelText('Search projects')).toHaveFocus();
  });

  it('renders empty-first onboarding without auto-seeding, shows Docs link, and creates a project from the empty state', async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();
    storeState.projects.clear();
    storeState.syncStates.clear();
    storeState.githubBindings.clear();
    storeState.listProjectsSpy.mockClear();
    storeState.ensureSeededSpy.mockClear();

    render(
      <ProjectsPage
        theme="light"
        onToggleTheme={vi.fn()}
        onOpenProject={onOpenProject}
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 2, name: 'No projects yet' }),
      ).toBeInTheDocument();
    });

    expect(storeState.listProjectsSpy).toHaveBeenCalled();
    expect(storeState.ensureSeededSpy).not.toHaveBeenCalled();

    const emptyState = document.querySelector('[data-slot="empty"]') as HTMLElement;
    expect(emptyState).not.toBeNull();
    const emptyNewProjectBtn = within(emptyState).getByRole('button', { name: /new project/i });
    expect(within(emptyState).getByRole('button', { name: /import \.zip/i })).toBeInTheDocument();
    expect(
      within(emptyState).getByRole('button', { name: /import from github/i }),
    ).toBeInTheDocument();

    // Sticky header shows New project instead of Open Editor when there are no projects
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('button', { name: /new project/i })).toBeInTheDocument();
    expect(within(header).queryByRole('link', { name: 'Open Editor' })).not.toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: 'Open Editor' })).not.toBeInTheDocument();

    // Sidebar navigation link reads Docs and points to /docs
    const docsLink = screen.getByRole('link', { name: 'Docs' });
    expect(docsLink).toHaveAttribute('href', '/docs');

    // Create & Open from the empty state persists the project and opens it by its new ID
    await user.click(emptyNewProjectBtn);
    await user.type(screen.getByLabelText('Project name'), 'First Paper');
    await user.click(screen.getByRole('button', { name: /create & open/i }));

    await waitFor(() => {
      expect(onOpenProject).toHaveBeenCalledTimes(1);
    });
    const createdId = onOpenProject.mock.calls[0]![0] as string;
    expect(storeState.projects.get(createdId)?.meta.name).toBe('First Paper');
  });

  it('shows Open Editor in the sticky header for populated workspaces and opens the most recent project', async () => {
    const user = userEvent.setup();
    const onOpenProject = vi.fn();

    render(
      <ProjectsPage
        theme="dark"
        onToggleTheme={vi.fn()}
        onOpenProject={onOpenProject}
        onNavigateHome={vi.fn()}
      />,
    );

    // Header CTA stays hidden while loading so returning users never see a New project flash
    const header = screen.getByRole('banner');
    expect(within(header).queryByRole('button', { name: /new project/i })).not.toBeInTheDocument();
    expect(within(header).queryByRole('button', { name: 'Open Editor' })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Synced Paper')).toBeInTheDocument();
    });

    const openEditorBtn = within(header).getByRole('button', { name: 'Open Editor' });
    await user.click(openEditorBtn);
    expect(onOpenProject).toHaveBeenCalledWith('proj-synced');
  });
});
