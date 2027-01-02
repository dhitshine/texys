import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CompileStats } from '@texys/compiler-core';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorCommandPalette } from '../src/components/EditorCommandPalette';
import { SplitWorkspace } from '../src/components/SplitWorkspace';
import { ToastProvider, useToast } from '../src/components/ToastProvider';
import { Toolbar, type ToolbarProps } from '../src/components/Toolbar';
import { Command, CommandDialog, CommandInput, CommandList } from '../src/components/ui/command';
import type { ProjectMeta } from '../src/store/project-db';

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

    const engineTrigger = screen.getByRole('combobox', { name: 'TeX engine' });
    expect(engineTrigger).toHaveTextContent('pdfLaTeX');

    await user.click(engineTrigger);
    const xelatexOption = await screen.findByRole('option', { name: 'XeLaTeX' });
    await user.click(xelatexOption);
    expect(props.onEngineChange).toHaveBeenCalledWith('xelatex');
  });

  it('lists only .tex files in main file combobox, supports search filtering, and marks active entrypoint', async () => {
    const user = userEvent.setup();
    const { props } = renderToolbar();

    const mainTrigger = screen.getByRole('combobox', { name: 'Main file' });
    expect(mainTrigger).toHaveTextContent('main.tex');

    await user.click(mainTrigger);
    const listbox = await screen.findByRole('listbox');
    const options = within(listbox).getAllByRole('option');
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      'appendix.TEX',
      'chapters/intro.tex',
      'main.tex',
    ]);
    const activeOption = options.find((option) => option.textContent?.trim() === 'main.tex');
    expect(activeOption).toHaveAttribute('aria-selected', 'true');

    const searchInput = screen.getByRole('combobox', { name: 'Search main TeX files' });
    await user.type(searchInput, 'intro');
    await waitFor(() => {
      const filtered = within(screen.getByRole('listbox')).getAllByRole('option');
      expect(filtered.map((option) => option.textContent?.trim())).toEqual(['chapters/intro.tex']);
    });

    await user.click(screen.getByRole('option', { name: 'chapters/intro.tex' }));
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
    expect(pill).toHaveTextContent('Built in 180 ms');
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);

    rerender(
      <Toolbar
        {...props}
        compileStatus="ready"
        compileStats={createStats({ totalMs: 42, pdfCacheHit: true, formatCache: 'hit-ram' })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Up to date');

    rerender(
      <Toolbar
        {...props}
        compileStatus="ready"
        compileStats={createStats({ totalMs: 640, formatCache: 'miss-warming' })}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Built in 640 ms, setup saved');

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
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Warming format...');
  });

  it('supports Compile and Force full rebuild menu action when idle', async () => {
    const user = userEvent.setup();
    const { props } = renderToolbar({ compileStatus: 'ready' });

    await user.click(screen.getByRole('button', { name: 'Compile' }));
    expect(props.onCompile).toHaveBeenCalledWith(false);

    await user.click(screen.getByRole('button', { name: 'More compile options' }));
    const menu = await screen.findByRole('menu');
    await user.click(within(menu).getByRole('menuitem', { name: 'Force full rebuild' }));
    expect(props.onCompile).toHaveBeenCalledWith(true);
  });

  it('toggles auto-compile switch and dark/light theme button', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderToolbar({ theme: 'dark' });

    const autoSwitch = screen.getByRole('switch', { name: 'Compile automatically' });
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

    const projectTrigger = screen.getByRole('combobox', { name: 'Active project' });
    expect(projectTrigger).toHaveTextContent('Quantum Notes');
    await user.click(projectTrigger);
    await user.click(await screen.findByRole('option', { name: 'XeLaTeX Resume' }));
    expect(props.onSelectProject).toHaveBeenCalledWith('proj-2');

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Create project' }));
    expect(props.onCreateProject).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename project' }));
    const renameDialog = await screen.findByRole('dialog');
    const nameInput = within(renameDialog).getByLabelText('Project name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Thesis Draft{Enter}');
    expect(props.onRenameProject).toHaveBeenCalledWith('Thesis Draft');

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Export .zip' }));
    expect(props.onExportZip).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Delete project' }));
    expect(props.onDeleteProject).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByRole('alertdialog');
    expect(confirmDialog).toHaveTextContent('Quantum Notes');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Delete project' }));
    expect(props.onDeleteProject).toHaveBeenCalledWith('proj-1');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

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
    await user.click(await screen.findByRole('menuitem', { name: 'Delete project' }));

    expect(props.onDeleteProject).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    const labelledBy = dialog.getAttribute('aria-labelledby');
    const describedBy = dialog.getAttribute('aria-describedby');
    expect(labelledBy).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(labelledBy as string)).toHaveTextContent(
      /Delete "Quantum Notes"\?/i,
    );
    expect(document.getElementById(describedBy as string)).toHaveTextContent('Quantum Notes');
    expect(document.getElementById(describedBy as string)).toHaveTextContent(
      /permanently deletes/i,
    );

    const cancelBtn = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => {
      expect(cancelBtn).toHaveFocus();
    });
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(props.onDeleteProject).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(menuTrigger).toHaveFocus();
    });

    await user.click(menuTrigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Delete project' }));
    await user.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    );
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(props.onDeleteProject).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(menuTrigger).toHaveFocus();
    });

    await user.click(menuTrigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Delete project' }));
    const confirmBtn = within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Delete project',
    });
    expect(confirmBtn).toHaveClass('bg-destructive', 'text-on-destructive', 'focus-visible:ring-2');
    await user.click(confirmBtn);
    expect(props.onDeleteProject).toHaveBeenCalledTimes(1);
    expect(props.onDeleteProject).toHaveBeenCalledWith('proj-1');
  });

  it('keeps destructive menu item styled with destructive tone tokens', async () => {
    const user = userEvent.setup();
    renderToolbar();

    await user.click(screen.getByRole('button', { name: 'Project actions' }));
    const deleteItem = await screen.findByRole('menuitem', { name: 'Delete project' });
    expect(deleteItem).toHaveAttribute('data-variant', 'destructive');
    expect(deleteItem).toHaveClass('data-[variant=destructive]:text-destructive-foreground');
  });

  it('renders Command palette trigger button only when onOpenCommandPalette is provided', async () => {
    const user = userEvent.setup();
    const onOpenCommandPalette = vi.fn();
    const { rerender, props } = renderToolbar({ onOpenCommandPalette });

    const cmdBtn = screen.getByRole('button', { name: 'Command palette' });
    await user.click(cmdBtn);
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} onOpenCommandPalette={undefined} />);
    expect(screen.queryByRole('button', { name: 'Command palette' })).not.toBeInTheDocument();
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
    expect(
      screen.getByText(
        (_, element) =>
          element?.getAttribute('data-wordmark-variant') === 'navbar' &&
          element.textContent === 'TeXys',
      ),
    ).toBeInTheDocument();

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

    const syncBtn = screen.getByRole('button', { name: 'WebDAV sync' });
    expect(syncBtn).not.toHaveAttribute('title');
    await user.hover(syncBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'WebDAV sync, synced',
      );
    });
    await user.unhover(syncBtn);
    await user.click(syncBtn);
    expect(onOpenSync).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} onOpenSync={undefined} />);
    expect(screen.queryByRole('button', { name: 'WebDAV sync' })).not.toBeInTheDocument();
  });

  it('renders Project dashboard button when onOpenProjects is provided and shows syncUsername in tooltip', async () => {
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

    const projectsBtn = screen.getByRole('button', { name: 'Project dashboard' });
    expect(projectsBtn).not.toHaveAttribute('title');
    await user.click(projectsBtn);
    expect(onOpenProjects).toHaveBeenCalledTimes(1);

    const syncBtn = screen.getByRole('button', { name: 'WebDAV sync' });
    expect(syncBtn).not.toHaveAttribute('title');
    await user.hover(syncBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'WebDAV sync for alice, synced',
      );
    });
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
    expect(sourceLink).not.toHaveAttribute('title');
    expect(repoBtn).not.toBe(sourceLink);
    expect(repoBtn).not.toHaveAttribute('title');
    await user.hover(repoBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'Link GitHub repo',
      );
    });
    await user.unhover(repoBtn);
    expect(repoBtn.querySelector('.bg-ring, .bg-warning-foreground')).toBeNull();

    await user.click(repoBtn);
    expect(onOpenGitHub).toHaveBeenCalledTimes(1);
    await user.unhover(repoBtn);

    rerender(
      <Toolbar
        {...props}
        onOpenGitHub={onOpenGitHub}
        githubBinding={binding}
        githubStatusTone="dirty"
      />,
    );
    const dirtyBtn = screen.getByRole('button', { name: 'GitHub repository' });
    await user.hover(dirtyBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/thesis@feat/intro',
      );
    });
    await user.unhover(dirtyBtn);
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
    await user.hover(aheadBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/thesis@feat/intro',
      );
    });
    await user.unhover(aheadBtn);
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
    await user.hover(conflictBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/thesis@feat/intro',
      );
    });
    await user.unhover(conflictBtn);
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
    await user.hover(idleBtn);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="tooltip-content"]')).toHaveTextContent(
        'alice/thesis@feat/intro',
      );
    });
    await user.unhover(idleBtn);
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

  it('disables width transitions while dragging a separator and keeps them enabled when idle', async () => {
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

    const leftPane = screen.getByRole('complementary', { name: 'Project files' });
    const rightPane = screen.getByRole('region', { name: 'PDF preview' });
    const leftHandle = screen.getByRole('separator', { name: 'Resize file tree pane' });

    expect(leftPane.className).toContain('transition-[width]');
    expect(rightPane.className).toContain('transition-[width]');

    dispatchPointer(leftHandle, 'pointerdown', { button: 0, clientX: 220, pointerId: 1 });
    expect(leftPane.className).not.toContain('transition-[width]');
    expect(rightPane.className).not.toContain('transition-[width]');

    dispatchPointer(leftHandle, 'pointermove', { clientX: 260, pointerId: 1 });
    expect(leftHandle).toHaveAttribute('aria-valuenow', '260');
    expect(leftPane.className).not.toContain('transition-[width]');

    dispatchPointer(leftHandle, 'pointerup', { clientX: 260, pointerId: 1 });
    expect(leftPane.className).toContain('transition-[width]');
    expect(rightPane.className).toContain('transition-[width]');

    leftHandle.focus();
    await user.keyboard('{ArrowRight}');
    expect(leftHandle).toHaveAttribute('aria-valuenow', '276');
    expect(leftPane.className).toContain('transition-[width]');

    fireEvent.doubleClick(leftHandle);
    expect(leftHandle).toHaveAttribute('aria-valuenow', '220');
  });

  it('collapses left pane to 0px and hides left splitter when leftCollapsed is true', () => {
    const { container } = render(
      <SplitWorkspace
        defaultLeftWidth={220}
        minLeftWidth={160}
        maxLeftWidth={360}
        defaultRightWidth={440}
        minRightWidth={280}
        maxRightWidth={680}
        leftCollapsed={true}
        leftPane={<div>Files</div>}
        centerPane={<div>Editor</div>}
        rightPane={<div>Preview</div>}
      />,
    );

    expect(screen.queryByRole('complementary', { name: 'Project files' })).toBeNull();
    const leftPane = container.querySelector('aside[aria-label="Project files"]');
    expect(leftPane).not.toBeNull();
    expect(leftPane).toHaveAttribute('aria-hidden', 'true');
    expect(leftPane).toHaveStyle({ width: '0px' });
    expect(screen.queryByRole('separator', { name: 'Resize file tree pane' })).toBeNull();
    expect(screen.getByRole('separator', { name: 'Resize preview pane' })).toBeInTheDocument();
  });

  it('fires onResizingChange(true) on pointerdown and onResizingChange(false) on pointerup', () => {
    const onResizingChange = vi.fn();
    render(
      <SplitWorkspace
        defaultLeftWidth={220}
        minLeftWidth={160}
        maxLeftWidth={360}
        defaultRightWidth={440}
        minRightWidth={280}
        maxRightWidth={680}
        onResizingChange={onResizingChange}
        leftPane={<div>Files</div>}
        centerPane={<div>Editor</div>}
        rightPane={<div>Preview</div>}
      />,
    );

    const dispatchPointer = (
      target: Element,
      type: 'pointerdown' | 'pointerup',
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
    expect(onResizingChange).toHaveBeenCalledWith(true);

    dispatchPointer(leftHandle, 'pointerup', { clientX: 220, pointerId: 1 });
    expect(onResizingChange).toHaveBeenLastCalledWith(false);
    expect(onResizingChange).toHaveBeenCalledTimes(2);
  });

  it('re-clamps pane widths via ResizeObserver when the container shrinks', () => {
    let resizeCallback: (() => void) | null = null;
    const originalResizeObserver = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = () => cb([], this as unknown as ResizeObserver);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };

    try {
      const { container } = render(
        <SplitWorkspace
          defaultLeftWidth={300}
          minLeftWidth={160}
          maxLeftWidth={420}
          defaultRightWidth={600}
          minRightWidth={260}
          maxRightWidth={760}
          minCenterWidth={320}
          leftPane={<div>Files</div>}
          centerPane={<div>Editor</div>}
          rightPane={<div>Preview</div>}
        />,
      );

      const wrapper = container.firstElementChild as HTMLDivElement;
      Object.defineProperty(wrapper, 'clientWidth', { configurable: true, value: 900 });
      act(() => {
        resizeCallback?.();
      });

      const leftHandle = screen.getByRole('separator', { name: 'Resize file tree pane' });
      const rightHandle = screen.getByRole('separator', { name: 'Resize preview pane' });
      const leftVal = Number(leftHandle.getAttribute('aria-valuenow'));
      const rightVal = Number(rightHandle.getAttribute('aria-valuenow'));
      expect(leftVal + rightVal + 320 + 12).toBeLessThanOrEqual(900);
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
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
      <button type="button" onClick={() => showToast({ message: 'Sync failed', variant: 'error' })}>
        Trigger Error Toast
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
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss message' }));
    expect(screen.queryByText('Saved project')).not.toBeInTheDocument();
  });

  it('persists error and action toasts until manually dismissed or acted upon', () => {
    vi.useFakeTimers();
    const onUndo = vi.fn();

    render(
      <ToastProvider>
        <ToastHarness onUndo={onUndo} />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Error Toast' }));
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Undo Toast' }));
    act(() => {
      vi.advanceTimersByTime(30000);
    });
    expect(screen.getByText('Sync failed')).toBeInTheDocument();
    expect(screen.getByText('File deleted')).toBeInTheDocument();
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

function parseRgba(value: string): { rgb: [number, number, number]; alpha: number } {
  const match = value.match(/^rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([0-9.]+)\s*\)$/);
  if (!match) {
    throw new Error(`Expected rgba(...) token, got: ${value}`);
  }
  return {
    rgb: [Number(match[1]), Number(match[2]), Number(match[3])],
    alpha: Number(match[4]),
  };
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
      '--color-info-foreground',
      '--color-input-border',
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
          'info-foreground on card (info icon/diagnostic)',
          hexToRgb(tokens['--color-info-foreground']),
          hexToRgb(tokens['--color-card']),
        ],
        [
          'info-foreground on background',
          hexToRgb(tokens['--color-info-foreground']),
          hexToRgb(tokens['--color-background']),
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

      // Form input boundary token must meet WCAG 1.4.11 (>= 3:1) against card and background
      expect(
        contrastRatio(hexToRgb(tokens['--color-input-border']), hexToRgb(tokens['--color-card'])),
        `${themeName}: input-border on card`,
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrastRatio(
          hexToRgb(tokens['--color-input-border']),
          hexToRgb(tokens['--color-background']),
        ),
        `${themeName}: input-border on background`,
      ).toBeGreaterThanOrEqual(3);

      // Paper-anchored PDF link & highlight overlays must maintain WCAG 1.4.11 (>= 3:1) and 1.4.3 (>= 4.5:1) on #ffffff in both themes
      const pdfPage = hexToRgb(tokens['--color-pdf-page']);
      const pdfInk = hexToRgb(tokens['--color-pdf-ink']);
      const pdfLinkRing = hexToRgb(tokens['--color-pdf-link-ring']);
      const pdfHighlightBorder = hexToRgb(tokens['--color-pdf-highlight-border']);
      const pdfLinkHover = parseRgba(tokens['--color-pdf-link-hover']);
      const pdfHighlight = parseRgba(tokens['--color-pdf-highlight']);
      expect(
        contrastRatio(pdfLinkRing, pdfPage),
        `${themeName}: pdf-link-ring on pdf-page`,
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrastRatio(pdfHighlightBorder, pdfPage),
        `${themeName}: pdf-highlight-border on pdf-page`,
      ).toBeGreaterThanOrEqual(3);
      expect(
        contrastRatio(pdfInk, blendRgb(pdfLinkHover.rgb, pdfPage, pdfLinkHover.alpha)),
        `${themeName}: pdf-ink on pdf-link-hover`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrastRatio(pdfInk, blendRgb(pdfHighlight.rgb, pdfPage, pdfHighlight.alpha)),
        `${themeName}: pdf-ink on pdf-highlight`,
      ).toBeGreaterThanOrEqual(4.5);

      // Selected editor syntax contrast on active line must not regress below 4.5:1
      const bgRgb = hexToRgb(tokens['--color-background']);
      const activeRgba = parseRgba(tokens['--color-editor-active-line']);
      const selectionRgba = parseRgba(tokens['--color-editor-selection']);
      const activeBg = blendRgb(activeRgba.rgb, bgRgb, activeRgba.alpha);
      const selectedActiveBg = blendRgb(selectionRgba.rgb, activeBg, selectionRgba.alpha);
      const requiredSelectedTokens =
        themeName === 'dark'
          ? [
              '--color-foreground',
              '--color-syntax-keyword',
              '--color-syntax-command',
              '--color-syntax-comment',
              '--color-syntax-math',
              '--color-syntax-brace',
              '--color-syntax-string',
              '--color-syntax-type',
              '--color-syntax-invalid',
            ]
          : [
              '--color-foreground',
              '--color-syntax-keyword',
              '--color-syntax-command',
              '--color-syntax-math',
              '--color-syntax-brace',
              '--color-syntax-invalid',
            ];
      for (const token of requiredSelectedTokens) {
        expect(
          contrastRatio(hexToRgb(tokens[token]), selectedActiveBg),
          `${themeName}: ${token} on active+selected editor line`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('Foundation typography, selection tokens, and Button transitions', () => {
  it('loads Literata, Inter, and Cascadia Code, defines translucent editor selection tokens, and avoids transition-all on Button', () => {
    const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const tokensCss = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');
    const buttonSrc = readFileSync(resolve(process.cwd(), 'src/components/ui/button.tsx'), 'utf8');

    expect(indexHtml).toContain('Literata');
    expect(indexHtml).toContain('Inter');
    expect(indexHtml).toContain('Cascadia+Code');
    expect(indexHtml).not.toContain('JetBrains+Mono');
    expect(tokensCss).toMatch(/--font-display:\s*'Literata'/);
    expect(tokensCss).toMatch(/--font-sans:\s*'Inter'/);
    expect(tokensCss).toMatch(/--font-mono:\s*'Cascadia Code'/);
    expect(tokensCss).toContain('--color-editor-active-line: rgba(21, 21, 19, 0.045);');
    expect(tokensCss).toContain('--color-editor-selection: rgba(240, 106, 78, 0.14);');
    expect(tokensCss).toContain('--color-editor-active-line: rgba(245, 244, 239, 0.06);');
    expect(tokensCss).toContain('--color-editor-selection: rgba(240, 106, 78, 0.2);');
    expect(tokensCss).toContain('--color-pdf-link-ring: #9e2914;');
    expect(tokensCss).toContain('outline: 2px solid var(--color-pdf-link-ring);');
    expect(tokensCss).toContain('.pdf-link-layer');
    expect(tokensCss).toContain('.pdf-link-box');
    expect(tokensCss).toContain('.pdf-link-arrival');
    expect(tokensCss).toMatch(
      /@media \(hover: hover\) and \(pointer: fine\)[\s\S]*\.pdf-link-box:hover/,
    );
    expect(buttonSrc).not.toContain('transition-all');
    expect(buttonSrc).toContain('active:not-aria-[haspopup]:scale-[0.97]');
    expect(buttonSrc).toContain('motion-reduce:active:scale-100');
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

function renderCommandPalette(
  overrides: Partial<ComponentProps<typeof EditorCommandPalette>> = {},
) {
  const props: ComponentProps<typeof EditorCommandPalette> = {
    open: true,
    onOpenChange: vi.fn(),
    files: ['main.tex', 'chapters/intro.tex', 'refs.bib'],
    projects: sampleProjects,
    activeProjectId: 'proj-1',
    engine: 'pdflatex',
    theme: 'dark',
    onSelectFile: vi.fn(),
    onSelectProject: vi.fn(),
    onEngineChange: vi.fn(),
    onCompile: vi.fn(),
    onJumpToPdf: vi.fn(),
    onOpenGitHub: vi.fn(),
    onOpenSync: vi.fn(),
    onToggleDiagnostics: vi.fn(),
    onToggleTheme: vi.fn(),
    onNavigate: vi.fn(),
    ...overrides,
  };
  return { ...render(<EditorCommandPalette {...props} />), props };
}

describe('CommandDialog accessibility', () => {
  it('renders DialogHeader inside the modal dialog popup with aria-modal="true"', async () => {
    render(
      <CommandDialog open onOpenChange={vi.fn()} title="Command Palette">
        <Command>
          <CommandInput placeholder="Type a command..." />
          <CommandList />
        </Command>
      </CommandDialog>,
    );

    const dialog = await screen.findByRole('dialog', { name: 'Command Palette' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.querySelector('[data-slot="dialog-header"]')).not.toBeNull();
    expect(within(dialog).getByText('Command Palette')).toBeInTheDocument();
  });
});

describe('EditorCommandPalette', () => {
  it('renders commands, filters files and actions, emits zero emojis, and invokes callbacks on selection', async () => {
    const user = userEvent.setup();
    const { props } = renderCommandPalette();

    const dialog = await screen.findByRole('dialog', { name: /Command palette/i });
    expect(EMOJI_REGEX.test(dialog.textContent ?? '')).toBe(false);

    const searchInput = within(dialog).getByRole('combobox');
    await user.type(searchInput, 'intro.tex');
    const fileItem = await within(dialog).findByRole('option', { name: /chapters\/intro\.tex/i });
    await user.click(fileItem);
    expect(props.onSelectFile).toHaveBeenCalledWith('chapters/intro.tex');
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('invokes compile, rebuild, sync, GitHub, diagnostics, engine, project, theme, and navigation commands', async () => {
    const user = userEvent.setup();
    const { props } = renderCommandPalette();

    const run = async (query: string, optionLabel: RegExp) => {
      const dialog = await screen.findByRole('dialog');
      const input = within(dialog).getByRole('combobox');
      await user.clear(input);
      await user.type(input, query);
      await user.click(await within(dialog).findByRole('option', { name: optionLabel }));
    };

    await run('Force full rebuild', /Force full rebuild/i);
    expect(props.onCompile).toHaveBeenCalledWith(true);

    await run('Compile document', /Compile document/i);
    expect(props.onCompile).toHaveBeenCalledWith(false);

    await run('Jump to PDF', /Jump to PDF/i);
    expect(props.onJumpToPdf).toHaveBeenCalledTimes(1);

    await run('WebDAV', /WebDAV sync/i);
    expect(props.onOpenSync).toHaveBeenCalledTimes(1);

    await run('GitHub', /GitHub repository/i);
    expect(props.onOpenGitHub).toHaveBeenCalledTimes(1);

    await run('diagnostics', /Show or hide diagnostics/i);
    expect(props.onToggleDiagnostics).toHaveBeenCalledTimes(1);

    await run('XeLaTeX', /Switch engine to XeLaTeX/i);
    expect(props.onEngineChange).toHaveBeenCalledWith('xelatex');

    await run('Resume', /XeLaTeX Resume/i);
    expect(props.onSelectProject).toHaveBeenCalledWith('proj-2');

    await run('light theme', /Switch to light theme/i);
    expect(props.onToggleTheme).toHaveBeenCalledTimes(1);

    await run('docs', /Open docs/i);
    expect(props.onNavigate).toHaveBeenCalledWith('/docs');
  });

  it('invokes onToggleSidebar when selecting Toggle file tree', async () => {
    const user = userEvent.setup();
    const onToggleSidebar = vi.fn();
    const { props } = renderCommandPalette({ onToggleSidebar });

    const dialog = await screen.findByRole('dialog');
    const input = within(dialog).getByRole('combobox');
    await user.type(input, 'file tree');
    await user.click(
      await within(dialog).findByRole('option', { name: /Show or hide file tree/i }),
    );

    expect(onToggleSidebar).toHaveBeenCalledTimes(1);
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });

  it('handles Ctrl/Cmd+K toggle, ignores Ctrl/Cmd+J and Ctrl/Cmd +/-/0, and closes on Escape', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <div>
        <input aria-label="Editor focus target" />
        <EditorCommandPalette
          open={false}
          onOpenChange={onOpenChange}
          files={['main.tex']}
          projects={sampleProjects}
          activeProjectId="proj-1"
          engine="pdflatex"
          theme="dark"
          onSelectFile={vi.fn()}
          onSelectProject={vi.fn()}
          onEngineChange={vi.fn()}
          onCompile={vi.fn()}
          onJumpToPdf={vi.fn()}
          onOpenGitHub={vi.fn()}
          onOpenSync={vi.fn()}
          onToggleDiagnostics={vi.fn()}
          onToggleTheme={vi.fn()}
          onNavigate={vi.fn()}
        />
      </div>,
    );

    const target = screen.getByLabelText('Editor focus target');
    target.focus();

    for (const [key, init] of [
      ['j', { ctrlKey: true }],
      ['j', { metaKey: true }],
      ['+', { ctrlKey: true }],
      ['=', { metaKey: true }],
      ['-', { ctrlKey: true }],
      ['0', { metaKey: true }],
    ] as const) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
      target.dispatchEvent(event);
      expect(event.defaultPrevented, `${key} should not be intercepted`).toBe(false);
    }
    expect(onOpenChange).not.toHaveBeenCalled();

    const ctrlK = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(ctrlK);
    expect(ctrlK.defaultPrevented).toBe(true);
    expect(onOpenChange).toHaveBeenCalledWith(true);

    onOpenChange.mockClear();
    const cmdK = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(cmdK);
    expect(cmdK.defaultPrevented).toBe(true);
    expect(onOpenChange).toHaveBeenCalledWith(true);

    cleanup();
    const { props } = renderCommandPalette({ open: true });
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(props.onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it('ignores Ctrl/Cmd+K during repeat, IME composition, or when a dialog or alertdialog is open', () => {
    const onOpenChange = vi.fn();
    render(
      <div>
        <div role="dialog" aria-label="Existing modal" />
        <EditorCommandPalette
          open={false}
          onOpenChange={onOpenChange}
          files={['main.tex']}
          projects={sampleProjects}
          activeProjectId="proj-1"
          engine="pdflatex"
          theme="dark"
          onSelectFile={vi.fn()}
          onSelectProject={vi.fn()}
          onEngineChange={vi.fn()}
          onCompile={vi.fn()}
          onJumpToPdf={vi.fn()}
          onOpenGitHub={vi.fn()}
          onOpenSync={vi.fn()}
          onToggleDiagnostics={vi.fn()}
          onToggleTheme={vi.fn()}
          onNavigate={vi.fn()}
        />
      </div>,
    );

    const dialogBlockedEvent = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(dialogBlockedEvent);
    expect(dialogBlockedEvent.defaultPrevented).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();

    cleanup();
    render(
      <div>
        <div role="alertdialog" aria-label="Existing confirmation" />
        <EditorCommandPalette
          open={false}
          onOpenChange={onOpenChange}
          files={['main.tex']}
          projects={sampleProjects}
          activeProjectId="proj-1"
          engine="pdflatex"
          theme="dark"
          onSelectFile={vi.fn()}
          onSelectProject={vi.fn()}
          onEngineChange={vi.fn()}
          onCompile={vi.fn()}
          onJumpToPdf={vi.fn()}
          onOpenGitHub={vi.fn()}
          onOpenSync={vi.fn()}
          onToggleDiagnostics={vi.fn()}
          onToggleTheme={vi.fn()}
          onNavigate={vi.fn()}
        />
      </div>,
    );

    const alertDialogBlockedEvent = new KeyboardEvent('keydown', {
      key: 'k',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(alertDialogBlockedEvent);
    expect(alertDialogBlockedEvent.defaultPrevented).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();

    cleanup();
    renderCommandPalette({ open: false, onOpenChange });

    const repeatEvent = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(repeatEvent);
    expect(repeatEvent.defaultPrevented).toBe(false);

    const composingEvent = new KeyboardEvent('keydown', {
      key: 'k',
      ctrlKey: true,
      isComposing: true,
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(composingEvent);
    expect(composingEvent.defaultPrevented).toBe(false);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('keeps ToastProvider, Toolbar, EditorCommandPalette, and FileTree free of raw hex literals', () => {
    const hexPattern = /#[0-9a-fA-F]{3,8}\b/;
    for (const relPath of [
      'src/components/ToastProvider.tsx',
      'src/components/Toolbar.tsx',
      'src/components/EditorCommandPalette.tsx',
      'src/components/FileTree.tsx',
    ]) {
      const source = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(hexPattern.test(source), `${relPath} must not contain raw hex literals`).toBe(false);
    }
  });

  it('disambiguates duplicate project display names by id inside cmdk', async () => {
    const user = userEvent.setup();
    const duplicateProjects: ProjectMeta[] = [
      {
        id: 'proj-alpha',
        name: 'Shared Draft',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1000,
        updatedAt: 2000,
      },
      {
        id: 'proj-beta',
        name: 'Shared Draft',
        engine: 'xelatex',
        mainFile: 'main.tex',
        autoCompile: false,
        createdAt: 1500,
        updatedAt: 2500,
      },
    ];
    const { props } = renderCommandPalette({
      projects: duplicateProjects,
      activeProjectId: 'proj-alpha',
    });

    const dialog = await screen.findByRole('dialog');
    const options = within(dialog).getAllByRole('option', { name: /Shared Draft/i });
    expect(options).toHaveLength(2);

    await user.click(options[1]);
    expect(props.onSelectProject).toHaveBeenCalledWith('proj-beta');
    expect(props.onOpenChange).toHaveBeenCalledWith(false);
  });
});
