import { useEffect, useMemo, useRef, type KeyboardEvent, type MouseEvent } from 'react';
import {
  Crosshair,
  FileCode,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import {
  HighlightStyle,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  lintGutter,
  setDiagnostics,
  type Diagnostic as CmDiagnostic,
} from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import {
  Annotation,
  Compartment,
  EditorState,
  Prec,
  Transaction,
} from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import type { Diagnostic } from '@texys/compiler-core';
import { latexLanguage } from './latex-language';
import type { ThemeMode } from './Toolbar';

export interface EditorJumpTarget {
  file: string;
  line: number;
  nonce: number;
}

export interface EditorPaneProps {
  openTabs: string[];
  activePath: string | null;
  content: string;
  diagnostics: Diagnostic[];
  theme: ThemeMode;
  jumpTarget?: EditorJumpTarget;
  onChange: (path: string, text: string) => void;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onCompileShortcut: () => void;
  onSyncTexForward: (file: string, line: number) => void;
}

const externalSyncAnnotation = Annotation.define<boolean>();

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const texHighlightStyle = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.definitionKeyword],
    color: 'var(--color-syntax-keyword)',
  },
  {
    tag: [tags.macroName, tags.escape],
    color: 'var(--color-syntax-command)',
  },
  {
    tag: [tags.heading, tags.labelName, tags.quote],
    color: 'var(--color-syntax-command)',
    fontWeight: '600',
  },
  {
    tag: tags.comment,
    color: 'var(--color-syntax-comment)',
    fontStyle: 'italic',
  },
  {
    tag: tags.meta,
    color: 'var(--color-syntax-comment)',
  },
  {
    tag: [tags.processingInstruction, tags.variableName, tags.number, tags.operator],
    color: 'var(--color-syntax-math)',
  },
  {
    tag: tags.bracket,
    color: 'var(--color-syntax-brace)',
  },
  {
    tag: tags.string,
    color: 'var(--color-syntax-string)',
  },
  {
    tag: tags.className,
    color: 'var(--color-syntax-type)',
  },
  {
    tag: tags.invalid,
    color: 'var(--color-syntax-invalid)',
    textDecoration: 'underline wavy var(--color-destructive-foreground)',
  },
  {
    tag: tags.strong,
    fontWeight: '700',
  },
  {
    tag: tags.emphasis,
    fontStyle: 'italic',
  },
  {
    tag: tags.monospace,
    fontFamily: 'var(--font-mono)',
  },
]);

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

function getBasename(filePath: string): string {
  const normalized = normalizePath(filePath);
  const slashIdx = normalized.lastIndexOf('/');
  return slashIdx === -1 ? normalized : normalized.slice(slashIdx + 1);
}

function clampLine(line: number, totalLines: number): number {
  const safeTotal = Math.max(1, totalLines);
  if (!Number.isFinite(line)) return 1;
  return Math.max(1, Math.min(safeTotal, Math.trunc(line)));
}

