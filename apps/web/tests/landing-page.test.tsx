import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { strToU8, zipSync } from 'fflate';
import { domMax, LazyMotion, MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { App } from '../src/App';
import { DocsPage } from '../src/pages/DocsPage';
import { EditorPage } from '../src/pages/EditorPage';
import { LandingPage, resolveLandingLinks } from '../src/pages/LandingPage';
import { Link, navigate, useRoute } from '../src/router';
import { createProjectStore } from '../src/store/project-db';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

function renderWithMotion(ui: ReactNode) {
  return render(
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">{ui}</MotionConfig>
    </LazyMotion>,
  );
}

function stubReducedMotion(matches: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion: reduce') ? matches : false,
    media: query,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: () => false,
  }));
}

function installMemoryLocalStorage(): void {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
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
  };
  Object.defineProperty(window, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
}

function createValidZip(): File {
  const bytes = zipSync({
    'my-thesis/main.tex': strToU8(
      '\\documentclass{article}\n\\begin{document}\nHello texys!\n\\end{document}\n',
    ),
    'my-thesis/chapters/intro.tex': strToU8('\\section{Intro}\nContent.\n'),
  });
  return new File([new Uint8Array(bytes)], 'my-thesis.zip', { type: 'application/zip' });
}

function RouterHarness() {
  const route = useRoute();
  return (
    <div>
      <span data-testid="route-path">{route.path}</span>
      <span data-testid="route-project-id">{route.state.projectId ?? ''}</span>
      <Link to="/editor" state={{ projectId: 'proj-42' }}>
        Go Editor
      </Link>
      <Link to="/">Go Home</Link>
    </div>
  );
}

beforeEach(() => {
  installMemoryLocalStorage();
  window.localStorage.clear();
  document.documentElement.removeAttribute('data-theme');
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('router', () => {
  it('handles navigate(), Link clicks, popstate, and falls back unknown paths to /', async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, '', '/unknown/nested/route');

    render(<RouterHarness />);
    expect(screen.getByTestId('route-path')).toHaveTextContent('/');

    await user.click(screen.getByRole('link', { name: 'Go Editor' }));
    expect(window.location.pathname).toBe('/editor');
    expect(screen.getByTestId('route-path')).toHaveTextContent('/editor');
    expect(screen.getByTestId('route-project-id')).toHaveTextContent('proj-42');

    window.history.replaceState({ projectId: 'from-history' }, '', '/editor');
    fireEvent(window, new PopStateEvent('popstate', { state: { projectId: 'from-history' } }));
    expect(screen.getByTestId('route-project-id')).toHaveTextContent('from-history');

    await act(async () => {
      navigate('/projects');
    });
    expect(window.location.pathname).toBe('/projects');
    expect(screen.getByTestId('route-path')).toHaveTextContent('/projects');

    await act(async () => {
      navigate('/docs');
    });
    expect(window.location.pathname).toBe('/docs');
    expect(screen.getByTestId('route-path')).toHaveTextContent('/docs');

    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    await act(async () => {
      navigate('/guide' as '/docs');
    });
    expect(replaceSpy).toHaveBeenCalledWith({}, '', '/docs');
    expect(window.location.pathname).toBe('/docs');
    expect(screen.getByTestId('route-path')).toHaveTextContent('/docs');

    await act(async () => {
      navigate('/');
    });
    expect(window.location.pathname).toBe('/');
    expect(screen.getByTestId('route-path')).toHaveTextContent('/');
    expect(screen.getByTestId('route-project-id')).toBeEmptyDOMElement();
  });
});

