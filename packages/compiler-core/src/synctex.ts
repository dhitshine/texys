export interface SyncTexBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SyncTexSourceLoc {
  file: string;
  line: number;
  column: number;
}

interface SyncTexNode {
  page: number;
  file: string;
  line: number;
  column: number;
  x: number;
  y: number;
  width: number;
  height: number;
  isContainer: boolean;
}

export interface SyncTexDocument {
  unit: number;
  magnification: number;
  xOffset: number;
  yOffset: number;
  inputs: Map<number, string>;
  nodesByPage: Map<number, SyncTexNode[]>;
  nodesByFile: Map<string, SyncTexNode[]>;
}

const INPUT_RE = /^Input:(\d+):(.+)$/;
const PAGE_OPEN_RE = /^\{(\d+)$/;
const PAGE_CLOSE_RE = /^\}(\d+)$/;
const NODE_RE =
  /^([hv[(xkg$])(\d+|=),(\d+|=)(?:,(\d+|=))?:(-?\d+|=),(-?\d+|=)(?::(-?\d+|=)(?:,(-?\d+|=),(-?\d+|=))?)?$/;

function normalizeSyncTexPath(rawPath: string): string {
  const slashes = rawPath.trim().replace(/\\/g, '/');
  const segments = slashes.split('/');
  const resolved: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..' && resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }

  return resolved.join('/');
}

function parsePositiveIntOrDefault(value: string, fallback: number): number {
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseIntOrDefault(value: string, fallback: number): number {
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Parses an uncompressed SyncTeX v1 file (`--synctex=-1`).
 *
 * Box coordinates are converted to top-down PDF points using
 * `(sp * unit * magnification) / (65536 * 1000)`, where `y` is the top edge
 * (`v - height + yOffset`) and `height` is `height + depth` so the baseline `v`
 * always lies within `[y, y + height]`.
 */
export function parseSyncTex(rawSyncTex: string): SyncTexDocument {
  let unit = 1;
  let magnification = 1000;
  let xOffset = 0;
  let yOffset = 0;
  const inputs = new Map<number, string>();
  const nodesByPage = new Map<number, SyncTexNode[]>();
  const nodesByFile = new Map<string, SyncTexNode[]>();

  if (!rawSyncTex) {
    return { unit, magnification, xOffset, yOffset, inputs, nodesByPage, nodesByFile };
  }

  const lines = rawSyncTex.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  let currentPage: number | null = null;
  let inContent = false;
  let scale = (unit * magnification) / (65536 * 1000);
  let prevTag = 0;
  let prevLine = 0;
  let prevColumn = 0;
  let prevH = 0;
  let prevV = 0;
  let prevW = 0;
  let prevHeight = 0;
  let prevDepth = 0;

  const resolveField = (token: string, prev: number): number =>
    token === '=' ? prev : Number(token);

  for (const line of lines) {
    if (!line) continue;

    if (line === 'Content:') {
      inContent = true;
      scale = (unit * magnification) / (65536 * 1000);
      continue;
    }

    if (line === 'Postamble:') {
      break;
    }

    if (!inContent) {
      const inputMatch = INPUT_RE.exec(line);
      if (inputMatch) {
        inputs.set(Number(inputMatch[1]), normalizeSyncTexPath(inputMatch[2]));
        continue;
      }
      if (line.startsWith('Unit:')) {
        unit = parsePositiveIntOrDefault(line.slice('Unit:'.length), unit);
        scale = (unit * magnification) / (65536 * 1000);
        continue;
      }
      if (line.startsWith('Magnification:')) {
        magnification = parsePositiveIntOrDefault(
          line.slice('Magnification:'.length),
          magnification,
        );
        scale = (unit * magnification) / (65536 * 1000);
        continue;
      }
      if (line.startsWith('X Offset:')) {
        xOffset = parseIntOrDefault(line.slice('X Offset:'.length), xOffset);
        continue;
      }
      if (line.startsWith('Y Offset:')) {
        yOffset = parseIntOrDefault(line.slice('Y Offset:'.length), yOffset);
        continue;
      }
    }

    const pageOpen = PAGE_OPEN_RE.exec(line);
    if (pageOpen) {
      inContent = true;
      scale = (unit * magnification) / (65536 * 1000);
      currentPage = Number(pageOpen[1]);
      prevTag = 0;
      prevLine = 0;
      prevColumn = 0;
      prevH = 0;
      prevV = 0;
      prevW = 0;
      prevHeight = 0;
      prevDepth = 0;
      continue;
    }

    if (PAGE_CLOSE_RE.test(line)) {
      currentPage = null;
      continue;
    }

    if (currentPage === null || line === ')' || line === ']') continue;

    const nodeMatch = NODE_RE.exec(line);
    if (!nodeMatch) continue;

    const kind = nodeMatch[1];
    const tag = resolveField(nodeMatch[2], prevTag);
    const sourceLine = resolveField(nodeMatch[3], prevLine);
    const column = nodeMatch[4] !== undefined ? resolveField(nodeMatch[4], prevColumn) : 0;
    const rawH = resolveField(nodeMatch[5], prevH);
    const rawV = resolveField(nodeMatch[6], prevV);
    const rawW = nodeMatch[7] !== undefined ? resolveField(nodeMatch[7], prevW) : 0;
    const rawHeight = nodeMatch[8] !== undefined ? resolveField(nodeMatch[8], prevHeight) : 0;
    const rawDepth = nodeMatch[9] !== undefined ? resolveField(nodeMatch[9], prevDepth) : 0;

    prevTag = tag;
    prevLine = sourceLine;
    if (nodeMatch[4] !== undefined) prevColumn = column;
    prevH = rawH;
    prevV = rawV;
    if (nodeMatch[7] !== undefined) prevW = rawW;
    if (nodeMatch[8] !== undefined) prevHeight = rawHeight;
    if (nodeMatch[9] !== undefined) prevDepth = rawDepth;

    const file = inputs.get(tag);
    if (!file) continue;

    const node: SyncTexNode = {
      page: currentPage,
      file,
      line: sourceLine,
      column,
      x: (rawH + xOffset) * scale,
      y: (rawV - rawHeight + yOffset) * scale,
      width: Math.max(0, rawW * scale),
      height: Math.max(0, (rawHeight + rawDepth) * scale),
      isContainer: kind === '[' || kind === '(',
    };

    let pageNodes = nodesByPage.get(currentPage);
    if (!pageNodes) {
      pageNodes = [];
      nodesByPage.set(currentPage, pageNodes);
    }
    pageNodes.push(node);

    let fileNodes = nodesByFile.get(file);
    if (!fileNodes) {
      fileNodes = [];
      nodesByFile.set(file, fileNodes);
    }
    fileNodes.push(node);
  }

  return { unit, magnification, xOffset, yOffset, inputs, nodesByPage, nodesByFile };
}

function toBox(node: SyncTexNode): SyncTexBox {
  return {
    page: node.page,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
  };
}

function rankForwardNode(node: SyncTexNode): number {
  const hasArea = node.width > 0 && node.height > 0;
  if (!node.isContainer && hasArea) return 3;
  if (hasArea) return 2;
  if (!node.isContainer) return 1;
  return 0;
}

export function syncTexForward(
  doc: SyncTexDocument,
  file: string,
  line: number,
): SyncTexBox | null {
  const normalized = normalizeSyncTexPath(file);
  const nodes = doc.nodesByFile.get(normalized);
  if (!nodes || nodes.length === 0) return null;

  let bestExact: SyncTexNode | null = null;
  let bestExactRank = -1;

  for (const node of nodes) {
    if (node.line !== line) continue;
    const rank = rankForwardNode(node);
    if (rank > bestExactRank) {
      bestExact = node;
      bestExactRank = rank;
    }
  }

  if (bestExact) return toBox(bestExact);

  let bestNearest: SyncTexNode = nodes[0];
  let bestDist = Math.abs(bestNearest.line - line);
  let bestRank = rankForwardNode(bestNearest);

  for (let i = 1; i < nodes.length; i += 1) {
    const candidate = nodes[i];
    const dist = Math.abs(candidate.line - line);
    const rank = rankForwardNode(candidate);
    if (
      dist < bestDist ||
      (dist === bestDist && candidate.line > line && bestNearest.line < line) ||
      (dist === bestDist && candidate.line === bestNearest.line && rank > bestRank)
    ) {
      bestNearest = candidate;
      bestDist = dist;
      bestRank = rank;
    }
  }

  return toBox(bestNearest);
}

function distanceSquaredToNode(node: SyncTexNode, xPt: number, yPt: number): number {
  const dx =
    xPt < node.x ? node.x - xPt : xPt > node.x + node.width ? xPt - (node.x + node.width) : 0;
  const dy =
    yPt < node.y ? node.y - yPt : yPt > node.y + node.height ? yPt - (node.y + node.height) : 0;
  return dx * dx + dy * dy;
}

export function syncTexInverse(
  doc: SyncTexDocument,
  page: number,
  xPt: number,
  yPt: number,
): SyncTexSourceLoc | null {
  const nodes = doc.nodesByPage.get(page);
  if (!nodes || nodes.length === 0) return null;

  let best: SyncTexNode = nodes[0];
  let bestDistSq = distanceSquaredToNode(best, xPt, yPt);
  let bestArea = best.width * best.height;

  for (let i = 1; i < nodes.length; i += 1) {
    const candidate = nodes[i];
    const distSq = distanceSquaredToNode(candidate, xPt, yPt);
    const area = candidate.width * candidate.height;

    const isBetter =
      distSq < bestDistSq ||
      (distSq === bestDistSq && area < bestArea) ||
      (distSq === bestDistSq && area === bestArea && !candidate.isContainer && best.isContainer);

    if (isBetter) {
      best = candidate;
      bestDistSq = distSq;
      bestArea = area;
    }
  }

  return {
    file: best.file,
    line: best.line,
    column: best.column,
  };
}
