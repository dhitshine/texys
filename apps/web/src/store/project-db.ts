import { sha256Hex, type TexEngine } from '@texys/compiler-core';
import { type DBSchema, type IDBPDatabase, openDB } from 'idb';

export interface ProjectMeta {
  id: string;
  name: string;
  engine: TexEngine;
  mainFile: string;
  autoCompile: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectFileEntry {
  content: string | Uint8Array;
  hash: string;
  isBinary: boolean;
}

export interface ProjectData {
  meta: ProjectMeta;
  files: Record<string, ProjectFileEntry>;
}

export interface ProjectStore {
  listProjects(): Promise<ProjectMeta[]>;
  getProject(id: string): Promise<ProjectData | null>;
  saveProject(project: ProjectData): Promise<void>;
  upsertFile(
    projectId: string,
    path: string,
    content: string | Uint8Array,
    isBinary?: boolean,
  ): Promise<ProjectFileEntry>;
  deleteFile(projectId: string, path: string): Promise<void>;
  renamePath(projectId: string, oldPath: string, newPath: string): Promise<void>;
  deleteProject(id: string): Promise<void>;
  ensureSeeded(seedFactory?: () => Promise<ProjectData[]>): Promise<ProjectMeta[]>;
}

interface StoredFileRecord {
  projectId: string;
  path: string;
  content: string | Uint8Array;
  hash: string;
  isBinary: boolean;
}

interface TexysDBSchema extends DBSchema {
  projects: {
    key: string;
    value: ProjectMeta;
    indexes: { 'by-updatedAt': number };
  };
  files: {
    key: [string, string];
    value: StoredFileRecord;
    indexes: { 'by-project': string };
  };
}

const DEFAULT_DB_NAME = 'texys-projects-v1';
const DB_VERSION = 1;

function normalizeRelativePath(rawPath: string, allowTrailingSlash = false): string {
  if (!rawPath || rawPath.includes('\0')) {
    throw new Error(`Invalid project path: "${rawPath}"`);
  }
  const slashPath = rawPath.replace(/\\/g, '/');
  if (slashPath.startsWith('/') || /^[a-zA-Z]:/.test(slashPath)) {
    throw new Error(`Absolute paths are not allowed: "${rawPath}"`);
  }
  if (!allowTrailingSlash && slashPath.endsWith('/')) {
    throw new Error(`File path cannot end with "/": "${rawPath}"`);
  }

  const trimmed = allowTrailingSlash ? slashPath.replace(/\/+$/, '') : slashPath;
  const parts = trimmed.split('/');
  const normalized: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      throw new Error(`Path traversal is not allowed: "${rawPath}"`);
    }
    normalized.push(part);
  }
  if (normalized.length === 0) {
    throw new Error(`Invalid empty project path: "${rawPath}"`);
  }
  return normalized.join('/');
}

function cloneFileEntry(entry: ProjectFileEntry): ProjectFileEntry {
  if (entry.content instanceof Uint8Array) {
    return {
      content: new Uint8Array(entry.content),
      hash: entry.hash,
      isBinary: true,
    };
  }
  return {
    content: entry.content,
    hash: entry.hash,
    isBinary: entry.isBinary,
  };
}