function createEditorTheme(mode: ThemeMode) {
  return EditorView.theme(
    {
      '&': {
        height: '100%',
        backgroundColor: 'var(--color-background)',
        color: 'var(--color-foreground)',
        fontFamily: 'var(--font-mono)',
        fontSize: '13px',
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.6',
        overflow: 'auto',
      },
      '.cm-content': {
        caretColor: 'var(--color-accent-foreground)',
        padding: '12px 0',
      },
      '.cm-cursor, .cm-dropCursor': {
        borderLeftColor: 'var(--color-accent-foreground)',
        borderLeftWidth: '2px',
      },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: 'var(--color-secondary)',
      },
      '.cm-selectionMatch': {
        backgroundColor: 'var(--color-muted)',
        outline: '1px solid var(--color-border-subtle)',
      },
      '.cm-activeLine': {
        backgroundColor: 'var(--color-primary)',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--color-card)',
        color: 'var(--color-muted-foreground)',
        borderRight: '1px solid var(--color-border-subtle)',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--color-primary)',
        color: 'var(--color-foreground)',
      },
      '.cm-foldPlaceholder': {
        backgroundColor: 'var(--color-muted)',
        border: '1px solid var(--color-border-subtle)',
        color: 'var(--color-foreground)',
        borderRadius: 'var(--radius-sm)',
      },
      '.cm-matchingBracket, .cm-nonmatchingBracket': {
        backgroundColor: 'var(--color-secondary)',
        outline: '1px solid var(--color-ring)',
        color: 'var(--color-foreground)',
      },
      '.cm-lintRange-error': {
        textDecoration: 'underline wavy var(--color-destructive-foreground)',
        textUnderlineOffset: '3px',
        backgroundImage: 'none',
      },
      '.cm-lintRange-warning': {
        textDecoration: 'underline wavy var(--color-warning-foreground)',
        textUnderlineOffset: '3px',
        backgroundImage: 'none',
      },
      '.cm-lintRange-info': {
        textDecoration: 'underline dotted var(--color-ring)',
        textUnderlineOffset: '3px',
        backgroundImage: 'none',
      },
      '.cm-lint-marker-error': {
        content: 'none',
        backgroundColor: 'var(--color-destructive-foreground)',
        borderRadius: '9999px',
        width: '7px',
        height: '7px',
        margin: 'auto',
      },
      '.cm-lint-marker-warning': {
        content: 'none',
        backgroundColor: 'var(--color-warning-foreground)',
        borderRadius: '2px',
        width: '7px',
        height: '7px',
        margin: 'auto',
      },
      '.cm-lint-marker-info': {
        content: 'none',
        backgroundColor: 'var(--color-ring)',
        borderRadius: '9999px',
        width: '6px',
        height: '6px',
        margin: 'auto',
      },
      '.cm-tooltip': {
        backgroundColor: 'var(--color-card)',
        color: 'var(--color-foreground)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-md)',
        fontFamily: 'var(--font-sans)',
        fontSize: '12px',
      },
      '.cm-tooltip-lint': {
        padding: '0',
      },
      '.cm-diagnostic': {
        padding: '6px 10px',
        borderLeftWidth: '3px',
        borderLeftStyle: 'solid',
        fontFamily: 'var(--font-sans)',
        fontSize: '12px',
        lineHeight: '1.45',
      },
      '.cm-diagnostic-error': {
        borderLeftColor: 'var(--color-destructive-foreground)',
      },
      '.cm-diagnostic-warning': {
        borderLeftColor: 'var(--color-warning-foreground)',
      },
      '.cm-diagnostic-info': {
        borderLeftColor: 'var(--color-ring)',
      },
      '.cm-diagnosticSource': {
        color: 'var(--color-muted-foreground)',
        fontFamily: 'var(--font-mono)',
        fontSize: '11px',
      },
      '.cm-panels': {
        backgroundColor: 'var(--color-card)',
        color: 'var(--color-foreground)',
        borderBottom: '1px solid var(--color-border-subtle)',
        fontFamily: 'var(--font-sans)',
        fontSize: '12px',
      },
      '.cm-panels.cm-panels-top': {
        borderBottom: '1px solid var(--color-border-subtle)',
      },
      '.cm-panel.cm-search': {
        padding: '6px 10px',
      },
      '.cm-textfield': {
        backgroundColor: 'var(--color-background)',
        color: 'var(--color-foreground)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-sm)',
        padding: '2px 6px',
        fontFamily: 'var(--font-mono)',
        fontSize: '12px',
      },
      '.cm-textfield:focus-visible': {
        outline: '2px solid var(--color-ring)',
        outlineOffset: '1px',
      },
      '.cm-button': {
        backgroundImage: 'none',
        backgroundColor: 'var(--color-primary)',
        color: 'var(--color-foreground)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-sm)',
        padding: '2px 8px',
        fontFamily: 'var(--font-sans)',
        fontSize: '12px',
        cursor: 'pointer',
      },
      '.cm-button:hover': {
        backgroundColor: 'var(--color-secondary)',
      },
      '.cm-button:focus-visible': {
        outline: '2px solid var(--color-ring)',
        outlineOffset: '1px',
      },
      '&.cm-focused': {
        outline: 'none',
      },
    },
    { dark: mode === 'dark' },
  );
}

