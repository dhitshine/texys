import {
  ArrowClockwise,
  ArrowsHorizontal,
  CaretDown,
  Check,
  DownloadSimple,
  FilePdf,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
  SpinnerGap,
  WarningCircle,
} from '@phosphor-icons/react';
import { type SyncTexBox, type SyncTexDocument, syncTexInverse } from '@texys/compiler-core';
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  RenderingCancelledException,
  type RenderTask,
  TextLayer,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  type CSSProperties,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import {
  extractPageLinks,
  type PdfLinkItem,
  type PdfNamedAction,
  resolveNamedActionPage,
  resolvePdfDestination,
} from './pdf-links';

if (pdfWorkerUrl) {
  GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export interface SyncTexHighlightTarget {
  box: SyncTexBox;
  nonce: number;
}

export interface PdfPreviewPaneProps {
  pdfBytes: Uint8Array | null;
  syncTexDoc: SyncTexDocument | null;
  highlightTarget?: SyncTexHighlightTarget | null;
  isCompiling: boolean;
  isResizing?: boolean;
  onInverseJump: (file: string, line: number) => void;
  onDownloadPdf: () => void;
  onRetryCompile?: () => void;
}

interface PageDimension {
  pageNumber: number;
  widthPt: number;
  heightPt: number;
}

interface InFlightRender {
  pageNumber: number;
  renderKey: string;
  docVersion: number;
  task: RenderTask;
  isVisible: boolean;
  cancelled: boolean;
}

type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

interface LinkArrivalIndicator {
  pageNumber: number;
  yPt: number;
  nonce: number;
}

const ZOOM_PRESETS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const ZOOM_MENU_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MIN_ZOOM = ZOOM_PRESETS[0];
const MAX_ZOOM = ZOOM_PRESETS[ZOOM_PRESETS.length - 1];
const VIEWPORT_HORIZONTAL_PADDING_PX = 32;
const VIEWPORT_VERTICAL_PADDING_PX = 32;
const EAGER_SIZE_SCAN_LIMIT = 30;
const MIN_DPR = 0.5;
const MAX_DPR = 3;
const PHYSICAL_SUPERSAMPLE = 1.5;
const FRACTION_APPROX_LIMIT = 12;
const MAX_CANVAS_PIXELS = 16_777_216;
const HIGHLIGHT_DURATION_MS = 2200;
const LINK_ARRIVAL_DURATION_MS = 1200;
const LINK_ARRIVAL_TOP_OFFSET_PX = 24;
const RESIZE_RENDER_DEBOUNCE_MS = 120;
const WHEEL_RENDER_DEBOUNCE_MS = 100;
const WHEEL_PINCH_SENSITIVITY = 0.005;
const MIN_POINT_BOX_WIDTH_PX = 24;
const MIN_POINT_BOX_HEIGHT_PX = 14;
const DEFAULT_PAGE_WIDTH_PT = 612;
const DEFAULT_PAGE_HEIGHT_PT = 792;
const NAMED_ACTION_LABELS: Record<PdfNamedAction, string> = {
  NextPage: 'Next page',
  PrevPage: 'Previous page',
  FirstPage: 'First page',
  LastPage: 'Last page',
};

interface ZoomAnchor {
  prevScale: number;
  targetScale: number;
  cursorOffsetX: number;
  cursorOffsetY: number;
  contentX: number;
  contentY: number;
}

function clampScale(scale: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, scale));
}

function getSafeDpr(): number {
  if (typeof window === 'undefined') return 1;
  const raw = window.devicePixelRatio || 1;
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  return Math.max(MIN_DPR, Math.min(raw, MAX_DPR));
}

function approximateFraction(x: number): [number, number] {
  if (!Number.isFinite(x) || x <= 0) return [1, 1];
  if (Math.floor(x) === x) return [x, 1];
  const xinv = 1 / x;
  if (xinv > FRACTION_APPROX_LIMIT) return [1, FRACTION_APPROX_LIMIT];
  if (Math.floor(xinv) === xinv) return [1, xinv];

  const target = x > 1 ? xinv : x;
  let a = 0;
  let b = 1;
  let c = 1;
  let d = 1;
  while (true) {
    const p = a + c;
    const q = b + d;
    if (q > FRACTION_APPROX_LIMIT) break;
    if (target <= p / q) {
      c = p;
      d = q;
    } else {
      a = p;
      b = q;
    }
  }
  const lowerCloser = target - a / b < c / d - target;
  if (lowerCloser) {
    return target === x ? [Math.max(1, a), b] : [b, Math.max(1, a)];
  }
  return target === x ? [c, d] : [d, c];
}

function floorToDivide(value: number, divisor: number): number {
  if (divisor <= 1) return value;
  const aligned = value - (value % divisor);
  return aligned >= divisor ? aligned : value;
}

interface PageCanvasLayout {
  cssWidth: number;
  cssHeight: number;
  backingWidth: number;
  backingHeight: number;
  scaleRoundPx: number;
}

function computePageCanvasLayout(
  rawWidth: number,
  rawHeight: number,
  dpr: number,
): PageCanvasLayout {
  const roundedCssWidth = Math.max(1, Math.round(rawWidth));
  const roundedCssHeight = Math.max(1, Math.round(rawHeight));
  // Target 1.5x physical pixels when dpr < 1.5 (matching Overleaf's ~1.38x-1.5x golden zone):
  // high enough that fractional (left, top) compositor positions and Firefox's 60-AppUnit zoom
  // ratios (e.g. 90% = 60/67 = 0.8955) never blur a 1x canvas, yet below 2x so font hinting and
  // stem darkening keep thin Computer Modern hairlines (e, a, t) solid instead of pixelated.
  // On >= 1.5x HiDPI/Retina displays, match native physical pixels 1:1.
  const desired = dpr < 1.5 ? dpr * PHYSICAL_SUPERSAMPLE : dpr;
  const area = Math.max(1, roundedCssWidth * roundedCssHeight);
  const maxSafe = Math.sqrt(MAX_CANVAS_PIXELS / area);
  const outputScale = Math.max(MIN_DPR, Math.min(desired, maxSafe));

  const [num, den] = approximateFraction(outputScale);
  // Only snap CSS dimensions to the fraction denominator when the fraction matches outputScale
  // accurately. Firefox 60-AppUnit zoom ratios (e.g. 60/67 = 0.8955) are not small fractions;
  // forcing them to a coarse fraction causes multi-pixel stretch blur.
  const isExactFraction = Math.abs(num / den - outputScale) < 1e-4;
  const cssWidth = isExactFraction
    ? Math.max(1, floorToDivide(roundedCssWidth, den))
    : roundedCssWidth;
  const cssHeight = isExactFraction
    ? Math.max(1, floorToDivide(roundedCssHeight, den))
    : roundedCssHeight;

  let backingWidth: number;
  let backingHeight: number;
  if (isExactFraction && cssWidth % den === 0 && cssHeight % den === 0) {
    const exactW = Math.max(1, Math.round((cssWidth / den) * num));
    const exactH = Math.max(1, Math.round((cssHeight / den) * num));
    if (exactW * exactH <= MAX_CANVAS_PIXELS) {
      backingWidth = exactW;
      backingHeight = exactH;
    } else {
      backingWidth = Math.max(1, Math.round(cssWidth * outputScale));
      backingHeight = Math.max(1, Math.round(cssHeight * outputScale));
    }
  } else {
    backingWidth = Math.max(1, Math.round(cssWidth * outputScale));
    backingHeight = Math.max(1, Math.round(cssHeight * outputScale));
  }

  return {
    cssWidth,
    cssHeight,
    backingWidth,
    backingHeight,
    scaleRoundPx: isExactFraction ? den : 1,
  };
}

