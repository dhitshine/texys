import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { sha256Hex } from '@texys/compiler-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitHubRepositoryBinding } from '../src/services/github-types';
import type { SyncSummary } from '../src/services/sync-types';
import type {
  ProjectData,
  ProjectFileEntry,
  ProjectMeta,
  ProjectStore,
} from '../src/store/project-db';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const schedulerMocks = vi.hoisted(() => ({
  compileNow: vi.fn(),
  scheduleAutoCompile: vi.fn(),
  cancel: vi.fn(() => Promise.resolve()),
  dispose: vi.fn(),
}));

const syncMocks = vi.hoisted(() => ({
  schedulerCallback: null as (() => void | Promise<void>) | null,
  schedulerSchedule: vi.fn(),
  schedulerCancel: vi.fn(),
  engineSyncAll: vi.fn(),
  engineDispose: vi.fn(),
}));

const githubMocks = vi.hoisted(() => ({
  bindings: new Map<string, GitHubRepositoryBinding>(),
  bindingDeleteSpy: vi.fn(),
  checkRemoteStatus: vi.fn(),
  importRepository: vi.fn(),
  linkProject: vi.fn(),
  pullProject: vi.fn(),
  pushProject: vi.fn(),
  createBranch: vi.fn(),
  switchBranch: vi.fn(),
  unlinkProject: vi.fn(),
  validateToken: vi.fn(),
  listUserRepos: vi.fn(),
  listBranches: vi.fn(),
}));

const storeState = vi.hoisted(() => ({
  projects: new Map<string, ProjectData>(),
  saveProjectSpy: vi.fn(),
  upsertFileSpy: vi.fn(),
  renamePathSpy: vi.fn(),
  deleteFileSpy: vi.fn(),
  listProjectsSpy: vi.fn(),
  events: [] as string[],
  upsertHandler: null as
    | ((
        projectId: string,
        path: string,
        content: string | Uint8Array,
        isBinary?: boolean,
      ) => Promise<ProjectFileEntry>)
    | null,
}));

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  RenderingCancelledException: class RenderingCancelledException extends Error {},
  getDocument: vi.fn(),
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '',
}));

vi.mock('@texys/engine-wasm', () => ({
  WasmCompilerAdapter: class MockWasmCompilerAdapter {
    init() {
      return Promise.resolve();
    }
    getRuntimeKey() {
      return 'mock-runtime';
    }
    getRuntimeWarmupUrls() {
      return [];
    }
    syncProjectFiles() {
      return Promise.resolve();
    }
    compile() {
      return Promise.resolve({
        success: true,
        log: '',
        diagnostics: [],
        stats: {
          totalMs: 120,
          texMs: 100,
          bibtexMs: 0,
          passes: 1,
          formatCache: 'hit-ram',
          pdfCacheHit: false,
          fetchedPackages: [],
        },
      });
    }
    cancel() {
      return Promise.resolve();
    }
    clearCache() {
      return Promise.resolve();
    }
    getCacheStats() {
      return Promise.resolve({
        bundleBytes: 0,
        packageBytes: 0,
        formatBytes: 0,
        formatCount: 0,
        totalBytes: 0,
        offlineReady: false,
      });
    }
    dispose() {}
  },
}));

vi.mock('../src/services/compile-scheduler', () => ({
  CompileScheduler: class MockCompileScheduler {
    private readonly snapshot = {
      status: 'idle' as const,
      stage: 'Ready',
      result: null,
      intermediatePdf: null,
    };
    subscribe = () => () => {};
    getSnapshot = () => this.snapshot;
    compileNow = schedulerMocks.compileNow;
    scheduleAutoCompile = schedulerMocks.scheduleAutoCompile;
    cancel = schedulerMocks.cancel;
    dispose = schedulerMocks.dispose;
  },
}));

vi.mock('../src/services/github-binding-store', () => ({
  createGitHubBindingStore: () => ({
    async get(projectId: string) {
      const found = githubMocks.bindings.get(projectId);
      return found ? { ...found, syncedHashes: { ...found.syncedHashes } } : null;
    },
    async put(binding: GitHubRepositoryBinding) {
      githubMocks.bindings.set(binding.projectId, {
        ...binding,
        syncedHashes: { ...binding.syncedHashes },
      });
    },
    async delete(projectId: string) {
      githubMocks.bindingDeleteSpy(projectId);
      githubMocks.bindings.delete(projectId);
    },
    async list() {
      return Array.from(githubMocks.bindings.values()).map((b) => ({
        ...b,
        syncedHashes: { ...b.syncedHashes },
      }));
    },
    async listBoundProjectIds() {
      return new Set(githubMocks.bindings.keys());
    },
    async findConflict() {
      return null;
    },
    async clear() {
      githubMocks.bindings.clear();
    },
  }),
}));

vi.mock('../src/services/github-client', () => ({
  createGitHubClient: vi.fn(() => ({
    hasToken: () => true,
    validateToken: (...args: unknown[]) => githubMocks.validateToken(...args),
    listUserRepos: (...args: unknown[]) => githubMocks.listUserRepos(...args),
    listBranches: (...args: unknown[]) => githubMocks.listBranches(...args),
  })),
}));

vi.mock('../src/services/github-sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/github-sync')>();
  return {
    ...actual,
    createGitHubSyncService: vi.fn(() => ({
      checkRemoteStatus: (...args: unknown[]) => githubMocks.checkRemoteStatus(...args),
      importRepository: (...args: unknown[]) => githubMocks.importRepository(...args),
      linkProject: (...args: unknown[]) => githubMocks.linkProject(...args),
      pullProject: (...args: unknown[]) => githubMocks.pullProject(...args),
      pushProject: (...args: unknown[]) => githubMocks.pushProject(...args),
      createBranch: (...args: unknown[]) => githubMocks.createBranch(...args),
      switchBranch: (...args: unknown[]) => githubMocks.switchBranch(...args),
      unlinkProject: (...args: unknown[]) => githubMocks.unlinkProject(...args),
    })),
  };
});

