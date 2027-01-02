export interface PdfLinkRect {
  leftPt: number;
  topPt: number;
  widthPt: number;
  heightPt: number;
}

export type PdfNamedAction = 'NextPage' | 'PrevPage' | 'FirstPage' | 'LastPage';

export type PdfLinkItem =
  | { id: string; kind: 'external'; url: string; title?: string; rects: PdfLinkRect[] }
  | {
      id: string;
      kind: 'destination';
      dest: string | unknown[];
      title?: string;
      rects: PdfLinkRect[];
    }
  | {
      id: string;
      kind: 'action';
      action: PdfNamedAction;
      title?: string;
      rects: PdfLinkRect[];
    };

export interface ResolvedPdfDestination {
  pageNumber: number;
  yPt: number;
}

interface BaseViewportLike {
  convertToViewportRectangle?: (rect: number[]) => number[];
  width: number;
  height: number;
}

interface PdfDocLike {
  getDestination?: (id: string) => Promise<unknown[] | null>;
  getPageIndex?: (ref: unknown) => Promise<number>;
}

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['https:', 'http:', 'mailto:']);
const NAMED_ACTIONS = new Set<PdfNamedAction>(['NextPage', 'PrevPage', 'FirstPage', 'LastPage']);

/**
 * Validates and trims an external PDF link URL, allowing only http(s) and mailto schemes.
 */
export function sanitizeExternalPdfUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\p{Cc}]/u.test(trimmed)) return null;

  try {
    const parsed = new URL(trimmed);
    return ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol) ? trimmed : null;
  } catch {
    return null;
  }
}

function isNamedAction(value: unknown): value is PdfNamedAction {
  return typeof value === 'string' && NAMED_ACTIONS.has(value as PdfNamedAction);
}

function isNumericSequence(value: unknown): value is ArrayLike<number> {
  return Array.isArray(value) || ArrayBuffer.isView(value);
}

function toViewportRect(
  pdfRect: readonly [number, number, number, number],
  baseViewport: BaseViewportLike,
): PdfLinkRect | null {
  if (!pdfRect.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    return null;
  }

  const [x1, y1, x2, y2] = pdfRect;
  const converted =
    typeof baseViewport.convertToViewportRectangle === 'function'
      ? baseViewport.convertToViewportRectangle([x1, y1, x2, y2])
      : [x1, baseViewport.height - y2, x2, baseViewport.height - y1];

  if (!Array.isArray(converted) || converted.length < 4) return null;
  const [vx1, vy1, vx2, vy2] = converted;
  if (
    typeof vx1 !== 'number' ||
    typeof vy1 !== 'number' ||
    typeof vx2 !== 'number' ||
    typeof vy2 !== 'number' ||
    !Number.isFinite(vx1) ||
    !Number.isFinite(vy1) ||
    !Number.isFinite(vx2) ||
    !Number.isFinite(vy2)
  ) {
    return null;
  }

  const leftPt = Math.min(vx1, vx2);
  const topPt = Math.min(vy1, vy2);
  const widthPt = Math.abs(vx2 - vx1);
  const heightPt = Math.abs(vy2 - vy1);

  if (widthPt <= 0 || heightPt <= 0) return null;

  return { leftPt, topPt, widthPt, heightPt };
}

function extractLinkRects(
  annot: Record<string, unknown>,
  baseViewport: BaseViewportLike,
): PdfLinkRect[] {
  const rects: PdfLinkRect[] = [];
  const { quadPoints, rect } = annot;

  if (isNumericSequence(quadPoints) && quadPoints.length >= 8) {
    for (let i = 0; i + 7 < quadPoints.length; i += 8) {
      const xs = [quadPoints[i], quadPoints[i + 2], quadPoints[i + 4], quadPoints[i + 6]];
      const ys = [quadPoints[i + 1], quadPoints[i + 3], quadPoints[i + 5], quadPoints[i + 7]];
      if (
        xs.some((v) => typeof v !== 'number' || !Number.isFinite(v)) ||
        ys.some((v) => typeof v !== 'number' || !Number.isFinite(v))
      ) {
        continue;
      }

      const converted = toViewportRect(
        [
          Math.min(...(xs as number[])),
          Math.min(...(ys as number[])),
          Math.max(...(xs as number[])),
          Math.max(...(ys as number[])),
        ],
        baseViewport,
      );
      if (converted) rects.push(converted);
    }
    return rects;
  }

  if (isNumericSequence(rect) && rect.length >= 4) {
    const r0 = rect[0];
    const r1 = rect[1];
    const r2 = rect[2];
    const r3 = rect[3];
    if (
      typeof r0 === 'number' &&
      typeof r1 === 'number' &&
      typeof r2 === 'number' &&
      typeof r3 === 'number'
    ) {
      const converted = toViewportRect([r0, r1, r2, r3], baseViewport);
      if (converted) rects.push(converted);
    }
  }

  return rects;
}

/**
 * Extracts normalized, sanitized link overlays from raw PDF.js page annotations.
 */
