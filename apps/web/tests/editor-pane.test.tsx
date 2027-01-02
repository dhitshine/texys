// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  acceptCompletion,
  completionStatus,
  currentCompletions,
  startCompletion,
} from '@codemirror/autocomplete';
import { forEachDiagnostic } from '@codemirror/lint';
import { EditorView } from '@codemirror/view';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Diagnostic } from '@texys/compiler-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { EditorPane } from '../src/components/EditorPane';
import { countLatexWords, extractLatexOutline } from '../src/components/latex-outline';

beforeAll(() => {
  const store = new Map<string, string>();
  Object.defineProperty(window, 'localStorage', {
    value: {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(key: string) {
        return store.has(key) ? (store.get(key) ?? null) : null;
      },
      key(index: number) {
        return Array.from(store.keys())[index] ?? null;
      },
      removeItem(key: string) {
        store.delete(key);
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
    },
    configurable: true,
    writable: true,
  });

  // jsdom lacks layout methods CodeMirror 6 calls during measurement/scrolling
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () =>
      ({ length: 0, item: () => null }) as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () =>
      ({
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
  }
  if (!HTMLElement.prototype.scrollIntoView) {
    HTMLElement.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem('texys-editor-font-size');
  window.localStorage.removeItem('texys-editor-word-wrap');
});

function getEditorView(container: HTMLElement): EditorView {
  const cmEditor = container.querySelector('.cm-editor');
  if (!cmEditor) {
    throw new Error('Could not locate .cm-editor element');
  }
  const view = EditorView.findFromDOM(cmEditor as HTMLElement);
  if (!view) {
    throw new Error('Could not locate CodeMirror EditorView from DOM');
  }
  return view;
}

function renderEditor(overrides: Partial<Parameters<typeof EditorPane>[0]> = {}) {
  const props: Parameters<typeof EditorPane>[0] = {
    openTabs: ['main.tex', 'chapters/method.tex'],
    activePath: 'main.tex',
    content: '\\documentclass{article}\n\\begin{document}\nHello texys\nLine 4\n\\end{document}\n',
    diagnostics: [],
    theme: 'dark',
    onChange: vi.fn(),
    onSelectTab: vi.fn(),
    onCloseTab: vi.fn(),
    onCompileShortcut: vi.fn(),
    onSyncTexForward: vi.fn(),
    ...overrides,
  };
  return { ...render(<EditorPane {...props} />), props };
}

describe('EditorPane', () => {
  it('renders accessible tabs, supports selection, keyboard nav, close button, and middle-click close', async () => {
    const user = userEvent.setup();
    const { props } = renderEditor();

    const mainTab = screen.getByRole('tab', { name: 'main.tex' });
    const methodTab = screen.getByRole('tab', { name: 'method.tex' });
    expect(mainTab).toHaveAttribute('aria-selected', 'true');
    expect(methodTab).toHaveAttribute('aria-selected', 'false');
    expect(methodTab).toHaveAttribute('title', 'chapters/method.tex');

    await user.click(methodTab);
    expect(props.onSelectTab).toHaveBeenCalledWith('chapters/method.tex');

    mainTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(props.onSelectTab).toHaveBeenCalledWith('chapters/method.tex');

    const closeMethodBtn = screen.getByRole('button', { name: /close chapters\/method\.tex/i });
    await user.click(closeMethodBtn);
    expect(props.onCloseTab).toHaveBeenCalledWith('chapters/method.tex');

    fireEvent.mouseDown(mainTab, { button: 1 });
    fireEvent(mainTab, new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    expect(props.onCloseTab).toHaveBeenCalledWith('main.tex');
  });

  it('disambiguates duplicate tab basenames with parent folder prefix', () => {
    renderEditor({
      openTabs: ['ch1/intro.tex', 'ch2/intro.tex'],
      activePath: 'ch1/intro.tex',
    });

    expect(screen.getByRole('tab', { name: 'ch1/intro.tex' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'ch2/intro.tex' })).toBeInTheDocument();
  });

  it('mounts CodeMirror 6, emits onChange on edits, and does not loop on external content sync', () => {
    const { container, props, rerender } = renderEditor();
    const view = getEditorView(container);

    expect(view.state.doc.toString()).toContain('Hello texys');
    expect(props.onChange).not.toHaveBeenCalled();

    // External update should sync doc without emitting onChange
    const updatedContent =
      '\\documentclass{article}\n\\begin{document}\nUpdated externally\n\\end{document}\n';
    rerender(<EditorPane {...props} content={updatedContent} />);
    expect(view.state.doc.toString()).toBe(updatedContent);
    expect(props.onChange).not.toHaveBeenCalled();

    // Internal user edit should emit onChange once
    view.dispatch({
      changes: { from: 0, to: 0, insert: '% note\n' },
    });
    expect(props.onChange).toHaveBeenCalledTimes(1);
    expect(props.onChange).toHaveBeenCalledWith('main.tex', `% note\n${updatedContent}`);
  });

  it('handles jumpTarget line clamping and deferred jumps across tab switches', () => {
    const { container, props, rerender } = renderEditor({
      activePath: 'main.tex',
      content: 'Line 1\nLine 2\nLine 3\nLine 4\n',
    });
    const view = getEditorView(container);

    // Same-file jump to line 3
    rerender(
      <EditorPane
        {...props}
        content={'Line 1\nLine 2\nLine 3\nLine 4\n'}
        jumpTarget={{ file: 'main.tex', line: 3, nonce: 1 }}
      />,
    );
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(3);

    // Out-of-bounds line clamps to last line
    rerender(
      <EditorPane
        {...props}
        content={'Line 1\nLine 2\nLine 3\nLine 4\n'}
        jumpTarget={{ file: 'main.tex', line: 999, nonce: 2 }}
      />,
    );
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(5);

    // Deferred jump: file doesn't match activePath yet
    rerender(
      <EditorPane
        {...props}
        activePath="main.tex"
        content={'Line 1\nLine 2\nLine 3\nLine 4\n'}
        jumpTarget={{ file: 'chapters/method.tex', line: 2, nonce: 3 }}
      />,
    );
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(5);

    // Switching activePath to target file triggers deferred jump
    rerender(
      <EditorPane
        {...props}
        activePath="chapters/method.tex"
        content={'Method 1\nMethod 2\nMethod 3\n'}
        jumpTarget={{ file: 'chapters/method.tex', line: 2, nonce: 3 }}
      />,
    );
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(2);
  });

  it('triggers compile shortcuts (Mod-Enter / Mod-s) and SyncTeX forward jump (Mod-j & button)', async () => {
    const user = userEvent.setup();
    const { container, props } = renderEditor({
      content: 'Line 1\nLine 2\nLine 3\n',
    });
    const view = getEditorView(container);

    // Move cursor to line 2
    const line2 = view.state.doc.line(2);
    view.dispatch({ selection: { anchor: line2.from } });

    const saveEvent = new KeyboardEvent('keydown', {
      key: 's',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    view.contentDOM.dispatchEvent(saveEvent);
    expect(saveEvent.defaultPrevented).toBe(true);
    expect(props.onCompileShortcut).toHaveBeenCalledTimes(1);

    const enterEvent = new KeyboardEvent('keydown', {
      key: 'Enter',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    view.contentDOM.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(true);
    expect(props.onCompileShortcut).toHaveBeenCalledTimes(2);

    const syncEvent = new KeyboardEvent('keydown', {
      key: 'j',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    view.contentDOM.dispatchEvent(syncEvent);
    expect(syncEvent.defaultPrevented).toBe(true);
    expect(props.onSyncTexForward).toHaveBeenLastCalledWith('main.tex', 2);

    await user.click(screen.getByRole('button', { name: /jump to pdf/i }));
    expect(props.onSyncTexForward).toHaveBeenCalledTimes(2);
    expect(props.onSyncTexForward).toHaveBeenLastCalledWith('main.tex', 2);
  });

  it('filters inline CodeMirror diagnostics to activePath only', () => {
    const diagnostics: Diagnostic[] = [
      {
        severity: 'error',
        file: './main.tex',
        line: 2,
        message: 'Undefined control sequence',
        hint: 'Check spelling.',
      },
      {
        severity: 'warning',
        file: 'chapters/method.tex',
        line: 1,
        message: 'Should not appear in main.tex',
      },
    ];
    const { container } = renderEditor({
      activePath: 'main.tex',
      content: 'Line 1\n\\badcmd\nLine 3\n',
      diagnostics,
    });

    const errorRanges = container.querySelectorAll('.cm-lintRange-error');
    const warningRanges = container.querySelectorAll('.cm-lintRange-warning');
    expect(errorRanges.length).toBeGreaterThanOrEqual(1);
    expect(warningRanges.length).toBe(0);
  });

  it('switches theme cleanly without resetting content and renders empty state when no tab is active', () => {
    const { container, props, rerender } = renderEditor({ theme: 'dark' });
    const view = getEditorView(container);
    const original = view.state.doc.toString();

    rerender(<EditorPane {...props} theme="light" />);
    expect(getEditorView(container).state.doc.toString()).toBe(original);

    rerender(<EditorPane {...props} openTabs={[]} activePath={null} content="" />);
    expect(
      screen.getByText('Select or open a file from the file tree to start editing.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /jump to pdf/i })).toBeDisabled();
  });

  it('preserves mapped diagnostic positions across user edits that echo back through content prop', () => {
    const diagnostics: Diagnostic[] = [
      {
        severity: 'error',
        file: 'main.tex',
        line: 2,
        message: 'Undefined control sequence',
      },
    ];
    const initialContent = 'Line 1\n\\badcmd\nLine 3\n';
    const { container, props, rerender } = renderEditor({
      activePath: 'main.tex',
      content: initialContent,
      diagnostics,
    });
    const view = getEditorView(container);

    // User inserts a newline at top of file, shifting line 2 down to line 3
    view.dispatch({
      changes: { from: 0, to: 0, insert: '\n' },
    });
    const editedContent = `\n${initialContent}`;

    // Parent echoes the user's edited content back while diagnostics reference is unchanged
    rerender(
      <EditorPane
        {...props}
        activePath="main.tex"
        content={editedContent}
        diagnostics={diagnostics}
      />,
    );

    const mappedLines: number[] = [];
    forEachDiagnostic(view.state, (_diag, from) => {
      mappedLines.push(view.state.doc.lineAt(from).number);
    });
    expect(mappedLines).toEqual([3]);

    // An external replacement (not matching currentDoc) still re-applies diagnostics
    const externallyReplaced = 'First\n\\otherbad\nThird\n';
    rerender(
      <EditorPane
        {...props}
        activePath="main.tex"
        content={externallyReplaced}
        diagnostics={diagnostics}
      />,
    );

    const reappliedLines: number[] = [];
    forEachDiagnostic(view.state, (_diag, from) => {
      reappliedLines.push(view.state.doc.lineAt(from).number);
    });
    expect(reappliedLines).toEqual([2]);
  });

  it('overrides @codemirror/lint hardcoded SVG marker content with content: none', () => {
    renderEditor({
      activePath: 'main.tex',
      content: 'Line 1\n\\badcmd\n',
      diagnostics: [
        { severity: 'error', file: 'main.tex', line: 1, message: 'err' },
        { severity: 'warning', file: 'main.tex', line: 2, message: 'warn' },
      ],
    });

    const styleRules: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules)) {
          styleRules.push(rule.cssText);
        }
      } catch {
        // Ignore inaccessible stylesheets
      }
    }
    const combined = styleRules.join('\n');
    expect(combined).toMatch(/\.cm-lint-marker-error[^}]*content:\s*none/i);
    expect(combined).toMatch(/\.cm-lint-marker-warning[^}]*content:\s*none/i);
    expect(combined).toMatch(/\.cm-lint-marker-info[^}]*content:\s*none/i);
  });

  it('supports isolated editor zoom via Ctrl/Cmd +/-/0, Ctrl+wheel, and toolbar controls without zooming the browser page', async () => {
    const user = userEvent.setup();
    const { container } = renderEditor();
    const view = getEditorView(container);

    const fontReadout = screen.getByTestId('editor-font-size');
    expect(fontReadout).toHaveTextContent('13px');

    // Focus CodeMirror and zoom in with Ctrl+=
    view.contentDOM.focus();
    const keyPlus = new KeyboardEvent('keydown', {
      key: '=',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(keyPlus);
    });
    expect(keyPlus.defaultPrevented).toBe(true);
    expect(screen.getByTestId('editor-font-size')).toHaveTextContent('14px');

    // Ctrl + wheel up increases font size and prevents page zoom
    const host = screen.getByTestId('codemirror-host');
    const wheelIn = new WheelEvent('wheel', {
      deltaY: -120,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      host.dispatchEvent(wheelIn);
    });
    expect(wheelIn.defaultPrevented).toBe(true);
    expect(screen.getByTestId('editor-font-size')).toHaveTextContent('15px');

    // Ctrl + wheel down decreases font size
    const wheelOut = new WheelEvent('wheel', {
      deltaY: 120,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      host.dispatchEvent(wheelOut);
    });
    expect(wheelOut.defaultPrevented).toBe(true);
    expect(screen.getByTestId('editor-font-size')).toHaveTextContent('14px');

    // Ctrl+0 resets font size to 13px
    const keyReset = new KeyboardEvent('keydown', {
      key: '0',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(keyReset);
    });
    expect(keyReset.defaultPrevented).toBe(true);
    expect(screen.getByTestId('editor-font-size')).toHaveTextContent('13px');

    // Button controls also work cleanly
    await user.click(screen.getByRole('button', { name: 'Zoom in editor' }));
    expect(screen.getByTestId('editor-font-size')).toHaveTextContent('14px');
    await user.click(screen.getByRole('button', { name: 'Zoom out editor' }));
    expect(screen.getByTestId('editor-font-size')).toHaveTextContent('13px');
  });

  it('provides LaTeX command and project-aware label completion inside CodeMirror without remounting on projectFiles updates', async () => {
    const initialFiles = {
      'main.tex': { content: '\\ref{', hash: 'h1', isBinary: false },
      'chapters/intro.tex': {
        content: '\\section{Intro}\n\\label{sec:intro}\n',
        hash: 'h2',
        isBinary: false,
      },
    };
    const { container, props, rerender } = renderEditor({
      activePath: 'main.tex',
      content: '\\ref{',
      projectFiles: initialFiles,
    });
    const view = getEditorView(container);

    act(() => {
      view.dispatch({ selection: { anchor: 5 } });
      startCompletion(view);
    });

    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active');
    });
    expect(currentCompletions(view.state).map((c) => c.label)).toEqual(['sec:intro']);

    await vi.waitFor(() => {
      let accepted = false;
      act(() => {
        accepted = acceptCompletion(view);
      });
      expect(accepted).toBe(true);
    });
    expect(view.state.doc.toString()).toBe('\\ref{sec:intro');
    expect(props.onChange).toHaveBeenLastCalledWith('main.tex', '\\ref{sec:intro');

    // Updating projectFiles refreshes available symbols without recreating EditorView
    const updatedFiles = {
      ...initialFiles,
      'chapters/method.tex': {
        content: '\\label{sec:method}\n',
        hash: 'h3',
        isBinary: false,
      },
    };
    rerender(
      <EditorPane
        {...props}
        activePath="main.tex"
        content={'\\ref{'}
        projectFiles={updatedFiles}
      />,
    );
    expect(getEditorView(container)).toBe(view);

    act(() => {
      view.dispatch({ selection: { anchor: 5 } });
      startCompletion(view);
    });
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active');
    });
    expect(currentCompletions(view.state).map((c) => c.label)).toEqual(['sec:intro', 'sec:method']);
  });

  it('lets Tab accept nested completions inside active snippets and expands \\begin cleanly without orphaned \\end', async () => {
    const projectFiles = {
      'main.tex': { content: '\\ref', hash: 'h1', isBinary: false },
      'chapters/intro.tex': {
        content: '\\label{sec:intro}\n',
        hash: 'h2',
        isBinary: false,
      },
    };
    const { container, props, rerender } = renderEditor({
      activePath: 'main.tex',
      content: '\\ref',
      projectFiles,
    });
    const view = getEditorView(container);

    // 1. Accept \ref snippet -> cursor selects `key` inside \ref{key}
    act(() => {
      view.dispatch({ selection: { anchor: 4 } });
      startCompletion(view);
    });
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active');
    });
    await vi.waitFor(() => {
      let accepted = false;
      act(() => {
        accepted = acceptCompletion(view);
      });
      expect(accepted).toBe(true);
    });
    expect(view.state.doc.toString()).toBe('\\ref{key}');

    // 2. Replace selected placeholder with `sec` and open label completion while snippet is still active
    act(() => {
      const sel = view.state.selection.main;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: 'sec' },
        selection: { anchor: sel.from + 3 },
      });
      startCompletion(view);
    });
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active');
    });
    expect(currentCompletions(view.state).map((c) => c.label)).toEqual(['sec:intro']);

    // Wait for interactionDelay, then press Tab via real keydown event
    await new Promise((resolve) => setTimeout(resolve, 90));
    act(() => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
    });
    expect(view.state.doc.toString()).toBe('\\ref{sec:intro}');

    // 3. Second Tab (no popup open) advances to ${0} after the closing brace
    act(() => {
      view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }),
      );
    });
    expect(view.state.selection.main.head).toBe('\\ref{sec:intro}'.length);

    // 4. \begin snippet -> type `align` -> accept produces single matched \begin{align}...\end{align}
    rerender(
      <EditorPane {...props} activePath="main.tex" content={'\\beg'} projectFiles={projectFiles} />,
    );
    act(() => {
      view.dispatch({ selection: { anchor: 4 } });
      startCompletion(view);
    });
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active');
    });
    await vi.waitFor(() => {
      let accepted = false;
      act(() => {
        accepted = acceptCompletion(view);
      });
      expect(accepted).toBe(true);
    });
    expect(view.state.doc.toString()).toBe('\\begin{env}');

    act(() => {
      const sel = view.state.selection.main;
      view.dispatch({
        changes: { from: sel.from, to: sel.to, insert: 'ali' },
        selection: { anchor: sel.from + 3 },
      });
      startCompletion(view);
    });
    await vi.waitFor(() => {
      expect(completionStatus(view.state)).toBe('active');
    });
    await vi.waitFor(() => {
      let accepted = false;
      act(() => {
        accepted = acceptCompletion(view);
      });
      expect(accepted).toBe(true);
    });
    expect(view.state.doc.toString()).toBe('\\begin{align}\n  \n\\end{align}');
  });

  it('resets onCursorLineChange to 1 on mount and when switching tabs', () => {
    const onCursorLineChange = vi.fn();
    const { container, props, rerender } = renderEditor({
      activePath: 'main.tex',
      content: 'Line 1\nLine 2\nLine 3\nLine 4\n',
      onCursorLineChange,
    });
    expect(onCursorLineChange).toHaveBeenCalledWith(1);

    const view = getEditorView(container);
    act(() => {
      const line3 = view.state.doc.line(3);
      view.dispatch({ selection: { anchor: line3.from } });
    });
    expect(onCursorLineChange).toHaveBeenLastCalledWith(3);

    rerender(
      <EditorPane
        {...props}
        activePath="chapters/method.tex"
        content="Method 1\nMethod 2\nMethod 3\n"
        onCursorLineChange={onCursorLineChange}
      />,
    );
    expect(onCursorLineChange).toHaveBeenLastCalledWith(1);
  });

  it('renders h-10 tab header, min-h-8 status bar with live cursor, word count, Wrap persistence, and font size readout', async () => {
    const user = userEvent.setup();
    const content = '% comment\n\\section{Intro}\nHello world today\n';
    const { container, props } = renderEditor({ content });

    const tablist = screen.getByRole('tablist', { name: 'Open files' });
    const headerBar = tablist.parentElement;
    expect(headerBar).toHaveClass('h-10');

    const statusBar = screen.getByRole('region', { name: 'Editor status bar' });
    expect(statusBar).toHaveClass('min-h-8', 'flex-wrap');

    const cursorPos = screen.getByTestId('editor-cursor-pos');
    expect(statusBar).toContainElement(cursorPos);
    expect(cursorPos).toHaveTextContent('Ln 1, Col 1');

    const fontReadout = screen.getByTestId('editor-font-size');
    expect(statusBar).toContainElement(fontReadout);
    expect(fontReadout).toHaveClass('h-6');
    expect(screen.getByRole('button', { name: 'Zoom out editor' })).toHaveClass('h-6', 'w-6');
    expect(screen.getByRole('button', { name: 'Zoom in editor' })).toHaveClass('h-6', 'w-6');

    expect(statusBar).toHaveTextContent('4 words');

    const view = getEditorView(container);
    act(() => {
      const line3 = view.state.doc.line(3);
      view.dispatch({ selection: { anchor: line3.from + 6 } });
    });
    expect(cursorPos).toHaveTextContent('Ln 3, Col 7');

    const wrapBtn = screen.getByRole('button', { name: 'Wrap' });
    expect(statusBar).toContainElement(wrapBtn);
    expect(wrapBtn).toHaveClass('h-6');
    expect(wrapBtn).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelector('.cm-lineWrapping')).not.toBeNull();

    await user.click(wrapBtn);
    expect(wrapBtn).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem('texys-editor-word-wrap')).toBe('false');
    expect(container.querySelector('.cm-lineWrapping')).toBeNull();

    // Inactive tab close button meets 24x24 target size and dims on fine pointers
    const closeInactive = screen.getByRole('button', { name: 'Close chapters/method.tex' });
    expect(closeInactive).toHaveClass('h-6', 'w-6');
    expect(closeInactive.className).toContain('[@media(hover:hover)_and_(pointer:fine)]:opacity-0');
    expect(closeInactive.className).toContain(
      '[@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100',
    );

    const closeActive = screen.getByRole('button', { name: 'Close main.tex' });
    expect(closeActive.className).not.toContain(
      '[@media(hover:hover)_and_(pointer:fine)]:opacity-0',
    );

    // Remounting honors persisted false word wrap preference and updates word count
    cleanup();
    const { container: remounted, rerender: rerenderRemounted } = renderEditor({
      ...props,
      content: 'One two three\n',
    });
    expect(screen.getByRole('button', { name: 'Wrap' })).toHaveAttribute('aria-pressed', 'false');
    expect(remounted.querySelector('.cm-lineWrapping')).toBeNull();
    expect(screen.getByRole('region', { name: 'Editor status bar' })).toHaveTextContent('3 words');

    rerenderRemounted(<EditorPane {...props} content="Alpha beta\n" />);
    expect(screen.getByRole('region', { name: 'Editor status bar' })).toHaveTextContent('2 words');

    rerenderRemounted(<EditorPane {...props} content="Solo\n" />);
    expect(screen.getByRole('region', { name: 'Editor status bar' })).toHaveTextContent('1 word');
    expect(screen.getByRole('region', { name: 'Editor status bar' })).not.toHaveTextContent(
      '1 words',
    );

    rerenderRemounted(<EditorPane {...props} content={`${'word '.repeat(1200)}\n`} />);
    expect(screen.getByRole('region', { name: 'Editor status bar' })).toHaveTextContent(
      `${new Intl.NumberFormat().format(1200)} words`,
    );
  });

  it('lists document headings in Outline menu and jumps cursor to selected line', async () => {
    const user = userEvent.setup();
    const doc = [
      '\\documentclass{article}',
      '\\begin{document}',
      '\\section{Introduction}',
      'Body text.',
      '\\subsection*[Short]{Details}',
      'More text.',
      '\\end{document}',
    ].join('\n');

    const { container, props, rerender } = renderEditor({ content: doc });
    const view = getEditorView(container);

    await user.click(screen.getByRole('button', { name: /outline/i }));
    const detailsItem = await screen.findByRole('menuitem', { name: /details/i });
    expect(screen.getByRole('menuitem', { name: /introduction/i })).toBeInTheDocument();
    expect(detailsItem.closest('[data-slot="dropdown-menu-content"]')).toHaveClass(
      'overscroll-contain',
    );
    expect(detailsItem).toHaveClass('pe-2.5');
    expect(detailsItem.style.paddingInlineStart).toBe('40px');
    expect(detailsItem.querySelector('span[title="Details"]')).not.toBeNull();

    await user.click(detailsItem);
    expect(view.state.doc.lineAt(view.state.selection.main.head).number).toBe(5);
    expect(screen.getByTestId('editor-cursor-pos')).toHaveTextContent('Ln 5, Col 1');
    await vi.waitFor(() => {
      expect(view.contentDOM).toHaveFocus();
    });

    // Pressing Escape restores focus to the Outline trigger instead of hijacking to the editor
    const outlineTrigger = screen.getByRole('button', { name: /outline/i });
    await user.click(outlineTrigger);
    expect(await screen.findByRole('menuitem', { name: /introduction/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await vi.waitFor(() => {
      expect(outlineTrigger).toHaveFocus();
    });

    rerender(<EditorPane {...props} content="Plain text without headings.\n" />);
    await user.click(screen.getByRole('button', { name: /outline/i }));
    expect(await screen.findByText(/no headings/i)).toBeInTheDocument();
  }, 15_000);

  it('renders Show file tree button only when sidebarCollapsed is true and invokes onShowSidebar', async () => {
    const user = userEvent.setup();
    const onShowSidebar = vi.fn();
    const { props, rerender } = renderEditor({
      sidebarCollapsed: false,
      onShowSidebar,
    });

    expect(screen.queryByRole('button', { name: 'Show file tree' })).not.toBeInTheDocument();

    rerender(<EditorPane {...props} sidebarCollapsed={true} onShowSidebar={onShowSidebar} />);
    const showBtn = screen.getByRole('button', { name: 'Show file tree' });
    await user.click(showBtn);
    expect(onShowSidebar).toHaveBeenCalledTimes(1);
  });

  it('uses editor active-line and selection tokens and 1.65 scroller line-height in CodeMirror theme', () => {
    renderEditor();

    const styleRules: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        for (const rule of Array.from(sheet.cssRules)) {
          styleRules.push(rule.cssText);
        }
      } catch {
        // Ignore inaccessible stylesheets
      }
    }
    const combined = styleRules.join('\n');
    expect(combined).toMatch(
      /\.cm-activeLine\s*\{[^}]*background-color:\s*var\(--color-editor-active-line\)/i,
    );
    expect(combined).toMatch(
      /\.cm-activeLineGutter\s*\{[^}]*background-color:\s*var\(--color-editor-active-line\)/i,
    );
    expect(combined).toMatch(
      /\.cm-selectionBackground[^}]*background-color:\s*var\(--color-editor-selection\)/i,
    );
    expect(combined).toMatch(/\.cm-scroller\s*\{[^}]*line-height:\s*1\.65/i);
  });
});