vi.mock('../src/services/webdav-sync', () => ({
  createConfiguredWebDavSyncEngine: vi.fn(() => ({
    getSnapshot: () => ({ state: 'idle', message: '', lastSyncedAt: null, conflictCount: 0 }),
    subscribe: () => () => {},
    syncAll: (...args: unknown[]) => syncMocks.engineSyncAll(...args),
    dispose: () => syncMocks.engineDispose(),
  })),
  createDebouncedSyncScheduler: vi.fn((run: () => void | Promise<void>) => {
    syncMocks.schedulerCallback = run;
    return {
      schedule: () => syncMocks.schedulerSchedule(),
      cancel: () => syncMocks.schedulerCancel(),
    };
  }),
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
      storeState.saveProjectSpy(project);
      storeState.events.push(`saveProject:${project.meta.id}`);
      storeState.projects.set(project.meta.id, {
        meta: { ...project.meta },
        files: { ...project.files },
      });
    },
    async upsertFile(projectId, path, content, isBinary = false): Promise<ProjectFileEntry> {
      storeState.upsertFileSpy(projectId, path, content, isBinary);
      storeState.events.push(`upsertFile:start:${path}`);
      if (storeState.upsertHandler) {
        const res = await storeState.upsertHandler(projectId, path, content, isBinary);
        storeState.events.push(`upsertFile:end:${path}`);
        return res;
      }
      const entry: ProjectFileEntry = {
        content,
        hash: await sha256Hex(content),
        isBinary,
      };
      const proj = storeState.projects.get(projectId);
      if (proj) {
        proj.files[path] = entry;
      }
      storeState.events.push(`upsertFile:end:${path}`);
      return entry;
    },
    async deleteFile(projectId, path): Promise<void> {
      storeState.deleteFileSpy(projectId, path);
      storeState.events.push(`deleteFile:${path}`);
      const proj = storeState.projects.get(projectId);
      if (proj) {
        delete proj.files[path];
      }
    },
    async renamePath(projectId, oldPath, newPath): Promise<void> {
      storeState.renamePathSpy(projectId, oldPath, newPath);
      storeState.events.push(`renamePath:${oldPath}->${newPath}`);
      const proj = storeState.projects.get(projectId);
      if (!proj) return;
      const next: Record<string, ProjectFileEntry> = {};
      for (const [k, v] of Object.entries(proj.files)) {
        if (k === oldPath) next[newPath] = v;
        else if (k.startsWith(`${oldPath}/`)) next[`${newPath}/${k.slice(oldPath.length + 1)}`] = v;
        else next[k] = v;
      }
      proj.files = next;
    },
    async deleteProject(id): Promise<void> {
      storeState.projects.delete(id);
    },
    async ensureSeeded(): Promise<ProjectMeta[]> {
      return Array.from(storeState.projects.values())
        .map((p) => ({ ...p.meta }))
        .sort((a, b) => b.updatedAt - a.updatedAt);
    },
  }),
}));

vi.mock('../src/components/EditorPane', () => ({
  EditorPane: ({
    activePath,
    content,
    onChange,
    onCompileShortcut,
    sidebarCollapsed,
    onShowSidebar,
    showSidebarButtonRef,
  }: {
    activePath: string | null;
    content: string;
    onChange: (path: string, text: string) => void;
    onCompileShortcut: () => void;
    sidebarCollapsed?: boolean;
    onShowSidebar?: () => void;
    showSidebarButtonRef?: import('react').Ref<HTMLButtonElement>;
  }) => (
    <div data-testid="mock-editor">
      {sidebarCollapsed && onShowSidebar && (
        <button
          ref={showSidebarButtonRef}
          type="button"
          aria-label="Show file tree"
          onClick={onShowSidebar}
        >
          Show
        </button>
      )}
      <span data-testid="active-path">{activePath ?? ''}</span>
      <textarea
        aria-label="Mock LaTeX editor"
        value={content}
        onChange={(event) => {
          if (activePath) onChange(activePath, event.target.value);
        }}
      />
      <button type="button" onClick={onCompileShortcut}>
        Shortcut Compile
      </button>
    </div>
  ),
}));

import { EditorPage } from '../src/pages/EditorPage';

const SYNC_CONFIG_KEY = 'texys-webdav-config-v1';
const GITHUB_CONFIG_KEY = 'texys-github-config-v1';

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

const INITIAL_TEX = '\\documentclass{article}\n\\begin{document}\nOld\n\\end{document}\n';
const EDITED_TEX = '\\documentclass{article}\n\\begin{document}\nUpdated\n\\end{document}\n';
const SECOND_TEX = '\\section{Intro}\nSecond file edited.\n';

async function seedProjects() {
  storeState.projects.clear();
  storeState.projects.set('proj-a', {
    meta: {
      id: 'proj-a',
      name: 'Project A',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 1000,
      updatedAt: 2000,
    },
    files: {
      'main.tex': {
        content: INITIAL_TEX,
        hash: await sha256Hex(INITIAL_TEX),
        isBinary: false,
      },
      'intro.tex': {
        content: '\\section{Intro}\nInitial.\n',
        hash: await sha256Hex('\\section{Intro}\nInitial.\n'),
        isBinary: false,
      },
    },
  });
  storeState.projects.set('proj-b', {
    meta: {
      id: 'proj-b',
      name: 'Project B',
      engine: 'xelatex',
      mainFile: 'main.tex',
      autoCompile: false,
      createdAt: 500,
      updatedAt: 1500,
    },
    files: {
      'main.tex': {
        content: '\\documentclass{article}\n\\begin{document}\nB\n\\end{document}\n',
        hash: await sha256Hex('\\documentclass{article}\n\\begin{document}\nB\n\\end{document}\n'),
        isBinary: false,
      },
    },
  });
}

const EMPTY_SYNC_SUMMARY: SyncSummary = {
  pushedProjects: 0,
  pulledProjects: 0,
  conflictCount: 0,
  errors: [],
  changedProjectIds: [],
  syncedAt: 1000,
};

