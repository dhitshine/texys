import { sha256Hex, type TexEngine } from '@texys/compiler-core';
import { strToU8, unzipSync, zipSync } from 'fflate';
import type { ProjectData, ProjectFileEntry } from '../store/project-db.js';
import {
  decodeProjectFileBytes,
  detectProjectEngine,
  detectProjectMainFile,
} from './project-detect.js';

export interface ImportedZipProject {
  name: string;
  engine: TexEngine;
  mainFile: string;
  files: Record<string, ProjectFileEntry>;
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

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export async function importProjectZip(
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
    const decoded = decodeProjectFileBytes(path, bytesCopy);
    files[path] = {
      content: decoded.content,
      hash: await sha256Hex(decoded.content),
      isBinary: decoded.isBinary,
    };
  }

  const cleanedFallback = fallbackName.replace(/\.zip$/i, '').trim();
  const name = rootName || cleanedFallback || 'Imported Project';
  const mainFile = detectProjectMainFile(files);
  const engine = detectProjectEngine(files, mainFile);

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
