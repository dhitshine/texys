import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { domMax, LazyMotion, MotionConfig } from 'motion/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoTypingStage } from '../src/components/AutoTypingStage';
import { BrandWordmark } from '../src/components/BrandWordmark';
import { RouteTransition } from '../src/components/RouteTransition';
import { SiteNavbar } from '../src/components/SiteNavbar';
import { type AppRoutePath, navigate, useRoute } from '../src/router';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;
const RAW_HEX_REGEX = /#[0-9a-fA-F]{3,8}\b/;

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

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  stubReducedMotion(false);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('BrandWordmark', () => {
  it('renders plain static TeXys text in hero and navbar variants without select highlight or animation', () => {
    const { container, rerender } = renderWithMotion(<BrandWordmark variant="hero" />);

    expect(container.textContent).toBe('TeXys');
    const heroWordmark = container.querySelector('[data-wordmark-variant="hero"]');
    expect(heroWordmark).toHaveAttribute('data-wordmark-state', 'static');
    expect(screen.queryByRole('button', { name: 'TeXys' })).not.toBeInTheDocument();
    expect(container.querySelector('[data-wordmark-sweep]')).toBeNull();
    expect(container.querySelector('.bg-accent-select')).toBeNull();

    rerender(
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion="user">
          <BrandWordmark variant="navbar" />
        </MotionConfig>
      </LazyMotion>,
    );
    expect(container.textContent).toBe('TeXys');
    const navbarWordmark = container.querySelector('[data-wordmark-variant="navbar"]');
    expect(navbarWordmark).toHaveAttribute('data-wordmark-state', 'static');
    expect(screen.queryByRole('button', { name: 'TeXys' })).not.toBeInTheDocument();
    expect(container.querySelector('[data-wordmark-sweep]')).toBeNull();
    expect(container.querySelector('.bg-accent-select')).toBeNull();
  });

  it('remains plain static text when prefers-reduced-motion is active', () => {
    stubReducedMotion(true);
    const { container } = renderWithMotion(<BrandWordmark variant="hero" />);

    expect(container.textContent).toBe('TeXys');
    const wordmark = container.querySelector('[data-wordmark-state]');
    expect(wordmark).toHaveAttribute('data-wordmark-state', 'static');
    expect(container.querySelector('[data-wordmark-sweep]')).toBeNull();
    expect(container.querySelector('.bg-accent-select')).toBeNull();
  });
});

