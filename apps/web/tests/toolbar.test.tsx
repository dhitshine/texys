import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CompileStats } from '@texys/compiler-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SplitWorkspace } from '../src/components/SplitWorkspace';
import { ToastProvider, useToast } from '../src/components/ToastProvider';
import { Toolbar, type ToolbarProps } from '../src/components/Toolbar';
import type { ProjectMeta } from '../src/store/project-db';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

const sampleProjects: ProjectMeta[] = [
  {
    id: 'proj-1',
    name: 'Quantum Notes',
    engine: 'pdflatex',
    mainFile: 'main.tex',
    autoCompile: true,
    createdAt: 1000,
    updatedAt: 2000,
  },
  {
    id: 'proj-2',
    name: 'XeLaTeX Resume',
    engine: 'xelatex',
    mainFile: 'cv.tex',
    autoCompile: false,
    createdAt: 500,
    updatedAt: 1500,
  },
];

function createStats(overrides: Partial<CompileStats> = {}): CompileStats {
  return {
    totalMs: 180,
    texMs: 165,
    bibtexMs: 0,
    passes: 1,
    formatCache: 'hit-ram',
    pdfCacheHit: false,
    fetchedPackages: [],
    ...overrides,
  };
}

function renderToolbar(overrides: Partial<ToolbarProps> = {}) {
  const props: ToolbarProps = {
    projects: sampleProjects,
    activeProject: sampleProjects[0],
    projectFiles: [
      'main.tex',
      'chapters/intro.tex',
      'appendix.TEX',
      'refs.bib',
      'styles/custom.sty',
      'figures/plot.png',
      'fonts/DejaVuSans.ttf',
    ],
    compileStatus: 'ready',
    compileStage: 'Ready',
    compileStats: createStats(),
    theme: 'dark',
    onSelectProject: vi.fn(),
    onCreateProject: vi.fn(),
    onRenameProject: vi.fn(),
    onDeleteProject: vi.fn(),
    onImportZip: vi.fn(),
    onExportZip: vi.fn(),
    onEngineChange: vi.fn(),
    onMainFileChange: vi.fn(),
    onAutoCompileChange: vi.fn(),
    onCompile: vi.fn(),
    onCancel: vi.fn(),
    onToggleTheme: vi.fn(),
    ...overrides,
  };
  const result = render(<Toolbar {...props} />);
  return { ...result, props };
}

