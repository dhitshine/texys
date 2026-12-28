import { strToU8, unzipSync, zipSync } from 'fflate';
import { sha256Hex, type TexEngine } from '@texys/compiler-core';
import type { ProjectData, ProjectFileEntry } from '../store/project-db.js';

export interface ImportedZipProject {
  name: string;
  engine: TexEngine;
  mainFile: string;
  files: Record<string, ProjectFileEntry>;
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

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

function getExtension(path: string): string {
  const slashIdx = path.lastIndexOf('/');
  const base = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? '' : base.slice(dotIdx).toLowerCase();
}

function sanitizeZipPath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes('\0')) return null;

  const normalized = rawPath.replace(/\\/g, '/');
  if (normalized.endsWith('/')) return null;
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;

  const rawSegments = normalized.split('/');
  const cleanSegments: string[] = [];

  for (const seg of rawSegments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') return null;
    if (seg === '__MACOSX') return null;
    cleanSegments.push(seg);
  }

  if (cleanSegments.length === 0) return null;

  const basename = cleanSegments[cleanSegments.length - 1];
  if (basename === '.DS_Store' || basename.startsWith('._')) {
    return null;
  }

  return cleanSegments.join('/');
}

function unwrapSingleRootDirectory(entries: Array<[string, Uint8Array]>): {
  entries: Array<[string, Uint8Array]>;
  rootName: string | null;
} {
  if (entries.length === 0) {
    return { entries, rootName: null };
  }

  let commonRoot: string | null = null;
  for (const [path] of entries) {
    const slashIdx = path.indexOf('/');
    if (slashIdx === -1) {
      return { entries, rootName: null };
    }
    const topDir = path.slice(0, slashIdx);
    if (commonRoot === null) {
      commonRoot = topDir;
    } else if (commonRoot !== topDir) {
      return { entries, rootName: null };
    }
  }

  if (!commonRoot) {
    return { entries, rootName: null };
  }

  const prefix = `${commonRoot}/`;
  return {
    entries: entries.map(([path, bytes]) => [path.slice(prefix.length), bytes]),
    rootName: commonRoot,
  };
}

function decodeIfText(path: string, bytes: Uint8Array): { isBinary: boolean; text?: string } {
  const ext = getExtension(path);
  if (BINARY_EXTENSIONS.has(ext)) {
    return { isBinary: true };
  }
  if (bytes.includes(0)) {
    return { isBinary: true };
  }
  try {
    const text = utf8FatalDecoder.decode(bytes);
    return { isBinary: false, text };
  } catch {
    if (TEXT_EXTENSIONS.has(ext)) {
      return { isBinary: false, text: new TextDecoder('utf-8').decode(bytes) };
    }
    return { isBinary: true };
  }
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

function detectMainFile(files: Record<string, ProjectFileEntry>): string {
  const allPaths = Object.keys(files).sort(compareStrings);
  const texPaths = allPaths.filter(
    (path) => !files[path].isBinary && getExtension(path) === '.tex',
  );

  if (texPaths.length === 0) {
    return allPaths[0];
  }

  const scored = [...texPaths].sort((a, b) => {
    const aRank = mainFileTier(files[a].content as string);
    const bRank = mainFileTier(files[b].content as string);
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
  });

  return scored[0];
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

const XELATEX_PACKAGE_RE =
  /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:fontspec|unicode-math|polyglossia|xeCJK)\b[^}]*\}/;
const XELATEX_FONT_CMD_RE = /\\(?:setmainfont|setsansfont|setmonofont|newfontfamily)\b/;

function detectEngine(files: Record<string, ProjectFileEntry>): TexEngine {
  for (const [path, entry] of Object.entries(files)) {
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

export async function importOverleafZip(
  zipBytes: Uint8Array,
  fallbackName: string,
): Promise<ImportedZipProject> {
  const unpacked = unzipSync(zipBytes);
  const sanitizedEntries: Array<[string, Uint8Array]> = [];

  for (const [rawPath, rawBytes] of Object.entries(unpacked)) {
    const cleanPath = sanitizeZipPath(rawPath);
    if (!cleanPath) continue;
    sanitizedEntries.push([cleanPath, rawBytes]);
  }

  if (sanitizedEntries.length === 0) {
    throw new Error('ZIP archive contains no valid project files');
  }

  const { entries: unwrappedEntries, rootName } = unwrapSingleRootDirectory(sanitizedEntries);
  const files: Record<string, ProjectFileEntry> = {};

  for (const [path, rawBytes] of unwrappedEntries) {
    const bytesCopy = new Uint8Array(rawBytes);
    const decoded = decodeIfText(path, bytesCopy);
    if (decoded.isBinary) {
      files[path] = {
        content: bytesCopy,
        hash: await sha256Hex(bytesCopy),
        isBinary: true,
      };
    } else {
      const content = decoded.text ?? '';
      files[path] = {
        content,
        hash: await sha256Hex(content),
        isBinary: false,
      };
    }
  }

  const cleanedFallback = fallbackName.replace(/\.zip$/i, '').trim();
  const name = rootName || cleanedFallback || 'Imported Project';
  const mainFile = detectMainFile(files);
  const engine = detectEngine(files);

  return { name, engine, mainFile, files };
}

export function exportProjectZip(project: ProjectData): Uint8Array {
  const archive: Record<string, Uint8Array> = {};
  const sortedPaths = Object.keys(project.files).sort(compareStrings);

  for (const path of sortedPaths) {
    const cleanPath = sanitizeZipPath(path);
    if (!cleanPath) continue;
    const entry = project.files[path];
    if (entry.content instanceof Uint8Array) {
      archive[cleanPath] = new Uint8Array(entry.content);
    } else {
      archive[cleanPath] = strToU8(entry.content);
    }
  }

  return zipSync(archive, { level: 6 });
}
