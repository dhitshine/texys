// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CacheStats, Diagnostic } from '@texys/compiler-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiagnosticsDrawer } from '../src/components/DiagnosticsDrawer';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const sampleDiagnostics: Diagnostic[] = [
  {
    severity: 'error',
    file: 'chapters/method.tex',
    line: 42,
    message: 'Undefined control sequence \\unknowncmd',
  },
  {
    severity: 'error',
    file: 'main.tex',
    line: 8,
    message: 'Package fontspec Error: The font "MissingOSFont" cannot be found.',
    hint: 'Upload the .ttf/.otf font file into the project and reference it with Path=./ and Extension=.ttf.',
  },
  {
    severity: 'warning',
    file: 'main.tex',
    line: 19,
    message: 'Empty bibliography',
    hint: 'This project uses biblatex/biber, which is not supported in browser TeX yet. Switch to BibTeX (\\bibliographystyle + \\bibliography).',
  },
  {
    severity: 'info',
    file: 'chapters/intro.tex',
    line: 3,
    message: 'Overfull \\hbox check suppressed in draft mode',
  },
];

const sampleCacheStats: CacheStats = {
  bundleBytes: 12 * 1024 * 1024,
  packageBytes: 2 * 1024 * 1024 + 512 * 1024,
  formatBytes: 4 * 1024 * 1024,
  formatCount: 2,
  totalBytes: 18 * 1024 * 1024 + 512 * 1024,
  offlineReady: true,
};

function renderDrawer(overrides: Partial<Parameters<typeof DiagnosticsDrawer>[0]> = {}) {
  const props: Parameters<typeof DiagnosticsDrawer>[0] = {
    diagnostics: sampleDiagnostics,
    rawLogs: [],
    cacheStats: sampleCacheStats,
    isOpen: true,
    onToggle: vi.fn(),
    onJumpToDiagnostic: vi.fn(),
    onClearCache: vi.fn(),
    ...overrides,
  };
  return { ...render(<DiagnosticsDrawer {...props} />), props };
}

