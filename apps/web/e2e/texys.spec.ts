import { Buffer } from 'node:buffer';
import process from 'node:process';
import { expect, type Page, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';

const DOC_END_SHORTCUT = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
const ACADEMIC_PROJECT_NAME = 'Multi-File Academic Paper';
const XELATEX_PROJECT_NAME = 'Custom-Font Document (XeLaTeX)';

async function selectComboboxOption(page: Page, label: string, optionName: string): Promise<void> {
  const trigger = page.getByRole('combobox', { name: label });
  await expect(trigger).toBeVisible();
  const currentText = (await trigger.textContent())?.trim() ?? '';
  if (currentText.includes(optionName)) {
    return;
  }
  await trigger.click();
  await page.getByRole('option', { name: optionName, exact: true }).click();
  await expect(trigger).toContainText(optionName);
}

function parseCompileMs(telemetryText: string, title = ''): number {
  const match =
    /Built in (\d+) ms/.exec(telemetryText) ?? /No changes since last build, (\d+) ms/.exec(title);
  if (!match) {
    throw new Error(
      `Could not parse compile duration from telemetry: "${telemetryText}" (title: "${title}")`,
    );
  }
  return Number.parseInt(match[1], 10);
}

async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth}, innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

async function waitForCompileSuccess(
  page: Page,
  timeout = 90_000,
): Promise<{
  text: string;
  title: string;
  ms: number;
}> {
  const telemetry = page.locator('header [role="status"]');
  await expect(telemetry).toHaveText(
    /^(?:Built in \d+ ms(?:, (?:setup saved|full build|\d+ pass(?:es)?))?|Up to date)$/,
    {
      timeout,
    },
  );
  await expect(page.locator('[data-testid="pdf-page-1"] canvas')).toBeVisible({
    timeout: 30_000,
  });

  const text = (await telemetry.textContent())?.trim() ?? '';
  const title = (await telemetry.getAttribute('title')) ?? '';
  return { text, title, ms: parseCompileMs(text, title) };
}

async function waitForFormatCacheWarm(page: Page, timeout = 60_000): Promise<void> {
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          // FormatCacheStore populates L1 RAM synchronously before persisting to L2 OPFS or IDB.
          try {
            const root = await navigator.storage.getDirectory();
            const dir = await root.getDirectoryHandle('texys-fmt-cache-v1');
            const handle = await dir.getFileHandle('index.json');
            const file = await handle.getFile();
            const parsed = JSON.parse(await file.text()) as Record<string, unknown>;
            const count = Object.keys(parsed).length;
            if (count > 0) return count;
          } catch {
            // Fall through to IndexedDB L2 fallback.
          }

          if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
            try {
              const dbs = await indexedDB.databases();
              if (!dbs.some((db) => db.name === 'texys-fmt-cache-v1')) {
                return 0;
              }
              return await new Promise<number>((resolve) => {
                const req = indexedDB.open('texys-fmt-cache-v1');
                req.onerror = () => resolve(0);
                req.onsuccess = () => {
                  const db = req.result;
                  if (!db.objectStoreNames.contains('meta')) {
                    db.close();
                    resolve(0);
                    return;
                  }
                  const tx = db.transaction('meta', 'readonly');
                  const countReq = tx.objectStore('meta').count();
                  countReq.onerror = () => {
                    db.close();
                    resolve(0);
                  };
                  countReq.onsuccess = () => {
                    const count = countReq.result;
                    db.close();
                    resolve(count);
                  };
                };
              });
            } catch {
              return 0;
            }
          }

          return 0;
        }),
      {
        timeout,
        intervals: [250, 500, 1000],
        message: 'Timed out waiting for background pdflatex .fmt cache warming to persist.',
      },
    )
    .toBeGreaterThan(0);
}

async function readEditorText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const lines = document.querySelectorAll('[data-testid="codemirror-host"] .cm-line');
    return Array.from(lines, (line) => line.textContent ?? '').join('\n');
  });
}

async function replaceEditorText(page: Page, nextText: string): Promise<void> {
  const editor = page.locator('[data-testid="codemirror-host"] .cm-content');
  await expect(editor).toBeVisible();
  await editor.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText(nextText);
}