describe('Toolbar', () => {
  it('switches engine between pdflatex and xelatex and invokes onEngineChange', async () => {
    const user = userEvent.setup();
    const { props } = renderToolbar();

    const engineSelect = screen.getByLabelText('TeX engine') as HTMLSelectElement;
    expect(engineSelect.value).toBe('pdflatex');

    await user.selectOptions(engineSelect, 'xelatex');
    expect(props.onEngineChange).toHaveBeenCalledWith('xelatex');
  });

  it('lists only .tex files in main file dropdown and marks active entrypoint', async () => {
    const user = userEvent.setup();
    const { props } = renderToolbar();

    const mainSelect = screen.getByLabelText('Main TeX file') as HTMLSelectElement;
    const optionValues = Array.from(mainSelect.options).map((option) => option.value);

    expect(optionValues).toEqual(['appendix.TEX', 'chapters/intro.tex', 'main.tex']);
    expect(mainSelect.value).toBe('main.tex');
    const selectedOption = mainSelect.selectedOptions[0];
    expect(selectedOption.value).toBe('main.tex');

    await user.selectOptions(mainSelect, 'chapters/intro.tex');
    expect(props.onMainFileChange).toHaveBeenCalledWith('chapters/intro.tex');
  });

  it('announces contextual telemetry inside a single role="status" aria-atomic="true" span with zero emojis', () => {
    const { container, rerender, props } = renderToolbar({
      compileStatus: 'ready',
      compileStats: createStats({ totalMs: 180, formatCache: 'hit-ram' }),
    });

    const statusNodes = container.querySelectorAll('[role="status"]');
    expect(statusNodes).toHaveLength(1);
    const pill = statusNodes[0];
    expect(pill.tagName).toBe('SPAN');
    expect(pill).toHaveAttribute('aria-atomic', 'true');
    expect(pill).toHaveTextContent('Compiled in 180 ms using cached format');
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);

    rerender(
      <Toolbar
        {...props}
        compileStatus="ready"
        compileStats={createStats({ totalMs: 42, pdfCacheHit: true, formatCache: 'hit-ram' })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Up to date (42 ms)');

    rerender(
      <Toolbar
        {...props}
        compileStatus="ready"
        compileStats={createStats({ totalMs: 640, formatCache: 'miss-warming' })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Compiled in 640 ms (format warmed)');

    rerender(
      <Toolbar
        {...props}
        compileStatus="error"
        compileStage="Undefined control sequence"
        errorCount={2}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('2 errors');
  });

  it('transitions Compile button to Cancel control while compiling or warming', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderToolbar({
      compileStatus: 'compiling',
      compileStage: 'Compiling...',
    });

    const cancelBtn = screen.getByRole('button', { name: 'Cancel compilation' });
    expect(screen.queryByRole('button', { name: 'Compile' })).not.toBeInTheDocument();
    await user.click(cancelBtn);
    expect(props.onCancel).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} compileStatus="warming" compileStage="Warming format..." />);
    expect(screen.getByRole('button', { name: 'Cancel compilation' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Warming format...');
  });

  it('supports Compile and Force Full Rebuild menu action when idle', async () => {
    const user = userEvent.setup();
    const { props } = renderToolbar({ compileStatus: 'ready' });

    await user.click(screen.getByRole('button', { name: 'Compile' }));
    expect(props.onCompile).toHaveBeenCalledWith(false);

    await user.click(screen.getByRole('button', { name: 'More compile options' }));
    const menu = screen.getByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Force Full Rebuild' }));
    expect(props.onCompile).toHaveBeenCalledWith(true);
  });

  it('toggles auto-compile switch and dark/light theme button', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderToolbar({ theme: 'dark' });

    const autoSwitch = screen.getByRole('switch', { name: 'Auto-compile' });
    expect(autoSwitch).toHaveAttribute('aria-checked', 'true');
    await user.click(autoSwitch);
    expect(props.onAutoCompileChange).toHaveBeenCalledWith(false);

    const themeBtn = screen.getByRole('button', { name: 'Switch to light theme' });
    await user.click(themeBtn);
    expect(props.onToggleTheme).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} theme="light" />);
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();
  });

  it('handles project switching, create, rename, delete, import zip, and export zip actions', async () => {
    const user = userEvent.setup();
    const { props, container } = renderToolbar();

    await user.selectOptions(screen.getByLabelText('Active project'), 'proj-2');
    expect(props.onSelectProject).toHaveBeenCalledWith('proj-2');

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'New project' }));
    expect(props.onCreateProject).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename project' }));
    const nameInput = screen.getByLabelText('Project name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Thesis Draft{Enter}');
    expect(props.onRenameProject).toHaveBeenCalledWith('Thesis Draft');

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Export .zip' }));
    expect(props.onExportZip).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete project' }));
    expect(props.onDeleteProject).not.toHaveBeenCalled();

    const confirmDialog = screen.getByRole('alertdialog');
    expect(confirmDialog).toHaveTextContent('Quantum Notes');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete project' }));
    expect(props.onDeleteProject).toHaveBeenCalledWith('proj-1');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const zipFile = new File([new Uint8Array([80, 75, 3, 4])], 'paper.zip', {
      type: 'application/zip',
    });
    await user.upload(fileInput, zipFile);
    expect(props.onImportZip).toHaveBeenCalledWith(zipFile);
  });

  it('guards Delete project behind an accessible alertdialog supporting Cancel and Escape without deleting', async () => {
    const user = userEvent.setup();
    const { props } = renderToolbar();

    const menuTrigger = screen.getByRole('button', { name: 'Project actions' });
    await user.click(menuTrigger);
    await user.click(screen.getByRole('menuitem', { name: 'Delete project' }));

    expect(props.onDeleteProject).not.toHaveBeenCalled();
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    const describedBy = dialog.getAttribute('aria-describedby');
    expect(labelledBy).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(labelledBy as string)).toHaveTextContent(/Delete project/i);
    expect(document.getElementById(describedBy as string)).toHaveTextContent('Quantum Notes');
    expect(document.getElementById(describedBy as string)).toHaveTextContent(
      /permanently removed/i,
    );

    const cancelBtn = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(cancelBtn).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(props.onDeleteProject).not.toHaveBeenCalled();
    expect(menuTrigger).toHaveFocus();

    await user.click(menuTrigger);
    await user.click(screen.getByRole('menuitem', { name: 'Delete project' }));
    await user.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(props.onDeleteProject).not.toHaveBeenCalled();
    expect(menuTrigger).toHaveFocus();

    await user.click(menuTrigger);
    await user.click(screen.getByRole('menuitem', { name: 'Delete project' }));
    const confirmBtn = within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete project',
    });
    expect(confirmBtn).toHaveClass('bg-destructive', 'text-on-destructive', 'focus-visible:ring-2');
    await user.click(confirmBtn);
    expect(props.onDeleteProject).toHaveBeenCalledTimes(1);
    expect(props.onDeleteProject).toHaveBeenCalledWith('proj-1');
  });

  it('keeps destructive menu item free of conflicting default Tailwind v4 tone classes', async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    const defaultItem = screen.getByRole('menuitem', { name: 'New project' });
    expect(defaultItem).toHaveClass('text-foreground', 'hover:bg-secondary');

    const deleteItem = screen.getByRole('menuitem', { name: 'Delete project' });
    expect(deleteItem).toHaveClass('text-destructive-foreground', 'hover:bg-destructive/10');
    expect(deleteItem).not.toHaveClass('text-foreground');
    expect(deleteItem).not.toHaveClass('hover:bg-secondary');
  });

  it('renders brand wordmark as clickable button only when onBrandClick is provided', async () => {
    const user = userEvent.setup();
    const onBrandClick = vi.fn();
    const { rerender, props } = renderToolbar({ onBrandClick });

    const brandBtn = screen.getByRole('button', { name: 'TeXys' });
    await user.click(brandBtn);
    expect(onBrandClick).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} onBrandClick={undefined} />);
    expect(screen.queryByRole('button', { name: 'TeXys' })).not.toBeInTheDocument();
    expect(screen.getByText('TeXys')).toBeInTheDocument();

    const githubLink = screen.getByRole('link', { name: 'View source on GitHub' });
    expect(githubLink).toHaveAttribute('href', 'https://github.com/dhitshine/texys');
    expect(githubLink).toHaveAttribute('target', '_blank');
  });

  it('renders Cloud sync button only when onOpenSync is provided and calls it on click', async () => {
    const user = userEvent.setup();
    const onOpenSync = vi.fn();
    const { rerender, props } = renderToolbar({
      onOpenSync,
      syncSnapshot: {
        state: 'synced',
        message: 'All synced',
        lastSyncedAt: 1000,
        conflictCount: 0,
      },
    });

    const syncBtn = screen.getByRole('button', { name: 'Cloud sync' });
    expect(syncBtn).toHaveAttribute('title', 'Cloud sync: synced');
    await user.click(syncBtn);
    expect(onOpenSync).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} onOpenSync={undefined} />);
    expect(screen.queryByRole('button', { name: 'Cloud sync' })).not.toBeInTheDocument();
  });

  it('renders All projects dashboard button when onOpenProjects is provided and shows syncUsername in tooltip', async () => {
    const user = userEvent.setup();
    const onOpenProjects = vi.fn();
    renderToolbar({
      onOpenProjects,
      onOpenSync: vi.fn(),
      syncUsername: 'alice',
      syncSnapshot: {
        state: 'synced',
        message: 'All synced',
        lastSyncedAt: 1000,
        conflictCount: 0,
      },
    });

    const projectsBtn = screen.getByRole('button', { name: 'All projects' });
    await user.click(projectsBtn);
    expect(onOpenProjects).toHaveBeenCalledTimes(1);

    expect(screen.getByRole('button', { name: 'Cloud sync' })).toHaveAttribute(
      'title',
      'Cloud sync (alice): synced',
    );
  });

  it('renders GitHub repository button distinct from OSS link with binding tooltip and status dot', async () => {
    const user = userEvent.setup();
    const onOpenGitHub = vi.fn();
    const binding = {
      projectId: 'proj-1',
      owner: 'alice',
      repo: 'thesis',
      branch: 'feat/intro',
      basePath: '',
      lastCommitSha: 'abc1234',
      syncedHashes: {},
      lastSyncedAt: 1000,
    };

    const { rerender, props } = renderToolbar({
      onOpenGitHub,
      githubBinding: null,
      githubStatusTone: 'idle',
    });

    const sourceLink = screen.getByRole('link', { name: 'View source on GitHub' });
    const repoBtn = screen.getByRole('button', { name: 'GitHub repository' });
    expect(sourceLink).toHaveAttribute('href', 'https://github.com/dhitshine/texys');
    expect(repoBtn).not.toBe(sourceLink);
    expect(repoBtn).toHaveAttribute('title', 'Connect to GitHub');
    expect(repoBtn.querySelector('.bg-ring, .bg-warning-foreground')).toBeNull();

    await user.click(repoBtn);
    expect(onOpenGitHub).toHaveBeenCalledTimes(1);

    rerender(
      <Toolbar
        {...props}
        onOpenGitHub={onOpenGitHub}
        githubBinding={binding}
        githubStatusTone="dirty"
      />,
    );
    const dirtyBtn = screen.getByRole('button', { name: 'GitHub repository' });
    expect(dirtyBtn.getAttribute('title')).toContain('alice/thesis@feat/intro');
    expect(dirtyBtn.querySelector('.bg-ring')).not.toBeNull();

    rerender(
      <Toolbar
        {...props}
        onOpenGitHub={onOpenGitHub}
        githubBinding={binding}
        githubStatusTone="remote-ahead"
      />,
    );
    const aheadBtn = screen.getByRole('button', { name: 'GitHub repository' });
    expect(aheadBtn.getAttribute('title')).toContain('alice/thesis@feat/intro');
    expect(aheadBtn.querySelector('.bg-ring')).not.toBeNull();

    rerender(
      <Toolbar
        {...props}
        onOpenGitHub={onOpenGitHub}
        githubBinding={binding}
        githubStatusTone="conflict"
      />,
    );
    const conflictBtn = screen.getByRole('button', { name: 'GitHub repository' });
    expect(conflictBtn.getAttribute('title')).toContain('alice/thesis@feat/intro');
    expect(conflictBtn.querySelector('.bg-warning-foreground')).not.toBeNull();

    rerender(
      <Toolbar
        {...props}
        onOpenGitHub={onOpenGitHub}
        githubBinding={binding}
        githubStatusTone="idle"
      />,
    );
    const idleBtn = screen.getByRole('button', { name: 'GitHub repository' });
    expect(idleBtn.getAttribute('title')).toContain('alice/thesis@feat/intro');
    expect(idleBtn.querySelector('.bg-ring, .bg-warning-foreground')).toBeNull();

    rerender(<Toolbar {...props} onOpenGitHub={undefined} />);
    expect(screen.queryByRole('button', { name: 'GitHub repository' })).not.toBeInTheDocument();
  });

  it('gives every icon-only button an explicit aria-label', async () => {
    const user = userEvent.setup();
    const { container } = renderToolbar();

    const checkButtons = () => {
      const buttons = container.querySelectorAll('button');
      for (const button of buttons) {
        const text = (button.textContent ?? '').trim();
        if (!text) {
          const ariaLabel = button.getAttribute('aria-label')?.trim() ?? '';
          expect(ariaLabel.length).toBeGreaterThan(0);
        }
      }
    };

    checkButtons();
    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    checkButtons();
  });
});

