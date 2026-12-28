import type { ProjectMeta } from '../store/project-db.js';
import type { RemoteProjectManifest, SyncFileHash } from './sync-types.js';

export interface ConflictCopy {
  fromPath: string;
  toPath: string;
}

export interface SyncPlan {
  uploadFiles: string[];
  downloadFiles: string[];
  deleteRemoteFiles: string[];
  deleteLocalFiles: string[];
  conflictCopies: ConflictCopy[];
  nextMeta: ProjectMeta;
  nextSyncedHashes: Record<string, string>;
}

function splitExtension(basename: string): [stem: string, ext: string] {
  const dot = basename.lastIndexOf('.');
  if (dot <= 0) return [basename, ''];
  return [basename.slice(0, dot), basename.slice(dot)];
}

export function makeConflictPath(
  path: string,
  existingPaths: Iterable<string>,
  timestamp: number,
): string {
  const stamp = new Date(timestamp).toISOString().replace(/\D/g, '').slice(0, 14);
  const slash = path.lastIndexOf('/');
  const dir = slash >= 0 ? path.slice(0, slash + 1) : '';
  const [stem, ext] = splitExtension(slash >= 0 ? path.slice(slash + 1) : path);
  const existing = new Set(existingPaths);
  let candidate = `${dir}${stem}.conflict-${stamp}${ext}`;
  let suffix = 2;
  while (existing.has(candidate)) {
    candidate = `${dir}${stem}.conflict-${stamp}-${suffix}${ext}`;
    suffix += 1;
  }
  return candidate;
}

export function planProjectSync(input: {
  local: { meta: ProjectMeta; files: Record<string, SyncFileHash> };
  remote: RemoteProjectManifest | null;
  baseHashes: Record<string, string>;
  now: number;
}): SyncPlan {
  const { local, remote, baseHashes, now } = input;

  if (remote === null) {
    const localPaths = Object.keys(local.files).sort();
    const nextSyncedHashes: Record<string, string> = {};
    for (const path of localPaths) nextSyncedHashes[path] = local.files[path].hash;
    return {
      uploadFiles: localPaths,
      downloadFiles: [],
      deleteRemoteFiles: [],
      deleteLocalFiles: [],
      conflictCopies: [],
      nextMeta: local.meta,
      nextSyncedHashes,
    };
  }

  const localFiles = local.files;
  const remoteFiles = remote.files;
  const uploadFiles: string[] = [];
  const downloadFiles: string[] = [];
  const deleteRemoteFiles: string[] = [];
  const deleteLocalFiles: string[] = [];
  const conflictCopies: ConflictCopy[] = [];
  const nextSyncedHashes: Record<string, string> = {};
  const existingPaths = new Set([
    ...Object.keys(localFiles),
    ...Object.keys(remoteFiles),
  ]);
  const paths = [...existingPaths].sort();

  for (const path of paths) {
    const l = localFiles[path];
    const r = remoteFiles[path];
    const base = baseHashes[path];

    if (l && r) {
      if (l.hash === r.hash) {
        nextSyncedHashes[path] = l.hash;
      } else if (base !== undefined && l.hash === base && r.hash !== base) {
        downloadFiles.push(path);
        nextSyncedHashes[path] = r.hash;
      } else if (base !== undefined && r.hash === base && l.hash !== base) {
        uploadFiles.push(path);
        nextSyncedHashes[path] = l.hash;
      } else {
        const toPath = makeConflictPath(path, existingPaths, now);
        existingPaths.add(toPath);
        conflictCopies.push({ fromPath: path, toPath });
        downloadFiles.push(path);
        uploadFiles.push(toPath);
        nextSyncedHashes[path] = r.hash;
        nextSyncedHashes[toPath] = l.hash;
      }
    } else if (l) {
      if (base !== undefined && l.hash === base) {
        deleteLocalFiles.push(path);
      } else {
        uploadFiles.push(path);
        nextSyncedHashes[path] = l.hash;
      }
    } else if (r) {
      if (base !== undefined && r.hash === base) {
        deleteRemoteFiles.push(path);
      } else {
        downloadFiles.push(path);
        nextSyncedHashes[path] = r.hash;
      }
    }
  }

  uploadFiles.sort();
  downloadFiles.sort();
  deleteRemoteFiles.sort();
  deleteLocalFiles.sort();
  conflictCopies.sort((a, b) =>
    a.fromPath < b.fromPath ? -1 : a.fromPath > b.fromPath ? 1 : 0,
  );

  const winningMeta =
    local.meta.updatedAt >= remote.meta.updatedAt ? local.meta : remote.meta;

  return {
    uploadFiles,
    downloadFiles,
    deleteRemoteFiles,
    deleteLocalFiles,
    conflictCopies,
    nextMeta: { ...winningMeta, id: local.meta.id },
    nextSyncedHashes,
  };
}