function isRenderCancelled(error: unknown): boolean {
  if (error instanceof RenderingCancelledException) return true;
  if (error instanceof Error) {
    return error.name === 'RenderingCancelledException' || error.name === 'AbortException';
  }
  return false;
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getPdfPageBackgroundColor(): string | undefined {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') {
    return undefined;
  }
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue('--color-pdf-page')
    .trim();
  return value || undefined;
}

function stepZoom(currentScale: number, direction: 'in' | 'out'): number {
  const rounded = Math.round(currentScale * 100) / 100;
  if (direction === 'in') {
    const next = ZOOM_PRESETS.find((preset) => preset > rounded + 0.005);
    return next ?? MAX_ZOOM;
  }
  for (let i = ZOOM_PRESETS.length - 1; i >= 0; i -= 1) {
    const preset = ZOOM_PRESETS[i];
    if (preset < rounded - 0.005) {
      return preset;
    }
  }
  return MIN_ZOOM;
}

export function PdfPreviewPane({
  pdfBytes,
  syncTexDoc,
  highlightTarget = null,
  isCompiling,
  isResizing = false,
  onInverseJump,
  onDownloadPdf,
  onRetryCompile,
}: PdfPreviewPaneProps) {
  const [pages, setPages] = useState<PageDimension[]>([]);
  const [docVersion, setDocVersion] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [customScale, setCustomScale] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);
  const [dpr, setDpr] = useState<number>(() => getSafeDpr());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<SyncTexHighlightTarget | null>(null);
  const [pageLinksByPage, setPageLinksByPage] = useState<Map<number, PdfLinkItem[]>>(
    () => new Map(),
  );
  const [linkArrival, setLinkArrival] = useState<LinkArrivalIndicator | null>(null);

  const mountedRef = useRef(true);
  const sectionRef = useRef<HTMLElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isPointerInsideRef = useRef(false);
  const pendingZoomAnchorRef = useRef<ZoomAnchor | null>(null);
  const pageElementRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const textLayerContainerRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const textLayersRef = useRef<Map<number, { key: string; layer: TextLayer }>>(new Map());

  const activeDocRef = useRef<PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const pageCacheRef = useRef<Map<number, PDFPageProxy>>(new Map());
  const loadSeqRef = useRef(0);
  const docVersionRef = useRef(0);

  const inFlightRenderRef = useRef<InFlightRender | null>(null);
  const renderedKeysRef = useRef<Map<number, string>>(new Map());
  const failedKeysRef = useRef<Map<number, string>>(new Map());
  const activeKeyRef = useRef('');

  const visiblePagesRef = useRef<Set<number>>(new Set());
  const intersectionRatiosRef = useRef<Map<number, number>>(new Map());
  const priorityPageRef = useRef<number | null>(null);
  const hasIoRef = useRef(false);

  const lastScrolledNonceRef = useRef<number | null>(null);
  const activatedHighlightNonceRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fetchedAnnotationPagesRef = useRef<Set<number>>(new Set());
  const linkArrivalNonceRef = useRef(0);
  const linkArrivalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resizeRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const widestPageWidthPt = useMemo(() => {
    if (pages.length === 0) return DEFAULT_PAGE_WIDTH_PT;
    let maxWidth = 0;
    for (const page of pages) {
      if (page.widthPt > maxWidth) maxWidth = page.widthPt;
    }
    return maxWidth > 0 ? maxWidth : DEFAULT_PAGE_WIDTH_PT;
  }, [pages]);

  const activePage = useMemo(() => {
    return (
      pages.find((page) => page.pageNumber === currentPage) ??
      pages[0] ?? {
        pageNumber: 1,
        widthPt: DEFAULT_PAGE_WIDTH_PT,
        heightPt: DEFAULT_PAGE_HEIGHT_PT,
      }
    );
  }, [currentPage, pages]);

  const effectiveScale = useMemo(() => {
    if (zoomMode === 'custom') {
      return clampScale(customScale);
    }
    const availableWidth = containerWidth - VIEWPORT_HORIZONTAL_PADDING_PX;
    if (zoomMode === 'fit-page') {
      const availableHeight = containerHeight - VIEWPORT_VERTICAL_PADDING_PX;
      if (availableWidth <= 0 || availableHeight <= 0) {
        return 1;
      }
      const rawFit = clampScale(
        Math.min(availableWidth / activePage.widthPt, availableHeight / activePage.heightPt),
      );
      return Math.round(rawFit * 100) / 100;
    }
    if (availableWidth <= 0) {
      return 1;
    }
    const rawFit = clampScale(availableWidth / widestPageWidthPt);
    return Math.round(rawFit * 100) / 100;
  }, [
    activePage.heightPt,
    activePage.widthPt,
    containerHeight,
    containerWidth,
    customScale,
    widestPageWidthPt,
    zoomMode,
  ]);

  const currentRenderKey = `${docVersion}:${Math.round(effectiveScale * 1000)}:${Math.round(dpr * 1000)}`;
  activeKeyRef.current = currentRenderKey;

  const dprRef = useRef(dpr);
  dprRef.current = dpr;

  const effectiveScaleRef = useRef(effectiveScale);
  effectiveScaleRef.current = effectiveScale;

  const pagesCountRef = useRef(pages.length);
  pagesCountRef.current = pages.length;

  const isResizingRef = useRef(isResizing);
  isResizingRef.current = isResizing;

  const resizeSettledKeyRef = useRef<string | null>(null);
  const isWheelZoomingRef = useRef(false);
  const wheelZoomSettledKeyRef = useRef<string | null>(null);
  const wheelRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canPumpRender = useCallback(() => {
    const resizeBlocked =
      isResizingRef.current && resizeSettledKeyRef.current !== activeKeyRef.current;
    const wheelBlocked =
      isWheelZoomingRef.current && wheelZoomSettledKeyRef.current !== activeKeyRef.current;
    return !resizeBlocked && !wheelBlocked;
  }, []);

  const cancelInFlightRender = useCallback(() => {
    const entry = inFlightRenderRef.current;
    if (!entry) return;
    entry.cancelled = true;
    inFlightRenderRef.current = null;
    try {
      entry.task.cancel();
    } catch {
      // Ignore cancellation errors from superseded render tasks.
    }
  }, []);

  const cancelTextLayers = useCallback(() => {
    for (const { layer } of textLayersRef.current.values()) {
      layer.cancel();
    }
    textLayersRef.current.clear();
  }, []);

  const getPriorityQueue = useCallback((): { pageNumber: number; isVisible: boolean }[] => {
    const total = pagesCountRef.current;
    if (total <= 0) return [];

    const ordered: { pageNumber: number; isVisible: boolean }[] = [];
    const seen = new Set<number>();

    const push = (pageNumber: number, isVisible: boolean) => {
      if (pageNumber < 1 || pageNumber > total || seen.has(pageNumber)) return;
      seen.add(pageNumber);
      ordered.push({ pageNumber, isVisible });
    };

    if (!hasIoRef.current) {
      for (let i = 1; i <= total; i += 1) {
        push(i, true);
      }
      return ordered;
    }

    const visibleSorted = Array.from(visiblePagesRef.current)
      .filter((pageNum) => pageNum >= 1 && pageNum <= total)
      .sort((a, b) => a - b);

    for (const pageNum of visibleSorted) {
      push(pageNum, true);
    }

    if (priorityPageRef.current !== null) {
      push(priorityPageRef.current, true);
    }

    const bufferCandidates: number[] = [];
    for (const pageNum of visibleSorted) {
      bufferCandidates.push(pageNum - 1, pageNum + 1);
    }
    bufferCandidates.sort((a, b) => a - b);
    for (const candidate of bufferCandidates) {
      push(candidate, false);
    }

    return ordered;
  }, []);

  const pumpRenderQueue = useCallback(() => {
    if (!mountedRef.current) return;
    const doc = activeDocRef.current;
    if (!doc) return;

    const key = activeKeyRef.current;
    const docVer = docVersionRef.current;
    const scale = effectiveScaleRef.current;
    const queue = getPriorityQueue();

    const active = inFlightRenderRef.current;
    if (active) {
      const nextDirty = queue.find(
        (item) =>
          renderedKeysRef.current.get(item.pageNumber) !== key &&
          failedKeysRef.current.get(item.pageNumber) !== key &&
          canvasRefs.current.has(item.pageNumber),
      );

      const staleKey = active.renderKey !== key || active.docVersion !== docVer;
      const preemptedByVisible = !active.isVisible && Boolean(nextDirty?.isVisible);
      if (!staleKey && !preemptedByVisible) {
        return;
      }
      cancelInFlightRender();
    }

    const next = queue.find(
      (item) =>
        renderedKeysRef.current.get(item.pageNumber) !== key &&
        failedKeysRef.current.get(item.pageNumber) !== key &&
        canvasRefs.current.has(item.pageNumber),
    );
    if (!next) return;

    const entry: InFlightRender = {
      pageNumber: next.pageNumber,
      renderKey: key,
      docVersion: docVer,
      task: { promise: Promise.resolve(), cancel: () => {} } as RenderTask,
      isVisible: next.isVisible,
      cancelled: false,
    };
    inFlightRenderRef.current = entry;

    void (async () => {
      try {
        let pageProxy = pageCacheRef.current.get(next.pageNumber);
        if (!pageProxy) {
          pageProxy = await doc.getPage(next.pageNumber);
          if (entry.cancelled || docVersionRef.current !== docVer) {
            return;
          }
          pageCacheRef.current.set(next.pageNumber, pageProxy);
        }

        const baseViewport = pageProxy.getViewport({ scale: 1 });
        if (
          typeof pageProxy.getAnnotations === 'function' &&
          !fetchedAnnotationPagesRef.current.has(next.pageNumber)
        ) {
          fetchedAnnotationPagesRef.current.add(next.pageNumber);
          void pageProxy
            .getAnnotations({ intent: 'display' })
            .then((rawAnnotations) => {
              if (
                !mountedRef.current ||
                docVersionRef.current !== docVer ||
                !Array.isArray(rawAnnotations)
              ) {
                return;
              }
              const extracted = extractPageLinks(rawAnnotations, baseViewport, next.pageNumber);
              if (extracted.length === 0) return;
              setPageLinksByPage((prev) => {
                const nextMap = new Map(prev);
                nextMap.set(next.pageNumber, extracted);
                return nextMap;
              });
            })
            .catch(() => {
              // Ignore annotation extraction failures so page rendering stays unaffected.
            });
        }
        setPages((prev) => {
          const idx = next.pageNumber - 1;
          const existing = prev[idx];
          if (
            !existing ||
            (Math.abs(existing.widthPt - baseViewport.width) <= 0.5 &&
              Math.abs(existing.heightPt - baseViewport.height) <= 0.5)
          ) {
            return prev;
          }
          const copy = prev.slice();
          copy[idx] = {
            pageNumber: next.pageNumber,
            widthPt: baseViewport.width,
            heightPt: baseViewport.height,
          };
          return copy;
        });

        const textContentPromise = pageProxy.getTextContent().catch(() => null);
        const renderViewport = pageProxy.getViewport({ scale });
        const { backingWidth, backingHeight } = computePageCanvasLayout(
          renderViewport.width,
          renderViewport.height,
          dprRef.current,
        );

        const offscreenCanvas = document.createElement('canvas');
        offscreenCanvas.width = backingWidth;
        offscreenCanvas.height = backingHeight;

        // Keep scale strictly uniform (sx === sy) and omit identity transforms so Firefox/Skia
        // retain full pixel-grid font hinting (non-uniform A4 rounding matrices disable hinting).
        const uniformScale = backingWidth / renderViewport.width;
        const transform =
          Math.abs(uniformScale - 1) < 1e-3 ? undefined : [uniformScale, 0, 0, uniformScale, 0, 0];
        const background = getPdfPageBackgroundColor();
        const renderTask = pageProxy.render({
          canvas: offscreenCanvas,
          viewport: renderViewport,
          transform,
          background,
        });
        entry.task = renderTask;

        await renderTask.promise;

        if (
          entry.cancelled ||
          !mountedRef.current ||
          docVersionRef.current !== docVer ||
          activeKeyRef.current !== key
        ) {
          return;
        }

        const visibleCanvas = canvasRefs.current.get(next.pageNumber);
        if (visibleCanvas) {
          const visibleCtx = visibleCanvas.getContext('2d', { alpha: false });
          if (visibleCtx) {
            // Avoid buffer reallocation on same-size redraws; resize + 1:1 blit execute in one paint turn.
            if (visibleCanvas.width !== offscreenCanvas.width) {
              visibleCanvas.width = offscreenCanvas.width;
            }
            if (visibleCanvas.height !== offscreenCanvas.height) {
              visibleCanvas.height = offscreenCanvas.height;
            }
            visibleCtx.imageSmoothingEnabled = false;
            visibleCtx.drawImage(offscreenCanvas, 0, 0);
          }
        }

        const textContainer = textLayerContainerRefs.current.get(next.pageNumber);
        const textContent = await textContentPromise;
        if (
          textContainer &&
          !entry.cancelled &&
          mountedRef.current &&
          docVersionRef.current === docVer &&
          activeKeyRef.current === key
        ) {
          const existingLayer = textLayersRef.current.get(next.pageNumber);
          if (existingLayer) {
            existingLayer.layer.cancel();
            textLayersRef.current.delete(next.pageNumber);
          }
          textContainer.replaceChildren();
          if (textContent) {
            const textLayer = new TextLayer({
              textContentSource: textContent,
              container: textContainer,
              viewport: renderViewport,
            });
            textLayersRef.current.set(next.pageNumber, { key, layer: textLayer });
            void textLayer.render().catch(() => {});
          }
        }

        renderedKeysRef.current.set(next.pageNumber, key);
      } catch (error) {
        if (!entry.cancelled && !isRenderCancelled(error)) {
          failedKeysRef.current.set(next.pageNumber, key);
        }
      } finally {
        if (inFlightRenderRef.current === entry) {
          inFlightRenderRef.current = null;
        }
        if (
          !entry.cancelled &&
          mountedRef.current &&
          docVersionRef.current === docVer &&
          canPumpRender()
        ) {
          pumpRenderQueue();
        }
      }
    })();
  }, [canPumpRender, cancelInFlightRender, getPriorityQueue]);

  // Measure scroll viewport dimensions for Fit Width and Fit Page modes.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateSize = () => {
      setContainerWidth(container.clientWidth);
      setContainerHeight(container.clientHeight);
    };
    updateSize();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateSize);
      return () => window.removeEventListener('resize', updateSize);
    }

    const observer = new ResizeObserver(() => {
      updateSize();
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Re-render sharply if display DPR changes (moving monitors or browser zoom).
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-subscribe to matchMedia resolution query when DPR changes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncDpr = () => {
      const next = getSafeDpr();
      setDpr((prev) => (prev === next ? prev : next));
    };
    window.addEventListener('resize', syncDpr);

    let mediaQuery: MediaQueryList | null = null;
    if (typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mediaQuery.addEventListener?.('change', syncDpr);
    }

    return () => {
      window.removeEventListener('resize', syncDpr);
      mediaQuery?.removeEventListener?.('change', syncDpr);
    };
  }, [dpr]);

  // Preserve the document point under the pointer/viewport center across zoom changes.
  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const container = scrollContainerRef.current;
    if (!anchor || !container || anchor.prevScale <= 0) return;
    pendingZoomAnchorRef.current = null;
    const ratio = effectiveScale / anchor.prevScale;
    container.scrollLeft = Math.max(0, Math.round(anchor.contentX * ratio - anchor.cursorOffsetX));
    container.scrollTop = Math.max(0, Math.round(anchor.contentY * ratio - anchor.cursorOffsetY));
  }, [effectiveScale]);

  const applyAnchoredZoom = useCallback((nextScale: number, clientX?: number, clientY?: number) => {
    const clamped = Math.round(clampScale(nextScale) * 1000) / 1000;
    const container = scrollContainerRef.current;
    if (container && pagesCountRef.current > 0) {
      const rect = container.getBoundingClientRect();
      const cursorOffsetX = clientX !== undefined ? clientX - rect.left : container.clientWidth / 2;
      const cursorOffsetY = clientY !== undefined ? clientY - rect.top : container.clientHeight / 2;
      const existing = pendingZoomAnchorRef.current;
      pendingZoomAnchorRef.current = existing
        ? { ...existing, targetScale: clamped, cursorOffsetX, cursorOffsetY }
        : {
            prevScale: effectiveScaleRef.current,
            targetScale: clamped,
            cursorOffsetX,
            cursorOffsetY,
            contentX: container.scrollLeft + cursorOffsetX,
            contentY: container.scrollTop + cursorOffsetY,
          };
    }
    setZoomMode('custom');
    setCustomScale(clamped);
  }, []);

  const clearWheelZoomDeferral = useCallback(() => {
    isWheelZoomingRef.current = false;
    wheelZoomSettledKeyRef.current = null;
    if (wheelRenderTimerRef.current) {
      clearTimeout(wheelRenderTimerRef.current);
      wheelRenderTimerRef.current = null;
    }
  }, []);

  // Intercept Ctrl/Cmd + scroll wheel (and trackpad pinch) inside the PDF viewport.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (pagesCountRef.current <= 0 || event.deltaY === 0) return;

      isWheelZoomingRef.current = true;
      wheelZoomSettledKeyRef.current = null;
      if (wheelRenderTimerRef.current) {
        clearTimeout(wheelRenderTimerRef.current);
      }
      wheelRenderTimerRef.current = setTimeout(() => {
        wheelRenderTimerRef.current = null;
        isWheelZoomingRef.current = false;
        wheelZoomSettledKeyRef.current = activeKeyRef.current;
        if (mountedRef.current && canPumpRender()) {
          pumpRenderQueue();
        }
      }, WHEEL_RENDER_DEBOUNCE_MS);

      const current = pendingZoomAnchorRef.current?.targetScale ?? effectiveScaleRef.current;
      const isFinePinch = event.deltaMode === 0 && Math.abs(event.deltaY) < 40;
      const next = isFinePinch
        ? clampScale(current * Math.exp(-event.deltaY * WHEEL_PINCH_SENSITIVITY))
        : stepZoom(current, event.deltaY < 0 ? 'in' : 'out');
      applyAnchoredZoom(next, event.clientX, event.clientY);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [applyAnchoredZoom, canPumpRender, pumpRenderQueue]);

  // Intercept Ctrl/Cmd + / - / 0 when PDF preview is focused or hovered (without stealing editor focus).
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;
      const isZoomIn = event.key === '+' || event.key === '=' || event.code === 'NumpadAdd';
      const isZoomOut = event.key === '-' || event.key === '_' || event.code === 'NumpadSubtract';
      const isReset = event.key === '0' || event.code === 'Numpad0';
      if (!isZoomIn && !isZoomOut && !isReset) return;

      const section = sectionRef.current;
      const activeEl = document.activeElement;
      const pdfFocused = Boolean(section && activeEl && section.contains(activeEl));
      const editorFocused = Boolean(
        activeEl instanceof Element && activeEl.closest('[data-testid="codemirror-host"]'),
      );
      if (!pdfFocused && !(isPointerInsideRef.current && !editorFocused)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      if (pagesCountRef.current <= 0) return;

      if (isReset) {
        clearWheelZoomDeferral();
        setZoomMode('fit-width');
      } else if (isZoomIn) {
        clearWheelZoomDeferral();
        applyAnchoredZoom(stepZoom(effectiveScaleRef.current, 'in'));
      } else {
        clearWheelZoomDeferral();
        applyAnchoredZoom(stepZoom(effectiveScaleRef.current, 'out'));
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [applyAnchoredZoom, clearWheelZoomDeferral]);

  // Load new PDF documents offscreen and swap cleanly once metadata is ready.
  useEffect(() => {
    const loadSeq = loadSeqRef.current + 1;
    loadSeqRef.current = loadSeq;

    if (loadingTaskRef.current) {
      const staleTask = loadingTaskRef.current;
      loadingTaskRef.current = null;
      void staleTask.destroy().catch(() => {});
    }

    if (!pdfBytes) {
      cancelInFlightRender();
      cancelTextLayers();
      const prevDoc = activeDocRef.current;
      activeDocRef.current = null;
      pageCacheRef.current.clear();
      renderedKeysRef.current.clear();
      failedKeysRef.current.clear();
      fetchedAnnotationPagesRef.current.clear();
      visiblePagesRef.current.clear();
      intersectionRatiosRef.current.clear();
      priorityPageRef.current = null;
      if (prevDoc) {
        void prevDoc.destroy().catch(() => {});
      }
      setPageLinksByPage(new Map());
      setLinkArrival(null);
      setPages([]);
      setCurrentPage(1);
      setLoadError(null);
      return;
    }

    // Pass an explicit copy because pdfjs-dist transfers/detaches the ArrayBuffer to its worker.
    // Enable hardware-accelerated canvas rendering (matches Mozilla PDF.js viewer default).
    const loadingTask = getDocument({ data: new Uint8Array(pdfBytes), enableHWA: true });
    loadingTaskRef.current = loadingTask;

    void (async () => {
      let loadedDoc: PDFDocumentProxy | null = null;
      try {
        loadedDoc = await loadingTask.promise;
        if (!mountedRef.current || loadSeqRef.current !== loadSeq) {
          void loadedDoc.destroy().catch(() => {});
          return;
        }

        const numPages = loadedDoc.numPages;
        const nextPageCache = new Map<number, PDFPageProxy>();
        let fallbackWidthPt = DEFAULT_PAGE_WIDTH_PT;
        let fallbackHeightPt = DEFAULT_PAGE_HEIGHT_PT;

        if (numPages >= 1) {
          try {
            const firstPage = await loadedDoc.getPage(1);
            nextPageCache.set(1, firstPage);
            const firstViewport = firstPage.getViewport({ scale: 1 });
            fallbackWidthPt = firstViewport.width;
            fallbackHeightPt = firstViewport.height;
          } catch {
            // Fall back to default US Letter dimensions if page 1 metadata fails.
          }
        }

        if (!mountedRef.current || loadSeqRef.current !== loadSeq) {
          void loadedDoc.destroy().catch(() => {});
          return;
        }

        let nextPages: PageDimension[];
        if (numPages <= EAGER_SIZE_SCAN_LIMIT) {
          const doc = loadedDoc;
          nextPages = await Promise.all(
            Array.from({ length: numPages }, async (_, idx) => {
              const pageNumber = idx + 1;
              if (pageNumber === 1) {
                return { pageNumber: 1, widthPt: fallbackWidthPt, heightPt: fallbackHeightPt };
              }
              try {
                const page = await doc.getPage(pageNumber);
                nextPageCache.set(pageNumber, page);
                const viewport = page.getViewport({ scale: 1 });
                return {
                  pageNumber,
                  widthPt: viewport.width,
                  heightPt: viewport.height,
                };
              } catch {
                return { pageNumber, widthPt: fallbackWidthPt, heightPt: fallbackHeightPt };
              }
            }),
          );
        } else {
          nextPages = Array.from({ length: numPages }, (_, idx) => ({
            pageNumber: idx + 1,
            widthPt: fallbackWidthPt,
            heightPt: fallbackHeightPt,
          }));
        }

        if (!mountedRef.current || loadSeqRef.current !== loadSeq) {
          void loadedDoc.destroy().catch(() => {});
          return;
        }

        if (loadingTaskRef.current === loadingTask) {
          loadingTaskRef.current = null;
        }

        // Cancel renders belonging to the old doc and destroy it now that pixels are blitted on canvas.
        cancelInFlightRender();
        const prevDoc = activeDocRef.current;
        activeDocRef.current = loadedDoc;
        pageCacheRef.current = nextPageCache;
        renderedKeysRef.current.clear();
        failedKeysRef.current.clear();
        fetchedAnnotationPagesRef.current.clear();

        for (const pageNum of Array.from(visiblePagesRef.current)) {
          if (pageNum > numPages) {
            visiblePagesRef.current.delete(pageNum);
            intersectionRatiosRef.current.delete(pageNum);
          }
        }

        const nextDocVersion = docVersionRef.current + 1;
        docVersionRef.current = nextDocVersion;
        for (const [pageNumber, { layer }] of textLayersRef.current) {
          if (pageNumber > numPages) {
            layer.cancel();
            textLayersRef.current.delete(pageNumber);
          }
        }
        if (prevDoc) {
          void prevDoc.destroy().catch(() => {});
        }

        setPageLinksByPage(new Map());
        setLinkArrival(null);
        setLoadError(null);
        setPages(nextPages);
        setCurrentPage((prev) => (numPages === 0 ? 1 : Math.min(Math.max(1, prev), numPages)));
        setDocVersion(nextDocVersion);
      } catch (error) {
        if (loadedDoc) {
          void loadedDoc.destroy().catch(() => {});
        }
        if (loadingTaskRef.current === loadingTask) {
          loadingTaskRef.current = null;
        }
        if (!mountedRef.current || loadSeqRef.current !== loadSeq || isRenderCancelled(error)) {
          return;
        }
        setLoadError(
          activeDocRef.current
            ? 'Could not load updated PDF preview. Showing the last valid build.'
            : 'Could not load PDF preview. Check the build logs for details.',
        );
      }
    })();
  }, [cancelInFlightRender, cancelTextLayers, pdfBytes]);

  // Observe visible pages to prioritize viewport + 1 buffer page above and below.
  useEffect(() => {
    if (pages.length === 0) {
      hasIoRef.current = typeof IntersectionObserver !== 'undefined';
      return;
    }

    if (typeof IntersectionObserver === 'undefined') {
      hasIoRef.current = false;
      if (canPumpRender()) {
        pumpRenderQueue();
      }
      return;
    }

    hasIoRef.current = true;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = (entry.target as HTMLElement).dataset.pageNumber;
          const pageNumber = pageAttr ? Number.parseInt(pageAttr, 10) : Number.NaN;
          if (!Number.isFinite(pageNumber)) continue;

          if (entry.isIntersecting) {
            visiblePagesRef.current.add(pageNumber);
            intersectionRatiosRef.current.set(pageNumber, entry.intersectionRatio);
          } else {
            visiblePagesRef.current.delete(pageNumber);
            intersectionRatiosRef.current.delete(pageNumber);
          }
        }

        if (intersectionRatiosRef.current.size > 0) {
          let bestPage = 1;
          let bestRatio = -1;
          for (const [pageNumber, ratio] of intersectionRatiosRef.current.entries()) {
            if (ratio > bestRatio || (ratio === bestRatio && pageNumber < bestPage)) {
              bestPage = pageNumber;
              bestRatio = ratio;
            }
          }
          setCurrentPage(bestPage);
        }

        if (canPumpRender()) {
          pumpRenderQueue();
        }
      },
      {
        root: scrollContainerRef.current,
        rootMargin: '100px 0px',
        threshold: [0, 0.25, 0.5, 0.75, 1],
      },
    );

    for (const page of pages) {
      const el = pageElementRefs.current.get(page.pageNumber);
      if (el) observer.observe(el);
    }

    return () => {
      observer.disconnect();
    };
  }, [canPumpRender, pages, pumpRenderQueue]);

  // Trigger priority re-rendering whenever the loaded document version or zoom scale changes.
  // While actively resizing splitters or wheel-zooming, keep scaling the existing bitmap and defer re-rasterization.
  // biome-ignore lint/correctness/useExhaustiveDependencies: currentRenderKey triggers re-render on zoom or DPR changes
  useEffect(() => {
    resizeSettledKeyRef.current = null;
    if (resizeRenderTimerRef.current) {
      clearTimeout(resizeRenderTimerRef.current);
      resizeRenderTimerRef.current = null;
    }

    if (docVersion === 0 || pages.length === 0) return;

    if (isResizing) {
      resizeRenderTimerRef.current = setTimeout(() => {
        resizeRenderTimerRef.current = null;
        resizeSettledKeyRef.current = activeKeyRef.current;
        if (canPumpRender()) {
          pumpRenderQueue();
        }
      }, RESIZE_RENDER_DEBOUNCE_MS);
      return () => {
        if (resizeRenderTimerRef.current) {
          clearTimeout(resizeRenderTimerRef.current);
          resizeRenderTimerRef.current = null;
        }
      };
    }

    if (isWheelZoomingRef.current && wheelZoomSettledKeyRef.current !== activeKeyRef.current) {
      return;
    }

    pumpRenderQueue();
  }, [canPumpRender, currentRenderKey, docVersion, isResizing, pages.length, pumpRenderQueue]);

  // Forward SyncTeX highlight & scroll behavior.
  useEffect(() => {
    if (!highlightTarget) {
      setActiveHighlight(null);
      lastScrolledNonceRef.current = null;
      activatedHighlightNonceRef.current = null;
      priorityPageRef.current = null;
      return;
    }

    const { box, nonce } = highlightTarget;
    if (box.page < 1 || box.page > pages.length) {
      setActiveHighlight(null);
      return;
    }

    if (activatedHighlightNonceRef.current !== nonce) {
      activatedHighlightNonceRef.current = nonce;
      setActiveHighlight(highlightTarget);
      priorityPageRef.current = box.page;
      pumpRenderQueue();
    }

    if (lastScrolledNonceRef.current !== nonce) {
      const scrollContainer = scrollContainerRef.current;
      const pageEl = pageElementRefs.current.get(box.page);
      if (scrollContainer && pageEl) {
        lastScrolledNonceRef.current = nonce;
        const targetTop = Math.max(
          0,
          Math.round(
            pageEl.offsetTop +
              box.y * effectiveScaleRef.current -
              scrollContainer.clientHeight * 0.3,
          ),
        );
        const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
        if (typeof scrollContainer.scrollTo === 'function') {
          scrollContainer.scrollTo({ top: targetTop, behavior });
        } else {
          scrollContainer.scrollTop = targetTop;
        }
      }
    }
  }, [highlightTarget, pages.length, pumpRenderQueue]);

  // Clear active SyncTeX highlight after its display window (StrictMode-safe).
  useEffect(() => {
    if (!activeHighlight) return;
    const { box, nonce } = activeHighlight;
    const timerId = setTimeout(() => {
      if (priorityPageRef.current === box.page) {
        priorityPageRef.current = null;
      }
      if (mountedRef.current) {
        setActiveHighlight((current) => (current?.nonce === nonce ? null : current));
      }
    }, HIGHLIGHT_DURATION_MS);
    highlightTimerRef.current = timerId;

    return () => {
      clearTimeout(timerId);
      if (highlightTimerRef.current === timerId) {
        highlightTimerRef.current = null;
      }
    };
  }, [activeHighlight]);

  // Clear active PDF link arrival indicator after its display window (StrictMode-safe).
  useEffect(() => {
    if (!linkArrival) return;
    const { pageNumber, nonce } = linkArrival;
    const timerId = setTimeout(() => {
      if (priorityPageRef.current === pageNumber) {
        priorityPageRef.current = null;
      }
      if (mountedRef.current) {
        setLinkArrival((current) => (current?.nonce === nonce ? null : current));
      }
    }, LINK_ARRIVAL_DURATION_MS);
    linkArrivalTimerRef.current = timerId;

    return () => {
      clearTimeout(timerId);
      if (linkArrivalTimerRef.current === timerId) {
        linkArrivalTimerRef.current = null;
      }
    };
  }, [linkArrival]);

  // Final cleanup on unmount: cancel loading/render tasks and destroy the active document cleanly.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      loadSeqRef.current += 1;
      if (highlightTimerRef.current) {
        clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = null;
      }
      if (linkArrivalTimerRef.current) {
        clearTimeout(linkArrivalTimerRef.current);
        linkArrivalTimerRef.current = null;
      }
      if (resizeRenderTimerRef.current) {
        clearTimeout(resizeRenderTimerRef.current);
        resizeRenderTimerRef.current = null;
      }
      if (wheelRenderTimerRef.current) {
        clearTimeout(wheelRenderTimerRef.current);
        wheelRenderTimerRef.current = null;
      }
      if (loadingTaskRef.current) {
        const task = loadingTaskRef.current;
        loadingTaskRef.current = null;
        void task.destroy().catch(() => {});
      }
      cancelInFlightRender();
      cancelTextLayers();
      const doc = activeDocRef.current;
      activeDocRef.current = null;
      pageCacheRef.current.clear();
      if (doc) {
        void doc.destroy().catch(() => {});
      }
    };
  }, [cancelInFlightRender, cancelTextLayers]);

  const handleZoomIn = () => {
    clearWheelZoomDeferral();
    applyAnchoredZoom(stepZoom(effectiveScale, 'in'));
  };

  const handleZoomOut = () => {
    clearWheelZoomDeferral();
    applyAnchoredZoom(stepZoom(effectiveScale, 'out'));
  };

  const handleFitWidth = () => {
    clearWheelZoomDeferral();
    setZoomMode('fit-width');
  };

  const handleFitPage = () => {
    clearWheelZoomDeferral();
    setZoomMode('fit-page');
  };

  const scrollToPdfTarget = useCallback(
    (targetPage: number, yPt: number) => {
      priorityPageRef.current = targetPage;
      pumpRenderQueue();

      const scrollContainer = scrollContainerRef.current;
      const pageEl = pageElementRefs.current.get(targetPage);
      if (scrollContainer && pageEl) {
        const targetTop = Math.max(
          0,
          Math.round(
            pageEl.offsetTop + yPt * effectiveScaleRef.current - LINK_ARRIVAL_TOP_OFFSET_PX,
          ),
        );
        if (typeof scrollContainer.scrollTo === 'function') {
          scrollContainer.scrollTo({ top: targetTop, behavior: 'auto' });
        } else {
          scrollContainer.scrollTop = targetTop;
        }
      }

      const nonce = linkArrivalNonceRef.current + 1;
      linkArrivalNonceRef.current = nonce;
      setLinkArrival({ pageNumber: targetPage, yPt, nonce });
    },
    [pumpRenderQueue],
  );

  const handleInternalDestinationClick = async (dest: string | unknown[]) => {
    const doc = activeDocRef.current;
    const docVer = docVersionRef.current;
    if (!doc) return;
    let resolved: Awaited<ReturnType<typeof resolvePdfDestination>>;
    try {
      resolved = await resolvePdfDestination(
        {
          getDestination: (id) => doc.getDestination(id),
          getPageIndex: (ref) =>
            doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]),
        },
        dest,
        pages,
      );
    } catch {
      return;
    }
    if (!resolved || !mountedRef.current || docVersionRef.current !== docVer) {
      return;
    }
    scrollToPdfTarget(resolved.pageNumber, resolved.yPt);
  };

  const handleNamedActionClick = (action: PdfNamedAction) => {
    const targetPage = resolveNamedActionPage(action, currentPage, pages.length);
    if (targetPage === null) return;
    scrollToPdfTarget(targetPage, 0);
  };

  const handlePageDoubleClick = (page: PageDimension, event: MouseEvent<HTMLDivElement>) => {
    if (!syncTexDoc) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const xPt =
      rect.width > 0
        ? ((event.clientX - rect.left) / rect.width) * page.widthPt
        : (event.clientX - rect.left) / effectiveScale;
    const yPt =
      rect.height > 0
        ? ((event.clientY - rect.top) / rect.height) * page.heightPt
        : (event.clientY - rect.top) / effectiveScale;

    const location = syncTexInverse(syncTexDoc, page.pageNumber, xPt, yPt);
    if (location) {
      onInverseJump(location.file, location.line);
    }
  };

  const hasPages = pages.length > 0;
  const canZoomOut = hasPages && effectiveScale > MIN_ZOOM + 0.001;
  const canZoomIn = hasPages && effectiveScale < MAX_ZOOM - 0.001;

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label="PDF preview"
      onPointerEnter={() => {
        isPointerInsideRef.current = true;
      }}
      onPointerLeave={() => {
        isPointerInsideRef.current = false;
      }}
      onMouseDown={() => {
        sectionRef.current?.focus({ preventScroll: true });
      }}
      className="flex h-full min-h-0 min-w-0 flex-col bg-pdf-backdrop text-foreground outline-none"
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-2.5">
        <span
          data-testid="pdf-page-counter"
          className="shrink-0 font-mono text-xs text-muted-foreground tabular-nums"
        >
          {hasPages ? `p. ${currentPage} / ${pages.length}` : 'p. — / —'}
        </span>

        <fieldset className="flex items-center gap-1" aria-label="Zoom controls">
          <ButtonGroup className="items-center rounded-md border border-border-subtle bg-primary/60 [&>[data-slot]:not(:has(~[data-slot]))]:rounded-r-md!">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={handleZoomOut}
              disabled={!canZoomOut}
              aria-label="Zoom out"
              title="Zoom out (Ctrl/Cmd -)"
              className="h-7 w-7 rounded-l-md rounded-r-none text-foreground hover:bg-secondary"
            >
              <MagnifyingGlassMinus aria-hidden="true" />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={!hasPages}
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-slot="zoom-readout"
                    data-testid="pdf-zoom-percent"
                    aria-label={`Zoom presets (${Math.round(effectiveScale * 100)}%)`}
                    title="Choose zoom preset"
                    className="h-7 min-w-14 gap-1 rounded-none px-1.5 font-mono text-xs text-foreground tabular-nums hover:bg-secondary"
                  />
                }
              >
                <span>{Math.round(effectiveScale * 100)}%</span>
                <CaretDown
                  size={11}
                  className="shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="center" className="w-36 min-w-36 rounded-xl p-1">
                <DropdownMenuItem
                  onClick={handleFitWidth}
                  className="justify-between rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <span>Fit Width</span>
                  {zoomMode === 'fit-width' && <Check size={13} aria-hidden="true" />}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={handleFitPage}
                  className="justify-between rounded-lg px-2.5 py-1.5 text-xs"
                >
                  <span>Fit Page</span>
                  {zoomMode === 'fit-page' && <Check size={13} aria-hidden="true" />}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                {ZOOM_MENU_PRESETS.map((preset) => {
                  const isActive =
                    zoomMode === 'custom' && Math.abs(effectiveScale - preset) < 0.005;
                  return (
                    <DropdownMenuItem
                      key={preset}
                      onClick={() => {
                        clearWheelZoomDeferral();
                        applyAnchoredZoom(preset);
                      }}
                      className="justify-between rounded-lg px-2.5 py-1.5 font-mono text-xs tabular-nums"
                    >
                      <span>{Math.round(preset * 100)}%</span>
                      {isActive && <Check size={13} aria-hidden="true" />}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>

            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              onClick={handleZoomIn}
              disabled={!canZoomIn}
              aria-label="Zoom in"
              title="Zoom in (Ctrl/Cmd +)"
              className="h-7 w-7 rounded-l-none text-foreground hover:bg-secondary"
            >
              <MagnifyingGlassPlus aria-hidden="true" />
            </Button>
          </ButtonGroup>

          <Button
            type="button"
            variant="outline"
            size="xs"
            onClick={handleFitWidth}
            disabled={!hasPages}
            aria-label="Fit width"
            title="Fit width (Ctrl/Cmd 0)"
            aria-pressed={zoomMode === 'fit-width'}
            className={`ml-0.5 h-7 rounded-md px-2 text-xs font-medium ${
              zoomMode === 'fit-width' && hasPages
                ? 'border-border bg-secondary text-foreground hover:bg-secondary dark:bg-secondary dark:hover:bg-secondary'
                : 'border-transparent bg-transparent text-muted-foreground hover:bg-secondary hover:text-foreground dark:bg-transparent dark:hover:bg-secondary'
            }`}
          >
            <ArrowsHorizontal data-icon="inline-start" aria-hidden="true" />
            <span>Fit</span>
          </Button>
        </fieldset>

        <div className="flex shrink-0 items-center gap-1.5">
          {isCompiling && pdfBytes && (
            <span
              data-testid="pdf-compiling-badge"
              className="pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-primary px-2 py-0.5 text-xs font-medium text-foreground"
            >
              <SpinnerGap
                size={12}
                className="animate-spin text-accent-foreground"
                aria-hidden="true"
              />
              <span>Updating…</span>
            </span>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={onDownloadPdf}
            disabled={!pdfBytes}
            aria-label="Download PDF"
            className="h-7 w-7 rounded-md text-foreground hover:bg-secondary"
          >
            <DownloadSimple aria-hidden="true" />
          </Button>
        </div>
      </div>

      {loadError && hasPages && (
        <div
          role="alert"
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-card px-3 py-2 text-xs text-warning-foreground"
        >
          <div className="flex min-w-0 items-center gap-2">
            <WarningCircle size={15} weight="fill" className="shrink-0" aria-hidden="true" />
            <span>{loadError} Try compiling again or inspect Diagnostics for LaTeX errors.</span>
          </div>
          {onRetryCompile && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={onRetryCompile}
              className="shrink-0 rounded-md border-border-subtle bg-primary px-2 text-xs font-medium text-foreground hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
            >
              <ArrowClockwise data-icon="inline-start" aria-hidden="true" />
              <span>Retry compile</span>
            </Button>
          )}
        </div>
      )}

      <div
        ref={scrollContainerRef}
        data-testid="pdf-scroll-container"
        className="relative flex-1 overflow-auto px-4 py-4"
      >
        {!hasPages ? (
          loadError ? (
            <div
              role="alert"
              className="flex h-full flex-col items-center justify-center gap-2.5 px-6 text-center"
            >
              <WarningCircle
                size={36}
                weight="duotone"
                className="text-destructive-foreground"
                aria-hidden="true"
              />
              <p className="text-sm font-medium text-foreground">{loadError}</p>
              <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
                Try compiling again or inspect Diagnostics for LaTeX errors.
              </p>
              {onRetryCompile && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={onRetryCompile}
                  className="mt-1 bg-card dark:bg-card"
                >
                  <ArrowClockwise data-icon="inline-start" aria-hidden="true" />
                  <span>Retry compile</span>
                </Button>
              )}
            </div>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
              <FilePdf
                size={42}
                weight="duotone"
                className="text-muted-foreground"
                aria-hidden="true"
              />
              <div className="flex flex-col items-center gap-1">
                <p className="text-sm font-medium text-foreground">No PDF rendered yet</p>
                <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
                  Press Compile or edit a LaTeX source file with auto-compile enabled to preview
                  your document here.
                </p>
                <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <KbdGroup>
                    <Kbd>Ctrl</Kbd>
                    <Kbd>Enter</Kbd>
                  </KbdGroup>
                  <span>to build</span>
                </div>
              </div>
              {isCompiling && (
                <div className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-card px-2.5 py-1 text-xs text-muted-foreground">
                  <SpinnerGap
                    size={13}
                    className="animate-spin text-accent-foreground"
                    aria-hidden="true"
                  />
                  <span>Compiling first preview…</span>
                </div>
              )}
            </div>
          )
        ) : (
          <div className="mx-auto flex w-fit flex-col items-center gap-4">
            {pages.map((page) => {
              const {
                cssWidth: displayWidth,
                cssHeight: displayHeight,
                scaleRoundPx,
              } = computePageCanvasLayout(
                page.widthPt * effectiveScale,
                page.heightPt * effectiveScale,
                dpr,
              );
              const highlightBox =
                activeHighlight && activeHighlight.box.page === page.pageNumber
                  ? activeHighlight.box
                  : null;
              const pageLinks = pageLinksByPage.get(page.pageNumber);

              return (
                // biome-ignore lint/a11y/noStaticElementInteractions: double-click SyncTeX inverse search requires 2D pointer coordinates on the PDF page
                <div
                  key={page.pageNumber}
                  data-testid={`pdf-page-${page.pageNumber}`}
                  data-page-number={page.pageNumber}
                  ref={(el) => {
                    if (el) {
                      pageElementRefs.current.set(page.pageNumber, el);
                    } else {
                      pageElementRefs.current.delete(page.pageNumber);
                    }
                  }}
                  onDoubleClick={(event) => handlePageDoubleClick(page, event)}
                  title={syncTexDoc ? 'Double-click to jump to source' : undefined}
                  style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
                  className="relative shrink-0 overflow-hidden rounded-sm bg-pdf-page shadow-md ring-1 ring-border-subtle"
                >
                  <canvas
                    data-page-number={page.pageNumber}
                    ref={(el) => {
                      if (el) {
                        canvasRefs.current.set(page.pageNumber, el);
                      } else {
                        canvasRefs.current.delete(page.pageNumber);
                      }
                    }}
                    style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
                    className="block"
                    aria-label={`PDF page ${page.pageNumber}`}
                  />

                  <div
                    ref={(el) => {
                      if (el) {
                        textLayerContainerRefs.current.set(page.pageNumber, el);
                      } else {
                        textLayerContainerRefs.current.delete(page.pageNumber);
                      }
                    }}
                    className="text-layer"
                    style={
                      {
                        '--total-scale-factor': String(effectiveScale),
                        '--scale-round-x': `${scaleRoundPx}px`,
                        '--scale-round-y': `${scaleRoundPx}px`,
                      } as CSSProperties
                    }
                  />

                  {pageLinks && pageLinks.length > 0 && (
                    <div className="pdf-link-layer">
                      {pageLinks.flatMap((link) =>
                        link.rects.map((rect, rectIndex) => {
                          const rectStyle: CSSProperties = {
                            left: `${rect.leftPt * effectiveScale}px`,
                            top: `${rect.topPt * effectiveScale}px`,
                            width: `${rect.widthPt * effectiveScale}px`,
                            height: `${rect.heightPt * effectiveScale}px`,
                          };
                          const key = `${link.id}-${rectIndex}`;
                          const isContinuationRect = rectIndex > 0;
                          const isExternal = link.kind === 'external';
                          const isDestination = link.kind === 'destination';
                          const label = isExternal
                            ? (link.title ?? link.url)
                            : isDestination
                              ? (link.title ?? 'Jump to destination')
                              : (link.title ?? NAMED_ACTION_LABELS[link.action]);
                          const href = isExternal
                            ? link.url
                            : isDestination
                              ? `#pdf-dest-${encodeURIComponent(link.id)}`
                              : `#pdf-action-${link.action}`;
                          const onClick = isExternal
                            ? undefined
                            : isDestination
                              ? (event: MouseEvent<HTMLAnchorElement>) => {
                                  event.preventDefault();
                                  void handleInternalDestinationClick(link.dest);
                                }
                              : (event: MouseEvent<HTMLAnchorElement>) => {
                                  event.preventDefault();
                                  handleNamedActionClick(link.action);
                                };
                          if (isContinuationRect) {
                            return (
                              // biome-ignore lint/a11y/useAnchorContent: continuation hitbox for wrapped PDF link; primary rect carries accessible label and tab stop
                              <a
                                key={key}
                                href={href}
                                target={isExternal ? '_blank' : undefined}
                                rel={isExternal ? 'noopener noreferrer' : undefined}
                                title={label}
                                tabIndex={-1}
                                aria-hidden="true"
                                style={rectStyle}
                                className="pdf-link-box"
                                onClick={onClick}
                                onDoubleClick={(event) => event.stopPropagation()}
                              />
                            );
                          }
                          return (
                            <a
                              key={key}
                              href={href}
                              target={isExternal ? '_blank' : undefined}
                              rel={isExternal ? 'noopener noreferrer' : undefined}
                              title={label}
                              style={rectStyle}
                              className="pdf-link-box"
                              onClick={onClick}
                              onDoubleClick={(event) => event.stopPropagation()}
                            >
                              <span className="sr-only">{label}</span>
                            </a>
                          );
                        }),
                      )}
                    </div>
                  )}

                  {linkArrival && linkArrival.pageNumber === page.pageNumber && (
                    <div
                      key={linkArrival.nonce}
                      data-testid="pdf-link-arrival"
                      aria-hidden="true"
                      style={{ top: `${linkArrival.yPt * effectiveScale}px` }}
                      className="pdf-link-arrival pointer-events-none absolute inset-x-0 z-10 h-5 border border-pdf-highlight-border bg-pdf-highlight"
                    />
                  )}

                  {highlightBox && (
                    <div
                      key={activeHighlight?.nonce}
                      data-testid="synctex-highlight"
                      aria-hidden="true"
                      style={{
                        left: `${highlightBox.x * effectiveScale}px`,
                        top: `${highlightBox.y * effectiveScale}px`,
                        width: `${
                          highlightBox.width > 0
                            ? highlightBox.width * effectiveScale
                            : MIN_POINT_BOX_WIDTH_PX
                        }px`,
                        height: `${
                          highlightBox.height > 0
                            ? highlightBox.height * effectiveScale
                            : MIN_POINT_BOX_HEIGHT_PX
                        }px`,
                      }}
                      className="synctex-highlight pointer-events-none absolute rounded-sm border border-pdf-highlight-border bg-pdf-highlight"
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