describe('SplitWorkspace', () => {
  it('supports keyboard ArrowLeft/ArrowRight, Shift step, Home, and End resizing on vertical separators', async () => {
    const user = userEvent.setup();
    render(
      <SplitWorkspace
        defaultLeftWidth={220}
        minLeftWidth={160}
        maxLeftWidth={360}
        defaultRightWidth={440}
        minRightWidth={280}
        maxRightWidth={680}
        leftPane={<div>Files</div>}
        centerPane={<div>Editor</div>}
        rightPane={<div>Preview</div>}
      />,
    );

    const leftHandle = screen.getByRole('separator', { name: 'Resize file tree pane' });
    const rightHandle = screen.getByRole('separator', { name: 'Resize preview pane' });

    expect(leftHandle).toHaveAttribute('aria-orientation', 'vertical');
    expect(leftHandle).toHaveAttribute('tabindex', '0');
    expect(leftHandle).toHaveAttribute('aria-valuenow', '220');

    leftHandle.focus();
    await user.keyboard('{ArrowRight}');
    expect(leftHandle).toHaveAttribute('aria-valuenow', '236');
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(leftHandle).toHaveAttribute('aria-valuenow', '284');
    await user.keyboard('{End}');
    expect(leftHandle).toHaveAttribute('aria-valuenow', '360');
    await user.keyboard('{Home}');
    expect(leftHandle).toHaveAttribute('aria-valuenow', '160');

    expect(rightHandle).toHaveAttribute('aria-valuenow', '440');
    rightHandle.focus();
    await user.keyboard('{ArrowLeft}');
    expect(rightHandle).toHaveAttribute('aria-valuenow', '456');
    await user.keyboard('{ArrowRight}');
    expect(rightHandle).toHaveAttribute('aria-valuenow', '440');
  });

  it('supports pointer drag resizing and double-click reset on both separators', () => {
    render(
      <SplitWorkspace
        defaultLeftWidth={220}
        minLeftWidth={160}
        maxLeftWidth={360}
        defaultRightWidth={440}
        minRightWidth={280}
        maxRightWidth={680}
        leftPane={<div>Files</div>}
        centerPane={<div>Editor</div>}
        rightPane={<div>Preview</div>}
      />,
    );

    const dispatchPointer = (
      target: Element,
      type: 'pointerdown' | 'pointermove' | 'pointerup',
      init: { button?: number; clientX: number; pointerId: number },
    ) => {
      const event = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        button: init.button ?? 0,
        clientX: init.clientX,
      });
      Object.defineProperty(event, 'pointerId', { value: init.pointerId });
      fireEvent(target, event);
    };

    const leftHandle = screen.getByRole('separator', { name: 'Resize file tree pane' });
    dispatchPointer(leftHandle, 'pointerdown', { button: 0, clientX: 220, pointerId: 1 });
    dispatchPointer(leftHandle, 'pointermove', { clientX: 270, pointerId: 1 });
    dispatchPointer(leftHandle, 'pointerup', { clientX: 270, pointerId: 1 });
    expect(leftHandle).toHaveAttribute('aria-valuenow', '270');

    fireEvent.doubleClick(leftHandle);
    expect(leftHandle).toHaveAttribute('aria-valuenow', '220');

    const rightHandle = screen.getByRole('separator', { name: 'Resize preview pane' });
    dispatchPointer(rightHandle, 'pointerdown', { button: 0, clientX: 800, pointerId: 2 });
    dispatchPointer(rightHandle, 'pointermove', { clientX: 740, pointerId: 2 });
    dispatchPointer(rightHandle, 'pointerup', { clientX: 740, pointerId: 2 });
    expect(rightHandle).toHaveAttribute('aria-valuenow', '500');

    fireEvent.doubleClick(rightHandle);
    expect(rightHandle).toHaveAttribute('aria-valuenow', '440');
  });
});

