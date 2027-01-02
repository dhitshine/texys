import { always, eventually, now } from '@antithesishq/bombadil';
import { isAction } from '@antithesishq/bombadil/actions';
import {
  type ActionTemplate,
  actions,
  extract,
  type Fingerprint,
  getFingerprint,
  weighted,
} from '@antithesishq/bombadil/browser';
import {
  clicks,
  hovers,
  inputs,
  navigation,
  scroll,
} from '@antithesishq/bombadil/browser/defaults/actions';

// Retain core runtime error invariants from Bombadil defaults.
// Intentionally exclude noHttpErrorCodes because optional TeX Live / CTAN lookups
// and user-triggered GitHub/WebDAV tests can legitimately return 4xx statuses.
export {
  noConsoleErrors,
  noUncaughtExceptions,
  noUnhandledPromiseRejections,
} from '@antithesishq/bombadil/browser/defaults/properties';

const ALLOWED_ROUTES = ['/', '/projects', '/editor', '/guide'];

const EXTERNAL_HREF_RE = /^https?:\/\//i;
const DESTRUCTIVE_OR_EXTERNAL_LABELS = [
  'github',
  'webdav',
  'sync',
  'connect',
  'download',
  'export',
  'import',
  'upload',
  'delete',
  'remove',
  'clear cache',
];

function isSafeClickTarget(fingerprint: Fingerprint): boolean {
  if (fingerprint.href && EXTERNAL_HREF_RE.test(fingerprint.href)) {
    return false;
  }
  const label = `${fingerprint.accessibleName ?? ''} ${fingerprint.textContent ?? ''}`
    .trim()
    .toLowerCase();
  for (const blocked of DESTRUCTIVE_OR_EXTERNAL_LABELS) {
    if (label.includes(blocked)) {
      return false;
    }
  }
  return true;
}

const documentTitle = extract((state) => state.document.title || '');

const routePath = extract((state) => state.window.location.pathname || '/');

const viewportMetrics = extract((state) => ({
  scrollWidth: state.document.documentElement.scrollWidth,
  innerWidth: state.window.innerWidth,
  visualViewportScale: state.window.visualViewport?.scale ?? 1,
}));

// Toolbar renders `.animate-spin` inside `header [role="status"]` for every active
// stage (`warming` during adapter.init(), and `compiling` during Sync/Compile/BibTeX/
// xdvipdfmx/CTAN), with `title="Compilation in progress"` during the watchdog-guarded
// compile phase.
const compileStatus = extract((state) => {
  const statusEl = state.document.querySelector('header [role="status"]');
  if (!statusEl) return 'idle';
  const hasSpinner = Boolean(statusEl.querySelector('.animate-spin'));
  if (!hasSpinner) return 'settled';
  const detail = (statusEl.getAttribute('title') ?? '').trim().toLowerCase();
  if (detail.includes('initializing')) {
    return 'warming';
  }
  return 'compiling';
});

const pdfCanvasHealth = extract((state) => {
  const canvases = state.document.querySelectorAll<HTMLCanvasElement>(
    '[data-testid^="pdf-page-"] canvas',
  );
  const result: Array<{ width: number; height: number; cssWidth: number; cssHeight: number }> = [];
  for (const canvas of canvases) {
    const rect = canvas.getBoundingClientRect();
    result.push({
      width: canvas.width,
      height: canvas.height,
      cssWidth: rect.width,
      cssHeight: rect.height,
    });
  }
  return result;
});

const editorTarget = extract((state) => {
  const cm = state.document.querySelector<HTMLElement>('.cm-content');
  if (!cm) return null;
  const rect = cm.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const active = state.document.activeElement;
  const isFocused = Boolean(active && (active === cm || cm.contains(active)));
  return {
    fingerprint: getFingerprint(cm),
    point: {
      x: rect.left + Math.min(rect.width / 2, 120),
      y: rect.top + Math.min(rect.height / 2, 80),
    },
    isFocused,
  };
});

// FileTree places role="treeitem" directly on each folder/file <button>, while sibling
// hover-only row actions (New file, Rename, Delete) are plain buttons without role="treeitem".
const fileTreeTargets = extract((state) => {
  const items = state.document.querySelectorAll<HTMLElement>('[role="tree"] [role="treeitem"]');
  const targets: Array<{ fingerprint: Fingerprint; point: { x: number; y: number } }> = [];
  for (const el of items) {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    const fp = getFingerprint(el);
    if (!isSafeClickTarget(fp)) continue;
    targets.push({
      fingerprint: fp,
      point: {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      },
    });
  }
  return targets;
});

const hasOpenDialog = extract((state) =>
  Boolean(state.document.querySelector('[role="dialog"], [role="alertdialog"]')),
);

// --- TeXys Properties ---

// Every rendered TeXys route sets a branded document title.
export const hasBrandedTitle = always(() => documentTitle.current.includes('TeXys'));

// SPA router always normalizes paths to one of the four declared routes.
export const staysOnValidRoute = always(() => ALLOWED_ROUTES.includes(routePath.current));

// No route may overflow the horizontal viewport (matches E2E assertNoHorizontalOverflow).
export const noHorizontalOverflow = always(
  () => viewportMetrics.current.scrollWidth <= viewportMetrics.current.innerWidth + 1,
);

// Isolated pane zoom invariant (AGENTS.md): editor/PDF zoom never mutates visualViewport.scale.
export const isolatedVisualViewportZoom = always(
  () => Math.abs(viewportMetrics.current.visualViewportScale - 1) < 0.01,
);

// Every mounted PDF page canvas must have positive backing and CSS dimensions.
export const renderedPdfCanvasesHaveArea = always(() =>
  pdfCanvasHealth.current.every(
    (c) => c.width > 0 && c.height > 0 && c.cssWidth > 0 && c.cssHeight > 0,
  ),
);

// CompileScheduler enforces a 20s watchdog during compilation; active compile stages
// (including Sync, TeX, BibTeX, xdvipdfmx, CTAN) must settle within 30s.
export const compileEventuallySettles = always(
  now(() => compileStatus.current === 'compiling').implies(
    eventually(() => compileStatus.current !== 'compiling').within(30, 'seconds'),
  ),
);

// --- TeXys Action Generators ---

const safeClicks = clicks.filter((action) => {
  if (!isAction(action, 'Click')) return true;
  return isSafeClickTarget(action.Click.fingerprint);
});

const codeMirrorEdit = actions((): ActionTemplate[] => {
  const target = editorTarget.current;
  if (!target) return [];
  if (!target.isFocused) {
    return [{ Click: { fingerprint: target.fingerprint, point: target.point } }];
  }
  return [
    { TypeText: { text: { Regexp: '\\\\section\\{[A-Za-z ]{3,16}\\}\n' } } },
    { TypeText: { text: { Regexp: '[A-Za-z0-9 ,.]{4,24}\n' } } },
    { TypeText: { text: { Regexp: '% [a-z ]{3,16}\n' } } },
    { PressKey: { code: 13 } }, // Enter
    { PressKey: { code: 8 } }, // Backspace
  ];
});

const selectFileTreeItem = actions((): ActionTemplate[] =>
  fileTreeTargets.current.map((target) => ({ Click: target })),
);

const dismissDialog = actions((): ActionTemplate[] =>
  hasOpenDialog.current ? [{ PressKey: { code: 27 } }] : [],
);

export const texysActions = weighted([
  [12, safeClicks],
  [5, codeMirrorEdit],
  [4, selectFileTreeItem],
  [4, scroll],
  [3, inputs],
  [3, dismissDialog],
  [2, hovers],
  [2, navigation],
  [1, 'Wait'],
]);