beforeAll(() => {
  if (typeof window !== 'undefined' && !window.PointerEvent) {
    Object.defineProperty(window, 'PointerEvent', {
      configurable: true,
      writable: true,
      value: window.MouseEvent,
    });
  }
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

async function selectComboboxOption(label: string, optionName: string) {
  const user = userEvent.setup();
  const trigger = await screen.findByRole('combobox', { name: label });
  await user.click(trigger);
  const option = await screen.findByRole('option', { name: optionName });
  await user.click(option);
}

beforeEach(async () => {
  vi.clearAllMocks();
  installMemoryLocalStorage();
  syncMocks.schedulerCallback = null;
  syncMocks.engineSyncAll.mockReset();
  syncMocks.engineSyncAll.mockResolvedValue(EMPTY_SYNC_SUMMARY);
  githubMocks.bindings.clear();
  githubMocks.checkRemoteStatus.mockReset();
  githubMocks.checkRemoteStatus.mockResolvedValue({
    remoteHeadSha: 'sha-base',
    remoteAhead: false,
    notModified: true,
    checkedAt: 1000,
  });
  githubMocks.linkProject.mockReset();
  githubMocks.pullProject.mockReset();
  githubMocks.pushProject.mockReset();
  githubMocks.createBranch.mockReset();
  githubMocks.switchBranch.mockReset();
  githubMocks.unlinkProject.mockReset();
  githubMocks.validateToken.mockReset();
  githubMocks.listUserRepos.mockReset();
  githubMocks.listUserRepos.mockResolvedValue([]);
  githubMocks.listBranches.mockReset();
  githubMocks.listBranches.mockResolvedValue([
    { name: 'main', sha: 'sha-base', protected: false },
    { name: 'draft', sha: 'sha-draft', protected: false },
  ]);
  storeState.upsertHandler = null;
  storeState.events.length = 0;
  await seedProjects();
});

afterEach(() => {
  cleanup();
});

describe('EditorPage regressions', () => {
  it('awaits pending file writes before compiling so CompileScheduler never receives a stale hash with edited content', async () => {
    const oldHash = await sha256Hex(INITIAL_TEX);
    const expectedNewHash = await sha256Hex(EDITED_TEX);
    const slowWrite = createDeferred<ProjectFileEntry>();

    storeState.upsertHandler = () => slowWrite.promise;

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
    });

    // Clear initial auto-compile call on load.
    schedulerMocks.compileNow.mockClear();

    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    // Trigger Compile immediately while upsertFile is still pending.
    fireEvent.click(screen.getByRole('button', { name: 'Compile' }));

    // Assert no compile was launched with the stale pre-edit hash while write is still in flight.
    expect(schedulerMocks.compileNow).not.toHaveBeenCalled();

    // Resolve the slow upsert with the fresh SHA-256 hash.
    await act(async () => {
      slowWrite.resolve({
        content: EDITED_TEX,
        hash: expectedNewHash,
        isBinary: false,
      });
      await slowWrite.promise;
    });

    await waitFor(() => {
      expect(schedulerMocks.compileNow).toHaveBeenCalledTimes(1);
    });

    const compiledProject = schedulerMocks.compileNow.mock.calls[0]![0] as ProjectData;
    expect(compiledProject.files['main.tex'].content).toBe(EDITED_TEX);
    expect(compiledProject.files['main.tex'].hash).toBe(expectedNewHash);
    expect(compiledProject.files['main.tex'].hash).not.toBe(oldHash);
  });

  it('does not schedule auto-compile with a stale hash when a second file write finishes before an earlier slow write', async () => {
    const mainWrite = createDeferred<ProjectFileEntry>();
    const introWrite = createDeferred<ProjectFileEntry>();
    const expectedMainHash = await sha256Hex(EDITED_TEX);
    const expectedIntroHash = await sha256Hex(SECOND_TEX);

    storeState.upsertHandler = (_projectId, path) =>
      path === 'main.tex' ? mainWrite.promise : introWrite.promise;

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
    });

    schedulerMocks.scheduleAutoCompile.mockClear();

    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    // Switch to intro.tex and edit it; let intro.tex finish first.
    fireEvent.click(within(screen.getByRole('tree')).getByText('intro.tex'));
    await waitFor(() => {
      expect(screen.getByTestId('active-path')).toHaveTextContent('intro.tex');
    });

    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: SECOND_TEX },
    });

    await act(async () => {
      introWrite.resolve({
        content: SECOND_TEX,
        hash: expectedIntroHash,
        isBinary: false,
      });
      await introWrite.promise;
    });

    // main.tex write is still pending, so auto-compile must NOT fire with stale main.tex hash.
    expect(schedulerMocks.scheduleAutoCompile).not.toHaveBeenCalled();

    await act(async () => {
      mainWrite.resolve({
        content: EDITED_TEX,
        hash: expectedMainHash,
        isBinary: false,
      });
      await mainWrite.promise;
    });

    await waitFor(() => {
      expect(schedulerMocks.scheduleAutoCompile).toHaveBeenCalledTimes(1);
    });

    const scheduledProject = schedulerMocks.scheduleAutoCompile.mock.calls[0]![0] as ProjectData;
    expect(scheduledProject.files['main.tex'].content).toBe(EDITED_TEX);
    expect(scheduledProject.files['main.tex'].hash).toBe(expectedMainHash);
    expect(scheduledProject.files['intro.tex'].content).toBe(SECOND_TEX);
    expect(scheduledProject.files['intro.tex'].hash).toBe(expectedIntroHash);
  });

  it('cancels any in-flight compile when initialProjectId changes via browser navigation', async () => {
    const { rerender } = render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    schedulerMocks.cancel.mockClear();

    rerender(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-b"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
    });

    expect(schedulerMocks.cancel).toHaveBeenCalledTimes(1);
  });

  it('flushes pending upsertFile before renamePath and deletePath so old keys are not resurrected', async () => {
    const slowWrite = createDeferred<ProjectFileEntry>();
    const editedHash = await sha256Hex(EDITED_TEX);
    storeState.upsertHandler = async (projectId, path) => {
      const entry = await slowWrite.promise;
      const proj = storeState.projects.get(projectId);
      if (proj) proj.files[path] = entry;
      return entry;
    };

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
    });

    storeState.events.length = 0;
    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    // Trigger rename while upsertFile for main.tex is still pending.
    fireEvent.click(screen.getByRole('button', { name: 'Rename main.tex' }));
    const renameInput = screen.getByRole('textbox', { name: 'Rename path' });
    fireEvent.change(renameInput, { target: { value: 'paper.tex' } });
    fireEvent.submit(renameInput.closest('form') as HTMLFormElement);

    expect(storeState.renamePathSpy).not.toHaveBeenCalled();

    await act(async () => {
      slowWrite.resolve({ content: EDITED_TEX, hash: editedHash, isBinary: false });
      await slowWrite.promise;
    });

    await waitFor(() => {
      expect(storeState.renamePathSpy).toHaveBeenCalledWith('proj-a', 'main.tex', 'paper.tex');
    });
    expect(storeState.events.indexOf('upsertFile:end:main.tex')).toBeLessThan(
      storeState.events.indexOf('renamePath:main.tex->paper.tex'),
    );
    expect(storeState.projects.get('proj-a')?.files['main.tex']).toBeUndefined();
    expect(storeState.projects.get('proj-a')?.files['paper.tex']?.content).toBe(EDITED_TEX);

    // Now test deletePath waits for pending upsertFile too.
    const slowDeleteWrite = createDeferred<ProjectFileEntry>();
    const edited2 = `${EDITED_TEX}% more\n`;
    const edited2Hash = await sha256Hex(edited2);
    storeState.upsertHandler = async (projectId, path) => {
      const entry = await slowDeleteWrite.promise;
      const proj = storeState.projects.get(projectId);
      if (proj) proj.files[path] = entry;
      return entry;
    };

    storeState.events.length = 0;
    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: edited2 },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete paper.tex' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete file' }),
    );

    expect(storeState.deleteFileSpy).not.toHaveBeenCalled();

    await act(async () => {
      slowDeleteWrite.resolve({ content: edited2, hash: edited2Hash, isBinary: false });
      await slowDeleteWrite.promise;
    });

    await waitFor(() => {
      expect(storeState.deleteFileSpy).toHaveBeenCalledWith('proj-a', 'paper.tex');
    });
    expect(storeState.events.indexOf('upsertFile:end:paper.tex')).toBeLessThan(
      storeState.events.indexOf('deleteFile:paper.tex'),
    );
    expect(storeState.projects.get('proj-a')?.files['paper.tex']).toBeUndefined();
  });

  it('restores deleted file via a single saveProject call and preserves a user mainFile change on Undo', async () => {
    storeState.projects.get('proj-a')!.files['alt.tex'] = {
      content: '\\documentclass{article}\\begin{document}Alt\\end{document}\n',
      hash: await sha256Hex('\\documentclass{article}\\begin{document}Alt\\end{document}\n'),
      isBinary: false,
    };

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Main file' })).toHaveTextContent('main.tex');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Delete main.tex' }));
    fireEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete file' }),
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
    });

    // After deleting main.tex, fallback mainFile becomes alt.tex (alphabetically before intro.tex).
    expect(screen.getByRole('combobox', { name: 'Main file' })).toHaveTextContent('alt.tex');

    // User manually picks intro.tex before clicking Undo.
    await selectComboboxOption('Main file', 'intro.tex');
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Main file' })).toHaveTextContent('intro.tex');
    });

    storeState.upsertFileSpy.mockClear();
    storeState.saveProjectSpy.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Main file' })).toHaveTextContent('intro.tex');
      expect(within(screen.getByRole('tree')).getByText('main.tex')).toBeInTheDocument();
    });

    expect(storeState.upsertFileSpy).not.toHaveBeenCalled();
    expect(storeState.saveProjectSpy).toHaveBeenCalledTimes(1);
    const saved = storeState.saveProjectSpy.mock.calls[0]![0] as ProjectData;
    expect(saved.meta.mainFile).toBe('intro.tex');
    expect(saved.files['main.tex']).toBeDefined();
  });

  it('reverts optimistic content and surfaces an error toast when upsertFile rejects', async () => {
    storeState.upsertHandler = () => Promise.reject(new Error('Quota exceeded'));

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
    });

    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    await waitFor(() => {
      expect(screen.getByText(/Failed to save main\.tex/i)).toBeInTheDocument();
    });
    expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
  });

  it('restores the last selected project on reopen instead of the first sorted project', async () => {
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

    const first = render(
      <EditorPage theme="dark" onToggleTheme={vi.fn()} onNavigateHome={vi.fn()} />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    await selectComboboxOption('Active project', 'Project B');
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
    });

    first.unmount();

    render(<EditorPage theme="dark" onToggleTheme={vi.fn()} onNavigateHome={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
    });
  });

  it('loads stored WebDAV config, opens sync dialog, and disconnects', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: false,
      }),
    );

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'WebDAV sync' }));
    expect(screen.getByRole('heading', { name: 'WebDAV sync' })).toBeInTheDocument();
    expect(screen.getByLabelText('WebDAV URL')).toHaveValue('https://cloud.example/dav');

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Disconnect WebDAV' }));

    await waitFor(() => {
      expect(window.localStorage.getItem(SYNC_CONFIG_KEY)).toBeNull();
    });
    expect(screen.getByText('disabled')).toBeInTheDocument();
  });

  it('scheduler callback returns a promise and dedupes overlapping runs', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: false,
      }),
    );
    const deferred = createDeferred<SyncSummary>();
    syncMocks.engineSyncAll.mockReturnValue(deferred.promise);

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
      expect(syncMocks.schedulerCallback).not.toBeNull();
    });

    const callback = syncMocks.schedulerCallback!;
    let firstRun!: void | Promise<void>;
    act(() => {
      firstRun = callback();
    });
    expect(firstRun).toBeInstanceOf(Promise);
    await waitFor(() => expect(syncMocks.engineSyncAll).toHaveBeenCalledTimes(1));

    // A second trigger while the first run is in flight must not start another syncAll.
    const secondRun = callback();
    expect(syncMocks.engineSyncAll).toHaveBeenCalledTimes(1);

    await act(async () => {
      deferred.resolve(EMPTY_SYNC_SUMMARY);
      await Promise.all([firstRun, secondRun]);
    });

    const nextRun = callback();
    await act(async () => {
      await nextRun;
    });
    expect(syncMocks.engineSyncAll).toHaveBeenCalledTimes(2);
  });

  it('ignores an in-flight sync result after the engine is disconnected', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: false,
      }),
    );
    const deferred = createDeferred<SyncSummary>();
    syncMocks.engineSyncAll.mockReturnValue(deferred.promise);

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
      expect(syncMocks.schedulerCallback).not.toBeNull();
    });

    let runPromise!: void | Promise<void>;
    act(() => {
      runPromise = syncMocks.schedulerCallback!();
    });
    await waitFor(() => expect(syncMocks.engineSyncAll).toHaveBeenCalledTimes(1));

    storeState.projects.get('proj-a')!.files['main.tex'] = {
      content: '\\documentclass{article}\nREMOTE\n\\end{document}\n',
      hash: await sha256Hex('\\documentclass{article}\nREMOTE\n\\end{document}\n'),
      isBinary: false,
    };

    fireEvent.click(screen.getByRole('button', { name: 'WebDAV sync' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }));
    const confirmDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Disconnect WebDAV' }));
    await waitFor(() => expect(window.localStorage.getItem(SYNC_CONFIG_KEY)).toBeNull());
    expect(syncMocks.engineDispose).toHaveBeenCalled();

    await act(async () => {
      deferred.resolve({
        ...EMPTY_SYNC_SUMMARY,
        pushedProjects: 1,
        pulledProjects: 1,
        changedProjectIds: ['proj-a'],
      });
      await runPromise;
    });

    expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
    expect(screen.queryByText(/Synced:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sync error/i)).not.toBeInTheDocument();
  });

  it('flushes pending file writes before starting a sync', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: false,
      }),
    );
    const slowWrite = createDeferred<ProjectFileEntry>();
    const editedHash = await sha256Hex(EDITED_TEX);

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
      expect(syncMocks.schedulerCallback).not.toBeNull();
    });

    storeState.upsertHandler = async (projectId, path) => {
      const entry = await slowWrite.promise;
      const proj = storeState.projects.get(projectId);
      if (proj) proj.files[path] = entry;
      return entry;
    };
    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    syncMocks.engineSyncAll.mockImplementation(async () => {
      storeState.events.push('syncAll');
      return EMPTY_SYNC_SUMMARY;
    });

    let runPromise!: void | Promise<void>;
    act(() => {
      runPromise = syncMocks.schedulerCallback!();
    });

    expect(syncMocks.engineSyncAll).not.toHaveBeenCalled();

    await act(async () => {
      slowWrite.resolve({ content: EDITED_TEX, hash: editedHash, isBinary: false });
      await slowWrite.promise;
      await runPromise;
    });

    expect(syncMocks.engineSyncAll).toHaveBeenCalledTimes(1);
    expect(storeState.events.indexOf('upsertFile:end:main.tex')).toBeLessThan(
      storeState.events.indexOf('syncAll'),
    );
  });

  it('flushes pending writes before applying a pulled active project', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: false,
      }),
    );
    const syncDeferred = createDeferred<SyncSummary>();
    syncMocks.engineSyncAll.mockReturnValue(syncDeferred.promise);

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
      expect(syncMocks.schedulerCallback).not.toBeNull();
    });
    storeState.listProjectsSpy.mockClear();

    let runPromise!: void | Promise<void>;
    act(() => {
      runPromise = syncMocks.schedulerCallback!();
    });
    await waitFor(() => expect(syncMocks.engineSyncAll).toHaveBeenCalledTimes(1));

    const slowWrite = createDeferred<ProjectFileEntry>();
    const editedHash = await sha256Hex(EDITED_TEX);
    storeState.upsertHandler = async (projectId, path) => {
      const entry = await slowWrite.promise;
      const proj = storeState.projects.get(projectId);
      if (proj) proj.files[path] = entry;
      return entry;
    };
    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    storeState.projects.get('proj-a')!.files['main.tex'] = {
      content: INITIAL_TEX,
      hash: await sha256Hex(INITIAL_TEX),
      isBinary: false,
    };

    await act(async () => {
      syncDeferred.resolve({
        ...EMPTY_SYNC_SUMMARY,
        pulledProjects: 1,
        changedProjectIds: ['proj-a'],
      });
      await syncDeferred.promise;
    });

    expect(storeState.listProjectsSpy).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(EDITED_TEX);

    await act(async () => {
      slowWrite.resolve({ content: EDITED_TEX, hash: editedHash, isBinary: false });
      await slowWrite.promise;
      await runPromise;
    });

    expect(storeState.listProjectsSpy).toHaveBeenCalled();
    expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(EDITED_TEX);
  });

  it('does not reschedule auto-sync on project switch or remote pull, but schedules on local edit', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: true,
      }),
    );

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
      expect(syncMocks.schedulerSchedule).toHaveBeenCalledTimes(1);
    });

    // Switching projects without edits must not schedule another sync.
    syncMocks.schedulerSchedule.mockClear();
    await selectComboboxOption('Active project', 'Project B');
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
    });
    expect(syncMocks.schedulerSchedule).not.toHaveBeenCalled();

    // Pulling remote updates into the active project must not trigger a follow-up sync.
    const pulledTex = '\\documentclass{article}\n\\begin{document}\nPulled B\n\\end{document}\n';
    syncMocks.engineSyncAll.mockImplementationOnce(async () => {
      const projB = storeState.projects.get('proj-b')!;
      projB.meta.updatedAt = 9000;
      projB.files['main.tex'] = {
        content: pulledTex,
        hash: await sha256Hex(pulledTex),
        isBinary: false,
      };
      return {
        ...EMPTY_SYNC_SUMMARY,
        pulledProjects: 1,
        changedProjectIds: ['proj-b'],
      };
    });

    await act(async () => {
      await syncMocks.schedulerCallback!();
    });

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(pulledTex);
    });
    expect(syncMocks.schedulerSchedule).not.toHaveBeenCalled();

    // Subsequent local edit must still schedule auto-sync.
    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });
    await waitFor(() => {
      expect(syncMocks.schedulerSchedule).toHaveBeenCalled();
    });
  });

  it('checks remote GitHub status passively on open, opens dialog, ignores stale switch results, and swallows errors', async () => {
    const initialHash = await sha256Hex(INITIAL_TEX);
    const introHash = await sha256Hex('\\section{Intro}\nInitial.\n');
    githubMocks.bindings.set('proj-a', {
      projectId: 'proj-a',
      owner: 'alice',
      repo: 'paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      syncedHashes: { 'main.tex': initialHash, 'intro.tex': introHash },
      lastSyncedAt: 1000,
      lastRefEtag: '"etag-1"',
    });

    const slowStatus = createDeferred<{
      remoteHeadSha: string;
      remoteAhead: boolean;
      notModified: boolean;
      checkedAt: number;
    }>();
    githubMocks.checkRemoteStatus.mockReturnValueOnce(slowStatus.promise);

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(githubMocks.checkRemoteStatus).toHaveBeenCalledWith('proj-a');
    });

    await act(async () => {
      slowStatus.resolve({
        remoteHeadSha: 'sha-2',
        remoteAhead: true,
        notModified: false,
        checkedAt: 5000,
      });
      await slowStatus.promise;
    });

    const user = userEvent.setup();
    await waitFor(() => {
      const ghBtn = screen.getByRole('button', { name: 'GitHub repository' });
      expect(ghBtn.querySelector('.bg-ring')).not.toBeNull();
    });
    const ghBtnBeforeOpen = screen.getByRole('button', { name: 'GitHub repository' });
    await user.hover(ghBtnBeforeOpen);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/paper@main',
      );
    });
    await user.unhover(ghBtnBeforeOpen);

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'GitHub repository' })).toBeInTheDocument();
    expect(within(dialog).getByText(/New edits are on GitHub/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Close dialog' })[0]);

    // Switching projects ignores stale passive status response from previous project.
    const staleCheck = createDeferred<{
      remoteHeadSha: string;
      remoteAhead: boolean;
      notModified: boolean;
      checkedAt: number;
    }>();
    githubMocks.bindings.set('proj-b', {
      projectId: 'proj-b',
      owner: 'bob',
      repo: 'slides',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-b1',
      syncedHashes: {},
      lastSyncedAt: 1000,
    });
    githubMocks.checkRemoteStatus.mockReturnValueOnce(staleCheck.promise);

    await selectComboboxOption('Active project', 'Project B');
    await waitFor(() => {
      expect(githubMocks.checkRemoteStatus).toHaveBeenCalledWith('proj-b');
    });

    githubMocks.checkRemoteStatus.mockRejectedValueOnce(new Error('Network down'));
    await selectComboboxOption('Active project', 'Project A');
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
      expect(githubMocks.checkRemoteStatus).toHaveBeenCalledTimes(3);
    });

    await act(async () => {
      staleCheck.resolve({
        remoteHeadSha: 'sha-b2',
        remoteAhead: true,
        notModified: false,
        checkedAt: 6000,
      });
      await staleCheck.promise;
    });

    const ghBtnAfterSwitch = screen.getByRole('button', { name: 'GitHub repository' });
    await user.hover(ghBtnAfterSwitch);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/paper@main',
      );
    });
    await user.unhover(ghBtnAfterSwitch);
    expect(screen.queryByText(/Network down/i)).not.toBeInTheDocument();
  });

  it('flushes pending upsertFile before pushProject so pushed content includes the latest keystroke', async () => {
    window.localStorage.setItem(
      GITHUB_CONFIG_KEY,
      JSON.stringify({
        token: 'ghp_test_token',
        username: 'alice',
        validatedAt: 1000,
      }),
    );

    const initialHash = await sha256Hex(INITIAL_TEX);
    const introHash = await sha256Hex('\\section{Intro}\nInitial.\n');
    const midTex = '\\documentclass{article}\n\\begin{document}\nMid\n\\end{document}\n';
    const midHash = await sha256Hex(midTex);
    const editedHash = await sha256Hex(EDITED_TEX);

    // Start with main.tex already modified relative to syncedHashes so Push is enabled immediately.
    storeState.projects.get('proj-a')!.files['main.tex'] = {
      content: midTex,
      hash: midHash,
      isBinary: false,
    };
    const binding: GitHubRepositoryBinding = {
      projectId: 'proj-a',
      owner: 'alice',
      repo: 'paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      syncedHashes: { 'main.tex': initialHash, 'intro.tex': introHash },
      lastSyncedAt: 1000,
    };
    githubMocks.bindings.set('proj-a', binding);

    let pushedContent = '';
    githubMocks.pushProject.mockImplementation(async (projectId: string, message: string) => {
      storeState.events.push(`pushProject:${message}`);
      const persisted = storeState.projects.get(projectId);
      pushedContent = String(persisted?.files['main.tex']?.content ?? '');
      const updatedBinding: GitHubRepositoryBinding = {
        ...binding,
        lastCommitSha: 'sha-2',
        syncedHashes: {
          'main.tex': persisted!.files['main.tex'].hash,
          'intro.tex': introHash,
        },
        lastSyncedAt: 2000,
      };
      githubMocks.bindings.set(projectId, updatedBinding);
      return {
        binding: updatedBinding,
        commitSha: 'sha-2',
        added: [],
        modified: ['main.tex'],
        deleted: [],
      };
    });

    const slowWrite = createDeferred<ProjectFileEntry>();
    storeState.upsertHandler = async (projectId, path) => {
      const entry = await slowWrite.promise;
      const proj = storeState.projects.get(projectId);
      if (proj) proj.files[path] = entry;
      return entry;
    };

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(midTex);
    });
    const ghBtn = screen.getByRole('button', { name: 'GitHub repository' });
    await user.hover(ghBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/paper@main',
      );
    });
    await user.unhover(ghBtn);

    storeState.events.length = 0;
    fireEvent.change(screen.getByLabelText('Mock LaTeX editor'), {
      target: { value: EDITED_TEX },
    });

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Push' }));

    // Push must wait until the in-flight upsertFile finishes.
    expect(githubMocks.pushProject).not.toHaveBeenCalled();

    await act(async () => {
      slowWrite.resolve({ content: EDITED_TEX, hash: editedHash, isBinary: false });
      await slowWrite.promise;
    });

    await waitFor(() => {
      expect(githubMocks.pushProject).toHaveBeenCalledTimes(1);
    });

    expect(storeState.events.indexOf('upsertFile:end:main.tex')).toBeLessThan(
      storeState.events.indexOf('pushProject:Update main.tex'),
    );
    expect(pushedContent).toBe(EDITED_TEX);
  });

  it('reloads activeProject, openTabs, activePath, and triggers auto-compile after pulling remote changes', async () => {
    const initialHash = await sha256Hex(INITIAL_TEX);
    const introHash = await sha256Hex('\\section{Intro}\nInitial.\n');
    const pulledTex = '\\documentclass{article}\n\\begin{document}\nPulled\n\\end{document}\n';
    const pulledHash = await sha256Hex(pulledTex);
    const binding: GitHubRepositoryBinding = {
      projectId: 'proj-a',
      owner: 'alice',
      repo: 'paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      syncedHashes: { 'main.tex': initialHash, 'intro.tex': introHash },
      lastSyncedAt: 1000,
    };
    githubMocks.bindings.set('proj-a', binding);

    githubMocks.pullProject.mockImplementation(async (projectId: string) => {
      const proj = storeState.projects.get(projectId)!;
      proj.meta.updatedAt = 9000;
      proj.files = {
        'main.tex': { content: pulledTex, hash: pulledHash, isBinary: false },
      };
      const updatedBinding: GitHubRepositoryBinding = {
        ...binding,
        lastCommitSha: 'sha-2',
        syncedHashes: { 'main.tex': pulledHash },
        lastSyncedAt: 9000,
      };
      githubMocks.bindings.set(projectId, updatedBinding);
      return {
        binding: updatedBinding,
        upToDate: false,
        downloaded: ['main.tex'],
        deletedLocal: ['intro.tex'],
        conflictCopies: [],
        skippedFiles: [],
      };
    });

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(INITIAL_TEX);
    });

    // Switch to intro.tex first to verify pull resets activePath/openTabs cleanly.
    fireEvent.click(within(screen.getByRole('tree')).getByText('intro.tex'));
    await waitFor(() => {
      expect(screen.getByTestId('active-path')).toHaveTextContent('intro.tex');
    });

    schedulerMocks.compileNow.mockClear();

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pull' }));

    await waitFor(() => {
      expect(schedulerMocks.compileNow).toHaveBeenCalledTimes(1);
    });
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Close dialog' }),
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByTestId('active-path')).toHaveTextContent('main.tex');
      expect(screen.getByLabelText('Mock LaTeX editor')).toHaveValue(pulledTex);
    });

    expect(within(screen.getByRole('tree')).queryByText('intro.tex')).not.toBeInTheDocument();
    const compiledProject = schedulerMocks.compileNow.mock.calls[0]![0] as ProjectData;
    expect(compiledProject.files['main.tex'].content).toBe(pulledTex);
  });

  it('removes Repository Binding when deleting a bound local project without calling GitHub API', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    githubMocks.bindings.set('proj-a', {
      projectId: 'proj-a',
      owner: 'alice',
      repo: 'paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      syncedHashes: {},
      lastSyncedAt: 1000,
    });

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Project actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete project' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete project',
      }),
    );

    await waitFor(() => {
      expect(githubMocks.bindingDeleteSpy).toHaveBeenCalledWith('proj-a');
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
    });

    expect(githubMocks.bindings.has('proj-a')).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('opens existing project from conflict link error in GitHubProjectDialog', async () => {
    githubMocks.linkProject.mockRejectedValueOnce(
      new Error('"alice/slides@main" is already bound to local project "proj-b".'),
    );

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Owner'), { target: { value: 'alice' } });
    fireEvent.change(within(dialog).getByLabelText('Repository', { selector: 'input' }), {
      target: { value: 'slides' },
    });
    fireEvent.change(within(dialog).getByLabelText('Branch'), { target: { value: 'main' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link repository' }));

    await waitFor(() => {
      expect(
        within(dialog).getByRole('button', { name: 'Open existing project' }),
      ).toBeInTheDocument();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open existing project' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
    });
  });

  it('refreshes githubBinding state from bindingStore after partial empty-repo bootstrap Push failure', async () => {
    window.localStorage.setItem(
      GITHUB_CONFIG_KEY,
      JSON.stringify({
        token: 'ghp_test_token',
        username: 'alice',
        validatedAt: 1000,
      }),
    );

    const emptyBinding: GitHubRepositoryBinding = {
      projectId: 'proj-a',
      owner: 'alice',
      repo: 'empty-paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: null,
      syncedHashes: {},
      lastSyncedAt: null,
      lastCheckedRemoteSha: null,
    };
    githubMocks.bindings.set('proj-a', emptyBinding);
    githubMocks.checkRemoteStatus.mockResolvedValue({
      remoteHeadSha: null,
      remoteAhead: false,
      notModified: false,
      checkedAt: 1000,
    });
    githubMocks.pushProject.mockImplementationOnce(async (projectId: string) => {
      const mainHash = await sha256Hex(INITIAL_TEX);
      githubMocks.bindings.set(projectId, {
        ...emptyBinding,
        lastCommitSha: 'sha-bootstrap',
        lastCheckedRemoteSha: 'sha-bootstrap',
        syncedHashes: { 'main.tex': mainHash },
        lastSyncedAt: 2000,
      });
      throw new Error('Tree upload failed after bootstrap commit');
    });

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    const user = userEvent.setup();
    const ghBtn = await screen.findByRole('button', { name: 'GitHub repository' });
    await user.hover(ghBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/empty-paper@main',
      );
    });
    await user.unhover(ghBtn);

    fireEvent.click(screen.getByRole('button', { name: 'GitHub repository' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/This repo is empty/i)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Push' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('alert')).toHaveTextContent(
        'Tree upload failed after bootstrap commit',
      );
      expect(within(dialog).queryByText(/This repo is empty/i)).not.toBeInTheDocument();
    });
  });

  it('completes local project deletion with a warning toast when bindingStore.delete rejects', async () => {
    githubMocks.bindings.set('proj-a', {
      projectId: 'proj-a',
      owner: 'alice',
      repo: 'paper',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'sha-1',
      syncedHashes: {},
      lastSyncedAt: 1000,
    });
    githubMocks.bindingDeleteSpy.mockImplementationOnce(() => {
      throw new Error('Binding store locked');
    });

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Project actions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete project' }));
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', {
        name: 'Delete project',
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project B',
      );
      expect(screen.getByText(/could not clear its saved GitHub link/i)).toBeInTheDocument();
    });
    expect(storeState.projects.has('proj-a')).toBe(false);
  });

  it('opens and closes the command palette via Ctrl/Cmd+K and Escape without breaking Ctrl+J', async () => {
    const user = userEvent.setup();
    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    const paletteButton = screen.getByRole('button', { name: 'Command palette' });
    expect(paletteButton).toBeInTheDocument();

    const ctrlK = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(ctrlK);
    expect(ctrlK.defaultPrevented).toBe(true);

    const dialog = await screen.findByRole('dialog', { name: /Command palette/i });
    expect(dialog).toBeInTheDocument();

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /Command palette/i })).not.toBeInTheDocument();
    });

    const ctrlJ = new KeyboardEvent('keydown', {
      key: 'j',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(ctrlJ);
    expect(ctrlJ.defaultPrevented).toBe(false);
    expect(screen.queryByRole('dialog', { name: /Command palette/i })).not.toBeInTheDocument();
  });

  it('renders an h1 heading and Retry recovery action on the workspace load-error screen', async () => {
    const user = userEvent.setup();
    storeState.projects.clear();
    storeState.saveProjectSpy.mockImplementationOnce(() => {
      throw new Error('IndexedDB unavailable');
    });

    render(<EditorPage theme="dark" onToggleTheme={vi.fn()} onNavigateHome={vi.fn()} />);

    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Could not open editor',
    });
    expect(heading).toBeInTheDocument();
    expect(screen.getByText('IndexedDB unavailable')).toBeInTheDocument();

    const retryBtn = screen.getByRole('button', { name: 'Retry' });
    await user.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByRole('main', { name: 'Editor workspace' })).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { level: 1, name: /, TeXys editor$/ }),
      ).toBeInTheDocument();
    });
    expect(screen.getByRole('link', { name: 'Skip to editor' })).toHaveAttribute(
      'href',
      '#main-content',
    );
  });

  it('formats WebDAV sync error and conflict counts with Intl.PluralRules and actionable guidance', async () => {
    window.localStorage.setItem(
      SYNC_CONFIG_KEY,
      JSON.stringify({
        url: 'https://cloud.example/dav',
        username: 'alice',
        password: 'app-pass',
        autoSync: false,
      }),
    );

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(syncMocks.schedulerCallback).not.toBeNull();
    });

    syncMocks.engineSyncAll.mockResolvedValueOnce({
      ...EMPTY_SYNC_SUMMARY,
      errors: ['Timeout'],
    });
    await act(async () => {
      await syncMocks.schedulerCallback!();
    });
    expect(
      screen.getByText(/1 sync error\. Open WebDAV sync settings to check your connection\./),
    ).toBeInTheDocument();

    syncMocks.engineSyncAll.mockResolvedValueOnce({
      ...EMPTY_SYNC_SUMMARY,
      pushedProjects: 1,
      conflictCount: 2,
    });
    await act(async () => {
      await syncMocks.schedulerCallback!();
    });
    expect(screen.getByText(/Synced: 1 pushed, 0 pulled, 2 conflicts\./)).toBeInTheDocument();
  });

  it('toggles sidebar collapse with Ctrl+B, restores via Show file tree, and persists texys-sidebar-collapsed', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: 'Active project' })).toHaveTextContent(
        'Project A',
      );
    });

    const leftPaneOpen = screen.getByRole('complementary', { name: 'Project files' });
    expect(leftPaneOpen).not.toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button', { name: 'Show file tree' })).not.toBeInTheDocument();

    const ctrlB = new KeyboardEvent('keydown', {
      key: 'b',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(ctrlB);
    expect(ctrlB.defaultPrevented).toBe(true);

    await waitFor(() => {
      expect(screen.queryByRole('complementary', { name: 'Project files' })).toBeNull();
      const leftPane = container.querySelector('aside[aria-label="Project files"]');
      expect(leftPane).toHaveAttribute('aria-hidden', 'true');
      expect(leftPane).toHaveStyle({ width: '0px' });
      expect(window.localStorage.getItem('texys-sidebar-collapsed')).toBe('true');
    });

    const showBtn = screen.getByRole('button', { name: 'Show file tree' });
    await user.click(showBtn);

    await waitFor(() => {
      expect(screen.getByRole('complementary', { name: 'Project files' })).not.toHaveAttribute(
        'aria-hidden',
        'true',
      );
      expect(window.localStorage.getItem('texys-sidebar-collapsed')).toBe('false');
    });
    expect(screen.queryByRole('button', { name: 'Show file tree' })).not.toBeInTheDocument();

    const hideBtn = screen.getByRole('button', { name: 'Hide file tree' });
    expect(hideBtn).toHaveFocus();

    await user.click(hideBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Show file tree' })).toHaveFocus();
    });

    // Toggling via Ctrl+B while editing keeps focus in the editor
    const editorInput = screen.getByRole('textbox', { name: 'Mock LaTeX editor' });
    editorInput.focus();
    expect(editorInput).toHaveFocus();
    document.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'b',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await waitFor(() => {
      expect(screen.getByRole('complementary', { name: 'Project files' })).not.toHaveAttribute(
        'aria-hidden',
        'true',
      );
    });
    expect(editorInput).toHaveFocus();
  });

  it('renders and focuses Show file tree inside AssetPreview when collapsing the sidebar on a binary asset', async () => {
    const user = userEvent.setup();
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const projA = storeState.projects.get('proj-a')!;
    projA.files['figure.png'] = {
      content: pngBytes,
      hash: await sha256Hex(pngBytes),
      isBinary: true,
    };

    render(
      <EditorPage
        theme="dark"
        onToggleTheme={vi.fn()}
        initialProjectId="proj-a"
        onNavigateHome={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: /figure\.png/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('treeitem', { name: /figure\.png/i }));
    await waitFor(() => {
      expect(screen.getByText('Image preview unavailable.')).toBeInTheDocument();
      expect(screen.queryByRole('textbox', { name: 'Mock LaTeX editor' })).not.toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: 'Hide file tree' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Show file tree' })).toHaveFocus();
    });

    await user.click(screen.getByRole('button', { name: 'Show file tree' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Hide file tree' })).toHaveFocus();
    });
  });
});