function ToastHarness({ onUndo }: { onUndo: () => void }) {
  const { showToast } = useToast();
  return (
    <div>
      <button
        type="button"
        onClick={() =>
          showToast({ message: 'File deleted', action: { label: 'Undo', onClick: onUndo } })
        }
      >
        Trigger Undo Toast
      </button>
      <button
        type="button"
        onClick={() => showToast({ message: 'Saved project', variant: 'success' })}
      >
        Trigger Auto Toast
      </button>
      <input aria-label="Editor input" />
    </div>
  );
}

describe('ToastProvider', () => {
  it('announces politely, never steals focus, auto-dismisses after 4s, and supports Undo + manual dismiss', () => {
    vi.useFakeTimers();
    const onUndo = vi.fn();

    render(
      <ToastProvider>
        <ToastHarness onUndo={onUndo} />
      </ToastProvider>,
    );

    const input = screen.getByLabelText('Editor input');
    input.focus();
    expect(document.activeElement).toBe(input);

    const liveRegion = screen.getByRole('region', { name: 'Notifications' });
    expect(liveRegion).toHaveAttribute('aria-live', 'polite');

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Auto Toast' }));
    expect(screen.getByText('Saved project')).toBeInTheDocument();
    expect(document.activeElement).not.toBe(liveRegion);

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByText('Saved project')).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Saved project')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Undo Toast' }));
    expect(screen.getByText('File deleted')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('File deleted')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Auto Toast' }));
    expect(screen.getByText('Saved project')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));
    expect(screen.queryByText('Saved project')).not.toBeInTheDocument();
  });
});

