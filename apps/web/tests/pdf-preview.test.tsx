// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { parseSyncTex, type SyncTexDocument } from '@texys/compiler-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface MockRenderCall {
  pageNumber: number;
  scale: number;
  canvas: HTMLCanvasElement;
  cancelled: boolean;
  deferred: Deferred<void>;
}

interface MockPdfDoc {
  numPages: number;
  getPage: ReturnType<typeof vi.fn>;
  getDestination: ReturnType<typeof vi.fn>;
  getPageIndex: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
  renderCalls: MockRenderCall[];
}

interface MockLoadingTask {
  promise: Promise<MockPdfDoc>;
  destroy: ReturnType<typeof vi.fn>;
  deferred: Deferred<MockPdfDoc>;
}

const pdfjsMocks = vi.hoisted(() => {
  class MockRenderingCancelledException extends Error {
    constructor(message = 'Rendering cancelled') {
      super(message);
      this.name = 'RenderingCancelledException';
    }
  }

  class MockTextLayer {
    #container: HTMLElement;
    #source: { items?: Array<{ str?: string }> };
    #cancelled = false;

    constructor({
      textContentSource,
      container,
    }: {
      textContentSource: { items?: Array<{ str?: string }> };
      container: HTMLElement;
    }) {
      this.#source = textContentSource;
      this.#container = container;
    }

    async render() {
      await Promise.resolve();
      if (this.#cancelled) return;
      for (const item of this.#source.items ?? []) {
        if (typeof item.str !== 'string') continue;
        const span = document.createElement('span');
        span.setAttribute('role', 'presentation');
        span.textContent = item.str;
        this.#container.append(span);
      }
    }

    cancel() {
      this.#cancelled = true;
    }
  }

  return {
    getDocument: vi.fn(),
    GlobalWorkerOptions: { workerSrc: '' },
    RenderingCancelledException: MockRenderingCancelledException,
    TextLayer: MockTextLayer,
  };
});

vi.mock('pdfjs-dist', () => ({
  getDocument: pdfjsMocks.getDocument,
  GlobalWorkerOptions: pdfjsMocks.GlobalWorkerOptions,
  RenderingCancelledException: pdfjsMocks.RenderingCancelledException,
  TextLayer: pdfjsMocks.TextLayer,
}));

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({
  default: '/mock-pdf.worker.min.mjs',
}));

import { PdfPreviewPane } from '../src/components/PdfPreviewPane';
import {
  extractPageLinks,
  resolveNamedActionPage,
  resolvePdfDestination,
  sanitizeExternalPdfUrl,
} from '../src/components/pdf-links';

function createMockDoc(
  numPages: number,
  options: {
    widthPt?: number;
    heightPt?: number;
    deferRender?: boolean;
    onRenderStart?: (pageNumber: number, scale: number) => void;
    annotationsByPage?: Record<number, unknown[]>;
    destinations?: Record<string, unknown[] | null>;
    pageIndexByRef?: Map<unknown, number>;
  } = {},
): MockPdfDoc {
  const widthPt = options.widthPt ?? 600;
  const heightPt = options.heightPt ?? 800;
  const renderCalls: MockRenderCall[] = [];

  const doc: MockPdfDoc = {
    numPages,
    renderCalls,
    destroy: vi.fn(() => Promise.resolve()),
    getDestination: vi.fn(async (id: string) => options.destinations?.[id] ?? null),
    getPageIndex: vi.fn(async (ref: unknown) => {
      const idx = options.pageIndexByRef?.get(ref);
      if (idx === undefined) throw new Error('Unknown page ref');
      return idx;
    }),
    getPage: vi.fn(async (pageNumber: number) => ({
      pageNumber,
      getAnnotations: vi.fn(async () => options.annotationsByPage?.[pageNumber] ?? []),
      getTextContent: vi.fn(async () => ({
        items: [
          {
            str: `Hello TeXys page ${pageNumber}`,
            dir: 'ltr',
            width: 100,
            height: 12,
            transform: [12, 0, 0, 12, 72, 72],
            fontName: 'g_d0_f1',
            hasEOL: false,
          },
        ],
        styles: {
          g_d0_f1: {
            fontFamily: 'sans-serif',
            ascent: 0.8,
            descent: -0.2,
            vertical: false,
            fontSubstitution: null,
          },
        },
      })),
      getViewport: ({ scale }: { scale: number }) => ({
        width: widthPt * scale,
        height: heightPt * scale,
        scale,
        convertToViewportRectangle: (rect: number[]) => [
          rect[0]! * scale,
          (heightPt - rect[3]!) * scale,
          rect[2]! * scale,
          (heightPt - rect[1]!) * scale,
        ],
      }),
      render: ({
        canvas,
        viewport,
      }: {
        canvas: HTMLCanvasElement;
        viewport: { scale: number };
      }) => {
        options.onRenderStart?.(pageNumber, viewport.scale);
        const deferred = createDeferred<void>();
        const record: MockRenderCall = {
          pageNumber,
          scale: viewport.scale,
          canvas,
          cancelled: false,
          deferred,
        };
        renderCalls.push(record);

        if (!options.deferRender) {
          queueMicrotask(() => {
            if (!record.cancelled) {
              deferred.resolve();
            }
          });
        }

        return {
          promise: deferred.promise,
          cancel: vi.fn(() => {
            record.cancelled = true;
            deferred.reject(new pdfjsMocks.RenderingCancelledException());
          }),
        };
      },
    })),
  };

  return doc;
}

function queueLoadingTask(deferred?: Deferred<MockPdfDoc>): MockLoadingTask {
  const taskDeferred = deferred ?? createDeferred<MockPdfDoc>();
  const task: MockLoadingTask = {
    promise: taskDeferred.promise,
    deferred: taskDeferred,
    destroy: vi.fn(() => Promise.resolve()),
  };
  pdfjsMocks.getDocument.mockImplementationOnce(() => task);
  return task;
}

interface MockCanvasCtx {
  drawImage: ReturnType<typeof vi.fn>;
  clearRect: ReturnType<typeof vi.fn>;
  fillRect: ReturnType<typeof vi.fn>;
  fillStyle: string;
}

const canvasContexts = new WeakMap<HTMLCanvasElement, MockCanvasCtx>();

function installCanvasMocks() {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (
    this: HTMLCanvasElement,
    contextId: string,
  ) {
    if (contextId !== '2d') return null;
    let ctx = canvasContexts.get(this);
    if (!ctx) {
      ctx = {
        drawImage: vi.fn(),
        clearRect: vi.fn(),
        fillRect: vi.fn(),
        fillStyle: '',
      };
      canvasContexts.set(this, ctx);
    }
    return ctx as unknown as CanvasRenderingContext2D;
  });
}