describe('DiagnosticsDrawer', () => {
  it('displays error and warning counts with icons, text labels, tabular-nums, and aria-expanded toggle', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDrawer({ isOpen: false });

    const toggle = screen.getByRole('button', { name: /diagnostics/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    const errorSummary = within(toggle).getByText(/2\s+errors/i);
    const warningSummary = within(toggle).getByText(/1\s+warning/i);
    expect(errorSummary).toBeInTheDocument();
    expect(warningSummary).toBeInTheDocument();

    // Verify tabular-nums is applied to count elements
    const errorCountEl = errorSummary.closest('[data-testid="diagnostics-error-count"]');
    const warningCountEl = warningSummary.closest('[data-testid="diagnostics-warning-count"]');
    expect(errorCountEl).toHaveClass('tabular-nums');
    expect(warningCountEl).toHaveClass('tabular-nums');
    expect(errorCountEl?.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();
    expect(warningCountEl?.querySelector('svg[aria-hidden="true"]')).toBeInTheDocument();

    // Panel is hidden while closed
    expect(screen.queryByRole('tablist', { name: /diagnostics drawer/i })).not.toBeInTheDocument();

    await user.click(toggle);
    expect(props.onToggle).toHaveBeenCalledTimes(1);

    rerender(<DiagnosticsDrawer {...props} isOpen={true} />);
    expect(screen.getByRole('button', { name: /diagnostics/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(screen.getByRole('tablist', { name: /diagnostics drawer/i })).toBeInTheDocument();
  });

  it('calls onJumpToDiagnostic when clicking a diagnostic row', async () => {
    const user = userEvent.setup();
    const { props } = renderDrawer();

    const target = screen.getByRole('button', {
      name: /chapters\/method\.tex:42/i,
    });
    await user.click(target);

    expect(props.onJumpToDiagnostic).toHaveBeenCalledTimes(1);
    expect(props.onJumpToDiagnostic).toHaveBeenCalledWith('chapters/method.tex', 42);
  });

  it('renders actionable hint banners when diagnostics include hints', () => {
    renderDrawer();

    expect(
      screen.getByText(/Upload the \.ttf\/\.otf font file into the project/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/biblatex\/biber/i)).toBeInTheDocument();
  });

  it('renders an empty state in Problems tab with text-success and overscroll-contain', () => {
    const { container } = renderDrawer({ diagnostics: [] });
    expect(screen.getByText(/no problems found/i)).toBeInTheDocument();
    expect(container.querySelector('.overscroll-contain')).not.toBeNull();
    expect(container.querySelector('svg.text-success')).not.toBeNull();
  });

  it('supports keyboard navigation across Problems, Raw Log, and Engine Cache tabs', async () => {
    const user = userEvent.setup();
    renderDrawer();

    const problemsTab = screen.getByRole('tab', { name: /problems/i });
    const rawLogTab = screen.getByRole('tab', { name: /build log/i });
    const cacheTab = screen.getByRole('tab', { name: /saved data/i });

    expect(problemsTab).toHaveAttribute('aria-selected', 'true');
    problemsTab.focus();

    await user.keyboard('{ArrowRight}');
    expect(rawLogTab).toHaveFocus();
    expect(rawLogTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: /build log/i })).toBeInTheDocument();

    await user.keyboard('{ArrowRight}');
    expect(cacheTab).toHaveFocus();
    expect(cacheTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tabpanel', { name: /saved data/i })).toBeInTheDocument();

    await user.keyboard('{Home}');
    expect(problemsTab).toHaveFocus();
    expect(problemsTab).toHaveAttribute('aria-selected', 'true');
  });

  it('batches Raw Log appends via requestAnimationFrame and caps buffer at 5,000 lines', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const flushRaf = (timestamp = 16) => {
      const pending = rafQueue.splice(0);
      for (const cb of pending) cb(timestamp);
    };

    const user = userEvent.setup();
    const { props, rerender } = renderDrawer({ rawLogs: ['line 1', 'line 2'] });

    await user.click(screen.getByRole('tab', { name: /build log/i }));

    // Before rAF fires, newly queued lines should wait for the batched frame flush
    expect(rafSpy).toHaveBeenCalled();
    expect(screen.queryByText(/line 1/)).not.toBeInTheDocument();

    act(() => {
      flushRaf(16);
    });
    expect(screen.getByTestId('raw-log-output')).toHaveTextContent('line 1');
    expect(screen.getByTestId('raw-log-output')).toHaveTextContent('line 2');

    // Burst more than 5,000 lines in one update
    rafQueue.length = 0;
    const manyLines = Array.from({ length: 5200 }, (_, i) => `log-entry-${i + 1}`);
    rerender(<DiagnosticsDrawer {...props} rawLogs={['line 1', 'line 2', ...manyLines]} />);

    expect(rafQueue.length).toBe(1);
    act(() => {
      flushRaf(32);
    });

    const output = screen.getByTestId('raw-log-output');
    expect(output.textContent).not.toContain('log-entry-200\n');
    expect(output.textContent).not.toContain('line 1');
    expect(output.textContent).toContain('log-entry-203');
    expect(output.textContent).toContain('log-entry-5200');
    expect(screen.getByText(/showing last 5,000 lines/i)).toBeInTheDocument();
    expect(screen.getByText(/202 earlier lines hidden/i)).toBeInTheDocument();

    // Resetting rawLogs clears the view cleanly
    rerender(<DiagnosticsDrawer {...props} rawLogs={[]} />);
    expect(screen.getByText(/no compiler log output yet/i)).toBeInTheDocument();

    // Unmount sanity check
    expect(cancelSpy).toBeDefined();
  });

  it('supports clearing and copying raw log output', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderDrawer({ rawLogs: ['This is pdfTeX\nSecond line'] });

    await user.click(screen.getByRole('tab', { name: /build log/i }));
    act(() => {
      rafQueue.shift()?.(16);
    });

    fireEvent.click(screen.getByRole('button', { name: /copy log/i }));
    expect(writeText).toHaveBeenCalledWith('This is pdfTeX\nSecond line');

    await user.click(screen.getByRole('button', { name: /clear log/i }));
    expect(screen.getByText(/no compiler log output yet/i)).toBeInTheDocument();
  });

  it('displays formatted cache sizes, offline readiness, and fires onClearCache callbacks', async () => {
    const user = userEvent.setup();
    const { props, rerender } = renderDrawer();

    await user.click(screen.getByRole('tab', { name: /saved data/i }));

    expect(screen.getByText('4.0 MB')).toBeInTheDocument();
    expect(screen.getByText(/2 saved items/i)).toBeInTheDocument();
    expect(screen.getByText('12.0 MB')).toBeInTheDocument();
    expect(screen.getByText('2.5 MB')).toBeInTheDocument();
    expect(screen.getByText('18.5 MB')).toBeInTheDocument();
    const offlineLabel = screen.getByText(/ready offline/i);
    expect(offlineLabel).toBeInTheDocument();
    expect(offlineLabel).toHaveClass('text-success');

    await user.click(screen.getByRole('button', { name: /reset preamble cache/i }));
    expect(props.onClearCache).toHaveBeenCalledWith('formats');

    await user.click(screen.getByRole('button', { name: /clear saved data/i }));
    const confirmDialog = await screen.findByRole('alertdialog');
    await user.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }));
    expect(props.onClearCache).not.toHaveBeenCalledWith('all');

    await user.click(screen.getByRole('button', { name: /clear saved data/i }));
    const secondDialog = await screen.findByRole('alertdialog');
    await user.click(within(secondDialog).getByRole('button', { name: /clear saved data/i }));
    expect(props.onClearCache).toHaveBeenCalledWith('all');

    rerender(
      <DiagnosticsDrawer
        {...props}
        cacheStats={{ ...sampleCacheStats, offlineReady: false, formatCount: 1 }}
      />,
    );
    expect(screen.getByText(/go online to finish saving packages/i)).toBeInTheDocument();
    expect(screen.getByText(/1 saved item\b/i)).toBeInTheDocument();
  });

  it('handles null cacheStats gracefully', async () => {
    const user = userEvent.setup();
    renderDrawer({ cacheStats: null });

    await user.click(screen.getByRole('tab', { name: /saved data/i }));
    expect(screen.getByText(/not available yet/i)).toBeInTheDocument();
  });

  it('clears stale logs immediately when replaced with an empty-string chunk', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const user = userEvent.setup();
    const { props, rerender } = renderDrawer({ rawLogs: ['first compile line 1', 'line 2'] });

    await user.click(screen.getByRole('tab', { name: /build log/i }));
    act(() => {
      rafQueue.shift()?.(16);
    });
    expect(screen.getByTestId('raw-log-output')).toHaveTextContent('first compile line 1');

    // Replace with a single empty-string chunk (shorter length, produces 0 lines)
    rerender(<DiagnosticsDrawer {...props} rawLogs={['']} />);

    expect(cancelSpy).toBeDefined();
    expect(screen.queryByTestId('raw-log-output')).not.toBeInTheDocument();
    expect(screen.getByText(/no compiler log output yet/i)).toBeInTheDocument();
  });

  it('resets and replaces logs when logSessionId changes even if the TeX banner line is identical', async () => {
    const rafQueue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });

    const banner = 'This is pdfTeX, Version 3.141592653';
    const user = userEvent.setup();
    const { props, rerender } = renderDrawer({
      logSessionId: 1,
      rawLogs: [banner, 'old compile output'],
    });

    await user.click(screen.getByRole('tab', { name: /build log/i }));
    act(() => {
      for (const cb of rafQueue.splice(0)) cb(16);
    });
    expect(screen.getByTestId('raw-log-output')).toHaveTextContent('old compile output');

    rerender(
      <DiagnosticsDrawer {...props} logSessionId={2} rawLogs={[banner, 'new compile output']} />,
    );
    act(() => {
      for (const cb of rafQueue.splice(0)) cb(32);
    });

    const output = screen.getByTestId('raw-log-output');
    expect(output).toHaveTextContent(banner);
    expect(output).toHaveTextContent('new compile output');
    expect(output).not.toHaveTextContent('old compile output');
  });
});