function parseTokenBlock(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  if (!match) {
    throw new Error(`Token block not found for selector: ${selector}`);
  }
  const tokens: Record<string, string> = {};
  for (const decl of match[1].matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    tokens[decl[1]] = decl[2].trim();
  }
  return tokens;
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace('#', '');
  const full =
    normalized.length === 3
      ? normalized
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : normalized;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function blendRgb(
  fg: [number, number, number],
  bg: [number, number, number],
  alpha: number,
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Design tokens WCAG AA contrast', () => {
  it('meets >= 4.5:1 contrast for all dark and light button, pill, menu, and toast pairs', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const light = parseTokenBlock(css, ':root');
    const dark = parseTokenBlock(css, "[data-theme='dark']");

    const requiredTokens = [
      '--color-background',
      '--color-card',
      '--color-primary',
      '--color-secondary',
      '--color-foreground',
      '--color-muted-foreground',
      '--color-accent',
      '--color-on-accent',
      '--color-accent-foreground',
      '--color-destructive',
      '--color-on-destructive',
      '--color-destructive-foreground',
      '--color-warning-foreground',
      '--color-ring',
    ];

    for (const [themeName, tokens] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      for (const token of requiredTokens) {
        expect(tokens[token], `${themeName} missing ${token}`).toMatch(/^#[0-9a-f]{6}$/i);
      }

      const destructiveTintOverCard = blendRgb(
        hexToRgb(tokens['--color-destructive']),
        hexToRgb(tokens['--color-card']),
        0.1,
      );

      const pairs: Array<[string, [number, number, number], [number, number, number]]> = [
        [
          'foreground on background',
          hexToRgb(tokens['--color-foreground']),
          hexToRgb(tokens['--color-background']),
        ],
        [
          'foreground on card',
          hexToRgb(tokens['--color-foreground']),
          hexToRgb(tokens['--color-card']),
        ],
        [
          'foreground on primary',
          hexToRgb(tokens['--color-foreground']),
          hexToRgb(tokens['--color-primary']),
        ],
        [
          'foreground on secondary',
          hexToRgb(tokens['--color-foreground']),
          hexToRgb(tokens['--color-secondary']),
        ],
        [
          'muted-foreground on background',
          hexToRgb(tokens['--color-muted-foreground']),
          hexToRgb(tokens['--color-background']),
        ],
        [
          'muted-foreground on card',
          hexToRgb(tokens['--color-muted-foreground']),
          hexToRgb(tokens['--color-card']),
        ],
        [
          'muted-foreground on primary',
          hexToRgb(tokens['--color-muted-foreground']),
          hexToRgb(tokens['--color-primary']),
        ],
        [
          'on-accent on accent (Compile button)',
          hexToRgb(tokens['--color-on-accent']),
          hexToRgb(tokens['--color-accent']),
        ],
        [
          'on-destructive on destructive (Cancel button)',
          hexToRgb(tokens['--color-on-destructive']),
          hexToRgb(tokens['--color-destructive']),
        ],
        [
          'accent-foreground on card (toast/icon)',
          hexToRgb(tokens['--color-accent-foreground']),
          hexToRgb(tokens['--color-card']),
        ],
        [
          'accent-foreground on primary (status pill)',
          hexToRgb(tokens['--color-accent-foreground']),
          hexToRgb(tokens['--color-primary']),
        ],
        [
          'destructive-foreground on card (Delete menu item)',
          hexToRgb(tokens['--color-destructive-foreground']),
          hexToRgb(tokens['--color-card']),
        ],
        [
          'destructive-foreground on destructive/10 pill/hover',
          hexToRgb(tokens['--color-destructive-foreground']),
          destructiveTintOverCard,
        ],
        [
          'warning-foreground on card (toast/warning)',
          hexToRgb(tokens['--color-warning-foreground']),
          hexToRgb(tokens['--color-card']),
        ],
        [
          'warning-foreground on primary (warning pill)',
          hexToRgb(tokens['--color-warning-foreground']),
          hexToRgb(tokens['--color-primary']),
        ],
        [
          'ring on primary (Toast Undo button)',
          hexToRgb(tokens['--color-ring']),
          hexToRgb(tokens['--color-primary']),
        ],
        [
          'ring on secondary (Toast Undo hover)',
          hexToRgb(tokens['--color-ring']),
          hexToRgb(tokens['--color-secondary']),
        ],
      ];

      for (const [label, fg, bg] of pairs) {
        expect(contrastRatio(fg, bg), `${themeName}: ${label}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(fullPath));
    } else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

describe('shadcn/ui semantic token collision guard', () => {
  it('never pairs bg-accent with text-accent-foreground on any line or variant string in src/components/ui', () => {
    const uiDir = resolve(process.cwd(), 'src/components/ui');
    expect(existsSync(uiDir), 'src/components/ui directory must exist').toBe(true);
    const files = collectSourceFiles(uiDir);
    expect(files.length, 'src/components/ui must contain component files').toBeGreaterThan(0);

    const bgAccentPattern = /(?<![\w-])(?:[\w./[\]:-]+:)?bg-accent(?:\/[\w.[\]-]+)?(?![\w-])/;
    const textAccentFgPattern =
      /(?<![\w-])(?:[\w./[\]:-]+:)?text-accent-foreground(?:\/[\w.[\]-]+)?(?![\w-])/;
    const stringLiteralPattern =
      /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|`([^`\\]*(?:\\.[^`\\]*)*)`/g;

    const violations: string[] = [];

    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const rel = relative(process.cwd(), file);

      content.split(/\r?\n/).forEach((line, index) => {
        if (bgAccentPattern.test(line) && textAccentFgPattern.test(line)) {
          violations.push(`${rel}:${index + 1}: ${line.trim()}`);
        }
      });

      for (const match of content.matchAll(stringLiteralPattern)) {
        const literal = match[1] ?? match[2] ?? match[3] ?? '';
        if (bgAccentPattern.test(literal) && textAccentFgPattern.test(literal)) {
          const lineNo = content.slice(0, match.index ?? 0).split(/\r?\n/).length;
          violations.push(
            `${rel}:${lineNo}: string literal ${literal.replace(/\s+/g, ' ').trim()}`,
          );
        }
      }
    }

    expect(
      violations,
      `Found bg-accent + text-accent-foreground collisions:\n${violations.join('\n')}`,
    ).toEqual([]);
  });
});