function toCodeMirrorDiagnostics(
  state: EditorState,
  activePath: string | null,
  diagnostics: Diagnostic[],
): CmDiagnostic[] {
  if (!activePath) return [];
  const target = normalizePath(activePath);
  const items: CmDiagnostic[] = [];

  for (const diag of diagnostics) {
    if (normalizePath(diag.file) !== target) continue;
    const lineNum = clampLine(diag.line, state.doc.lines);
    const lineObj = state.doc.line(lineNum);
    const from = lineObj.from;
    const to = Math.max(lineObj.from, lineObj.to);
    const hintText = diag.hint;

    items.push({
      from,
      to,
      severity: diag.severity,
      source: 'texys',
      message: hintText ? `${diag.message}\nHint: ${hintText}` : diag.message,
      renderMessage: hintText
        ? () => {
            const wrapper = document.createElement('div');
            wrapper.style.display = 'flex';
            wrapper.style.flexDirection = 'column';
            wrapper.style.gap = '4px';

            const msgEl = document.createElement('div');
            msgEl.textContent = diag.message;
            wrapper.appendChild(msgEl);

            const hintEl = document.createElement('div');
            hintEl.textContent = `Hint: ${hintText}`;
            hintEl.style.color = 'var(--color-warning-foreground)';
            hintEl.style.fontSize = '11px';
            wrapper.appendChild(hintEl);

            return wrapper;
          }
        : undefined,
    });
  }

  return items;
}

