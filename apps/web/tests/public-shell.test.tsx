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
  it('highlights the active link, prefetches routes on hover/focus, toggles theme, and opens mobile Sheet', async () => {
    const user = userEvent.setup();
    const onToggleTheme = vi.fn();
    const onPrefetchEditor = vi.fn();
    const onPrefetchProjects = vi.fn();
    const onPrefetchGuide = vi.fn();

    const { container } = renderWithMotion(
      <SiteNavbar
        active="guide"
        theme="dark"
        onToggleTheme={onToggleTheme}
        onPrefetchEditor={onPrefetchEditor}
        onPrefetchProjects={onPrefetchProjects}
        onPrefetchGuide={onPrefetchGuide}
      />,
    );

    const guideLink = screen.getByRole('link', { name: 'Guide' });
    const projectsLink = screen.getByRole('link', { name: 'Projects' });
    const editorLink = screen.getByRole('link', { name: 'Open Editor' });

    expect(guideLink).toHaveAttribute('aria-current', 'page');
    expect(guideLink).toHaveAttribute('data-active', 'true');
    expect(projectsLink).not.toHaveAttribute('aria-current');
    expect(editorLink).toHaveAttribute('href', '/editor');

    fireEvent.pointerEnter(guideLink);
    fireEvent.focus(projectsLink);
    fireEvent.pointerEnter(editorLink);

    expect(onPrefetchGuide).toHaveBeenCalledTimes(1);
    expect(onPrefetchProjects).toHaveBeenCalledTimes(1);
    expect(onPrefetchEditor).toHaveBeenCalledTimes(1);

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

    // Mobile Sheet menu opens with accessible SheetTitle
    await user.click(screen.getByRole('button', { name: 'Open navigation menu' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'Navigation' })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Projects' })).toHaveAttribute(
      'href',
      '/projects',
    );
  });

  it('hides the GitHub link when VITE_TEXYS_REPO_URL=none', () => {
    vi.stubEnv('VITE_TEXYS_REPO_URL', 'none');
    renderWithMotion(<SiteNavbar active="overview" theme="light" onToggleTheme={vi.fn()} />);

    expect(screen.queryByRole('link', { name: 'GitHub repository' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Switch to dark theme' })).toBeInTheDocument();
  });

  it('shows the GitHub link by default pointing at the official repository', () => {
    vi.stubEnv('VITE_TEXYS_REPO_URL', '');
    renderWithMotion(<SiteNavbar active="overview" theme="dark" onToggleTheme={vi.fn()} />);

    expect(screen.getByRole('link', { name: 'GitHub repository' })).toHaveAttribute(
      'href',
      'https://github.com/dhitshine/texys',
    );
  });
});

describe('RouteTransition', () => {
  it('renders route children cleanly under LazyMotion strict', () => {
    const { rerender } = renderWithMotion(
      <RouteTransition routeKey="/">
        <p>Home route</p>
      </RouteTransition>,
    );
    expect(screen.getByText('Home route')).toBeInTheDocument();

    rerender(
      <LazyMotion features={domMax} strict>
        <MotionConfig reducedMotion="user">
          <RouteTransition routeKey="/guide">
            <p>Guide route</p>
          </RouteTransition>
        </MotionConfig>
      </LazyMotion>,
    );
    expect(screen.getByText('Guide route')).toBeInTheDocument();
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

    // Completed pdfLaTeX state immediately visible
    expect(screen.getByRole('status')).toHaveTextContent('180 ms · cached .fmt');
    expect(screen.getByText('Incremental Format Caching in WebAssembly')).toBeInTheDocument();
    expect(screen.getByText(/Cold 13\.0 s/i)).toBeInTheDocument();
    expect(screen.getByText(/Warm 0\.6 s/i)).toBeInTheDocument();

    // Switch to XeLaTeX (record only non-zero AutoTypingStage timers; userEvent uses 0ms macrotasks)
    await user.click(screen.getByRole('tab', { name: 'XeLaTeX' }));
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('360 ms · XeLaTeX');
    expect(screen.getByText('Unicode Typography with Project Fonts')).toBeInTheDocument();
    expect(screen.getAllByText('α, β, Ω — café & Größe')).toHaveLength(2);

    // Switch to SyncTeX
    await user.click(screen.getByRole('tab', { name: 'SyncTeX' }));
    expect(screen.getByRole('tab', { name: 'SyncTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Line 14 ⇄ p. 1');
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

    expect(screen.getByRole('status')).toHaveTextContent('Typing…');

    let sawCompiling = false;
    for (let step = 0; step < 60; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      if (screen.getByRole('status').textContent === 'Compiling…') {
        sawCompiling = true;
        break;
      }
    }
    expect(sawCompiling).toBe(true);

    for (let step = 0; step < 20; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
      if (screen.getByRole('status').textContent === '180 ms · cached .fmt') {
        break;
      }
    }
    expect(screen.getByRole('status')).toHaveTextContent('180 ms · cached .fmt');

    // Manual tab click selects XeLaTeX and pauses auto-cycling to SyncTeX
    fireEvent.click(screen.getByRole('tab', { name: 'XeLaTeX' }));
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');

    for (let step = 0; step < 80; step += 1) {
      act(() => {
        vi.advanceTimersByTime(100);
      });
    }
    expect(screen.getByRole('tab', { name: 'XeLaTeX' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('360 ms · XeLaTeX');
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
    /from\s+['"][^'"]*EditorPane/,
    /from\s+['"][^'"]*PdfPreviewPane/,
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
});