function buildSampleSyncTex(): SyncTexDocument {
  // Unit=1, Magnification=1000 => 1 pt = 65536 sp.
  const sp = (pt: number) => Math.round(pt * 65536);
  const raw = [
    'SyncTeX Version:1',
    'Input:1:main.tex',
    'Input:2:chapters/intro.tex',
    'Unit:1',
    'Magnification:1000',
    'X Offset:0',
    'Y Offset:0',
    'Content:',
    '{1',
    `h1,12:${sp(72)},${sp(120)}:${sp(200)},${sp(12)},${sp(4)}`,
    `h2,42:${sp(72)},${sp(260)}:${sp(300)},${sp(14)},${sp(4)}`,
    '}1',
    '{2',
    `h2,88:${sp(100)},${sp(200)}:${sp(240)},${sp(12)},${sp(3)}`,
    '}2',
    'Postamble:',
  ].join('\n');
  return parseSyncTex(raw);
}

const originalIntersectionObserver = globalThis.IntersectionObserver;
const originalResizeObserver = globalThis.ResizeObserver;
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  pdfjsMocks.getDocument.mockReset();
  installCanvasMocks();
  delete (globalThis as { IntersectionObserver?: typeof IntersectionObserver })
    .IntersectionObserver;
  delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalIntersectionObserver) {
    globalThis.IntersectionObserver = originalIntersectionObserver;
  } else {
    delete (globalThis as { IntersectionObserver?: typeof IntersectionObserver })
      .IntersectionObserver;
  }
  if (originalResizeObserver) {
    globalThis.ResizeObserver = originalResizeObserver;
  } else {
    delete (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  }
  window.matchMedia = originalMatchMedia;
});

