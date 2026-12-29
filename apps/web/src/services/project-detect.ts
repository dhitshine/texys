import type { TexEngine } from '@texys/compiler-core';
import type { ProjectFileEntry } from '../store/project-db.js';

export type DecodedProjectFile =
  { isBinary: true; content: Uint8Array } | { isBinary: false; content: string };

export interface TexMagicComments {
  program?: TexEngine;
  root?: string;
}

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
  '.ico',
  '.pdf',
  '.eps',
  '.ttf',
  '.otf',
  '.ttc',
  '.woff',
  '.woff2',
  '.pfb',
  '.tfm',
  '.vf',
  '.zip',
  '.gz',
  '.svgz',
]);

const TEXT_EXTENSIONS = new Set([
  '.tex',
  '.sty',
  '.cls',
  '.bib',
  '.bst',
  '.bbl',
  '.cfg',
  '.def',
  '.dtx',
  '.ins',
  '.ltx',
  '.md',
  '.txt',
  '.csv',
  '.json',
  '.xml',
  '.svg',
  '.yaml',
  '.yml',
  '.tikz',
  '.pgf',
  '.ist',
  '.glo',
  '.acn',
]);

const MAGIC_COMMENT_RE = /^%\s*!TEX\s+(program|root)\s*=\s*(.+)$/i;
const MAX_MAGIC_COMMENT_LINES = 20;

const XELATEX_PACKAGE_RE =
  /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:fontspec|unicode-math|polyglossia|xeCJK)\b[^}]*\}/;
const XELATEX_FONT_CMD_RE = /\\(?:setmainfont|setsansfont|setmonofont|newfontfamily)\b/;

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });
const utf8LossyDecoder = new TextDecoder('utf-8');

function getExtension(path: string): string {
  const slashIdx = path.lastIndexOf('/');
  const base = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? '' : base.slice(dotIdx).toLowerCase();
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function pathDepth(path: string): number {
  let depth = 0;
  for (let i = 0; i < path.length; i += 1) {
    if (path[i] === '/') depth += 1;
  }
  return depth;
}

function stripTexComments(source: string): string {
  const lines = source.split(/\r?\n/);
  const stripped: string[] = [];

  for (const line of lines) {
    let commentIdx = -1;
    for (let i = 0; i < line.length; i += 1) {
      if (line[i] === '%') {
        let backslashes = 0;
        for (let j = i - 1; j >= 0 && line[j] === '\\'; j -= 1) {
          backslashes += 1;
        }
        if (backslashes % 2 === 0) {
          commentIdx = i;
          break;
        }
      }
    }
    stripped.push(commentIdx === -1 ? line : line.slice(0, commentIdx));
  }

  return stripped.join('\n');
}

function mainFileTier(source: string): number {
  const stripped = stripTexComments(source);
  const hasDocClass = /\\documentclass\b/.test(stripped);
  const hasBeginDoc = /\\begin\s*\{document\}/.test(stripped);
  if (hasDocClass && hasBeginDoc) return 0;
  if (hasBeginDoc) return 1;
  if (hasDocClass) return 2;
  return 3;
}

function compareMainFileCandidates(
  a: string,
  b: string,
  files: Record<string, ProjectFileEntry>,
): number {
  const aRank = typeof files[a].content === 'string' ? mainFileTier(files[a].content) : 3;
  const bRank = typeof files[b].content === 'string' ? mainFileTier(files[b].content) : 3;
  if (aRank !== bRank) return aRank - bRank;

  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();
  const aBase = aLower.slice(aLower.lastIndexOf('/') + 1);
  const bBase = bLower.slice(bLower.lastIndexOf('/') + 1);
  const aDepth = pathDepth(a);
  const bDepth = pathDepth(b);

  const aRootMain = aDepth === 0 && aBase === 'main.tex' ? 0 : 1;
  const bRootMain = bDepth === 0 && bBase === 'main.tex' ? 0 : 1;
  if (aRootMain !== bRootMain) return aRootMain - bRootMain;

  if (aDepth !== bDepth) return aDepth - bDepth;

  const aMain = aBase === 'main.tex' ? 0 : 1;
  const bMain = bBase === 'main.tex' ? 0 : 1;
  if (aMain !== bMain) return aMain - bMain;

  return compareStrings(a, b);
}

function resolveRelativeProjectPath(fromPath: string, targetPath: string): string | null {
  const normalizedTarget = targetPath.replace(/\\/g, '/').trim();
  if (!normalizedTarget || normalizedTarget.includes('\0')) return null;
  if (normalizedTarget.startsWith('/') || /^[a-zA-Z]:/.test(normalizedTarget)) return null;

  const slashIdx = fromPath.lastIndexOf('/');
  const segments = slashIdx === -1 ? [] : fromPath.slice(0, slashIdx).split('/').filter(Boolean);

  for (const seg of normalizedTarget.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (segments.length === 0) return null;
      segments.pop();
    } else {
      segments.push(seg);
    }
  }

  return segments.length === 0 ? null : segments.join('/');
}