export function extractPageLinks(
  annotations: unknown[],
  baseViewport: BaseViewportLike,
  pageNumber: number,
): PdfLinkItem[] {
  const items: PdfLinkItem[] = [];

  for (let index = 0; index < annotations.length; index += 1) {
    const raw = annotations[index];
    if (!raw || typeof raw !== 'object') continue;
    const annot = raw as Record<string, unknown>;
    if (annot.subtype !== 'Link') continue;

    const rects = extractLinkRects(annot, baseViewport);
    if (rects.length === 0) continue;

    const id =
      typeof annot.id === 'string' && annot.id.length > 0
        ? annot.id
        : `p${pageNumber}-link-${index}`;
    const title =
      typeof annot.title === 'string' && annot.title.trim().length > 0
        ? annot.title.trim()
        : undefined;

    const rawUrl = annot.url ?? annot.unsafeUrl;
    if (rawUrl !== undefined && rawUrl !== null) {
      const safeUrl = sanitizeExternalPdfUrl(rawUrl);
      if (!safeUrl) continue;
      items.push({
        id,
        kind: 'external',
        url: safeUrl,
        ...(title ? { title } : {}),
        rects,
      });
      continue;
    }

    if (isNamedAction(annot.action)) {
      items.push({
        id,
        kind: 'action',
        action: annot.action,
        ...(title ? { title } : {}),
        rects,
      });
      continue;
    }

    if (
      (typeof annot.dest === 'string' && annot.dest.length > 0) ||
      (Array.isArray(annot.dest) && annot.dest.length > 0)
    ) {
      items.push({
        id,
        kind: 'destination',
        dest: annot.dest,
        ...(title ? { title } : {}),
        rects,
      });
    }
  }

  return items;
}

function getDestinationTypeName(rawType: unknown): string | null {
  if (typeof rawType === 'string') {
    return rawType.replace(/^\//, '');
  }
  if (
    rawType &&
    typeof rawType === 'object' &&
    'name' in rawType &&
    typeof (rawType as { name?: unknown }).name === 'string'
  ) {
    return (rawType as { name: string }).name.replace(/^\//, '');
  }
  return null;
}

function extractRawPdfY(explicitDest: unknown[]): unknown {
  const typeName = getDestinationTypeName(explicitDest[1]);
  switch (typeName) {
    case 'XYZ':
      return explicitDest[3];
    case 'FitH':
    case 'FitBH':
      return explicitDest[2];
    case 'FitR':
      return explicitDest[5];
    default:
      return null;
  }
}

/**
 * Resolves a named or explicit PDF destination to a 1-based page number and clamped top-down Y offset.
 */
export async function resolvePdfDestination(
  doc: PdfDocLike,
  dest: string | unknown[],
  pages: readonly { pageNumber: number; heightPt: number }[],
): Promise<ResolvedPdfDestination | null> {
  let explicitDest: unknown[] | null = null;
  if (typeof dest === 'string') {
    if (typeof doc.getDestination !== 'function') return null;
    try {
      explicitDest = await doc.getDestination(dest);
    } catch {
      return null;
    }
  } else {
    explicitDest = dest;
  }

  if (!Array.isArray(explicitDest) || explicitDest.length === 0) {
    return null;
  }

  const ref = explicitDest[0];
  let pageIndex: number | null = null;
  if (typeof ref === 'number') {
    if (Number.isInteger(ref) && ref >= 0) {
      pageIndex = ref;
    }
  } else if (ref !== null && typeof ref === 'object' && typeof doc.getPageIndex === 'function') {
    try {
      const resolved = await doc.getPageIndex(ref);
      if (typeof resolved === 'number' && Number.isInteger(resolved) && resolved >= 0) {
        pageIndex = resolved;
      }
    } catch {
      return null;
    }
  }

  if (pageIndex === null) return null;

  const pageNumber = pageIndex + 1;
  const page = pages.find((entry) => entry.pageNumber === pageNumber);
  if (!page) return null;

  const rawY = extractRawPdfY(explicitDest);
  const maxHeight = Math.max(0, page.heightPt);
  const yPt =
    typeof rawY === 'number' && Number.isFinite(rawY)
      ? Math.min(maxHeight, Math.max(0, page.heightPt - rawY))
      : 0;

  return { pageNumber, yPt };
}

/**
 * Resolves a named PDF page navigation action within [1, totalPages].
 */
export function resolveNamedActionPage(
  action: PdfNamedAction,
  currentPage: number,
  totalPages: number,
): number | null {
  if (!Number.isInteger(totalPages) || totalPages <= 0 || !Number.isFinite(currentPage)) {
    return null;
  }

  const safeCurrent = Math.min(totalPages, Math.max(1, currentPage));

  switch (action) {
    case 'FirstPage':
      return 1;
    case 'LastPage':
      return totalPages;
    case 'NextPage':
      return Math.min(totalPages, safeCurrent + 1);
    case 'PrevPage':
      return Math.max(1, safeCurrent - 1);
  }
}
