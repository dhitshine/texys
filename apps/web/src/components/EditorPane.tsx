import { acceptCompletion, autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { type Diagnostic as CmDiagnostic, lintGutter, setDiagnostics } from '@codemirror/lint';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorState, Prec, Transaction } from '@codemirror/state';
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import {
  Crosshair,
  FileCode,
  ListBullets,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  SidebarSimple,
  WarningCircle,
  X,
  XCircle,
} from '@phosphor-icons/react';
import type { Diagnostic } from '@texys/compiler-core';
import {
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';
import { ButtonGroup } from '@/components/ui/button-group';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { ProjectFileEntry } from '../store/project-db';
import { createLatexCompletionSource } from './latex-completion';
import { latexLanguage } from './latex-language';
import { countLatexWords, extractLatexOutline } from './latex-outline';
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
  projectFiles?: Record<string, ProjectFileEntry>;
  diagnostics: Diagnostic[];
  theme: ThemeMode;
  jumpTarget?: EditorJumpTarget;
  onChange: (path: string, text: string) => void;
  onSelectTab: (path: string) => void;
  onCloseTab: (path: string) => void;
  onCompileShortcut: () => void;
  onSyncTexForward: (file: string, line: number) => void;
  onCursorLineChange?: (line: number) => void;
  sidebarCollapsed?: boolean;
  onShowSidebar?: () => void;
  showSidebarButtonRef?: Ref<HTMLButtonElement>;
}

const externalSyncAnnotation = Annotation.define<boolean>();

const DEFAULT_EDITOR_FONT_SIZE = 13;
const MIN_EDITOR_FONT_SIZE = 10;
const MAX_EDITOR_FONT_SIZE = 28;
const EDITOR_FONT_SIZE_STORAGE_KEY = 'texys-editor-font-size';
const EDITOR_WORD_WRAP_STORAGE_KEY = 'texys-editor-word-wrap';
const WORD_COUNT_FORMATTER = new Intl.NumberFormat();
const WORD_COUNT_PLURAL_RULES = new Intl.PluralRules('en');

function formatWordCount(count: number): string {
  const unit = WORD_COUNT_PLURAL_RULES.select(count) === 'one' ? 'word' : 'words';
  return `${WORD_COUNT_FORMATTER.format(count)} ${unit}`;
}

function clampEditorFontSize(size: number): number {
  if (!Number.isFinite(size)) return DEFAULT_EDITOR_FONT_SIZE;
  return Math.max(MIN_EDITOR_FONT_SIZE, Math.min(MAX_EDITOR_FONT_SIZE, Math.round(size)));
}

function readStoredEditorFontSize(): number {
  if (typeof window === 'undefined') return DEFAULT_EDITOR_FONT_SIZE;
  try {
    const raw = window.localStorage?.getItem?.(EDITOR_FONT_SIZE_STORAGE_KEY);
    if (!raw) return DEFAULT_EDITOR_FONT_SIZE;
    return clampEditorFontSize(Number.parseInt(raw, 10));
  } catch {
    return DEFAULT_EDITOR_FONT_SIZE;
  }
}