describe('SiteNavbar', () => {
  it('highlights Docs, deduplicates Projects from center nav, prefetches routes, toggles theme, and opens mobile Sheet', async () => {
    const user = userEvent.setup();
    const onToggleTheme = vi.fn();
    const onPrefetchProjects = vi.fn();
    const onPrefetchDocs = vi.fn();

    const { container } = renderWithMotion(
      <SiteNavbar
        active="docs"
        theme="dark"
        onToggleTheme={onToggleTheme}
        onPrefetchProjects={onPrefetchProjects}
        onPrefetchDocs={onPrefetchDocs}
      />,
    );

    const skipLink = screen.getByRole('link', { name: 'Skip to main content' });
    expect(skipLink).toHaveAttribute('href', '#main-content');

    const primaryNav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(primaryNav).getByRole('link', { name: 'Overview' })).toBeInTheDocument();
    expect(within(primaryNav).getByRole('link', { name: 'Speed' })).toBeInTheDocument();
    expect(within(primaryNav).getByRole('link', { name: 'Compare' })).toBeInTheDocument();
    const docsLink = within(primaryNav).getByRole('link', { name: 'Docs' });
    expect(docsLink).toHaveAttribute('href', '/docs');
    expect(docsLink).toHaveAttribute('aria-current', 'page');
    expect(docsLink).toHaveAttribute('data-active', 'true');
    expect(within(primaryNav).queryByRole('link', { name: 'Projects' })).not.toBeInTheDocument();

    const projectsCta = screen.getByRole('link', { name: 'Open projects' });
    expect(projectsCta).toHaveAttribute('href', '/projects');

    fireEvent.pointerEnter(docsLink);
    fireEvent.pointerEnter(projectsCta);
    fireEvent.focus(projectsCta);

    expect(onPrefetchDocs).toHaveBeenCalledTimes(1);
    expect(onPrefetchProjects).toHaveBeenCalledTimes(2);

    const themeButton = screen.getByRole('button', { name: 'Switch to light theme' });
    await user.click(themeButton);
    expect(onToggleTheme).toHaveBeenCalledTimes(1);

    // Zero emojis and explicit aria-labels on icon-only controls
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);
    for (const control of container.querySelectorAll('button, a')) {
      const text = (control.textContent ?? '').trim();
      if (!text) {
        expect((control.getAttribute('aria-label') ?? '').trim().length).toBeGreaterThan(0);
      }
    }

    // Mobile Sheet menu opens with accessible SheetTitle and Open Projects CTA
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Navigation' })).toBeInTheDocument();
    const mobileNav = within(dialog).getByRole('navigation', { name: 'Mobile' });
    expect(within(mobileNav).getByRole('link', { name: 'Docs' })).toHaveAttribute('href', '/docs');
    expect(within(mobileNav).queryByRole('link', { name: 'Projects' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open projects' })).toHaveAttribute(
      'href',
      '/projects',
    );
  });

  it('falls back to onPrefetchGuide when onPrefetchDocs is omitted', () => {
    const onPrefetchGuide = vi.fn();
    renderWithMotion(
      <SiteNavbar
        active="overview"
        theme="dark"
        onToggleTheme={vi.fn()}
        onPrefetchGuide={onPrefetchGuide}
      />,
    );

    const docsLink = screen.getByRole('link', { name: 'Docs' });
    fireEvent.pointerEnter(docsLink);
    expect(onPrefetchGuide).toHaveBeenCalledTimes(1);
  });

  it('scrolls smoothly back to the hero and clears URL hash when clicking TeXys home on landing', async () => {
    const user = userEvent.setup();
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    window.history.replaceState(null, '', '/#compare');

    renderWithMotion(<SiteNavbar active="compare" theme="dark" onToggleTheme={vi.fn()} />);

    await user.click(screen.getByRole('link', { name: 'TeXys home' }));

    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/');
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    scrollToSpy.mockRestore();
  });

  it('hides the GitHub link when VITE_TEXYS_REPO_URL=none', () => {
    vi.stubEnv('VITE_TEXYS_REPO_URL', 'none');
    renderWithMotion(<SiteNavbar active="overview" theme="light" onToggleTheme={vi.fn()} />);

    expect(screen.queryByRole('link', { name: 'View TeXys on GitHub' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();
  });

  it('shows the GitHub link by default pointing at the official repository', () => {
    vi.stubEnv('VITE_TEXYS_REPO_URL', '');
    renderWithMotion(<SiteNavbar active="overview" theme="dark" onToggleTheme={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'View TeXys on GitHub' })).toHaveAttribute(
      'href',
      'https://github.com/dhitshine/texys',
    );
  });
});

describe('RouteTransition', () => {
  it('renders / and /docs with LazyMotion and renders /editor as a plain div without opacity animation', () => {
    const { container, rerender } = renderWithMotion(
      <RouteTransition routeKey="/">
        <p>Home route</p>
      </RouteTransition>,
    );
    expect(screen.getByText('Home route')).toBeInTheDocument();
    expect(container.firstElementChild?.getAttribute('style')).toContain('opacity');

    rerender(
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion="user">
          <RouteTransition routeKey="/docs">
            <p>Docs route</p>
          </RouteTransition>
        </MotionConfig>
      </LazyMotion>,
    );
    expect(screen.getByText('Docs route')).toBeInTheDocument();
    expect(container.firstElementChild?.getAttribute('style')).toContain('opacity');

    rerender(
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion="user">
          <RouteTransition routeKey="/editor">
            <p>Editor route</p>
          </RouteTransition>
        </MotionConfig>
      </LazyMotion>,
    );
    expect(screen.getByText('Editor route')).toBeInTheDocument();
    expect(container.firstElementChild?.tagName).toBe('DIV');
    expect(container.firstElementChild?.hasAttribute('style')).toBe(false);
  });
});

function RouterPathProbe() {
  const route = useRoute();
  return <span data-testid="router-path">{route.path}</span>;
}

describe('router /docs and /guide redirect', () => {
  it('navigates to /docs and canonicalizes /guide and /guide/ to /docs via replaceState without looping', () => {
    window.history.replaceState(null, '', '/guide');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');

    render(<RouterPathProbe />);
    expect(screen.getByTestId('router-path')).toHaveTextContent('/docs');
    expect(window.location.pathname).toBe('/docs');
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/docs');
    expect(pushSpy).not.toHaveBeenCalled();

    replaceSpy.mockClear();
    pushSpy.mockClear();

    act(() => {
      navigate('/docs');
    });
    expect(screen.getByTestId('router-path')).toHaveTextContent('/docs');
    expect(window.location.pathname).toBe('/docs');
    expect(pushSpy).toHaveBeenCalledWith({}, '', '/docs');

    replaceSpy.mockClear();
    pushSpy.mockClear();

    act(() => {
      navigate('/guide/' as AppRoutePath);
    });
    expect(screen.getByTestId('router-path')).toHaveTextContent('/docs');
    expect(window.location.pathname).toBe('/docs');
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(replaceSpy).toHaveBeenCalledWith({}, '', '/docs');
    expect(pushSpy).not.toHaveBeenCalled();
  });

  it('preserves query string and hash when redirecting /guide to /docs', () => {
    window.history.replaceState(null, '', '/guide?from=nav#self-host');
    const replaceSpy = vi.spyOn(window.history, 'replaceState');

    render(<RouterPathProbe />);
    expect(screen.getByTestId('router-path')).toHaveTextContent('/docs');
    expect(window.location.pathname).toBe('/docs');
    expect(window.location.search).toBe('?from=nav');
    expect(window.location.hash).toBe('#self-host');
    expect(replaceSpy).toHaveBeenCalledWith(null, '', '/docs?from=nav#self-host');
  });
});

describe('AutoTypingStage', () => {
  it('immediately renders completed pdfLaTeX, XeLaTeX, and SyncTeX states under prefers-reduced-motion with zero timers', async () => {
    stubReducedMotion(true);
    const timeoutSpy = vi.spyOn(window, 'setTimeout');
    const user = userEvent.setup();

    const { container } = renderWithMotion(<AutoTypingStage />);

    // No editable input or drag-hint caption
    expect(container.querySelector('textarea')).toBeNull();
    expect(container.querySelector('input')).toBeNull();
    expect(container.querySelector('[contenteditable="true"]')).toBeNull();
    expect(container.textContent).not.toMatch(/Drag the center divider/i);

    // Completed pdfLaTeX state immediately visible (no live-region spam, Pause hidden)
    const stageStatus = screen.getByTestId('stage-status');
    expect(stageStatus).toHaveTextContent('Ready in 0.6 s');
    expect(stageStatus).not.toHaveAttribute('role', 'status');
    expect(stageStatus).not.toHaveAttribute('aria-live');
    expect(
      screen.queryByRole('button', { name: /Pause preview animation|Play preview animation/i }),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Incremental Format Caching in WebAssembly')).toBeInTheDocument();
    expect(screen.getByText(/Cold 13\.0 s/i)).toBeInTheDocument();
    expect(screen.getByText(/Warm 0\.6 s/i)).toBeInTheDocument();
    expect(screen.getByText('Print-sharp text')).toBeInTheDocument();

    // Switch to XeLaTeX (record only non-zero AutoTypingStage timers; userEvent uses 0ms macrotasks)
    await user.click(screen.getByRole('tab', { name: 'XeLaTeX' }));
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Ready in 360 ms');
    expect(screen.getByText('Unicode Typography with Project Fonts')).toBeInTheDocument();
    expect(screen.getAllByText('α, β, Ω, café & Größe')).toHaveLength(2);

    // Switch to SyncTeX
    await user.click(screen.getByRole('tab', { name: 'SyncTeX' }));
    expect(screen.getByRole('tab', { name: 'SyncTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Line 14 ⇄ page 1');
    expect(screen.getByText('Bidirectional SyncTeX')).toBeInTheDocument();
    expect(screen.getByText('after .fmt caching.')).toBeInTheDocument();

    // Zero emojis and zero AutoTypingStage timers scheduled under reduced motion
    expect(EMOJI_REGEX.test(container.textContent ?? '')).toBe(false);
    const stageTimers = timeoutSpy.mock.calls.filter((call) => Number(call[1] ?? 0) > 0);
    expect(stageTimers).toHaveLength(0);
  });

  it('cycles Typing -> Compiling -> done status and pauses auto-cycle on tab click', () => {
    vi.useFakeTimers();
    renderWithMotion(<AutoTypingStage />);

    expect(screen.getByTestId('stage-status')).toHaveTextContent('Typing…');

    let sawCompiling = false;
    for (let step = 0; step < 60; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      if (screen.getByTestId('stage-status').textContent === 'Compiling…') {
        sawCompiling = true;
        break;
      }
    }
    expect(sawCompiling).toBe(true);

    for (let step = 0; step < 20; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      if (screen.getByTestId('stage-status').textContent === 'Ready in 0.6 s') {
        break;
      }
    }
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Ready in 0.6 s');

    // Manual tab click selects XeLaTeX and pauses auto-cycling to SyncTeX
    fireEvent.click(screen.getByRole('tab', { name: 'XeLaTeX' }));
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');

    for (let step = 0; step < 80; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Ready in 360 ms');
  });

  it('provides a Pause/Play toggle button that pauses and resumes the preview animation', () => {
    vi.useFakeTimers();
    renderWithMotion(<AutoTypingStage />);

    const pauseBtn = screen.getByRole('button', { name: 'Pause preview animation' });
    expect(pauseBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Typing…');

    fireEvent.click(pauseBtn);
    const playBtn = screen.getByRole('button', { name: 'Play preview animation' });
    expect(playBtn).toHaveAttribute('aria-pressed', 'true');

    for (let step = 0; step < 80; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Typing…');

    fireEvent.click(playBtn);
    expect(screen.getByRole('button', { name: 'Pause preview animation' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    for (let step = 0; step < 80; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      if (screen.getByTestId('stage-status').textContent === 'Ready in 0.6 s') {
        break;
      }
    }
    expect(screen.getByTestId('stage-status')).toHaveTextContent('Ready in 0.6 s');
  });

  it('pauses auto-cycle while hovered', () => {
    vi.useFakeTimers();
    renderWithMotion(<AutoTypingStage />);

    const stage = screen.getByRole('region', { name: /TeXys live compilation preview/i });
    fireEvent.pointerEnter(stage);

    for (let step = 0; step < 100; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }

    // Still on pdfLaTeX because hover paused auto-cycle
    expect(screen.getByRole('tab', { name: 'pdfLaTeX' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Public shell static guards', () => {
  const componentFiles = [
    'src/components/BrandWordmark.tsx',
    'src/components/SiteNavbar.tsx',
    'src/components/RouteTransition.tsx',
    'src/components/AutoTypingStage.tsx',
  ];

  const forbiddenPatterns = [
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
    /from\s+['"][^'"]*zip-io/,
    /from\s+['"][^'"]*project-db/,
    /from\s+['"][^'"]*sync-/,
    /from\s+['"][^'"]*webdav-/,
    /from\s+['"][^'"]*github-/,
    /from\s+['"][^'"]*ui\/(sidebar|combobox|command|alert-dialog|dialog|select|resizable)/,
  ];

  it('keeps all 4 components free of heavy imports, raw hex colors, emojis, and non-strict motion.* usage', () => {
    for (const relPath of componentFiles) {
      const source = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      for (const pattern of forbiddenPatterns) {
        expect(source, `${relPath} matched forbidden import ${pattern}`).not.toMatch(pattern);
      }
      expect(source, `${relPath} contains raw hex literal`).not.toMatch(RAW_HEX_REGEX);
      expect(source, `${relPath} contains emoji`).not.toMatch(EMOJI_REGEX);
      expect(source, `${relPath} must use m.* instead of motion.*`).not.toMatch(/\bmotion\./);
    }
  });

  it('keeps Tailwind arbitrary motion utilities space-free and avoids unconditional animate-out on mount', () => {
    const motionFiles = [
      'src/components/DiagnosticsDrawer.tsx',
      'src/components/ToastProvider.tsx',
      'src/components/ui/alert-dialog.tsx',
      'src/components/ui/combobox.tsx',
      'src/components/ui/dialog.tsx',
      'src/components/ui/dropdown-menu.tsx',
      'src/components/ui/popup-motion.ts',
      'src/components/ui/select.tsx',
      'src/components/ui/sheet.tsx',
      'src/components/ui/sidebar.tsx',
      'src/components/ui/tooltip.tsx',
    ];
    const brokenArbitraryMotion = /(?:duration|ease|zoom-in|zoom-out|delay)-\[[^\]]*\s[^\]]*\]/;

    for (const relPath of motionFiles) {
      const source = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(source, `${relPath} has whitespace inside arbitrary motion utility`).not.toMatch(
        brokenArbitraryMotion,
      );
      expect(source, `${relPath} uses Radix delayed-open selector on Base UI`).not.toContain(
        'data-[state=delayed-open]',
      );
      expect(source, `${relPath} uses duplicate --ease-smooth-out token`).not.toContain(
        '--ease-smooth-out',
      );
    }

    for (const relPath of [
      'src/components/DiagnosticsDrawer.tsx',
      'src/components/ToastProvider.tsx',
    ]) {
      const source = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(
        source,
        `${relPath} must not combine animate-in with unconditional animate-out`,
      ).not.toMatch(/\banimate-out\b/);
    }
  });

  it('resets scroll to top instantaneously across route changes even when html uses smooth scroll', () => {
    window.history.replaceState(null, '', '/docs');
    document.documentElement.scrollTop = 420;
    document.documentElement.style.scrollBehavior = 'smooth';

    let behaviorDuringReset = '';
    const originalDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
    Object.defineProperty(document.documentElement, 'scrollTop', {
      configurable: true,
      get: () => 0,
      set: () => {
        behaviorDuringReset = document.documentElement.style.scrollBehavior;
      },
    });

    try {
      navigate('/');
      expect(behaviorDuringReset).toBe('auto');
      expect(document.documentElement.style.scrollBehavior).toBe('smooth');
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(document.documentElement, 'scrollTop', originalDescriptor);
      } else {
        Reflect.deleteProperty(document.documentElement, 'scrollTop');
      }
      document.documentElement.style.scrollBehavior = '';
    }
  });
});
