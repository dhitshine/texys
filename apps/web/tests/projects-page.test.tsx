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

const storeState = vi.hoisted(() => ({
  projects: new Map<string, ProjectData>(),
  syncStates: new Map<string, ProjectSyncState>(),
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

beforeEach(async () => {
  vi.clearAllMocks();
  installMemoryLocalStorage();
  syncMocks.listeners.clear();
  syncMocks.snapshot = { state: 'idle', message: '', lastSyncedAt: null, conflictCount: 0 };
  syncMocks.engineSyncAll.mockReset();
  syncMocks.engineSyncAll.mockResolvedValue(EMPTY_SUMMARY);
  syncMocks.testConnection.mockResolvedValue(undefined);
  await seedDashboardData();
});

afterEach(() => {
  cleanup();
});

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
    await user.click(screen.getByRole('button', { name: /conflicts/i }));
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

    await user.clear(screen.getByLabelText('Search projects'));
    await user.selectOptions(screen.getByLabelText('Sort projects'), 'name-asc');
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
    await user.selectOptions(screen.getByLabelText('TeX engine'), 'xelatex');
    await user.click(screen.getByRole('button', { name: /create & open/i }));

    await waitFor(() => {
      expect(onOpenProject).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Quantum Thesis')).toBeInTheDocument();
    });

    // Rename inline
    await user.click(screen.getByRole('button', { name: 'Rename Synced Paper' }));
    const renameInput = screen.getByLabelText('Rename project');
    await user.clear(renameInput);
    await user.type(renameInput, 'Final Paper');
    await user.click(screen.getByRole('button', { name: 'Save project name' }));
    await waitFor(() => {
      expect(screen.getByText('Final Paper')).toBeInTheDocument();
    });

    // Duplicate project
    await user.click(screen.getByRole('button', { name: 'Duplicate Final Paper' }));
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
    await user.click(screen.getByRole('button', { name: 'Delete imported-lab' }));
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
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(3);
    });

    // Inline rename Escape cancels and returns focus to Rename trigger
    const renameTrigger = screen.getByRole('button', { name: 'Rename Synced Paper' });
    await user.click(renameTrigger);
    expect(screen.getByLabelText('Rename project')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByLabelText('Rename project')).not.toBeInTheDocument();
      expect(renameTrigger).toHaveFocus();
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

    // Delete dialog Escape restores focus to Delete trigger
    const deleteTrigger = screen.getByRole('button', { name: 'Delete Synced Paper' });
    await user.click(deleteTrigger);
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(deleteTrigger).toHaveFocus();
    });

    // Deleting a synced project preserves SyncStateStore so remote tombstones fire on next sync
    await user.click(deleteTrigger);
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: /delete project/i }),
    );
    await waitFor(() => {
      expect(storeState.projects.has('proj-synced')).toBe(false);
    });
    expect(storeState.syncStates.has('proj-synced')).toBe(true);

    // Export button triggers download without error
    await user.click(screen.getByRole('button', { name: 'Export Diverged Notes as ZIP' }));
    await waitFor(() => {
      expect(screen.getByText(/Exported "Diverged Notes\.zip"/i)).toBeInTheDocument();
    });

    // Deleting down to 1 remaining project disables the final Delete button
    await user.click(screen.getByRole('button', { name: 'Delete Diverged Notes' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: /delete project/i }),
    );
    await waitFor(() => {
      expect(screen.getAllByRole('article')).toHaveLength(1);
    });
    expect(screen.getByRole('button', { name: 'Delete Unicode Monograph' })).toBeDisabled();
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

    await act(async () => {
      resolveSync({ ...EMPTY_SUMMARY, errors: [{ projectId: 'p1', message: 'Stale error' }] });
    });
    expect(screen.queryByText('Stale error')).not.toBeInTheDocument();
  });
});