function readStoredWordWrap(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage?.getItem?.(EDITOR_WORD_WRAP_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

function getCursorPos(state: EditorState): { line: number; col: number } {
  const head = state.selection.main.head;
  const lineObj = state.doc.lineAt(head);
  return { line: lineObj.number, col: head - lineObj.from + 1 };
}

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
        fontSize: 'var(--editor-font-size, 13px)',
      },
      '.cm-scroller': {
        fontFamily: 'var(--font-mono)',
        lineHeight: '1.65',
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
        backgroundColor: 'var(--color-editor-selection)',
      },
      '.cm-selectionMatch': {
        backgroundColor: 'var(--color-muted)',
        outline: '1px solid var(--color-border-subtle)',
      },
      '.cm-activeLine': {
        backgroundColor: 'var(--color-editor-active-line)',
      },
      '.cm-gutters': {
        backgroundColor: 'var(--color-card)',
        color: 'var(--color-muted-foreground)',
        borderRight: '1px solid var(--color-border-subtle)',
        fontVariantNumeric: 'tabular-nums',
      },
      '.cm-activeLineGutter': {
        backgroundColor: 'var(--color-editor-active-line)',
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
      '.cm-tooltip.cm-tooltip-autocomplete': {
        backgroundColor: 'var(--color-card)',
        color: 'var(--color-foreground)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        boxShadow: 'var(--shadow-md)',
        overflow: 'hidden',
      },
      '.cm-tooltip.cm-tooltip-autocomplete > ul': {
        fontFamily: 'var(--font-mono)',
        fontSize: '12px',
        maxHeight: '240px',
        minWidth: '220px',
      },
      '.cm-tooltip-autocomplete ul li': {
        display: 'flex',
        alignItems: 'baseline',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '4px 10px',
        color: 'var(--color-foreground)',
      },
      '.cm-tooltip-autocomplete ul li[aria-selected]': {
        backgroundColor: 'var(--color-secondary)',
        color: 'var(--color-foreground)',
      },
      '.cm-completionMatchedText': {
        color: 'var(--color-accent-foreground)',
        fontWeight: '600',
        textDecoration: 'none',
      },
      '.cm-completionDetail': {
        color: 'var(--color-muted-foreground)',
        fontFamily: 'var(--font-sans)',
        fontSize: '11px',
        fontStyle: 'normal',
        marginLeft: 'auto',
        maxWidth: '240px',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      },
      '.cm-completionInfo': {
        backgroundColor: 'var(--color-card)',
        color: 'var(--color-muted-foreground)',
        border: '1px solid var(--color-border)',
        borderRadius: 'var(--radius-md)',
        padding: '6px 10px',
        fontFamily: 'var(--font-sans)',
        fontSize: '11px',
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
      source: 'TeXys',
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
  projectFiles,
  diagnostics,
  theme,
  jumpTarget,
  onChange,
  onSelectTab,
  onCloseTab,
  onCompileShortcut,
  onSyncTexForward,
  onCursorLineChange,
  sidebarCollapsed = false,
  onShowSidebar,
  showSidebarButtonRef,
}: EditorPaneProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorHostRef = useRef<HTMLDivElement>(null);
  const isPointerInsideRef = useRef(false);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const wrapCompartmentRef = useRef(new Compartment());
  const tabButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [editorFontSize, setEditorFontSize] = useState<number>(() => readStoredEditorFontSize());
  const [wordWrap, setWordWrap] = useState<boolean>(() => readStoredWordWrap());
  const [cursorPos, setCursorPos] = useState<{ line: number; col: number }>({ line: 1, col: 1 });

  const updateCursorPos = useCallback((next: { line: number; col: number }) => {
    setCursorPos((prev) => (prev.line === next.line && prev.col === next.col ? prev : next));
  }, []);

  const updateFontSize = useCallback((updater: (prev: number) => number) => {
    setEditorFontSize((prev) => {
      const next = clampEditorFontSize(updater(prev));
      try {
        window.localStorage?.setItem?.(EDITOR_FONT_SIZE_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted environments.
      }
      return next;
    });
  }, []);

  const handleToggleWordWrap = useCallback(() => {
    setWordWrap((prev) => {
      const next = !prev;
      try {
        window.localStorage?.setItem?.(EDITOR_WORD_WRAP_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage errors in restricted environments.
      }
      return next;
    });
  }, []);

  const handleZoomIn = useCallback(() => {
    updateFontSize((prev) => prev + 1);
  }, [updateFontSize]);

  const handleZoomOut = useCallback(() => {
    updateFontSize((prev) => prev - 1);
  }, [updateFontSize]);

  const handleZoomReset = useCallback(() => {
    updateFontSize(() => DEFAULT_EDITOR_FONT_SIZE);
  }, [updateFontSize]);

  const activePathRef = useRef<string | null>(activePath);
  const contentRef = useRef<string>(content);
  const projectFilesRef = useRef<Record<string, ProjectFileEntry>>(projectFiles ?? {});
  const diagnosticsRef = useRef<Diagnostic[]>(diagnostics);
  const themeRef = useRef<ThemeMode>(theme);
  const wordWrapRef = useRef<boolean>(wordWrap);
  const lastMountedPathRef = useRef<string | null>(null);
  const lastHandledJumpNonceRef = useRef<number | null>(null);
  const pendingOutlineJumpFocusRef = useRef(false);

  const onChangeRef = useRef(onChange);
  const onCompileShortcutRef = useRef(onCompileShortcut);
  const onSyncTexForwardRef = useRef(onSyncTexForward);
  const onCursorLineChangeRef = useRef(onCursorLineChange);

  activePathRef.current = activePath;
  contentRef.current = content;
  projectFilesRef.current = projectFiles ?? {};
  diagnosticsRef.current = diagnostics;
  themeRef.current = theme;
  wordWrapRef.current = wordWrap;
  onChangeRef.current = onChange;
  onCompileShortcutRef.current = onCompileShortcut;
  onSyncTexForwardRef.current = onSyncTexForward;
  onCursorLineChangeRef.current = onCursorLineChange;

  const latexCompletionSource = useMemo(
    () =>
      createLatexCompletionSource({
        getProjectFiles: () => projectFilesRef.current,
        getActivePath: () => activePathRef.current,
      }),
    [],
  );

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

  const outlineItems = useMemo(
    () => (activePath ? extractLatexOutline(content) : []),
    [activePath, content],
  );

  const wordCount = useMemo(
    () => (activePath ? countLatexWords(content) : 0),
    [activePath, content],
  );

  const buildState = useCallback(
    (doc: string, mode: ThemeMode): EditorState => {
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
          autocompletion({
            override: [latexCompletionSource],
            activateOnTyping: true,
            closeOnBlur: true,
            defaultKeymap: true,
            icons: false,
          }),
          wrapCompartmentRef.current.of(wordWrapRef.current ? EditorView.lineWrapping : []),
          latexLanguage,
          syntaxHighlighting(texHighlightStyle),
          themeCompartmentRef.current.of(createEditorTheme(mode)),
          Prec.highest(
            keymap.of([
              {
                key: 'Tab',
                run: acceptCompletion,
              },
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
            if (update.selectionSet || update.docChanged) {
              const nextPos = getCursorPos(update.state);
              updateCursorPos(nextPos);
              onCursorLineChangeRef.current?.(nextPos.line);
            }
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
    },
    [latexCompletionSource, updateCursorPos],
  );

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
      updateCursorPos({ line: 1, col: 1 });
      return;
    }

    const initialState = buildState(contentRef.current, themeRef.current);
    const view = new EditorView({
      state: initialState,
      parent: host,
    });
    viewRef.current = view;
    lastMountedPathRef.current = activePathRef.current;
    const initialPos = getCursorPos(view.state);
    updateCursorPos(initialPos);
    onCursorLineChangeRef.current?.(initialPos.line);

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
  }, [buildState, hasActiveFile, updateCursorPos]);

  // Sync tab switches (resetting undo stack per file) and external content updates
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !activePath) return;

    if (lastMountedPathRef.current !== activePath) {
      lastMountedPathRef.current = activePath;
      const nextState = buildState(content, themeRef.current);
      view.setState(nextState);
      const nextPos = getCursorPos(nextState);
      updateCursorPos(nextPos);
      onCursorLineChangeRef.current?.(nextPos.line);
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
      const cmDiagnostics = toCodeMirrorDiagnostics(view.state, activePath, diagnosticsRef.current);
      view.dispatch({
        ...setDiagnostics(view.state, cmDiagnostics),
        annotations: externalSyncAnnotation.of(true),
      });
    }
  }, [activePath, buildState, content, updateCursorPos]);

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

  // Reconfigure CodeMirror line wrapping when the status bar Wrap toggle changes
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: wrapCompartmentRef.current.reconfigure(wordWrap ? EditorView.lineWrapping : []),
      annotations: externalSyncAnnotation.of(true),
    });
  }, [wordWrap]);

  // Ask CodeMirror to re-measure line heights/gutters whenever font size changes
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-measure CodeMirror when editorFontSize changes
  useEffect(() => {
    viewRef.current?.requestMeasure();
  }, [editorFontSize]);

  // Intercept Ctrl/Cmd + wheel inside the LaTeX editor to zoom editor font size instead of the whole page
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (event.deltaY < 0) {
        handleZoomIn();
      } else if (event.deltaY > 0) {
        handleZoomOut();
      }
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [handleZoomIn, handleZoomOut]);

  // Intercept Ctrl/Cmd + / - / 0 when editor is focused or hovered (without stealing PDF preview focus)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      const isZoomIn = event.key === '+' || event.key === '=' || event.code === 'NumpadAdd';
      const isZoomOut = event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract';
      const isReset = event.key === '0' || event.code === 'Numpad0';
      if (!isZoomIn && !isZoomOut && !isReset) return;

      const container = containerRef.current;
      const activeEl = document.activeElement;
      const editorFocused = Boolean(container && activeEl && container.contains(activeEl));
      const pdfFocused = Boolean(
        activeEl instanceof Element && activeEl.closest('section[aria-label="PDF preview"]'),
      );
      if (!editorFocused && !(isPointerInsideRef.current && !pdfFocused)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (isReset) {
        handleZoomReset();
      } else if (isZoomIn) {
        handleZoomIn();
      } else {
        handleZoomOut();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [handleZoomIn, handleZoomOut, handleZoomReset]);

  // Apply jumpTarget only when activePath matches and nonce has not been consumed yet
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-check pending jumpTarget when file content updates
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

  function handleJumpToLine(line: number) {
    const view = viewRef.current;
    if (!view) return;
    pendingOutlineJumpFocusRef.current = true;
    const targetLine = clampLine(line, view.state.doc.lines);
    const lineObj = view.state.doc.line(targetLine);
    view.dispatch({
      selection: { anchor: lineObj.from },
      effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
      annotations: externalSyncAnnotation.of(true),
    });
    updateCursorPos(getCursorPos(view.state));
  }

  return (
    <div
      ref={containerRef}
      onPointerEnter={() => {
        isPointerInsideRef.current = true;
      }}
      onPointerLeave={() => {
        isPointerInsideRef.current = false;
      }}
      style={{ '--editor-font-size': `${editorFontSize}px` } as CSSProperties}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-2">
        {sidebarCollapsed && onShowSidebar && (
          <Button
            ref={showSidebarButtonRef}
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onShowSidebar}
            aria-label="Show file tree"
            title="Show file tree (Ctrl/Cmd+B)"
            className="h-7 w-7 shrink-0 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <SidebarSimple size={15} aria-hidden="true" />
          </Button>
        )}

        <div
          role="tablist"
          aria-label="Open files"
          className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto"
        >
          {openTabs.map((tabPath, index) => {
            const isActive =
              activePath !== null && normalizePath(tabPath) === normalizePath(activePath);
            const basename = getBasename(tabPath);
            const label = duplicateBasenames.has(basename) ? normalizePath(tabPath) : basename;
            const severity = tabSeverityMap.get(normalizePath(tabPath));

            return (
              <div
                key={tabPath}
                role="presentation"
                className={`group flex h-7 shrink-0 items-center rounded-md border transition-[background-color,border-color,color] duration-150 ${
                  isActive
                    ? 'border-border-subtle border-t-accent bg-background text-foreground'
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
                  className={`mr-1 inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-[opacity,background-color,color] duration-150 hover:bg-secondary hover:text-foreground ${
                    isActive
                      ? ''
                      : '[@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100'
                  } ${focusRingClass}`}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={!activePath}
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  className="h-7 shrink-0 rounded-md border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground hover:bg-secondary dark:border-border-subtle dark:bg-primary dark:hover:bg-secondary"
                />
              }
            >
              <ListBullets size={13} aria-hidden="true" />
              <span>Outline</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              finalFocus={() => {
                if (!pendingOutlineJumpFocusRef.current) return true;
                pendingOutlineJumpFocusRef.current = false;
                return viewRef.current?.contentDOM ?? true;
              }}
              className="max-h-72 w-64 min-w-56 overscroll-contain rounded-xl p-1"
            >
              {outlineItems.length === 0 ? (
                <DropdownMenuItem disabled className="rounded-lg px-2.5 py-1.5 text-xs">
                  No headings found
                </DropdownMenuItem>
              ) : (
                outlineItems.map((item) => (
                  <DropdownMenuItem
                    key={`${item.line}-${item.command}-${item.title}`}
                    onClick={() => handleJumpToLine(item.line)}
                    style={{ paddingInlineStart: `${10 + Math.min(item.level, 4) * 10}px` }}
                    className="justify-between gap-2 rounded-lg py-1.5 pe-2.5 text-xs"
                  >
                    <span className="truncate" title={item.title}>
                      {item.title}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums">
                      {item.line}
                    </span>
                  </DropdownMenuItem>
                ))
              )}
            </DropdownMenuContent>
          </DropdownMenu>

          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={!activePath}
            onClick={handleJumpToPdf}
            title="Jump to PDF (Ctrl/Cmd+J)"
            className="h-7 shrink-0 rounded-md border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground hover:bg-secondary dark:border-border-subtle dark:bg-primary dark:hover:bg-secondary"
          >
            <Crosshair size={13} aria-hidden="true" />
            <span>Jump to PDF</span>
          </Button>
        </div>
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
          <p className="text-xs">Select or open a file from the file tree to start editing.</p>
        </div>
      )}

      <section
        aria-label="Editor status bar"
        className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t border-border-subtle bg-card px-2.5 py-1 text-[11px] text-muted-foreground"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span data-testid="editor-cursor-pos" className="shrink-0 font-mono tabular-nums">
            {hasActiveFile ? `Ln ${cursorPos.line}, Col ${cursorPos.col}` : 'Ln —, Col —'}
          </span>
          <span className="shrink-0 font-mono tabular-nums">{formatWordCount(wordCount)}</span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-pressed={wordWrap}
            onClick={handleToggleWordWrap}
            className={`h-6 rounded-sm px-2 text-[11px] font-medium ${
              wordWrap
                ? 'bg-secondary text-foreground hover:bg-secondary'
                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
            }`}
          >
            Wrap
          </Button>

          <fieldset aria-label="Editor zoom controls" className="flex items-center">
            <ButtonGroup className="items-center rounded-sm border border-border-subtle bg-primary/60 [&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-sm!">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={handleZoomOut}
                disabled={editorFontSize <= MIN_EDITOR_FONT_SIZE}
                aria-label="Zoom out editor"
                title="Zoom out editor (Ctrl/Cmd -)"
                className="h-6 w-6 rounded-l-sm rounded-r-none text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <MagnifyingGlassMinus size={12} aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={handleZoomReset}
                data-testid="editor-font-size"
                aria-label={`Reset editor font size (${editorFontSize}px)`}
                title="Reset editor zoom (Ctrl/Cmd 0)"
                className="h-6 rounded-none px-1.5 font-mono text-[11px] text-muted-foreground tabular-nums hover:bg-secondary hover:text-foreground"
              >
                {editorFontSize}px
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={handleZoomIn}
                disabled={editorFontSize >= MAX_EDITOR_FONT_SIZE}
                aria-label="Zoom in editor"
                title="Zoom in editor (Ctrl/Cmd +)"
                className="h-6 w-6 rounded-l-none text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <MagnifyingGlassPlus size={12} aria-hidden="true" />
              </Button>
            </ButtonGroup>
          </fieldset>
        </div>
      </section>
    </div>
  );
}