describe('LandingPage', () => {
  it('renders TeXys split hero, AutoTypingStage tabs, metric strip, comparison table, and self-host footer with zero emojis and strict heading hierarchy', async () => {
    const user = userEvent.setup();
    const { container } = renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);

    const h1 = screen.getByRole('heading', { level: 1 });
    expect(h1).toHaveTextContent('TeXys. Fast LaTeX in your browser.');

    expect(
      screen.getByText(/Write papers, theses, and notes in your browser/i),
    ).toBeInTheDocument();
    expect(screen.getAllByText('0.6 s').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Print-sharp')).toBeInTheDocument();
    expect(screen.getByText('No timeouts')).toBeInTheDocument();

    // AutoTypingStage switches cleanly between pdfLaTeX, XeLaTeX, and SyncTeX
    expect(screen.getByRole('tab', { name: 'pdfLaTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.textContent).not.toMatch(/Drag the center divider/i);

    await user.click(screen.getByRole('tab', { name: 'XeLaTeX' }));
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText(/Unicode Typography with Project Fonts/)).toBeInTheDocument();

    const stage = screen.getByRole('region', { name: /TeXys live compilation preview/i });
    await user.click(within(stage).getByRole('tab', { name: 'SyncTeX' }));
    expect(within(stage).getByRole('tab', { name: 'SyncTeX' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(stage).getByText('Bidirectional SyncTeX')).toBeInTheDocument();

    const openProjectsLinks = screen.getAllByRole('link', { name: 'Open projects' });
    expect(openProjectsLinks).toHaveLength(3);
    for (const link of openProjectsLinks) {
      expect(link).toHaveAttribute('href', '/projects');
    }
    expect(screen.getByRole('button', { name: /Import \.zip/i })).toBeInTheDocument();

    const tableRegion = screen.getByRole('region', { name: 'Feature comparison table' });
    expect(tableRegion).toHaveAttribute('tabindex', '0');
    expect(screen.getByText(/Scroll sideways to view all columns\./i)).toBeInTheDocument();

    const table = within(tableRegion).getByRole('table');
    const headers = within(table)
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent?.trim() ?? '');
    expect(headers.some((h) => /TeXys/.test(h))).toBe(true);
    expect(headers.some((h) => /Overleaf Free/i.test(h))).toBe(true);
    expect(headers.some((h) => /Local TeX Live/i.test(h))).toBe(true);

    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveAttribute(
      'href',
      '#main-content',
    );
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');
    expect(screen.getByText('13.0 s')).toBeInTheDocument();

    expect(
      screen.getByRole('heading', { level: 3, name: /Remembers your preamble/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: /Updates only what changed/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: /Downloads only what you use/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /Co-author on GitHub for free/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Read Docs/i })).toHaveAttribute('href', '/docs');
    expect(screen.getByRole('link', { name: /Import from GitHub/i })).toHaveAttribute(
      'href',
      '/projects',
    );

    expect(screen.getByText(/SiglumProject\/siglum/)).toBeInTheDocument();
    expect(screen.getByText(/dhitshine\/texam/)).toBeInTheDocument();
    expect(screen.getByText(/one-click sign-in/i)).toBeInTheDocument();
    expect(screen.getByText(/optional desktop speed-ups/i)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/Milestone 2/i);

    // Sequential heading hierarchy: single h1, no skipped levels (h1 -> h2 -> h3).
    const headings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    expect(headings.filter((el) => el.tagName === 'H1')).toHaveLength(1);
    let previousLevel = 0;
    for (const heading of headings) {
      const level = Number.parseInt(heading.tagName.slice(1), 10);
      expect(level).toBeLessThanOrEqual(previousLevel + 1);
      previousLevel = level;
    }

    // Zero emojis in rendered DOM.
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);

    // Every icon-only button and link has an explicit aria-label.
    for (const control of container.querySelectorAll('button, a')) {
      const text = (control.textContent ?? '').trim();
      if (!text) {
        const label = control.getAttribute('aria-label')?.trim() ?? '';
        expect(label.length).toBeGreaterThan(0);
      }
    }
  });

  it('renders static wordmark and completed AutoTypingStage content when prefers-reduced-motion is active', async () => {
    stubReducedMotion(true);
    const user = userEvent.setup();
    const { container } = renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);

    const wordmark = container.querySelector('[data-wordmark-variant="hero"]');
    expect(wordmark).toHaveAttribute('data-wordmark-state', 'static');
    const stageStatus = screen.getByTestId('stage-status');
    expect(stageStatus).toHaveTextContent('Ready in 0.6 s');
    expect(stageStatus).not.toHaveAttribute('role', 'status');
    expect(stageStatus).not.toHaveAttribute('aria-live');
    expect(
      screen.queryByRole('button', { name: /Pause preview animation|Play preview animation/i }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'XeLaTeX' }));
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Ready in 360 ms');

    await user.click(screen.getByRole('tab', { name: 'SyncTeX' }));
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Line 14 ⇄ page 1');
    expect(screen.getByText('after .fmt caching.')).toBeInTheDocument();
  });

  it('prefetches ProjectsPage and DocsPage on hover and focus of primary CTAs', async () => {
    const onPrefetchProjects = vi.fn();
    const onPrefetchDocs = vi.fn();
    renderWithMotion(
      <LandingPage
        theme="dark"
        onToggleTheme={vi.fn()}
        onPrefetchProjects={onPrefetchProjects}
        onPrefetchDocs={onPrefetchDocs}
      />,
    );

    const openProjectsLinks = screen.getAllByRole('link', { name: 'Open projects' });
    expect(openProjectsLinks).toHaveLength(3);
    for (const link of openProjectsLinks) {
      expect(link).toHaveAttribute('href', '/projects');
    }

    const docsNavLink = screen.getByRole('link', { name: 'Docs' });
    const readDocsLink = screen.getByRole('link', { name: /Read Docs/i });
    expect(docsNavLink).toHaveAttribute('href', '/docs');
    expect(readDocsLink).toHaveAttribute('href', '/docs');

    fireEvent.pointerEnter(openProjectsLinks[0]!);
    fireEvent.focus(openProjectsLinks[1]!);
    fireEvent.pointerEnter(openProjectsLinks[2]!);
    fireEvent.pointerEnter(docsNavLink);
    fireEvent.focus(readDocsLink);

    expect(onPrefetchProjects).toHaveBeenCalledTimes(3);
    expect(onPrefetchDocs).toHaveBeenCalledTimes(2);
  });

  it('enables smooth anchor scrolling in index.css and updates the active navbar pill cleanly across scroll directions', () => {
    const indexCss = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
    expect(indexCss).toMatch(/html\s*\{[^}]*scroll-behavior:\s*smooth;/);

    const observers: Array<{
      callback: IntersectionObserverCallback;
      options?: IntersectionObserverInit;
      targets: Set<Element>;
    }> = [];
    const originalIo = globalThis.IntersectionObserver;

    class MockIntersectionObserver {
      private record: (typeof observers)[number];

      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.record = { callback, options, targets: new Set() };
        observers.push(this.record);
      }

      observe(target: Element) {
        this.record.targets.add(target);
      }

      unobserve(target: Element) {
        this.record.targets.delete(target);
      }

      disconnect() {
        this.record.targets.clear();
      }
    }

    globalThis.IntersectionObserver =
      MockIntersectionObserver as unknown as typeof IntersectionObserver;

    try {
      const { container } = renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);
      const navObserver = observers.find((obs) =>
        Array.from(obs.targets).some((el) => el.id === 'compare'),
      );
      expect(navObserver).toBeDefined();
      expect(navObserver?.options?.threshold).toBe(0);

      const overview = container.querySelector('#overview')!;
      const speed = container.querySelector('#speed')!;
      const compare = container.querySelector('#compare')!;
      const nav = screen.getByRole('navigation', { name: 'Primary' });

      const emit = (items: Array<{ target: Element; isIntersecting: boolean }>) => {
        act(() => {
          navObserver!.callback(
            items.map(
              (item) =>
                ({
                  target: item.target,
                  isIntersecting: item.isIntersecting,
                  intersectionRatio: item.isIntersecting ? 0.05 : 0,
                }) as IntersectionObserverEntry,
            ),
            {} as IntersectionObserver,
          );
        });
      };

      emit([
        { target: overview, isIntersecting: true },
        { target: speed, isIntersecting: true },
      ]);
      expect(within(nav).getByRole('link', { name: 'Speed' })).toHaveAttribute(
        'aria-current',
        'page',
      );

      // Scrolling back up so #speed leaves while #overview stays in the band restores Overview.
      emit([{ target: speed, isIntersecting: false }]);
      expect(within(nav).getByRole('link', { name: 'Overview' })).toHaveAttribute(
        'aria-current',
        'page',
      );

      // Tall #compare section triggers even when intersectionRatio is below 0.1.
      emit([
        { target: overview, isIntersecting: false },
        { target: compare, isIntersecting: true },
      ]);
      expect(within(nav).getByRole('link', { name: 'Compare' })).toHaveAttribute(
        'aria-current',
        'page',
      );
    } finally {
      if (originalIo) {
        globalThis.IntersectionObserver = originalIo;
      } else {
        delete (globalThis as { IntersectionObserver?: typeof IntersectionObserver })
          .IntersectionObserver;
      }
    }
  });

  it('toggles dark/light theme via App, defaults to dark on theme v3, and persists to localStorage', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.title).toBe('TeXys, write LaTeX in your browser');
    expect(window.localStorage.getItem('texys-theme')).toBe('dark');
    expect(window.localStorage.getItem('texys-theme-v')).toBe('3');

    await user.click(screen.getByRole('button', { name: 'Switch to light theme' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(window.localStorage.getItem('texys-theme')).toBe('light');

    await user.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(window.localStorage.getItem('texys-theme')).toBe('dark');

    await act(async () => {
      navigate('/docs');
    });
    expect(document.title).toBe('Docs, TeXys');
    await waitFor(() => {
      const main = document.getElementById('main-content');
      expect(main).not.toBeNull();
      expect(document.activeElement).toBe(main);
    });

    await act(async () => {
      navigate('/');
    });
    expect(document.title).toBe('TeXys, write LaTeX in your browser');
    await waitFor(() => {
      expect(document.activeElement).toBe(document.getElementById('main-content'));
    });
  });

  it('migrates legacy theme v2 light once to dark on v3 while preserving explicit v3 light choice', () => {
    window.localStorage.setItem('texys-theme-v', '2');
    window.localStorage.setItem('texys-theme', 'light');

    const { unmount } = render(<App />);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(window.localStorage.getItem('texys-theme-v')).toBe('3');
    expect(window.localStorage.getItem('texys-theme')).toBe('dark');
    unmount();

    window.localStorage.setItem('texys-theme-v', '3');
    window.localStorage.setItem('texys-theme', 'light');
    render(<App />);
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(window.localStorage.getItem('texys-theme-v')).toBe('3');
    expect(window.localStorage.getItem('texys-theme')).toBe('light');
  });

  it('imports a valid ZIP archive from hero, persists it to IndexedDB, and navigates to /editor with projectId', async () => {
    const user = userEvent.setup();
    renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);

    const fileInput = screen.getByLabelText('Import .zip file');
    const zipFile = createValidZip();
    await user.upload(fileInput, zipFile);

    await waitFor(
      () => {
        const alert = screen.queryByRole('alert');
        if (alert) {
          throw new Error(`Unexpected import error: ${alert.textContent}`);
        }
        expect(window.location.pathname).toBe('/editor');
      },
      { timeout: 3000 },
    );

    const state = window.history.state as { projectId?: string } | null;
    expect(state?.projectId).toBeTruthy();

    const store = createProjectStore();
    const saved = await store.getProject(state!.projectId!);
    expect(saved).not.toBeNull();
    expect(saved!.meta.name).toBe('my-thesis');
    expect(saved!.meta.mainFile).toBe('main.tex');
    expect(Object.keys(saved!.files)).toEqual(
      expect.arrayContaining(['main.tex', 'chapters/intro.tex']),
    );
  });

  it('shows an accessible alert when importing an invalid .zip without navigating away', async () => {
    const user = userEvent.setup();
    renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);

    const fileInput = screen.getByLabelText('Import .zip file');
    const badZip = new File([new Uint8Array([1, 2, 3, 4])], 'corrupt.zip', {
      type: 'application/zip',
    });
    await user.upload(fileInput, badZip);

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(/Could not import \.zip\./);
      expect(alert).toHaveTextContent(
        /Choose a \.zip file with at least one \.tex file, then try again\./,
      );
      expect(alert).not.toHaveTextContent(/arrayBuffer/);
    });
    expect(window.location.pathname).toBe('/');
  });

  it('links to the official GitHub repository by default and allows hiding via VITE_TEXYS_REPO_URL=none', () => {
    vi.stubEnv('VITE_TEXYS_REPO_URL', '');
    vi.stubEnv('VITE_TEXYS_SELF_HOST_URL', '');

    const { container, unmount } = renderWithMotion(
      <LandingPage theme="light" onToggleTheme={vi.fn()} />,
    );

    expect(screen.getByRole('link', { name: 'View TeXys on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/dhitshine/texys',
    );
    expect(screen.getByRole('link', { name: /Self-Hosting Guide/i })).toHaveAttribute(
      'href',
      'https://github.com/dhitshine/texys/blob/main/docs/self-hosting.md',
    );
    expect(container.querySelector('a[href*="github.com/texys/texys"]')).toBeNull();

    unmount();

    vi.stubEnv('VITE_TEXYS_REPO_URL', 'none');
    vi.stubEnv('VITE_TEXYS_SELF_HOST_URL', '');

    renderWithMotion(<LandingPage theme="light" onToggleTheme={vi.fn()} />);

    expect(screen.queryByRole('link', { name: 'View TeXys on GitHub' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Self-Hosting Guide/i })).not.toBeInTheDocument();
    expect(screen.getByText('docs/self-hosting.md')).toBeInTheDocument();
  });

  it('renders normalized http(s) repository and self-hosting links when env vars are configured', () => {
    vi.stubEnv('VITE_TEXYS_REPO_URL', 'https://github.com/acme/my-texys///');
    vi.stubEnv('VITE_TEXYS_SELF_HOST_URL', '');

    const { unmount } = renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'View TeXys on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/acme/my-texys',
    );
    expect(screen.getByRole('link', { name: /Self-Hosting Guide/i })).toHaveAttribute(
      'href',
      'https://github.com/acme/my-texys/blob/main/docs/self-hosting.md',
    );

    unmount();

    vi.stubEnv('VITE_TEXYS_SELF_HOST_URL', 'https://docs.acme.example/texys/');
    renderWithMotion(<LandingPage theme="dark" onToggleTheme={vi.fn()} />);
    expect(screen.getByRole('link', { name: /Self-Hosting Guide/i })).toHaveAttribute(
      'href',
      'https://docs.acme.example/texys',
    );

    expect(
      resolveLandingLinks({
        VITE_TEXYS_REPO_URL: 'javascript:alert(1)',
        VITE_TEXYS_SELF_HOST_URL: 'data:text/html,hi',
      }),
    ).toEqual({ repoUrl: null, selfHostGuideUrl: null });
  });
});