describe('PdfPreviewPane', () => {
  it('configures GlobalWorkerOptions.workerSrc from Vite ?url import', () => {
    expect(pdfjsMocks.GlobalWorkerOptions.workerSrc).toBe('/mock-pdf.worker.min.mjs');
  });

  it('shows a meaningful empty state before first compile with no error box', () => {
    const onInverseJump = vi.fn();
    const onDownloadPdf = vi.fn();

    render(
      <PdfPreviewPane
        pdfBytes={null}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={onInverseJump}
        onDownloadPdf={onDownloadPdf}
      />,
    );

    expect(screen.getByText(/no pdf rendered yet/i)).toBeInTheDocument();
    expect(screen.getAllByText(/compile/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(document.querySelectorAll('canvas')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /download pdf/i })).toBeDisabled();
  });

  it('double-buffers recompiles so old canvases stay mounted and never flash blank', async () => {
    const v1Bytes = new Uint8Array([1, 2, 3, 4]);
    const v1Doc = createMockDoc(2);
    const v1Task = queueLoadingTask();

    const { rerender } = render(
      <PdfPreviewPane
        pdfBytes={v1Bytes}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    // Must pass a copy so PDF.js cannot detach the caller's Uint8Array buffer, and enable HWA
    const firstArg = pdfjsMocks.getDocument.mock.calls[0]?.[0] as {
      data: Uint8Array;
      enableHWA?: boolean;
    };
    expect(firstArg.data).toBeInstanceOf(Uint8Array);
    expect(firstArg.data).not.toBe(v1Bytes);
    expect(firstArg.data.buffer).not.toBe(v1Bytes.buffer);
    expect(firstArg.enableHWA).toBe(true);
    expect(Array.from(firstArg.data)).toEqual([1, 2, 3, 4]);

    await act(async () => {
      v1Task.deferred.resolve(v1Doc);
    });

    await waitFor(() => {
      const canvases = document.querySelectorAll('canvas');
      expect(canvases).toHaveLength(2);
      expect(canvasContexts.get(canvases[0]!)?.drawImage).toHaveBeenCalledTimes(1);
      expect(canvasContexts.get(canvases[1]!)?.drawImage).toHaveBeenCalledTimes(1);
    });

    const v1Canvases = Array.from(document.querySelectorAll('canvas'));
    const v1Page1Ctx = canvasContexts.get(v1Canvases[0]!)!;

    // Start recompile: subtle compiling badge appears while old pages remain visible
    rerender(
      <PdfPreviewPane
        pdfBytes={v1Bytes}
        syncTexDoc={null}
        isCompiling={true}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    expect(screen.getByTestId('pdf-compiling-badge')).toBeInTheDocument();
    expect(Array.from(document.querySelectorAll('canvas'))).toEqual(v1Canvases);

    // New pdfBytes arrives; keep loading AND offscreen render deferred
    const v2Bytes = new Uint8Array([5, 6, 7, 8]);
    const v2Doc = createMockDoc(2, { deferRender: true });
    const v2Task = queueLoadingTask();

    rerender(
      <PdfPreviewPane
        pdfBytes={v2Bytes}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    // While v2 loads, v1 canvases remain mounted and untouched
    expect(Array.from(document.querySelectorAll('canvas'))).toEqual(v1Canvases);
    expect(v1Page1Ctx.clearRect).not.toHaveBeenCalled();

    await act(async () => {
      v2Task.deferred.resolve(v2Doc);
    });

    await waitFor(() => {
      expect(v2Doc.renderCalls.length).toBeGreaterThanOrEqual(1);
    });

    // v2 rendered onto an offscreen canvas, NOT directly onto the visible canvas
    expect(v2Doc.renderCalls[0]!.canvas).not.toBe(v1Canvases[0]);
    // Visible canvas still holds v1 pixels until v2 offscreen render completes
    expect(v1Page1Ctx.drawImage).toHaveBeenCalledTimes(1);
    expect(v1Page1Ctx.clearRect).not.toHaveBeenCalled();
    expect(v1Doc.destroy).toHaveBeenCalledTimes(1);

    // Finish v2 offscreen render for page 1 -> atomic blit onto visible canvas
    await act(async () => {
      v2Doc.renderCalls[0]!.deferred.resolve();
    });

    await waitFor(() => {
      expect(v1Page1Ctx.drawImage).toHaveBeenCalledTimes(2);
    });
    expect(v1Page1Ctx.drawImage).toHaveBeenLastCalledWith(v2Doc.renderCalls[0]!.canvas, 0, 0);
    expect(v1Page1Ctx.clearRect).not.toHaveBeenCalled();
    expect(document.querySelectorAll('canvas')[0]).toBe(v1Canvases[0]);

    // Finish page 2
    await waitFor(() => {
      expect(v2Doc.renderCalls.length).toBe(2);
    });
    await act(async () => {
      v2Doc.renderCalls[1]!.deferred.resolve();
    });
  });

  it('renders a selectable text layer over each page canvas', async () => {
    const doc = createMockDoc(1);
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const page = await screen.findByTestId('pdf-page-1');
    await waitFor(() => {
      expect(page.querySelector('.text-layer')).toHaveTextContent('Hello TeXys page 1');
    });
    expect(page).not.toHaveClass('select-none');
    expect(page.querySelector('.text-layer span')).toHaveAttribute('role', 'presentation');
  });

  it('preserves zoom state and scroll position across recompiles and uses tabular-nums', async () => {
    const user = userEvent.setup();
    const v1Doc = createMockDoc(3);
    const v1Task = queueLoadingTask();
    const onDownloadPdf = vi.fn();

    const { rerender } = render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={onDownloadPdf}
      />,
    );

    await act(async () => {
      v1Task.deferred.resolve(v1Doc);
    });

    const pageCounter = await screen.findByTestId('pdf-page-counter');
    const zoomReadout = screen.getByTestId('pdf-zoom-percent');
    expect(pageCounter).toHaveTextContent('p. 1 / 3');
    expect(pageCounter).toHaveClass('tabular-nums');
    expect(zoomReadout).toHaveClass('tabular-nums');
    expect(zoomReadout).toHaveTextContent('100%');

    const scrollContainer = screen.getByTestId('pdf-scroll-container');
    scrollContainer.scrollTop = 420;

    await user.click(screen.getByRole('button', { name: /zoom in/i }));
    expect(zoomReadout).toHaveTextContent('110%');

    await user.click(screen.getByRole('button', { name: /zoom in/i }));
    expect(zoomReadout).toHaveTextContent('125%');

    // Anchored zoom scales scrollTop proportionally (420 * 1.25 = 525) so the same document point stays in view
    const scrollTopBeforeRecompile = scrollContainer.scrollTop;
    expect(scrollTopBeforeRecompile).toBe(525);

    // Recompile preserves zoom and scrollTop
    const v2Doc = createMockDoc(3);
    const v2Task = queueLoadingTask();
    rerender(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([9, 8])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={onDownloadPdf}
      />,
    );

    await act(async () => {
      v2Task.deferred.resolve(v2Doc);
    });

    await waitFor(() => {
      expect(v2Doc.renderCalls.length).toBeGreaterThanOrEqual(1);
    });
    expect(v2Doc.renderCalls[0]!.scale).toBeCloseTo(1.25, 2);
    expect(screen.getByTestId('pdf-zoom-percent')).toHaveTextContent('125%');
    expect(scrollContainer.scrollTop).toBe(scrollTopBeforeRecompile);

    await user.click(screen.getByRole('button', { name: /download pdf/i }));
    expect(onDownloadPdf).toHaveBeenCalledTimes(1);
  });

  it('prioritizes visible pages plus one buffer page above and below via IntersectionObserver', async () => {
    let ioCallback: IntersectionObserverCallback | null = null;
    const observedElements: Element[] = [];

    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        ioCallback = callback;
      }
      observe(el: Element) {
        observedElements.push(el);
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }

    globalThis.IntersectionObserver =
      MockIntersectionObserver as unknown as typeof IntersectionObserver;

    const renderOrder: number[] = [];
    const doc = createMockDoc(5, {
      onRenderStart: (pageNumber) => {
        renderOrder.push(pageNumber);
      },
    });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    await waitFor(() => {
      expect(observedElements).toHaveLength(5);
    });

    // Simulate only page 2 intersecting the viewport
    const page2El = screen.getByTestId('pdf-page-2');
    await act(async () => {
      ioCallback!(
        [
          {
            target: page2El,
            isIntersecting: true,
            intersectionRatio: 0.9,
          } as unknown as IntersectionObserverEntry,
        ],
        {} as IntersectionObserver,
      );
    });

    await waitFor(() => {
      expect(renderOrder).toHaveLength(3);
    });

    // Visible page (2) renders first, buffer pages (1, 3) next, distant pages (4, 5) skipped
    expect(renderOrder[0]).toBe(2);
    expect(new Set(renderOrder)).toEqual(new Set([1, 2, 3]));
    expect(screen.getByTestId('pdf-page-counter')).toHaveTextContent('p. 2 / 5');
  });

  it('converts double-click coordinates to PDF points and invokes onInverseJump', async () => {
    const syncTexDoc = buildSampleSyncTex();
    const doc = createMockDoc(2, { widthPt: 600, heightPt: 800 });
    const task = queueLoadingTask();
    const onInverseJump = vi.fn();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={syncTexDoc}
        isCompiling={false}
        onInverseJump={onInverseJump}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const page1 = await screen.findByTestId('pdf-page-1');
    vi.spyOn(page1, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 50,
      width: 600,
      height: 800,
      right: 700,
      bottom: 850,
      x: 100,
      y: 50,
      toJSON: () => ({}),
    });

    // Target node h2,42 at (72, 246..264) pt => clientX=200 (xPt=100), clientY=305 (yPt=255)
    fireEvent.doubleClick(page1, { clientX: 200, clientY: 305 });
    expect(onInverseJump).toHaveBeenCalledTimes(1);
    expect(onInverseJump).toHaveBeenCalledWith('chapters/intro.tex', 42);
  });

  it('scrolls to highlightTarget respecting prefers-reduced-motion and renders highlight box', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const doc = createMockDoc(2, { widthPt: 600, heightPt: 800 });
    const task = queueLoadingTask();

    const { rerender } = render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={buildSampleSyncTex()}
        highlightTarget={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const scrollContainer = await screen.findByTestId('pdf-scroll-container');
    const scrollToMock = vi.fn();
    scrollContainer.scrollTo = scrollToMock;

    const page2 = await screen.findByTestId('pdf-page-2');
    Object.defineProperty(page2, 'offsetTop', { value: 900, configurable: true });
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 600, configurable: true });

    // Normal motion => smooth scroll
    rerender(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={buildSampleSyncTex()}
        highlightTarget={{
          box: { page: 2, x: 100, y: 188, width: 240, height: 15 },
          nonce: 1,
        }}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    const highlight = await screen.findByTestId('synctex-highlight');
    expect(page2).toContainElement(highlight);
    expect(highlight).toHaveStyle({
      left: '100px',
      top: '188px',
      width: '240px',
      height: '15px',
    });
    expect(scrollToMock).toHaveBeenCalledWith({
      top: 908,
      behavior: 'smooth',
    });

    // Fades out cleanly after timer and does not resurrect on zoom
    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.queryByTestId('synctex-highlight')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /zoom in/i }));
    expect(screen.queryByTestId('synctex-highlight')).not.toBeInTheDocument();

    // Reset back to 100% before reduced-motion scroll assertion
    fireEvent.click(screen.getByRole('button', { name: /zoom out/i }));

    // Reduced motion => auto scroll behavior
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    rerender(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={buildSampleSyncTex()}
        highlightTarget={{
          box: { page: 2, x: 100, y: 188, width: 240, height: 15 },
          nonce: 2,
        }}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(scrollToMock).toHaveBeenLastCalledWith({
        top: 908,
        behavior: 'auto',
      });
    });
  });

  it('cancels superseded renders and destroys active document on unmount without unhandled rejections', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const v1Doc = createMockDoc(1, { deferRender: true });
      const v1Task = queueLoadingTask();

      const { unmount } = render(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2])}
          syncTexDoc={null}
          isCompiling={false}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      await act(async () => {
        v1Task.deferred.resolve(v1Doc);
      });

      await waitFor(() => {
        expect(v1Doc.renderCalls).toHaveLength(1);
      });

      unmount();
      await Promise.resolve();
      await Promise.resolve();

      expect(v1Doc.renderCalls[0]!.cancelled).toBe(true);
      expect(v1Doc.destroy).toHaveBeenCalledTimes(1);
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('keeps previous rendered pages mounted and shows non-destructive alert when an update fails to load', async () => {
    const v1Doc = createMockDoc(1);
    const v1Task = queueLoadingTask();

    const { rerender } = render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      v1Task.deferred.resolve(v1Doc);
    });

    await waitFor(() => {
      expect(document.querySelectorAll('canvas')).toHaveLength(1);
    });

    const badTask = queueLoadingTask();
    const onRetryCompile = vi.fn();
    rerender(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([0, 0, 0])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
        onRetryCompile={onRetryCompile}
      />,
    );

    await act(async () => {
      badTask.deferred.reject(new Error('Invalid PDF structure'));
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/could not update the pdf/i);
    expect(alert).toHaveTextContent(/open Diagnostics to check for errors/i);
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Retry compile' }));
    expect(onRetryCompile).toHaveBeenCalledTimes(1);
  });

  it('shows Retry compile button and recovery copy when initial PDF load fails', async () => {
    const onRetryCompile = vi.fn();
    const badTask = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([0, 0, 0])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
        onRetryCompile={onRetryCompile}
      />,
    );

    await act(async () => {
      badTask.deferred.reject(new Error('Corrupt PDF'));
    });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/open Diagnostics to check for errors/i);
    fireEvent.click(screen.getByRole('button', { name: 'Retry compile' }));
    expect(onRetryCompile).toHaveBeenCalledTimes(1);
  });

  it('uses clientWidth consistently inside ResizeObserver so Fit Width does not double-subtract px-4 padding', async () => {
    let roCallback: ResizeObserverCallback | null = null;

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        roCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.getAttribute('data-testid') === 'pdf-scroll-container' ? 632 : 0;
      },
    });

    try {
      const doc = createMockDoc(1, { widthPt: 600, heightPt: 800 });
      const task = queueLoadingTask();

      render(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      await act(async () => {
        task.deferred.resolve(doc);
      });

      const zoomReadout = await screen.findByTestId('pdf-zoom-percent');
      await waitFor(() => {
        expect(doc.renderCalls).toHaveLength(1);
      });

      // clientWidth (632) - px-4 horizontal padding (32) = 600 => 100% Fit Width
      expect(zoomReadout).toHaveTextContent('100%');
      expect(doc.renderCalls[0]!.scale).toBe(1);

      const scrollContainer = screen.getByTestId('pdf-scroll-container');
      await act(async () => {
        roCallback!(
          [
            {
              target: scrollContainer,
              contentRect: { width: 600, height: 800 } as DOMRectReadOnly,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
      });

      // Must NOT subtract 32px a second time from contentRect.width (600)
      expect(zoomReadout).toHaveTextContent('100%');
      expect(doc.renderCalls).toHaveLength(1);
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      }
    }
  });

  it('supersamples canvas backing store at 1.5x on 1x DPR without border-box shrinking and supports Ctrl+wheel and Ctrl+/-/0 zoom', async () => {
    const doc = createMockDoc(1, { widthPt: 600, heightPt: 800 });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const zoomReadout = await screen.findByTestId('pdf-zoom-percent');
    const pageEl = screen.getByTestId('pdf-page-1');
    const canvas = pageEl.querySelector('canvas') as HTMLCanvasElement;
    await waitFor(() => {
      expect(doc.renderCalls).toHaveLength(1);
    });

    // 1.5x physical supersampling on 1x DPR (avoids 1x fractional-offset blur and 2x hairline loss),
    // and ring-1 so border-box padding does not shrink the inner canvas.
    expect(doc.renderCalls[0]!.canvas.width).toBe(900);
    expect(doc.renderCalls[0]!.canvas.height).toBe(1200);
    expect(pageEl.className).toContain('ring-1');
    expect(pageEl.className.split(/\s+/)).not.toContain('border');
    expect(canvas.style.width).toBe('600px');
    expect(canvas.style.height).toBe('800px');

    // Ctrl + wheel up zooms in and prevents browser page zoom
    const scrollContainer = screen.getByTestId('pdf-scroll-container');
    const wheelIn = new WheelEvent('wheel', {
      deltaY: -120,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      scrollContainer.dispatchEvent(wheelIn);
    });
    expect(wheelIn.defaultPrevented).toBe(true);
    expect(zoomReadout).toHaveTextContent('110%');

    // Ctrl + wheel down zooms out
    const wheelOut = new WheelEvent('wheel', {
      deltaY: 120,
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      scrollContainer.dispatchEvent(wheelOut);
    });
    expect(wheelOut.defaultPrevented).toBe(true);
    expect(zoomReadout).toHaveTextContent('100%');

    // Clicking/focusing PDF pane enables Ctrl/Cmd +, -, and 0 (Fit Width)
    const section = screen.getByRole('region', { name: 'PDF preview' });
    fireEvent.mouseDown(section);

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
    expect(zoomReadout).toHaveTextContent('110%');

    const keyMinus = new KeyboardEvent('keydown', {
      key: '-',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(keyMinus);
    });
    expect(keyMinus.defaultPrevented).toBe(true);
    expect(zoomReadout).toHaveTextContent('100%');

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
    expect(screen.getByRole('button', { name: 'Fit width' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('jumps directly to internal destination links and clears arrival indicator after 1200ms', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const page2Ref = { num: 2, gen: 0 };
    const doc = createMockDoc(2, {
      widthPt: 600,
      heightPt: 800,
      annotationsByPage: {
        1: [
          {
            id: 'dest-intro',
            subtype: 'Link',
            dest: 'sec:intro',
            title: 'Introduction',
            rect: [72, 500, 200, 514],
          },
        ],
      },
      destinations: {
        'sec:intro': [page2Ref, { name: 'XYZ' }, 72, 600, null],
      },
      pageIndexByRef: new Map([[page2Ref, 1]]),
    });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const scrollContainer = await screen.findByTestId('pdf-scroll-container');
    const scrollToMock = vi.fn();
    scrollContainer.scrollTo = scrollToMock;

    const page2 = await screen.findByTestId('pdf-page-2');
    Object.defineProperty(page2, 'offsetTop', { value: 900, configurable: true });

    const link = await screen.findByRole('link', { name: 'Introduction' });
    fireEvent.click(link);

    await waitFor(() => {
      expect(scrollToMock).toHaveBeenCalledWith({
        top: 1076,
        behavior: 'auto',
      });
    });

    const arrival = await screen.findByTestId('pdf-link-arrival');
    expect(page2).toContainElement(arrival);
    expect(arrival).toHaveStyle({ top: '200px' });

    act(() => {
      vi.advanceTimersByTime(1250);
    });
    expect(screen.queryByTestId('pdf-link-arrival')).not.toBeInTheDocument();
  });

  it('uses auto scroll behavior for internal links when prefers-reduced-motion matches', async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    const page2Ref = { num: 2, gen: 0 };
    const doc = createMockDoc(2, {
      widthPt: 600,
      heightPt: 800,
      annotationsByPage: {
        1: [
          {
            id: 'dest-reduced',
            subtype: 'Link',
            dest: 'sec:intro',
            title: 'Jump Reduced',
            rect: [72, 500, 200, 514],
          },
        ],
      },
      destinations: {
        'sec:intro': [page2Ref, { name: 'XYZ' }, 72, 600, null],
      },
      pageIndexByRef: new Map([[page2Ref, 1]]),
    });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const scrollContainer = await screen.findByTestId('pdf-scroll-container');
    const scrollToMock = vi.fn();
    scrollContainer.scrollTo = scrollToMock;

    const page2 = await screen.findByTestId('pdf-page-2');
    Object.defineProperty(page2, 'offsetTop', { value: 900, configurable: true });

    const link = await screen.findByRole('link', { name: 'Jump Reduced' });
    fireEvent.click(link);

    await waitFor(() => {
      expect(scrollToMock).toHaveBeenCalledWith({
        top: 1076,
        behavior: 'auto',
      });
    });
  });

  it('jumps directly to page 2 when clicking a NextPage named action link', async () => {
    const doc = createMockDoc(2, {
      widthPt: 600,
      heightPt: 800,
      annotationsByPage: {
        1: [
          {
            id: 'action-next',
            subtype: 'Link',
            action: 'NextPage',
            title: 'Next page',
            rect: [72, 500, 150, 514],
          },
        ],
      },
    });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const scrollContainer = await screen.findByTestId('pdf-scroll-container');
    const scrollToMock = vi.fn();
    scrollContainer.scrollTo = scrollToMock;

    const page2 = await screen.findByTestId('pdf-page-2');
    Object.defineProperty(page2, 'offsetTop', { value: 900, configurable: true });

    const link = await screen.findByRole('link', { name: 'Next page' });
    fireEvent.click(link);

    await waitFor(() => {
      expect(scrollToMock).toHaveBeenCalledWith({
        top: 876,
        behavior: 'auto',
      });
    });
    expect(page2).toContainElement(await screen.findByTestId('pdf-link-arrival'));
  });

  it('announces human-readable labels for untitled named PDF action links', async () => {
    const doc = createMockDoc(2, {
      widthPt: 600,
      heightPt: 800,
      annotationsByPage: {
        1: [
          { id: 'act-first', subtype: 'Link', action: 'FirstPage', rect: [10, 500, 50, 514] },
          { id: 'act-prev', subtype: 'Link', action: 'PrevPage', rect: [60, 500, 100, 514] },
          { id: 'act-next', subtype: 'Link', action: 'NextPage', rect: [110, 500, 150, 514] },
          { id: 'act-last', subtype: 'Link', action: 'LastPage', rect: [160, 500, 200, 514] },
        ],
      },
    });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    for (const [expectedLabel, rawAction] of [
      ['First page', 'FirstPage'],
      ['Previous page', 'PrevPage'],
      ['Next page', 'NextPage'],
      ['Last page', 'LastPage'],
    ] as const) {
      const link = await screen.findByRole('link', { name: expectedLabel });
      expect(link).toHaveAttribute('title', expectedLabel);
      expect(screen.queryByRole('link', { name: rawAction })).not.toBeInTheDocument();
    }
  });

  it('renders safe external links, blocks double-click SyncTeX propagation, and ignores javascript URLs', async () => {
    const onInverseJump = vi.fn();
    const doc = createMockDoc(1, {
      widthPt: 600,
      heightPt: 800,
      annotationsByPage: {
        1: [
          {
            id: 'ext-safe',
            subtype: 'Link',
            url: 'https://texys.dev',
            title: 'TeXys Site',
            rect: [72, 500, 200, 514],
          },
          {
            id: 'ext-unsafe',
            subtype: 'Link',
            unsafeUrl: 'javascript:alert(1)',
            title: 'Evil',
            rect: [72, 460, 200, 474],
          },
        ],
      },
    });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={buildSampleSyncTex()}
        isCompiling={false}
        onInverseJump={onInverseJump}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const page1 = await screen.findByTestId('pdf-page-1');
    const link = await screen.findByRole('link', { name: 'TeXys Site' });
    expect(page1.querySelectorAll('.pdf-link-layer a')).toHaveLength(1);
    expect(link).toHaveAttribute('href', 'https://texys.dev');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');

    vi.spyOn(page1, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 600,
      height: 800,
      right: 600,
      bottom: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.doubleClick(link, { clientX: 100, clientY: 255 });
    expect(onInverseJump).not.toHaveBeenCalled();
  });

  it('keeps wrapped multi-line link continuation rects clickable while excluding them from tab order and screen readers', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    try {
      const page2Ref = { num: 20, gen: 0 };
      const doc = createMockDoc(2, {
        widthPt: 600,
        heightPt: 800,
        destinations: {
          'sec:wrapped': [page2Ref, { name: 'XYZ' }, 0, 600, null],
        },
        pageIndexByRef: new Map([[page2Ref, 1]]),
        annotationsByPage: {
          1: [
            {
              id: 'wrapped-dest',
              subtype: 'Link',
              dest: 'sec:wrapped',
              title: 'Wrapped Section',
              quadPoints: [
                72, 700, 200, 700, 72, 686, 200, 686, 50, 680, 150, 680, 50, 666, 150, 666,
              ],
            },
            {
              id: 'broken-dest',
              subtype: 'Link',
              dest: 'sec:throws',
              title: 'Broken Section',
              rect: [72, 600, 180, 614],
            },
          ],
        },
      });
      doc.getDestination.mockImplementation(async (id: string) => {
        if (id === 'sec:throws') throw new Error('corrupt destination');
        if (id === 'sec:wrapped') return [page2Ref, { name: 'XYZ' }, 0, 600, null];
        return null;
      });
      const task = queueLoadingTask();

      render(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      await act(async () => {
        task.deferred.resolve(doc);
      });

      const page1 = await screen.findByTestId('pdf-page-1');
      const wrappedBoxes = Array.from(
        page1.querySelectorAll('.pdf-link-layer a[href="#pdf-dest-wrapped-dest"]'),
      ) as HTMLAnchorElement[];
      expect(wrappedBoxes).toHaveLength(2);

      // First rect is the single keyboard stop and screen-reader target
      expect(wrappedBoxes[0]).not.toHaveAttribute('tabindex');
      expect(wrappedBoxes[0]).not.toHaveAttribute('aria-hidden');
      expect(wrappedBoxes[0]?.querySelector('.sr-only')).toHaveTextContent('Wrapped Section');

      // Continuation rect stays clickable but omits tab stop, ARIA exposure, and duplicate label
      expect(wrappedBoxes[1]).toHaveAttribute('tabindex', '-1');
      expect(wrappedBoxes[1]).toHaveAttribute('aria-hidden', 'true');
      expect(wrappedBoxes[1]?.querySelector('.sr-only')).toBeNull();
      expect(screen.getAllByRole('link', { name: 'Wrapped Section' })).toHaveLength(1);

      const scrollContainer = screen.getByTestId('pdf-scroll-container');
      const scrollToMock = vi.fn();
      scrollContainer.scrollTo = scrollToMock;
      const page2 = screen.getByTestId('pdf-page-2');
      Object.defineProperty(page2, 'offsetTop', { value: 840, configurable: true });

      fireEvent.click(wrappedBoxes[0]!);
      await waitFor(() => {
        expect(scrollToMock).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(wrappedBoxes[1]!);
      await waitFor(() => {
        expect(scrollToMock).toHaveBeenCalledTimes(2);
      });

      // Rejected destination lookup fails silently with no unhandled rejection
      const brokenLink = screen.getByRole('link', { name: 'Broken Section' });
      fireEvent.click(brokenLink);
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('opens the zoom preset menu and supports Fit Width, Fit Page, and explicit percentage presets', async () => {
    const user = userEvent.setup();
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    const originalClientHeight = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientHeight',
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.getAttribute('data-testid') === 'pdf-scroll-container' ? 632 : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get() {
        return this.getAttribute('data-testid') === 'pdf-scroll-container' ? 632 : 0;
      },
    });

    try {
      const doc = createMockDoc(1, { widthPt: 600, heightPt: 800 });
      const task = queueLoadingTask();

      render(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      await act(async () => {
        task.deferred.resolve(doc);
      });

      const zoomTrigger = await screen.findByTestId('pdf-zoom-percent');
      await waitFor(() => {
        expect(zoomTrigger).toHaveTextContent('100%');
      });

      await user.click(zoomTrigger);
      for (const label of ['Fit width', 'Fit page', '50%', '75%', '100%', '125%', '150%', '200%']) {
        expect(await screen.findByRole('menuitem', { name: label })).toBeInTheDocument();
      }

      await user.click(screen.getByRole('menuitem', { name: 'Fit page' }));
      expect(zoomTrigger).toHaveTextContent('75%');

      await user.click(zoomTrigger);
      await user.click(await screen.findByRole('menuitem', { name: '150%' }));
      expect(zoomTrigger).toHaveTextContent('150%');
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      }
      if (originalClientHeight) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
      } else {
        delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
      }
    }
  });

  it('scales page wrappers immediately while deferring pageProxy.render during isResizing', async () => {
    vi.useFakeTimers();
    let roCallback: ResizeObserverCallback | null = null;
    let mockClientWidth = 632;

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        roCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.getAttribute('data-testid') === 'pdf-scroll-container' ? mockClientWidth : 0;
      },
    });

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
    };

    try {
      const doc = createMockDoc(1, { widthPt: 600, heightPt: 800 });
      const task = queueLoadingTask();

      const { rerender } = render(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          isResizing={false}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      await act(async () => {
        task.deferred.resolve(doc);
        await flushMicrotasks();
      });

      const scrollContainer = screen.getByTestId('pdf-scroll-container');
      const page1 = screen.getByTestId('pdf-page-1');
      expect(doc.renderCalls).toHaveLength(1);
      expect(page1.style.width).toBe('600px');

      // Start resizing and narrow container width to 482 => availableWidth = 450 => 75%
      rerender(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          isResizing={true}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      mockClientWidth = 482;
      await act(async () => {
        roCallback!(
          [
            {
              target: scrollContainer,
              contentRect: { width: 450, height: 800 } as DOMRectReadOnly,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
        await flushMicrotasks();
      });

      expect(page1.style.width).toBe('450px');
      expect(doc.renderCalls).toHaveLength(1);

      await act(async () => {
        vi.advanceTimersByTime(80);
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(1);

      // Fires after 120ms idle while still resizing
      await act(async () => {
        vi.advanceTimersByTime(50);
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(2);
      expect(doc.renderCalls[1]!.scale).toBeCloseTo(0.75, 2);

      // Resize again and release isResizing before 120ms => flushes immediately
      mockClientWidth = 332;
      await act(async () => {
        roCallback!(
          [
            {
              target: scrollContainer,
              contentRect: { width: 300, height: 800 } as DOMRectReadOnly,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
        await flushMicrotasks();
      });
      expect(page1.style.width).toBe('300px');
      expect(doc.renderCalls).toHaveLength(2);

      await act(async () => {
        rerender(
          <PdfPreviewPane
            pdfBytes={new Uint8Array([1, 2, 3])}
            syncTexDoc={null}
            isCompiling={false}
            isResizing={false}
            onInverseJump={vi.fn()}
            onDownloadPdf={vi.fn()}
          />,
        );
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(3);
      expect(doc.renderCalls[2]!.scale).toBeCloseTo(0.5, 2);
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      }
    }
  });

  it('keeps pageProxy.render deferred across IntersectionObserver and in-flight completion during isResizing', async () => {
    vi.useFakeTimers();
    let ioCallback: IntersectionObserverCallback | null = null;
    let roCallback: ResizeObserverCallback | null = null;
    let mockClientWidth = 632;

    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        ioCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        roCallback = callback;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.IntersectionObserver =
      MockIntersectionObserver as unknown as typeof IntersectionObserver;
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.getAttribute('data-testid') === 'pdf-scroll-container' ? mockClientWidth : 0;
      },
    });

    const flushMicrotasks = async () => {
      for (let i = 0; i < 10; i += 1) {
        await Promise.resolve();
      }
    };

    try {
      const doc = createMockDoc(2, { widthPt: 600, heightPt: 800, deferRender: true });
      const task = queueLoadingTask();

      const { rerender } = render(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          isResizing={false}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      await act(async () => {
        task.deferred.resolve(doc);
        await flushMicrotasks();
      });

      const scrollContainer = screen.getByTestId('pdf-scroll-container');
      const page1 = screen.getByTestId('pdf-page-1');
      const page2 = screen.getByTestId('pdf-page-2');

      // Initial render for page 1 stays in-flight before resize begins.
      await act(async () => {
        ioCallback!(
          [
            {
              target: page1,
              isIntersecting: true,
              intersectionRatio: 0.9,
            } as unknown as IntersectionObserverEntry,
          ],
          {} as IntersectionObserver,
        );
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(1);
      expect(doc.renderCalls[0]!.scale).toBe(1);

      // Begin resizing and change width to 482 => availableWidth = 450 => 0.75.
      rerender(
        <PdfPreviewPane
          pdfBytes={new Uint8Array([1, 2, 3])}
          syncTexDoc={null}
          isCompiling={false}
          isResizing={true}
          onInverseJump={vi.fn()}
          onDownloadPdf={vi.fn()}
        />,
      );

      mockClientWidth = 482;
      await act(async () => {
        roCallback!(
          [
            {
              target: scrollContainer,
              contentRect: { width: 450, height: 800 } as DOMRectReadOnly,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
        await flushMicrotasks();
      });
      expect(page1.style.width).toBe('450px');

      // IntersectionObserver firing during resize must NOT trigger render before 120ms.
      await act(async () => {
        ioCallback!(
          [
            {
              target: page2,
              isIntersecting: true,
              intersectionRatio: 0.5,
            } as unknown as IntersectionObserverEntry,
          ],
          {} as IntersectionObserver,
        );
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(1);

      // Pre-resize in-flight render completing during resize must NOT chain a new render before 120ms.
      await act(async () => {
        doc.renderCalls[0]!.deferred.resolve();
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(1);

      await act(async () => {
        vi.advanceTimersByTime(80);
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(1);

      // After 120ms idle, debounced render runs at 0.75 and chains to the remaining visible page.
      await act(async () => {
        vi.advanceTimersByTime(50);
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(2);
      expect(doc.renderCalls[1]!.scale).toBeCloseTo(0.75, 2);

      await act(async () => {
        doc.renderCalls[1]!.deferred.resolve();
        await flushMicrotasks();
      });
      expect(doc.renderCalls).toHaveLength(3);
      expect(doc.renderCalls[2]!.pageNumber).toBe(2);
      expect(doc.renderCalls[2]!.scale).toBeCloseTo(0.75, 2);
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      }
    }
  });

  it('defers 2x re-render for 100ms during rapid wheel zoom bursts while keeping preset steps immediate', async () => {
    vi.useFakeTimers();
    const doc = createMockDoc(1, { widthPt: 600, heightPt: 800 });
    const task = queueLoadingTask();

    const flushMicrotasks = async () => {
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    };

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
      await flushMicrotasks();
    });

    const zoomReadout = screen.getByTestId('pdf-zoom-percent');
    const scrollContainer = screen.getByTestId('pdf-scroll-container');
    expect(doc.renderCalls).toHaveLength(1);

    // Two quick wheel notches step immediately (100% -> 110% -> 125%) without mid-burst re-render
    await act(async () => {
      scrollContainer.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }),
      );
      scrollContainer.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true }),
      );
      await flushMicrotasks();
    });

    expect(zoomReadout).toHaveTextContent('125%');
    expect(doc.renderCalls).toHaveLength(1);

    // After 100ms idle, re-renders once at the settled 125% scale
    await act(async () => {
      vi.advanceTimersByTime(100);
      await flushMicrotasks();
    });
    expect(doc.renderCalls).toHaveLength(2);
    expect(doc.renderCalls[1]!.scale).toBeCloseTo(1.25, 2);

    // Fine trackpad pinch uses calmer 0.005 sensitivity (-10px -> +5%)
    await act(async () => {
      scrollContainer.dispatchEvent(
        new WheelEvent('wheel', { deltaY: -10, ctrlKey: true, bubbles: true, cancelable: true }),
      );
      await flushMicrotasks();
    });
    expect(zoomReadout).toHaveTextContent('131%');
    expect(doc.renderCalls).toHaveLength(2);

    // Ctrl+0 clears wheel deferral and renders immediately
    const section = screen.getByRole('region', { name: 'PDF preview' });
    fireEvent.mouseDown(section);
    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: '0', ctrlKey: true, bubbles: true, cancelable: true }),
      );
      await flushMicrotasks();
    });
    expect(doc.renderCalls).toHaveLength(3);
  });

  it('keeps 1.5x physical backing pixels when zoomed out to 50% on 1x DPR', async () => {
    const user = userEvent.setup();
    const doc = createMockDoc(1, { widthPt: 600, heightPt: 800 });
    const task = queueLoadingTask();

    render(
      <PdfPreviewPane
        pdfBytes={new Uint8Array([1, 2, 3])}
        syncTexDoc={null}
        isCompiling={false}
        onInverseJump={vi.fn()}
        onDownloadPdf={vi.fn()}
      />,
    );

    await act(async () => {
      task.deferred.resolve(doc);
    });

    const zoomTrigger = await screen.findByTestId('pdf-zoom-percent');
    await user.click(zoomTrigger);
    await user.click(await screen.findByRole('menuitem', { name: '50%' }));

    await waitFor(() => {
      const fiftyCall = doc.renderCalls.find((call) => Math.abs(call.scale - 0.5) < 0.01);
      expect(fiftyCall).toBeDefined();
      expect(fiftyCall!.canvas.width).toBe(450);
      expect(fiftyCall!.canvas.height).toBe(600);
    });
  });

  it('targets 1.5x physical supersampling on fractional DPR (< 1.5, incl. Firefox 60/67) and 1:1 on >= 1.5x HiDPI', async () => {
    const originalDpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    const scenarios = [
      // 90% Chrome zoom: 0.9 * 1.5 = 1.35 -> 1.5x physical
      {
        dpr: 0.9,
        widthPt: 595,
        heightPt: 842,
        expectedCssW: 595,
        expectedBufW: 803,
        physRatio: 1.5,
      },
      // 90% Firefox zoom (60/67 AppUnit ratio): (60/67) * 1.5 = 1.3433 -> 1.5x physical (matches Overleaf golden zone)
      {
        dpr: 60 / 67,
        widthPt: 595,
        heightPt: 842,
        expectedCssW: 595,
        expectedBufW: 799,
        physRatio: 1.5,
      },
      // 125% Windows scaling: 1.25 * 1.5 = 1.875 -> 1.5x physical
      {
        dpr: 1.25,
        widthPt: 595,
        heightPt: 842,
        expectedCssW: 595,
        expectedBufW: 1116,
        physRatio: 1.5,
      },
      // 150% HiDPI: 1.5 native (3/2 exact) -> 1.0x native physical
      { dpr: 1.5, widthPt: 595, heightPt: 842, expectedCssW: 594, expectedBufW: 891, physRatio: 1 },
      // 200% Retina display: 2.0 native -> 1.0x native physical
      { dpr: 2, widthPt: 595, heightPt: 842, expectedCssW: 595, expectedBufW: 1190, physRatio: 1 },
    ];

    try {
      for (const scenario of scenarios) {
        Object.defineProperty(window, 'devicePixelRatio', {
          configurable: true,
          value: scenario.dpr,
        });
        const doc = createMockDoc(1, { widthPt: scenario.widthPt, heightPt: scenario.heightPt });
        const task = queueLoadingTask();

        const { unmount } = render(
          <PdfPreviewPane
            pdfBytes={new Uint8Array([1, 2, 3])}
            syncTexDoc={null}
            isCompiling={false}
            onInverseJump={vi.fn()}
            onDownloadPdf={vi.fn()}
          />,
        );

        await act(async () => {
          task.deferred.resolve(doc);
        });

        await waitFor(() => {
          expect(doc.renderCalls).toHaveLength(1);
        });
        const pageEl = screen.getByTestId('pdf-page-1');
        const canvas = pageEl.querySelector('canvas') as HTMLCanvasElement;
        expect(canvas.style.width).toBe(`${scenario.expectedCssW}px`);
        expect(doc.renderCalls[0]!.canvas.width).toBe(scenario.expectedBufW);
        expect(
          Math.abs(
            doc.renderCalls[0]!.canvas.width -
              scenario.expectedCssW * scenario.dpr * scenario.physRatio,
          ),
        ).toBeLessThanOrEqual(0.5);
        unmount();
      }
    } finally {
      if (originalDpr) {
        Object.defineProperty(window, 'devicePixelRatio', originalDpr);
      } else {
        delete (window as { devicePixelRatio?: number }).devicePixelRatio;
      }
    }
  });
});

describe('pdf-links helpers', () => {
  it('sanitizes external URLs and rejects unsafe schemes and non-strings', () => {
    expect(sanitizeExternalPdfUrl('https://texys.dev')).toBe('https://texys.dev');
    expect(sanitizeExternalPdfUrl('http://example.com')).toBe('http://example.com');
    expect(sanitizeExternalPdfUrl('mailto:hi@texys.dev')).toBe('mailto:hi@texys.dev');

    expect(sanitizeExternalPdfUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeExternalPdfUrl('data:text/html,hi')).toBeNull();
    expect(sanitizeExternalPdfUrl('file:///etc/passwd')).toBeNull();
    expect(sanitizeExternalPdfUrl('')).toBeNull();
    expect(sanitizeExternalPdfUrl(null)).toBeNull();
    expect(sanitizeExternalPdfUrl(123)).toBeNull();
  });

  it('extracts link annotations with multi-line quadPoints, rect fallbacks, and safe schemes', () => {
    const baseViewport = {
      width: 600,
      height: 800,
      convertToViewportRectangle: (rect: number[]) => [
        rect[0]!,
        800 - rect[3]!,
        rect[2]!,
        800 - rect[1]!,
      ],
    };

    const links = extractPageLinks(
      [
        { subtype: 'Text', rect: [10, 10, 20, 20] },
        {
          id: 'multi-line',
          subtype: 'Link',
          url: 'https://texys.dev/docs',
          title: 'Docs',
          quadPoints: [72, 700, 200, 700, 72, 686, 200, 686, 50, 680, 150, 680, 50, 666, 150, 666],
          rect: [50, 666, 200, 700],
        },
        {
          id: 'unsafe-link',
          subtype: 'Link',
          unsafeUrl: 'javascript:alert(1)',
          rect: [10, 100, 100, 120],
        },
        {
          id: 'internal-dest',
          subtype: 'Link',
          dest: 'section.1',
          rect: [72, 500, 180, 514],
        },
        {
          id: 'named-action',
          subtype: 'Link',
          action: 'NextPage',
          rect: [200, 500, 240, 514],
        },
        {
          id: 'zero-area',
          subtype: 'Link',
          dest: 'section.2',
          rect: [100, 100, 100, 120],
        },
      ],
      baseViewport,
      1,
    );

    expect(links).toEqual([
      {
        id: 'multi-line',
        kind: 'external',
        url: 'https://texys.dev/docs',
        title: 'Docs',
        rects: [
          { leftPt: 72, topPt: 100, widthPt: 128, heightPt: 14 },
          { leftPt: 50, topPt: 120, widthPt: 100, heightPt: 14 },
        ],
      },
      {
        id: 'internal-dest',
        kind: 'destination',
        dest: 'section.1',
        rects: [{ leftPt: 72, topPt: 286, widthPt: 108, heightPt: 14 }],
      },
      {
        id: 'named-action',
        kind: 'action',
        action: 'NextPage',
        rects: [{ leftPt: 200, topPt: 286, widthPt: 40, heightPt: 14 }],
      },
    ]);

    // Fallback when convertToViewportRectangle is absent
    const fallbackLinks = extractPageLinks(
      [
        {
          id: 'fallback-rect',
          subtype: 'Link',
          url: 'mailto:hi@texys.dev',
          rect: [10, 20, 110, 40],
        },
      ],
      { width: 600, height: 800 },
      2,
    );

    expect(fallbackLinks).toEqual([
      {
        id: 'fallback-rect',
        kind: 'external',
        url: 'mailto:hi@texys.dev',
        rects: [{ leftPt: 10, topPt: 760, widthPt: 100, heightPt: 20 }],
      },
    ]);

    // Non-numeric rect entries must be rejected instead of coerced via Number(...)
    const invalidRectLinks = extractPageLinks(
      [
        { id: 'null-rect', subtype: 'Link', dest: 's1', rect: [null, 10, 100, 20] },
        { id: 'empty-str-rect', subtype: 'Link', dest: 's2', rect: ['', 10, 100, 20] },
        { id: 'bool-rect', subtype: 'Link', dest: 's3', rect: [false, 10, true, 20] },
        { id: 'str-num-rect', subtype: 'Link', dest: 's4', rect: ['10', '20', '100', '40'] },
      ],
      baseViewport,
      3,
    );
    expect(invalidRectLinks).toEqual([]);
  });

  it('resolves named and explicit PDF destinations and clamps yPt', async () => {
    const pages = [
      { pageNumber: 1, heightPt: 800 },
      { pageNumber: 2, heightPt: 800 },
    ];
    const page2Ref = { num: 12, gen: 0 };
    const doc = {
      getDestination: vi.fn(async (id: string) => {
        if (id === 'sec:xyz') return [page2Ref, { name: 'XYZ' }, 72, 650, null];
        if (id === 'sec:missing') return null;
        return null;
      }),
      getPageIndex: vi.fn(async (ref: unknown) => {
        if (ref === page2Ref) return 1;
        throw new Error('unknown ref');
      }),
    };

    expect(await resolvePdfDestination(doc, 'sec:xyz', pages)).toEqual({
      pageNumber: 2,
      yPt: 150,
    });

    // Integer page index directly with FitH, FitBH, FitR, and clamping
    expect(await resolvePdfDestination(doc, [0, { name: 'FitH' }, 700], pages)).toEqual({
      pageNumber: 1,
      yPt: 100,
    });
    expect(await resolvePdfDestination(doc, [0, { name: 'FitBH' }, 950], pages)).toEqual({
      pageNumber: 1,
      yPt: 0,
    });
    expect(
      await resolvePdfDestination(doc, [1, { name: 'FitR' }, 10, 20, 200, -40], pages),
    ).toEqual({
      pageNumber: 2,
      yPt: 800,
    });
    expect(await resolvePdfDestination(doc, [0, { name: 'XYZ' }, 0, null, null], pages)).toEqual({
      pageNumber: 1,
      yPt: 0,
    });

    // Missing, throwing, and out-of-range targets return null
    const throwingDoc = {
      getDestination: vi.fn(async () => {
        throw new Error('destroyed document');
      }),
    };
    expect(await resolvePdfDestination(throwingDoc, 'sec:boom', pages)).toBeNull();
    expect(await resolvePdfDestination(doc, 'sec:missing', pages)).toBeNull();
    expect(await resolvePdfDestination(doc, [5, { name: 'XYZ' }, 0, 700, null], pages)).toBeNull();
    expect(
      await resolvePdfDestination(doc, [{ num: 99, gen: 0 }, { name: 'XYZ' }, 0, 700, null], pages),
    ).toBeNull();
  });

  it('resolves named page actions clamped within [1, totalPages]', () => {
    expect(resolveNamedActionPage('NextPage', 1, 5)).toBe(2);
    expect(resolveNamedActionPage('NextPage', 5, 5)).toBe(5);
    expect(resolveNamedActionPage('PrevPage', 1, 5)).toBe(1);
    expect(resolveNamedActionPage('PrevPage', 3, 5)).toBe(2);
    expect(resolveNamedActionPage('FirstPage', 4, 5)).toBe(1);
    expect(resolveNamedActionPage('LastPage', 2, 5)).toBe(5);
    expect(resolveNamedActionPage('NextPage', 1, 0)).toBeNull();
    expect(resolveNamedActionPage('NextPage', Number.NaN, 5)).toBeNull();
    expect(resolveNamedActionPage('PrevPage', Number.POSITIVE_INFINITY, 5)).toBeNull();
    expect(resolveNamedActionPage('FirstPage', Number.NEGATIVE_INFINITY, 5)).toBeNull();
  });
});
