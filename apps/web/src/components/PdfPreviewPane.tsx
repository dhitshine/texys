import {
  ArrowsHorizontal,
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
import { Kbd, KbdGroup } from '@/components/ui/kbd';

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
  onInverseJump: (file: string, line: number) => void;
  onDownloadPdf: () => void;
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

type ZoomMode = 'fit-width' | 'custom';

const ZOOM_PRESETS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
const MIN_ZOOM = ZOOM_PRESETS[0];
const MAX_ZOOM = ZOOM_PRESETS[ZOOM_PRESETS.length - 1];
const VIEWPORT_HORIZONTAL_PADDING_PX = 32;
const EAGER_SIZE_SCAN_LIMIT = 30;
const MIN_OUTPUT_SCALE = 2;
const MAX_DPR = 3;
const MAX_CANVAS_PIXELS = 16_777_216;
const HIGHLIGHT_DURATION_MS = 2200;
const MIN_POINT_BOX_WIDTH_PX = 24;
const MIN_POINT_BOX_HEIGHT_PX = 14;
const DEFAULT_PAGE_WIDTH_PT = 612;
const DEFAULT_PAGE_HEIGHT_PT = 792;

interface ZoomAnchor {
  prevScale: number;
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
  return Math.max(1, Math.min(raw, MAX_DPR));
}

function computeOutputScale(cssWidth: number, cssHeight: number, dpr: number): number {
  // Supersample at >= 2x so fine TeX serifs stay sharp even on 1x monitors and Fit Width < 100%,
  // while staying within safe GPU canvas pixel limits at high zoom (e.g. 400%).
  const desired = Math.max(MIN_OUTPUT_SCALE, Math.min(dpr, MAX_DPR));
  const area = Math.max(1, cssWidth * cssHeight);
  const maxSafe = Math.sqrt(MAX_CANVAS_PIXELS / area);
  return Math.max(1, Math.min(desired, maxSafe));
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
  onInverseJump,
  onDownloadPdf,
}: PdfPreviewPaneProps) {
  const [pages, setPages] = useState<PageDimension[]>([]);
  const [docVersion, setDocVersion] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomMode, setZoomMode] = useState<ZoomMode>('fit-width');
  const [customScale, setCustomScale] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [dpr, setDpr] = useState<number>(() => getSafeDpr());
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeHighlight, setActiveHighlight] = useState<SyncTexHighlightTarget | null>(null);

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

  const widestPageWidthPt = useMemo(() => {
    if (pages.length === 0) return DEFAULT_PAGE_WIDTH_PT;
    let maxWidth = 0;
    for (const page of pages) {
      if (page.widthPt > maxWidth) maxWidth = page.widthPt;
    }
    return maxWidth > 0 ? maxWidth : DEFAULT_PAGE_WIDTH_PT;
  }, [pages]);

  const effectiveScale = useMemo(() => {
    if (zoomMode === 'custom') {
      return clampScale(customScale);
    }
    const availableWidth = containerWidth - VIEWPORT_HORIZONTAL_PADDING_PX;
    if (availableWidth <= 0) {
      return 1;
    }
    const rawFit = clampScale(availableWidth / widestPageWidthPt);
    return Math.round(rawFit * 100) / 100;
  }, [containerWidth, customScale, widestPageWidthPt, zoomMode]);

  const currentRenderKey = `${docVersion}:${Math.round(effectiveScale * 1000)}:${Math.round(dpr * 100)}`;
  activeKeyRef.current = currentRenderKey;

  const dprRef = useRef(dpr);
  dprRef.current = dpr;

  const effectiveScaleRef = useRef(effectiveScale);
  effectiveScaleRef.current = effectiveScale;

  const pagesCountRef = useRef(pages.length);
  pagesCountRef.current = pages.length;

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
        const cssWidth = Math.max(1, Math.round(renderViewport.width));
        const cssHeight = Math.max(1, Math.round(renderViewport.height));
        const outputScale = computeOutputScale(cssWidth, cssHeight, dprRef.current);
        const backingWidth = Math.max(1, Math.round(cssWidth * outputScale));
        const backingHeight = Math.max(1, Math.round(cssHeight * outputScale));

        const offscreenCanvas = document.createElement('canvas');
        offscreenCanvas.width = backingWidth;
        offscreenCanvas.height = backingHeight;

        const scaleX = backingWidth / renderViewport.width;
        const scaleY = backingHeight / renderViewport.height;
        const background = getPdfPageBackgroundColor();
        const renderTask = pageProxy.render({
          canvas: offscreenCanvas,
          viewport: renderViewport,
          transform: [scaleX, 0, 0, scaleY, 0, 0],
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
          const visibleCtx = visibleCanvas.getContext('2d');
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
        if (!entry.cancelled && mountedRef.current && docVersionRef.current === docVer) {
          pumpRenderQueue();
        }
      }
    })();
  }, [cancelInFlightRender, getPriorityQueue]);

  // Measure scroll viewport width for Fit Width mode.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateWidth = () => {
      setContainerWidth(container.clientWidth);
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth);
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver(() => {
      updateWidth();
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
      pendingZoomAnchorRef.current = {
        prevScale: effectiveScaleRef.current,
        cursorOffsetX,
        cursorOffsetY,
        contentX: container.scrollLeft + cursorOffsetX,
        contentY: container.scrollTop + cursorOffsetY,
      };
    }
    setZoomMode('custom');
    setCustomScale(clamped);
  }, []);

  // Intercept Ctrl/Cmd + scroll wheel (and trackpad pinch) inside the PDF viewport.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (pagesCountRef.current <= 0) return;

      const current = effectiveScaleRef.current;
      const isFinePinch = event.deltaMode === 0 && Math.abs(event.deltaY) < 40;
      const next = isFinePinch
        ? clampScale(current * Math.exp(-event.deltaY * 0.01))
        : stepZoom(current, event.deltaY < 0 ? 'in' : 'out');
      applyAnchoredZoom(next, event.clientX, event.clientY);
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
    };
  }, [applyAnchoredZoom]);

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
        setZoomMode('fit-width');
      } else if (isZoomIn) {
        applyAnchoredZoom(stepZoom(effectiveScaleRef.current, 'in'));
      } else {
        applyAnchoredZoom(stepZoom(effectiveScaleRef.current, 'out'));
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, [applyAnchoredZoom]);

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
      visiblePagesRef.current.clear();
      intersectionRatiosRef.current.clear();
      priorityPageRef.current = null;
      if (prevDoc) {
        void prevDoc.destroy().catch(() => {});
      }
      setPages([]);
      setCurrentPage(1);
      setLoadError(null);
      return;
    }

    // Pass an explicit copy because pdfjs-dist transfers/detaches the ArrayBuffer to its worker.
    const loadingTask = getDocument({ data: new Uint8Array(pdfBytes) });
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
      pumpRenderQueue();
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

        pumpRenderQueue();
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
  }, [pages, pumpRenderQueue]);

  // Trigger priority re-rendering whenever the loaded document version or zoom scale changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: currentRenderKey triggers re-render on zoom or DPR changes
  useEffect(() => {
    if (docVersion === 0 || pages.length === 0) return;
    pumpRenderQueue();
  }, [currentRenderKey, docVersion, pages.length, pumpRenderQueue]);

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
    applyAnchoredZoom(stepZoom(effectiveScale, 'in'));
  };

  const handleZoomOut = () => {
    applyAnchoredZoom(stepZoom(effectiveScale, 'out'));
  };

  const handleFitWidth = () => {
    setZoomMode('fit-width');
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

            <span
              data-slot="zoom-readout"
              data-testid="pdf-zoom-percent"
              className="inline-flex h-7 w-11 items-center justify-center font-mono text-xs text-foreground tabular-nums"
            >
              {Math.round(effectiveScale * 100)}%
            </span>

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
          className="flex shrink-0 items-center gap-2 border-b border-border-subtle bg-card px-3 py-2 text-xs text-warning-foreground"
        >
          <WarningCircle size={15} weight="fill" className="shrink-0" aria-hidden="true" />
          <span>{loadError}</span>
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
              const displayWidth = Math.max(1, Math.round(page.widthPt * effectiveScale));
              const displayHeight = Math.max(1, Math.round(page.heightPt * effectiveScale));
              const highlightBox =
                activeHighlight && activeHighlight.box.page === page.pageNumber
                  ? activeHighlight.box
                  : null;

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
                        '--scale-round-x': '1px',
                        '--scale-round-y': '1px',
                      } as CSSProperties
                    }
                  />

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
                      className="synctex-highlight pointer-events-none absolute rounded-sm border border-synctex-highlight-border bg-synctex-highlight"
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