test.describe('texys E2E & WASM compile benchmarks', () => {
  test('landing page stays responsive, isolates heavy bundles, toggles theme, and navigates to /editor', async ({
    page,
  }) => {
    const requestedUrls: string[] = [];
    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('TeXys');
    await assertNoHorizontalOverflow(page, '/ @ 1440x900');

    await page.getByRole('tab', { name: 'XeLaTeX' }).click();
    await expect(page.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByRole('button', { name: 'Switch to light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.getByRole('button', { name: 'Switch to dark theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.setViewportSize({ width: 768, height: 1024 });
    await assertNoHorizontalOverflow(page, '/ @ 768x1024');

    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, '/ @ 375x812');

    const heavyRequests = requestedUrls.filter((url) =>
      /\/texam\/|(?:pdftex|xetex|xdvipdfmx|bibtex8)\.wasm|pdf\.worker|EditorPage-|DocsPage-/i.test(
        url,
      ),
    );
    expect(
      heavyRequests,
      `Unexpected heavy bundles loaded on /: ${heavyRequests.join(', ')}`,
    ).toEqual([]);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page
      .getByRole('link', { name: /Open Projects/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByRole('heading', { level: 2, name: 'No projects yet' })).toBeVisible();

    await page
      .locator('[data-slot="empty"]')
      .getByRole('button', { name: 'Create project' })
      .click();
    await page.getByLabel('Project name').fill('Landing Flow Paper');
    await page.getByRole('dialog').getByRole('button', { name: 'Create project' }).click();

    await expect(page).toHaveURL(/\/editor$/);
    await expect(page.getByRole('combobox', { name: 'Active project' })).toContainText(
      'Landing Flow Paper',
    );
  });

  test('legacy /guide route redirects to /docs', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/guide');
    await expect(page).toHaveURL(/\/docs$/);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('pdfLaTeX multi-file .fmt cache accelerates body edits without white-flashing the PDF canvas', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/editor');

    await selectComboboxOption(page, 'Active project', ACADEMIC_PROJECT_NAME);
    await expect(page.getByRole('combobox', { name: 'TeX engine' })).toContainText('pdfLaTeX');

    const cold = await waitForCompileSuccess(page);
    await waitForFormatCacheWarm(page);

    // Track whether the rendered PDF canvas element is ever detached during warm recompilation.
    await page.evaluate(() => {
      const scrollContainer = document.querySelector('[data-testid="pdf-scroll-container"]');
      const initialCanvas = document.querySelector('[data-testid="pdf-page-1"] canvas');
      const win = window as unknown as {
        __texysInitialCanvas: Element | null;
        __texysCanvasDetached: boolean;
      };
      win.__texysInitialCanvas = initialCanvas;
      win.__texysCanvasDetached = false;

      if (scrollContainer && initialCanvas) {
        const observer = new MutationObserver(() => {
          if (!initialCanvas.isConnected) {
            win.__texysCanvasDetached = true;
          }
        });
        observer.observe(scrollContainer, { childList: true, subtree: true });
      }
    });

    await page.getByRole('treeitem', { name: 'methodology.tex' }).click();
    await expect(page.getByRole('tab', { name: 'methodology.tex' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const editor = page.locator('[data-testid="codemirror-host"] .cm-content');
    await editor.click();
    await page.keyboard.press(DOC_END_SHORTCUT);
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('\nBenchmark verification edit for cached format reuse.\n');

    const telemetry = page.locator('header [role="status"]');
    await expect(telemetry).toHaveAttribute('title', /Fast rebuild/i, { timeout: 60_000 });
    await expect(telemetry).toHaveText(/^Built in \d+ ms$/);
    await expect(page.locator('[data-testid="pdf-page-1"] canvas')).toBeVisible();

    const warmText = (await telemetry.textContent())?.trim() ?? '';
    const warmTitle = (await telemetry.getAttribute('title')) ?? '';
    const warmMs = parseCompileMs(warmText, warmTitle);
    const speedup = warmMs > 0 ? (cold.ms / warmMs).toFixed(2) : 'inf';
    console.log(`[benchmark] cold=${cold.ms}ms warm=${warmMs}ms speedup=${speedup}x`);

    const canvasPersistence = await page.evaluate(() => {
      const currentCanvas = document.querySelector('[data-testid="pdf-page-1"] canvas');
      const win = window as unknown as {
        __texysInitialCanvas: Element | null;
        __texysCanvasDetached: boolean;
      };
      return {
        hadInitialCanvas: Boolean(win.__texysInitialCanvas),
        sameCanvasNode: currentCanvas === win.__texysInitialCanvas,
        stillConnected: Boolean(win.__texysInitialCanvas?.isConnected),
        detachedDuringCompile: win.__texysCanvasDetached,
      };
    });

    expect(canvasPersistence).toEqual({
      hadInitialCanvas: true,
      sameCanvasNode: true,
      stillConnected: true,
      detachedDuringCompile: false,
    });

    // Verify 1.5x physical supersampling on dpr < 1.5 (and 1:1 on >= 1.5x HiDPI)
    const canvasResolution = await page.evaluate(() => {
      const canvas = document.querySelector(
        '[data-testid="pdf-page-1"] canvas',
      ) as HTMLCanvasElement | null;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const expectedRatio = dpr < 1.5 ? dpr * 1.5 : dpr;
      return {
        backingWidth: canvas.width,
        cssWidth: Math.round(rect.width),
        expectedRatio,
        ratio: rect.width > 0 ? canvas.width / rect.width : 0,
      };
    });
    expect(canvasResolution).not.toBeNull();
    expect(Math.abs(canvasResolution!.ratio - canvasResolution!.expectedRatio)).toBeLessThan(0.05);

    // Verify editor status bar (cursor position + font zoom) and isolated pane zoom
    await editor.click();
    await expect(page.getByTestId('editor-cursor-pos')).toContainText(/Ln \d+, Col \d+/);
    await expect(page.getByTestId('editor-font-size')).toHaveText('13px');
    await page.keyboard.press('ControlOrMeta+Equal');
    await expect(page.getByTestId('editor-font-size')).toHaveText('14px');
    await page.keyboard.press('ControlOrMeta+0');
    await expect(page.getByTestId('editor-font-size')).toHaveText('13px');

    // Verify PDF zoom preset trigger menu and Ctrl+wheel isolated PDF zoom
    const zoomTrigger = page.getByTestId('pdf-zoom-percent');
    await expect(zoomTrigger).toBeVisible();
    await zoomTrigger.click();
    await expect(page.getByRole('menuitem', { name: 'Fit Width' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Fit Page' })).toBeVisible();
    await page.getByRole('menuitem', { name: '125%' }).click();
    await expect(zoomTrigger).toHaveText('125%');

    const pdfZoomBefore = await zoomTrigger.textContent();
    await page.locator('[data-testid="pdf-scroll-container"]').evaluate((el) => {
      el.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }),
      );
    });
    await expect(zoomTrigger).not.toHaveText(pdfZoomBefore ?? '');
  });

  test('XeLaTeX compiles custom project fonts and emits an actionable diagnostic for missing OS fonts', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/editor');

    await selectComboboxOption(page, 'Active project', XELATEX_PROJECT_NAME);
    await expect(page.getByRole('combobox', { name: 'TeX engine' })).toContainText('XeLaTeX');

    await waitForCompileSuccess(page);

    const mainTab = page.getByRole('tab', { name: 'main.tex' });
    if ((await mainTab.count()) === 0) {
      await page.getByRole('treeitem', { name: 'main.tex' }).click();
    }
    await expect(page.getByRole('tab', { name: 'main.tex' })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const originalSource = await readEditorText(page);
    expect(originalSource).toContain('\\setmainfont{DejaVuSans}[Path=fonts/, Extension=.ttf]');

    const updatedSource = originalSource.replace(
      '\\setmainfont{DejaVuSans}[Path=fonts/, Extension=.ttf]',
      '\\setmainfont{NonExistentOSFont}',
    );
    await replaceEditorText(page, updatedSource);
    await expect(page.locator('[data-testid="codemirror-host"] .cm-content')).toContainText(
      '\\setmainfont{NonExistentOSFont}',
    );

    const telemetry = page.locator('header [role="status"]');
    await expect(telemetry).toContainText(/error|failed/i, { timeout: 90_000 });

    const diagnosticsToggle = page.getByRole('button', { name: /Diagnostics/i });
    if ((await diagnosticsToggle.getAttribute('aria-expanded')) !== 'true') {
      await diagnosticsToggle.click();
    }

    const panel = page.getByRole('tabpanel');
    await expect(panel).toContainText('NonExistentOSFont');
    await expect(panel).toContainText(/\.ttf|\.otf/i);
  });

  test('ZIP import unwraps root, filters junk, auto-detects XeLaTeX, compiles, supports SyncTeX, and stays clean on desktop viewports', async ({
    page,
  }) => {
    const pageErrors: Error[] = [];
    const consoleErrors: string[] = [];

    page.on('pageerror', (error) => {
      pageErrors.push(error);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (!/favicon\.ico/i.test(text)) {
          consoleErrors.push(text);
        }
      }
    });

    const zipBytes = zipSync({
      'zip-sample/main.tex': strToU8(
        [
          '\\documentclass[11pt]{article}',
          '\\usepackage{fontspec}',
          '\\begin{document}',
          '\\input{chapters/intro}',
          '',
          'SyncTeX target paragraph for verification.',
          '\\end{document}',
          '',
        ].join('\n'),
      ),
      'zip-sample/chapters/intro.tex': strToU8(
        '\\section{Introduction}\nHello from an imported ZIP archive.\n',
      ),
      '__MACOSX/._main.tex': strToU8('junk'),
      'zip-sample/.DS_Store': strToU8('junk'),
      '../traversal.tex': strToU8('unsafe'),
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/editor');
    await expect(page.getByRole('combobox', { name: 'Active project' })).toBeVisible();

    await page.getByLabel('Import project ZIP file').setInputFiles({
      name: 'zip-sample.zip',
      mimeType: 'application/zip',
      buffer: Buffer.from(zipBytes),
    });

    await expect(page.getByRole('combobox', { name: 'Active project' })).toContainText(
      'zip-sample',
    );
    await expect(page.getByRole('combobox', { name: 'TeX engine' })).toContainText('XeLaTeX');
    await expect(page.getByRole('combobox', { name: 'Main file' })).toContainText('main.tex');

    await expect(page.getByRole('treeitem', { name: 'main.tex' })).toBeVisible();
    await expect(page.getByRole('treeitem', { name: 'intro.tex' })).toBeVisible();
    await expect(
      page.getByRole('treeitem', { name: /__MACOSX|\._main|\.DS_Store|traversal/i }),
    ).toHaveCount(0);

    await waitForCompileSuccess(page);

    const targetLine = page
      .locator('[data-testid="codemirror-host"] .cm-line')
      .filter({ hasText: 'SyncTeX target paragraph' });
    await targetLine.click();
    await page.getByRole('button', { name: 'Jump to PDF' }).click();
    await expect(page.getByTestId('synctex-highlight')).toBeVisible();

    await assertNoHorizontalOverflow(page, '/editor @ 1440x900');

    await page.setViewportSize({ width: 1280, height: 800 });
    await assertNoHorizontalOverflow(page, '/editor @ 1280x800');

    expect(
      pageErrors,
      `Uncaught pageerrors: ${pageErrors.map((e) => e.message).join('; ')}`,
    ).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  });

  test('service worker reloads the landing and editor shell offline and compiles from cache', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/editor');

    await selectComboboxOption(page, 'Active project', ACADEMIC_PROJECT_NAME);
    await waitForCompileSuccess(page);

    // Also compile XeLaTeX once online so its Siglum bundles are cached in OPFS.
    await selectComboboxOption(page, 'Active project', XELATEX_PROJECT_NAME);
    await expect(page.getByRole('combobox', { name: 'TeX engine' })).toContainText('XeLaTeX');
    await waitForCompileSuccess(page);

    await selectComboboxOption(page, 'Active project', ACADEMIC_PROJECT_NAME);
    await waitForCompileSuccess(page);

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            if (!('serviceWorker' in navigator)) return false;
            const registration = await navigator.serviceWorker.ready;
            return Boolean(registration.active && navigator.serviceWorker.controller);
          }),
        { timeout: 30_000 },
      )
      .toBe(true);

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const shellKey = (await caches.keys()).find((key) => key.startsWith('texys-shell-'));
            if (!shellKey) return false;
            const shellCache = await caches.open(shellKey);
            const shellRequests = await shellCache.keys();
            const runtimeCache = await caches.open('texys-runtime-v1');
            const runtimeRequests = await runtimeCache.keys();
            const runtimeUrls = runtimeRequests.map((request) => request.url);
            const expectedTexamPaths = [
              '/texam/manifest.json',
              '/texam/pdftex.mjs',
              '/texam/pdftex.wasm',
              '/texam/xetex.mjs',
              '/texam/xetex.wasm',
              '/texam/xdvipdfmx.mjs',
              '/texam/xdvipdfmx.wasm',
              '/texam/bibtex8.mjs',
              '/texam/bibtex8.wasm',
              '/texam/formats/pdflatex.fmt.gz',
              '/texam/formats/xelatex.fmt.gz',
            ];
            return (
              shellRequests.some((request) => /EditorPage-/.test(request.url)) &&
              expectedTexamPaths.every((suffix) => runtimeUrls.some((url) => url.endsWith(suffix)))
            );
          }),
        { timeout: 30_000 },
      )
      .toBe(true);

    await context.setOffline(true);

    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Active project' })).toContainText(
      ACADEMIC_PROJECT_NAME,
    );
    await waitForCompileSuccess(page);

    await selectComboboxOption(page, 'Active project', XELATEX_PROJECT_NAME);
    await expect(page.getByRole('combobox', { name: 'TeX engine' })).toContainText('XeLaTeX');
    await waitForCompileSuccess(page);

    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('TeXys');
  });

  test('opening /editor from the landing page warms all built assets', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('TeXys');

    await page
      .getByRole('link', { name: /Open Projects/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(page.getByRole('heading', { level: 2, name: 'No projects yet' })).toBeVisible();

    await page
      .locator('[data-slot="empty"]')
      .getByRole('button', { name: 'Create project' })
      .click();
    await page.getByLabel('Project name').fill('Warmup Flow Paper');
    await page.getByRole('dialog').getByRole('button', { name: 'Create project' }).click();

    await expect(page).toHaveURL(/\/editor$/);
    await expect(page.getByRole('combobox', { name: 'Active project' })).toBeVisible();

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            const shellKey = (await caches.keys()).find((key) => key.startsWith('texys-shell-'));
            if (!shellKey) return false;
            const cache = await caches.open(shellKey);
            const requests = await cache.keys();
            const runtimeCache = await caches.open('texys-runtime-v1');
            const runtimeUrls = (await runtimeCache.keys()).map((request) => request.url);
            const hasPdflatexWarmup = [
              '/texam/manifest.json',
              '/texam/pdftex.wasm',
              '/texam/bibtex8.wasm',
              '/texam/formats/pdflatex.fmt.gz',
            ].every((suffix) => runtimeUrls.some((url) => url.endsWith(suffix)));
            const skipsXelatexWarmup = [
              '/texam/xetex.wasm',
              '/texam/xdvipdfmx.wasm',
              '/texam/formats/xelatex.fmt.gz',
            ].every((suffix) => !runtimeUrls.some((url) => url.endsWith(suffix)));
            return (
              requests.some((request) => /worker-[^/]+\.js$/.test(request.url)) &&
              requests.some((request) => /IndexedDBBackend-[^/]+\.js$/.test(request.url)) &&
              hasPdflatexWarmup &&
              skipsXelatexWarmup
            );
          }),
        { timeout: 30_000 },
      )
      .toBe(true);
  });

  test('landing-only offline shell shows a recovery view instead of a blank /editor', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('TeXys');

    await expect
      .poll(
        async () =>
          page.evaluate(async () => {
            if (!('serviceWorker' in navigator)) return false;
            const registration = await navigator.serviceWorker.ready;
            return Boolean(registration.active && navigator.serviceWorker.controller);
          }),
        { timeout: 30_000 },
      )
      .toBe(true);

    await context.setOffline(true);
    await page.goto('/editor');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Editor unavailable offline' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Back to Home' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('TeXys');
  });
});