function sortByUpdatedDesc(projects: ProjectMeta[]): ProjectMeta[] {
  return [...projects].sort((a, b) => {
    if (b.updatedAt !== a.updatedAt) {
      return b.updatedAt - a.updatedAt;
    }
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

export function createProjectStore(dbName: string = DEFAULT_DB_NAME): ProjectStore {
  let dbPromise: Promise<IDBPDatabase<TexysDBSchema>> | null = null;
  let seedInFlight: Promise<ProjectMeta[]> | null = null;

  function getDb(): Promise<IDBPDatabase<TexysDBSchema>> {
    if (!dbPromise) {
      dbPromise = openDB<TexysDBSchema>(dbName, DB_VERSION, {
        upgrade(db) {
          if (!db.objectStoreNames.contains('projects')) {
            const projects = db.createObjectStore('projects', { keyPath: 'id' });
            projects.createIndex('by-updatedAt', 'updatedAt');
          }
          if (!db.objectStoreNames.contains('files')) {
            const files = db.createObjectStore('files', { keyPath: ['projectId', 'path'] });
            files.createIndex('by-project', 'projectId');
          }
        },
      });
    }
    return dbPromise;
  }

  async function listProjects(): Promise<ProjectMeta[]> {
    const db = await getDb();
    const all = await db.getAll('projects');
    return sortByUpdatedDesc(all);
  }

  async function getProject(id: string): Promise<ProjectData | null> {
    const db = await getDb();
    const tx = db.transaction(['projects', 'files'], 'readonly');
    const meta = await tx.objectStore('projects').get(id);
    if (!meta) {
      await tx.done;
      return null;
    }

    const records = await tx.objectStore('files').index('by-project').getAll(id);
    await tx.done;

    const files: Record<string, ProjectFileEntry> = {};
    for (const record of records) {
      files[record.path] = cloneFileEntry({
        content: record.content,
        hash: record.hash,
        isBinary: record.isBinary,
      });
    }

    return { meta: { ...meta }, files };
  }

  async function saveProject(project: ProjectData): Promise<void> {
    const db = await getDb();
    const normalizedEntries: Array<[string, ProjectFileEntry]> = Object.entries(project.files).map(
      ([path, entry]) => [normalizeRelativePath(path), cloneFileEntry(entry)],
    );
    const keepPaths = new Set(normalizedEntries.map(([path]) => path));
    const meta: ProjectMeta = {
      ...project.meta,
      mainFile: normalizeRelativePath(project.meta.mainFile),
    };

    const tx = db.transaction(['projects', 'files'], 'readwrite');
    const projectsStore = tx.objectStore('projects');
    const filesStore = tx.objectStore('files');

    await projectsStore.put(meta);

    const existingKeys = await filesStore.index('by-project').getAllKeys(meta.id);
    for (const key of existingKeys) {
      if (!keepPaths.has(key[1])) {
        await filesStore.delete(key);
      }
    }

    for (const [path, entry] of normalizedEntries) {
      await filesStore.put({
        projectId: meta.id,
        path,
        content: entry.content,
        hash: entry.hash,
        isBinary: entry.isBinary,
      });
    }

    await tx.done;
  }

  async function upsertFile(
    projectId: string,
    path: string,
    content: string | Uint8Array,
    isBinary?: boolean,
  ): Promise<ProjectFileEntry> {
    const normalizedPath = normalizeRelativePath(path);
    const resolvedBinary = isBinary ?? content instanceof Uint8Array;
    const storedContent = content instanceof Uint8Array ? new Uint8Array(content) : content;
    const hash = await sha256Hex(storedContent);
    const entry: ProjectFileEntry = {
      content: storedContent,
      hash,
      isBinary: resolvedBinary,
    };

    const db = await getDb();
    const tx = db.transaction(['projects', 'files'], 'readwrite');
    const projectsStore = tx.objectStore('projects');
    const meta = await projectsStore.get(projectId);
    if (!meta) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error(`Project not found: ${projectId}`);
    }

    await tx.objectStore('files').put({
      projectId,
      path: normalizedPath,
      content: entry.content,
      hash: entry.hash,
      isBinary: entry.isBinary,
    });
    await projectsStore.put({ ...meta, updatedAt: Date.now() });
    await tx.done;

    return cloneFileEntry(entry);
  }

  async function deleteFile(projectId: string, path: string): Promise<void> {
    const normalizedPath = normalizeRelativePath(path);
    const db = await getDb();
    const tx = db.transaction(['projects', 'files'], 'readwrite');
    const projectsStore = tx.objectStore('projects');
    const meta = await projectsStore.get(projectId);
    if (!meta) {
      await tx.done;
      return;
    }

    await tx.objectStore('files').delete([projectId, normalizedPath]);
    await projectsStore.put({ ...meta, updatedAt: Date.now() });
    await tx.done;
  }

  async function renamePath(projectId: string, oldPath: string, newPath: string): Promise<void> {
    const oldNorm = normalizeRelativePath(oldPath, true);
    const newNorm = normalizeRelativePath(newPath, true);

    if (oldNorm === newNorm) {
      return;
    }
    if (newNorm.startsWith(`${oldNorm}/`)) {
      throw new Error(`Cannot rename "${oldNorm}" into its own descendant "${newNorm}"`);
    }

    const db = await getDb();
    const tx = db.transaction(['projects', 'files'], 'readwrite');
    const projectsStore = tx.objectStore('projects');
    const filesStore = tx.objectStore('files');

    const meta = await projectsStore.get(projectId);
    if (!meta) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error(`Project not found: ${projectId}`);
    }

    const allRecords = await filesStore.index('by-project').getAll(projectId);
    const oldPrefix = `${oldNorm}/`;

    const toRename: Array<{ oldRecord: StoredFileRecord; targetPath: string }> = [];
    const untouchedPaths = new Set<string>();

    for (const record of allRecords) {
      if (record.path === oldNorm) {
        toRename.push({ oldRecord: record, targetPath: newNorm });
      } else if (record.path.startsWith(oldPrefix)) {
        const suffix = record.path.slice(oldPrefix.length);
        toRename.push({ oldRecord: record, targetPath: `${newNorm}/${suffix}` });
      } else {
        untouchedPaths.add(record.path);
      }
    }

    if (toRename.length === 0) {
      tx.abort();
      await tx.done.catch(() => undefined);
      throw new Error(`Path not found: ${oldNorm}`);
    }

    for (const { targetPath } of toRename) {
      if (untouchedPaths.has(targetPath)) {
        tx.abort();
        await tx.done.catch(() => undefined);
        throw new Error(`Target path already exists: ${targetPath}`);
      }
      for (const existing of untouchedPaths) {
        if (targetPath.startsWith(`${existing}/`) || existing.startsWith(`${targetPath}/`)) {
          tx.abort();
          await tx.done.catch(() => undefined);
          throw new Error(`Target path conflicts with existing entry: ${existing}`);
        }
      }
    }

    for (const { oldRecord } of toRename) {
      await filesStore.delete([projectId, oldRecord.path]);
    }

    for (const { oldRecord, targetPath } of toRename) {
      await filesStore.put({
        ...oldRecord,
        path: targetPath,
      });
    }

    let nextMainFile = meta.mainFile;
    if (meta.mainFile === oldNorm) {
      nextMainFile = newNorm;
    } else if (meta.mainFile.startsWith(oldPrefix)) {
      nextMainFile = `${newNorm}/${meta.mainFile.slice(oldPrefix.length)}`;
    }

    await projectsStore.put({
      ...meta,
      mainFile: nextMainFile,
      updatedAt: Date.now(),
    });
    await tx.done;
  }

  async function deleteProject(id: string): Promise<void> {
    const db = await getDb();
    const tx = db.transaction(['projects', 'files'], 'readwrite');
    const filesStore = tx.objectStore('files');
    const existingKeys = await filesStore.index('by-project').getAllKeys(id);
    for (const key of existingKeys) {
      await filesStore.delete(key);
    }
    await tx.objectStore('projects').delete(id);
    await tx.done;
  }

  async function ensureSeeded(seedFactory?: () => Promise<ProjectData[]>): Promise<ProjectMeta[]> {
    if (seedInFlight) {
      return seedInFlight;
    }

    seedInFlight = (async () => {
      const db = await getDb();
      const existingCount = await db.count('projects');
      if (existingCount > 0) {
        return listProjects();
      }

      const starters = seedFactory
        ? await seedFactory()
        : await (async () => {
            const { createAcademicPaperStarter, createXeLatexFontStarter } = await import(
              '../templates/starters.js'
            );
            return Promise.all([createAcademicPaperStarter(), createXeLatexFontStarter()]);
          })();

      const tx = db.transaction(['projects', 'files'], 'readwrite');
      const countAfterLoad = await tx.objectStore('projects').count();
      if (countAfterLoad === 0) {
        const projectsStore = tx.objectStore('projects');
        const filesStore = tx.objectStore('files');
        for (const project of starters) {
          const meta: ProjectMeta = {
            ...project.meta,
            mainFile: normalizeRelativePath(project.meta.mainFile),
          };
          await projectsStore.put(meta);
          for (const [path, entry] of Object.entries(project.files)) {
            const normalizedPath = normalizeRelativePath(path);
            const cloned = cloneFileEntry(entry);
            await filesStore.put({
              projectId: meta.id,
              path: normalizedPath,
              content: cloned.content,
              hash: cloned.hash,
              isBinary: cloned.isBinary,
            });
          }
        }
      }
      await tx.done;

      return listProjects();
    })().finally(() => {
      seedInFlight = null;
    });

    return seedInFlight;
  }

  return {
    listProjects,
    getProject,
    saveProject,
    upsertFile,
    deleteFile,
    renamePath,
    deleteProject,
    ensureSeeded,
  };
}
