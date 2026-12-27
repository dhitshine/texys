import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@texys/compiler-core';
import type { ProjectData, ProjectFileEntry, ProjectMeta, ProjectStore } from '../src/store/project-db';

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

const storeState = vi.hoisted(() => ({
  projects: new Map<string, ProjectData>(),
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
      if (storeState.upsertHandler) {
        return storeState.upsertHandler(projectId, path, content, isBinary);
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
      return entry;
    },
    async deleteFile(projectId, path): Promise<void> {
      const proj = storeState.projects.get(projectId);
      if (proj) {
        delete proj.files[path];
      }
    },
    async renamePath(): Promise<void> {},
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
  }: {
    activePath: string | null;
    content: string;
    onChange: (path: string, text: string) => void;
    onCompileShortcut: () => void;
  }) => (
    <div data-testid="mock-editor">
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

beforeEach(async () => {
  vi.clearAllMocks();
  storeState.upsertHandler = null;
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
      expect(screen.getByLabelText('Active project')).toHaveValue('proj-a');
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
      expect(screen.getByLabelText('Active project')).toHaveValue('proj-b');
    });

    expect(schedulerMocks.cancel).toHaveBeenCalledTimes(1);
  });
});