export function EditorPane({
  openTabs,
  activePath,
  content,
  diagnostics,
  theme,
  jumpTarget,
  onChange,
  onSelectTab,
  onCloseTab,
  onCompileShortcut,
  onSyncTexForward,
}: EditorPaneProps) {
  const editorHostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const tabButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const activePathRef = useRef<string | null>(activePath);
  const contentRef = useRef<string>(content);
  const diagnosticsRef = useRef<Diagnostic[]>(diagnostics);
  const themeRef = useRef<ThemeMode>(theme);
  const lastMountedPathRef = useRef<string | null>(null);
  const lastHandledJumpNonceRef = useRef<number | null>(null);

  const onChangeRef = useRef(onChange);
  const onCompileShortcutRef = useRef(onCompileShortcut);
  const onSyncTexForwardRef = useRef(onSyncTexForward);

  activePathRef.current = activePath;
  contentRef.current = content;
  diagnosticsRef.current = diagnostics;
  themeRef.current = theme;
  onChangeRef.current = onChange;
  onCompileShortcutRef.current = onCompileShortcut;
  onSyncTexForwardRef.current = onSyncTexForward;

  const duplicateBasenames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tabPath of openTabs) {
      const base = getBasename(tabPath);
      counts.set(base, (counts.get(base) ?? 0) + 1);
    }
    const duplicates = new Set<string>();
    for (const [base, count] of counts) {
      if (count > 1) duplicates.add(base);
    }
    return duplicates;
  }, [openTabs]);

  const tabSeverityMap = useMemo(() => {
    const map = new Map<string, 'error' | 'warning'>();
    for (const diag of diagnostics) {
      const key = normalizePath(diag.file);
      if (diag.severity === 'error') {
        map.set(key, 'error');
      } else if (diag.severity === 'warning' && map.get(key) !== 'error') {
        map.set(key, 'warning');
      }
    }
    return map;
  }, [diagnostics]);

  function buildState(doc: string, mode: ThemeMode): EditorState {
    return EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        indentOnInput(),
        bracketMatching(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        lintGutter(),
        EditorView.lineWrapping,
        latexLanguage,
        syntaxHighlighting(texHighlightStyle),
        themeCompartmentRef.current.of(createEditorTheme(mode)),
        Prec.highest(
          keymap.of([
            {
              key: 'Mod-Enter',
              run: () => {
                onCompileShortcutRef.current();
                return true;
              },
            },
            {
              key: 'Mod-s',
              run: () => {
                onCompileShortcutRef.current();
                return true;
              },
            },
            {
              key: 'Mod-j',
              run: (view) => {
                const currentPath = activePathRef.current;
                if (!currentPath) return false;
                const line = view.state.doc.lineAt(view.state.selection.main.head).number;
                onSyncTexForwardRef.current(currentPath, line);
                return true;
              },
            },
          ]),
        ),
        keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, ...searchKeymap]),
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const isExternal = update.transactions.some((tr) =>
            tr.annotation(externalSyncAnnotation),
          );
          if (isExternal) return;
          const currentPath = activePathRef.current;
          if (!currentPath) return;
          onChangeRef.current(currentPath, update.state.doc.toString());
        }),
      ],
    });
  }

  const hasActiveFile = activePath !== null;

  // Mount and tear down EditorView when active editor availability changes
  useEffect(() => {
    const host = editorHostRef.current;
    if (!hasActiveFile || !host) {
      if (viewRef.current) {
        viewRef.current.destroy();
        viewRef.current = null;
        lastMountedPathRef.current = null;
      }
      return;
    }

    const initialState = buildState(contentRef.current, themeRef.current);
    const view = new EditorView({
      state: initialState,
      parent: host,
    });
    viewRef.current = view;
    lastMountedPathRef.current = activePathRef.current;

    const cmDiagnostics = toCodeMirrorDiagnostics(
      view.state,
      activePathRef.current,
      diagnosticsRef.current,
    );
    view.dispatch({
      ...setDiagnostics(view.state, cmDiagnostics),
      annotations: externalSyncAnnotation.of(true),
    });

    return () => {
      view.destroy();
      viewRef.current = null;
      lastMountedPathRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasActiveFile]);

  // Sync tab switches (resetting undo stack per file) and external content updates
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activePath) return;

    if (lastMountedPathRef.current !== activePath) {
      lastMountedPathRef.current = activePath;
      const nextState = buildState(content, themeRef.current);
      view.setState(nextState);
      const cmDiagnostics = toCodeMirrorDiagnostics(view.state, activePath, diagnosticsRef.current);
      view.dispatch({
        ...setDiagnostics(view.state, cmDiagnostics),
        annotations: externalSyncAnnotation.of(true),
      });
      return;
    }

    const currentDoc = view.state.doc.toString();
    if (currentDoc !== content) {
      const clampedSelection = Math.min(view.state.selection.main.head, content.length);
      view.dispatch({
        changes: { from: 0, to: currentDoc.length, insert: content },
        selection: { anchor: clampedSelection },
        annotations: [externalSyncAnnotation.of(true), Transaction.addToHistory.of(false)],
      });
      const cmDiagnostics = toCodeMirrorDiagnostics(
        view.state,
        activePath,
        diagnosticsRef.current,
      );
      view.dispatch({
        ...setDiagnostics(view.state, cmDiagnostics),
        annotations: externalSyncAnnotation.of(true),
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePath, content]);

  // Sync diagnostics into @codemirror/lint for the active file only
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activePath) return;
    const cmDiagnostics = toCodeMirrorDiagnostics(view.state, activePath, diagnostics);
    view.dispatch({
      ...setDiagnostics(view.state, cmDiagnostics),
      annotations: externalSyncAnnotation.of(true),
    });
  }, [activePath, diagnostics]);

  // Reconfigure CodeMirror polarity when dark/light theme toggles
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(createEditorTheme(theme)),
      annotations: externalSyncAnnotation.of(true),
    });
  }, [theme]);

  // Apply jumpTarget only when activePath matches and nonce has not been consumed yet
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activePath || !jumpTarget) return;
    if (lastHandledJumpNonceRef.current === jumpTarget.nonce) return;
    if (normalizePath(jumpTarget.file) !== normalizePath(activePath)) return;

    lastHandledJumpNonceRef.current = jumpTarget.nonce;
    const targetLine = clampLine(jumpTarget.line, view.state.doc.lines);
    const lineObj = view.state.doc.line(targetLine);
    view.focus();
    view.dispatch({
      selection: { anchor: lineObj.from },
      effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
      annotations: externalSyncAnnotation.of(true),
    });
  }, [activePath, content, jumpTarget]);

  function handleTabKeyDown(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    if (openTabs.length === 0) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % openTabs.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + openTabs.length) % openTabs.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = openTabs.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextPath = openTabs[nextIndex];
    onSelectTab(nextPath);
    tabButtonRefs.current.get(nextPath)?.focus();
  }

  function handleTabMouseDown(event: MouseEvent<HTMLButtonElement>) {
    if (event.button === 1) {
      event.preventDefault();
    }
  }

  function handleTabAuxClick(tabPath: string, event: MouseEvent<HTMLButtonElement>) {
    if (event.button === 1) {
      event.preventDefault();
      onCloseTab(tabPath);
    }
  }

  function handleJumpToPdf() {
    if (!activePath) return;
    const view = viewRef.current;
    const line = view ? view.state.doc.lineAt(view.state.selection.main.head).number : 1;
    onSyncTexForward(activePath, line);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-1.5">
        <div
          role="tablist"
          aria-label="Open files"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        >
          {openTabs.map((tabPath, index) => {
            const isActive = activePath !== null && normalizePath(tabPath) === normalizePath(activePath);
            const basename = getBasename(tabPath);
            const label = duplicateBasenames.has(basename) ? normalizePath(tabPath) : basename;
            const severity = tabSeverityMap.get(normalizePath(tabPath));

            return (
              <div
                key={tabPath}
                role="presentation"
                className={`group flex h-7 shrink-0 items-center rounded-sm border transition-colors duration-150 ${
                  isActive
                    ? 'border-border-subtle bg-background text-foreground'
                    : 'border-transparent bg-transparent text-muted-foreground hover:bg-primary hover:text-foreground'
                }`}
              >
                <button
                  ref={(node) => {
                    if (node) {
                      tabButtonRefs.current.set(tabPath, node);
                    } else {
                      tabButtonRefs.current.delete(tabPath);
                    }
                  }}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  title={tabPath}
                  onClick={() => onSelectTab(tabPath)}
                  onMouseDown={handleTabMouseDown}
                  onAuxClick={(event) => handleTabAuxClick(tabPath, event)}
                  onKeyDown={(event) => handleTabKeyDown(index, event)}
                  className={`flex h-full cursor-pointer items-center gap-1.5 rounded-l-sm pl-2.5 pr-1 text-xs font-medium ${focusRingClass}`}
                >
                  {severity === 'error' ? (
                    <XCircle
                      size={12}
                      weight="fill"
                      className="shrink-0 text-destructive-foreground"
                      aria-hidden="true"
                    />
                  ) : severity === 'warning' ? (
                    <WarningCircle
                      size={12}
                      weight="fill"
                      className="shrink-0 text-warning-foreground"
                      aria-hidden="true"
                    />
                  ) : (
                    <FileCode
                      size={12}
                      className="shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  <span className="max-w-44 truncate">{label}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Close ${tabPath}`}
                  onClick={() => onCloseTab(tabPath)}
                  className={`mr-1 inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground ${focusRingClass}`}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <button
          type="button"
          disabled={!activePath}
          onClick={handleJumpToPdf}
          title="Jump to PDF (Ctrl/Cmd+J)"
          className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-sm border border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`}
        >
          <Crosshair size={13} aria-hidden="true" />
          <span>Jump to PDF</span>
        </button>
      </div>

      {hasActiveFile ? (
        <div
          ref={editorHostRef}
          data-testid="codemirror-host"
          className="min-h-0 flex-1 overflow-hidden bg-background"
        />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 bg-background px-6 text-center text-muted-foreground">
          <FileCode size={28} className="opacity-60" aria-hidden="true" />
          <p className="text-sm font-medium text-foreground">No file open</p>
          <p className="text-xs">Select or open a file from the explorer to start editing.</p>
        </div>
      )}
    </div>
  );
}