/**
 * Decodes raw project file bytes into UTF-8 text or preserves binary bytes.
 */
export function decodeProjectFileBytes(path: string, bytes: Uint8Array): DecodedProjectFile {
  const ext = getExtension(path);
  if (BINARY_EXTENSIONS.has(ext) || bytes.includes(0)) {
    return { isBinary: true, content: bytes };
  }
  try {
    return { isBinary: false, content: utf8FatalDecoder.decode(bytes) };
  } catch {
    if (TEXT_EXTENSIONS.has(ext)) {
      return { isBinary: false, content: utf8LossyDecoder.decode(bytes) };
    }
    return { isBinary: true, content: bytes };
  }
}

/**
 * Parses leading `% !TEX program = ...` and `% !TEX root = ...` magic comments.
 */
export function parseTexMagicComments(source: string): TexMagicComments {
  const clean = source.startsWith('\uFEFF') ? source.slice(1) : source;
  const lines = clean.split(/\r?\n/);
  const limit = Math.min(lines.length, MAX_MAGIC_COMMENT_LINES);
  const result: TexMagicComments = {};

  for (let i = 0; i < limit; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith('%')) break;

    const match = MAGIC_COMMENT_RE.exec(trimmed);
    if (!match) continue;

    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (!value) continue;

    if (key === 'program') {
      const normalized = value.toLowerCase();
      if (normalized === 'pdflatex' || normalized === 'xelatex') {
        if (result.program === undefined) {
          result.program = normalized;
        }
      }
    } else if (key === 'root') {
      if (result.root === undefined) {
        result.root = value;
      }
    }
  }

  return result;
}

/**
 * Detects the entry `.tex` file, prioritizing valid `% !TEX root` magic comments.
 */
export function detectProjectMainFile(files: Record<string, ProjectFileEntry>): string {
  const allPaths = Object.keys(files).sort(compareStrings);
  if (allPaths.length === 0) return '';

  const texPaths = allPaths.filter(
    (path) => !files[path].isBinary && getExtension(path) === '.tex',
  );

  if (texPaths.length === 0) {
    return allPaths[0];
  }

  const rootTargets = new Map<string, number>();
  for (const texPath of texPaths) {
    const { root } = parseTexMagicComments(files[texPath].content as string);
    if (!root) continue;
    const resolved = resolveRelativeProjectPath(texPath, root);
    if (resolved && Object.hasOwn(files, resolved) && !files[resolved].isBinary) {
      rootTargets.set(resolved, (rootTargets.get(resolved) ?? 0) + 1);
    }
  }

  if (rootTargets.size > 0) {
    const rankedTargets = [...rootTargets.entries()].sort(([aPath, aCount], [bPath, bCount]) => {
      if (aCount !== bCount) return bCount - aCount;
      return compareMainFileCandidates(aPath, bPath, files);
    });
    return rankedTargets[0][0];
  }

  const scored = [...texPaths].sort((a, b) => compareMainFileCandidates(a, b, files));
  return scored[0];
}

/**
 * Detects the TeX engine, honoring `% !TEX program` before font package heuristics.
 */
export function detectProjectEngine(
  files: Record<string, ProjectFileEntry>,
  mainFile?: string,
): TexEngine {
  if (mainFile && Object.hasOwn(files, mainFile) && !files[mainFile].isBinary) {
    const { program } = parseTexMagicComments(files[mainFile].content as string);
    if (program) return program;
  }

  const sortedPaths = Object.keys(files).sort(compareStrings);
  const texPaths = sortedPaths.filter(
    (path) => !files[path].isBinary && getExtension(path) === '.tex',
  );

  if (!mainFile && texPaths.length > 0) {
    const inferredMain = detectProjectMainFile(files);
    if (inferredMain && Object.hasOwn(files, inferredMain) && !files[inferredMain].isBinary) {
      const { program } = parseTexMagicComments(files[inferredMain].content as string);
      if (program) return program;
    }
  }

  for (const path of texPaths) {
    if (path === mainFile) continue;
    const { program } = parseTexMagicComments(files[path].content as string);
    if (program) return program;
  }

  for (const path of sortedPaths) {
    const entry = files[path];
    if (entry.isBinary) continue;
    const ext = getExtension(path);
    if (ext !== '.tex' && ext !== '.sty' && ext !== '.cls') continue;
    const stripped = stripTexComments(entry.content as string);
    if (XELATEX_PACKAGE_RE.test(stripped) || XELATEX_FONT_CMD_RE.test(stripped)) {
      return 'xelatex';
    }
  }

  return 'pdflatex';
}
