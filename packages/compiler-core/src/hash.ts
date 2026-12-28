import type { FileDelta, ProjectFileValue, TexEngine } from './types.js';

const textEncoder = new TextEncoder();

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? textEncoder.encode(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function computeProjectMerkleHash(
  files: Record<string, string>,
  mainFile: string,
  engine: TexEngine,
  runtimeKey: string,
): Promise<string> {
  const sortedFiles = Object.entries(files).sort(([a], [b]) => compareStrings(a, b));
  const payload = JSON.stringify({
    runtimeKey,
    engine,
    mainFile,
    files: sortedFiles,
  });
  return sha256Hex(payload);
}

export function computeFileDelta(
  prevHashes: Record<string, string>,
  nextFiles: Record<string, { content: ProjectFileValue; hash: string }>,
): FileDelta {
  const upsert: FileDelta['upsert'] = {};
  const remove: string[] = [];

  for (const [path, entry] of Object.entries(nextFiles)) {
    if (!Object.hasOwn(prevHashes, path) || prevHashes[path] !== entry.hash) {
      upsert[path] = entry;
    }
  }

  for (const path of Object.keys(prevHashes)) {
    if (!Object.hasOwn(nextFiles, path)) {
      remove.push(path);
    }
  }

  return { upsert, remove };
}

export async function computePreambleCacheKey(input: {
  runtimeKey: string;
  engine: TexEngine;
  mainFileDir: string;
  splitLine: number;
  preambleSource: string;
  depHashes: Array<[string, string]>;
}): Promise<string> {
  const sortedDepHashes = [...input.depHashes].sort((a, b) => {
    const pathCmp = compareStrings(a[0], b[0]);
    return pathCmp !== 0 ? pathCmp : compareStrings(a[1], b[1]);
  });

  const payload = JSON.stringify({
    runtimeKey: input.runtimeKey,
    engine: input.engine,
    mainFileDir: input.mainFileDir,
    splitLine: input.splitLine,
    preambleSource: input.preambleSource,
    depHashes: sortedDepHashes,
  });

  return sha256Hex(payload);
}
