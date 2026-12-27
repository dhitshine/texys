import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CompileStats } from '@texys/compiler-core';
import type { ProjectMeta } from '../src/store/project-db';
import { Toolbar, type ToolbarProps } from '../src/components/Toolbar';
import { SplitWorkspace } from '../src/components/SplitWorkspace';
import { ToastProvider, useToast } from '../src/components/ToastProvider';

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
    expect(props.onDeleteProject).toHaveBeenCalledWith('proj-1');

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const zipFile = new File([new Uint8Array([80, 75, 3, 4])], 'paper.zip', {
      type: 'application/zip',
    });
    await user.upload(fileInput, zipFile);
    expect(props.onImportZip).toHaveBeenCalledWith(zipFile);
  });

  it('renders brand wordmark as clickable button only when onBrandClick is provided', async () => {
    const user = userEvent.setup();
    const onBrandClick = vi.fn();
    const { rerender, props } = renderToolbar({ onBrandClick });

    const brandBtn = screen.getByRole('button', { name: 'texys' });
    await user.click(brandBtn);
    expect(onBrandClick).toHaveBeenCalledTimes(1);

    rerender(<Toolbar {...props} onBrandClick={undefined} />);
    expect(screen.queryByRole('button', { name: 'texys' })).not.toBeInTheDocument();
    expect(screen.getByText('texys')).toBeInTheDocument();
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

describe('ToastProvider', () => {
  function ToastHarness({ onUndo }: { onUndo: () => void }) {
    const { showToast } = useToast();
    return (
      <div>
        <button type="button" onClick={() => showToast({ message: 'File deleted', action: { label: 'Undo', onClick: onUndo } })}>
          Trigger Undo Toast
        </button>
        <button type="button" onClick={() => showToast({ message: 'Saved project', variant: 'success' })}>
          Trigger Auto Toast
        </button>
        <input aria-label="Editor input" />
      </div>
    );
  }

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