describe('Bundle isolation static guards', () => {
  it('keeps App.tsx and LandingPage.tsx free of static IDE/editor/WASM imports and lazy-loads EditorPage', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const landingSource = readFileSync(resolve(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf8');

    const forbiddenStaticImports = [
      /from\s+['"][^'"]*EditorPage/,
      /from\s+['"][^'"]*ProjectsPage/,
      /from\s+['"][^'"]*GuidePage/,
      /from\s+['"][^'"]*DocsPage/,
      /from\s+['"][^'"]*EditorPane/,
      /from\s+['"][^'"]*PdfPreviewPane/,
      /from\s+['"][^'"]*pdf-links/,
      /from\s+['"][^'"]*latex-outline/,
      /from\s+['"]@codemirror\//,
      /from\s+['"]pdfjs-dist/,
      /from\s+['"]@texys\/engine-wasm/,
      /from\s+['"]@siglum\/engine/,
      /from\s+['"][^'"]*starters/,
      /from\s+['"][^'"]*zip-io/,
      /from\s+['"][^'"]*project-db/,
      /from\s+['"][^'"]*project-actions/,
      /from\s+['"][^'"]*project-sync-status/,
      /from\s+['"][^'"]*sync-state/,
      /from\s+['"][^'"]*webdav-sync/,
      /from\s+['"][^'"]*sync-config/,
      /from\s+['"][^'"]*github-config/,
      /from\s+['"][^'"]*github-client/,
      /from\s+['"][^'"]*github-sync/,
      /from\s+['"][^'"]*github-binding-store/,
      /from\s+['"][^'"]*GitHubProjectDialog/,
      /from\s+['"][^'"]*ImportGitHubDialog/,
      /from\s+['"][^'"]*GitHubConnectionForm/,
      /from\s+['"][^'"]*ui\/(sidebar|combobox|command|alert-dialog|dialog|select|resizable)/,
    ];

    for (const pattern of forbiddenStaticImports) {
      expect(appSource, `App.tsx matched forbidden static import ${pattern}`).not.toMatch(pattern);
      expect(
        landingSource,
        `LandingPage.tsx matched forbidden static import ${pattern}`,
      ).not.toMatch(pattern);
    }

    expect(appSource).toMatch(/lazy\s*\(\s*/);
    expect(appSource).toMatch(/Suspense/);
  });

  it('uses semantic tokens only (no raw hex color literals) and strict m.* motion in LandingPage.tsx, DocsPage.tsx, GuidePage.tsx, and App.tsx', () => {
    const appSource = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    const landingSource = readFileSync(resolve(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf8');
    const docsSource = readFileSync(resolve(process.cwd(), 'src/pages/DocsPage.tsx'), 'utf8');
    const guideSource = readFileSync(resolve(process.cwd(), 'src/pages/GuidePage.tsx'), 'utf8');
    const rawHexRegex = /#[0-9a-fA-F]{3,8}\b/;

    expect(appSource).not.toMatch(rawHexRegex);
    expect(landingSource).not.toMatch(rawHexRegex);
    expect(docsSource).not.toMatch(rawHexRegex);
    expect(guideSource).not.toMatch(rawHexRegex);
    expect(appSource).not.toMatch(/\bmotion\./);
    expect(landingSource).not.toMatch(/\bmotion\./);
    expect(docsSource).not.toMatch(/\bmotion\./);
    expect(guideSource).not.toMatch(/\bmotion\./);
  });
});

describe('DocsPage', () => {
  it('renders all 11 documentation sections including Get started and How it works with strict heading hierarchy, zero emojis, valid PAT links, and /projects bottom CTA', () => {
    const { container } = renderWithMotion(<DocsPage theme="light" onToggleTheme={vi.fn()} />);

    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    const main = screen.getByRole('main');
    expect(main).toHaveAttribute('id', 'main-content');
    expect(main).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('link', { name: /Back to Home/i })).toHaveClass('min-h-6');

    const expectedSectionHeadings = [
      /Get started/i,
      /How it works/i,
      /Engines and custom fonts/i,
      /Editor and shortcuts/i,
      /Create and connect a GitHub PAT/i,
      /Import or link a repository/i,
      /Branches and pull requests/i,
      /Subfolders/i,
      /Conflict copies/i,
      /File safety and WebDAV/i,
      /Self-hosting/i,
    ];
    for (const pattern of expectedSectionHeadings) {
      expect(screen.getByRole('heading', { level: 2, name: pattern })).toBeInTheDocument();
    }

    const getStartedSection = document.getElementById('get-started');
    expect(getStartedSection).not.toBeNull();
    expect(getStartedSection).toHaveTextContent('Chrome 112+');
    expect(getStartedSection).toHaveTextContent('1024 px');

    const howItWorksSection = document.getElementById('how-it-works');
    expect(howItWorksSection).not.toBeNull();
    expect(howItWorksSection).toHaveTextContent('TeXam');
    expect(within(howItWorksSection!).getByRole('link', { name: 'TeXam' })).toHaveAttribute(
      'href',
      'https://github.com/dhitshine/texam',
    );
    expect(howItWorksSection).toHaveTextContent('Web Worker');
    expect(howItWorksSection).toHaveTextContent('IndexedDB');
    expect(howItWorksSection).toHaveTextContent('OPFS');

    expect(screen.getByRole('link', { name: /GitHub Fine-grained tokens/i })).toHaveAttribute(
      'href',
      'https://github.com/settings/personal-access-tokens/new',
    );
    expect(screen.getByRole('link', { name: /GitHub Classic tokens/i })).toHaveAttribute(
      'href',
      'https://github.com/settings/tokens/new?scopes=repo&description=TeXys',
    );

    const openProjectsLinks = screen.getAllByRole('link', { name: 'Open projects' });
    expect(openProjectsLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of openProjectsLinks) {
      expect(link).toHaveAttribute('href', '/projects');
    }

    const selfHostSection = document.getElementById('self-host');
    expect(selfHostSection).not.toBeNull();
    expect(selfHostSection).toHaveTextContent('apps/web/dist');
    expect(selfHostSection).toHaveTextContent(/VITE_TEXYS_\*/);
    expect(
      within(selfHostSection!).getByRole('link', { name: /Self-Hosting Guide/i }),
    ).toHaveAttribute('href', 'https://github.com/dhitshine/texys/blob/main/docs/self-hosting.md');

    const headings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    expect(headings.filter((el) => el.tagName === 'H1')).toHaveLength(1);
    let previousLevel = 0;
    for (const heading of headings) {
      const level = Number.parseInt(heading.tagName.slice(1), 10);
      expect(level).toBeLessThanOrEqual(previousLevel + 1);
      previousLevel = level;
    }

    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);
    expect(container.textContent).not.toContain('GitBranch');
    expect(container.textContent).toContain('table-of-contents links');
    expect(container.textContent).not.toContain('table-of-content links');

    const exampleUrlCode = screen.getByText('https://github.com/lab-ai/icml-2026/tree/main/paper');
    expect(exampleUrlCode).toHaveClass('break-all');

    const preBlocks = Array.from(container.querySelectorAll('pre'));
    expect(preBlocks).toHaveLength(2);
    for (const pre of preBlocks) {
      const region = pre.closest('section[aria-label]');
      expect(region).not.toBeNull();
      expect(region).toHaveAttribute('tabindex', '0');
      expect(region).toHaveClass('overflow-x-auto');
    }

    for (const control of container.querySelectorAll('button, a')) {
      const text = (control.textContent ?? '').trim();
      if (!text) {
        const label = control.getAttribute('aria-label')?.trim() ?? '';
        expect(label.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('EditorPage responsive viewport guard', () => {
  it('shows a narrow-viewport notice below 1024px with Back to Home and Continue anyway actions', async () => {
    const user = userEvent.setup();
    const onNavigateHome = vi.fn();
    const listeners = new Set<() => void>();

    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 1023px'),
      media: query,
      onchange: null,
      addEventListener: (_event: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_event: string, listener: () => void) => listeners.delete(listener),
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));

    render(<EditorPage theme="dark" onToggleTheme={vi.fn()} onNavigateHome={onNavigateHome} />);

    expect(
      screen.getByRole('heading', { level: 1, name: /Use a wider screen/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Back to Home' }));
    expect(onNavigateHome).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Continue anyway' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('heading', { level: 1, name: /Use a wider screen/i }),
      ).not.toBeInTheDocument();
    });

    vi.unstubAllGlobals();
  });
});