describe('latex-outline', () => {
  it('extracts LaTeX heading hierarchy, strips * and [short], ignores % comments, and uses 1-based lines', () => {
    const source = [
      '\\part{Foundations}',
      '% \\section{Commented Out}',
      '\\chapter*{Preface}',
      '\\section[Intro]{Introduction} % trailing comment',
      '\\sectionmark{Ignored Macro}',
      '\\subsection{100\\% Coverage}',
      '\\subsubsection*[Deep]{Deep Dive}',
    ].join('\n');

    expect(extractLatexOutline(source)).toEqual([
      { level: 0, command: 'part', title: 'Foundations', line: 1 },
      { level: 1, command: 'chapter', title: 'Preface', line: 3 },
      { level: 2, command: 'section', title: 'Introduction', line: 4 },
      { level: 3, command: 'subsection', title: '100\\% Coverage', line: 6 },
      { level: 4, command: 'subsubsection', title: 'Deep Dive', line: 7 },
    ]);
  });

  it('scans balanced nested braces and escaped braces in heading titles', () => {
    const source = [
      '\\section{Results for \\emph{TeXys}}',
      '\\subsection{Bounds on $O(n^{2})$}',
      '\\subsubsection{Set \\{a, b\\} and \\textbf{\\textit{deep}}}',
      '\\section{Unclosed heading',
    ].join('\n');

    expect(extractLatexOutline(source)).toEqual([
      { level: 2, command: 'section', title: 'Results for \\emph{TeXys}', line: 1 },
      { level: 3, command: 'subsection', title: 'Bounds on $O(n^{2})$', line: 2 },
      {
        level: 4,
        command: 'subsubsection',
        title: 'Set \\{a, b\\} and \\textbf{\\textit{deep}}',
        line: 3,
      },
    ]);
  });

  it('counts words after stripping % comments and LaTeX command names', () => {
    const source = [
      '% this whole line is ignored',
      '\\section{Hello world}',
      'This uses \\cite{knuth} and \\textbf{bold} text. % ignored tail',
    ].join('\n');

    expect(countLatexWords(source)).toBe(8);
    expect(countLatexWords('% only comment\n\\maketitle\n{}')).toBe(0);
    expect(countLatexWords('Value is 100\\% sure')).toBe(4);
  });
});
