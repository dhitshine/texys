import { sha256Hex, type TexEngine } from '@texys/compiler-core';
import type { ProjectData, ProjectFileEntry } from '../store/project-db.js';
import { exportProjectZip, importProjectZip } from './zip-io.js';

export function createProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `project-${crypto.randomUUID()}`;
  }
  return `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function slugifyProjectName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'texys-project';
}

export async function readFileBytes(file: File): Promise<Uint8Array> {
  if (typeof file.arrayBuffer === 'function') {
    return new Uint8Array(await file.arrayBuffer());
  }
  if (typeof FileReader !== 'undefined') {
    return new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error('Could not read file bytes.'));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error('Could not read file bytes.'));
      reader.readAsArrayBuffer(file);
    });
  }
  throw new Error('File reading is unavailable in this environment.');
}

export function downloadBlob(bytes: Uint8Array, filename: string, mimeType: string): void {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function createBlankProject(
  index: number,
  options?: { name?: string; engine?: TexEngine },
): Promise<ProjectData> {
  const now = Date.now();
  const title = options?.name?.trim() || `Untitled Project ${index}`;
  const engine: TexEngine = options?.engine ?? 'pdflatex';
  const preamble =
    engine === 'xelatex'
      ? `\\documentclass[11pt]{article}\n\\usepackage{fontspec}\n\\usepackage{amsmath}\n`
      : `\\documentclass[11pt]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amsmath}\n`;
  const mainSource = `${preamble}\n\\title{${title.replace(/[\\{}%#$&_~^]/g, '') || 'Untitled Project'}}\n\\author{TeXys Author}\n\\date{\\today}\n\n\\begin{document}\n\\maketitle\n\nStart writing your \\LaTeX{} document here.\n\n\\end{document}\n`;

  return {
    meta: {
      id: createProjectId(),
      name: title,
      engine,
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: now,
      updatedAt: now,
    },
    files: {
      'main.tex': {
        content: mainSource,
        hash: await sha256Hex(mainSource),
        isBinary: false,
      },
    },
  };
}

export function duplicateProjectData(source: ProjectData, copyName?: string): ProjectData {
  const now = Date.now();
  const files: Record<string, ProjectFileEntry> = {};
  for (const [path, entry] of Object.entries(source.files)) {
    files[path] = {
      content: entry.content instanceof Uint8Array ? new Uint8Array(entry.content) : entry.content,
      hash: entry.hash,
      isBinary: entry.isBinary,
    };
  }
  return {
    meta: {
      ...source.meta,
      id: createProjectId(),
      name: copyName?.trim() || `${source.meta.name} (Copy)`,
      createdAt: now,
      updatedAt: now,
    },
    files,
  };
}

export async function importZipAsProject(file: File): Promise<ProjectData> {
  const bytes = await readFileBytes(file);
  const imported = await importProjectZip(bytes, file.name);
  const now = Date.now();
  return {
    meta: {
      id: createProjectId(),
      name: imported.name,
      engine: imported.engine,
      mainFile: imported.mainFile,
      autoCompile: true,
      createdAt: now,
      updatedAt: now,
    },
    files: imported.files,
  };
}

export function exportProjectAsZip(project: ProjectData): void {
  const zipBytes = exportProjectZip(project);
  downloadBlob(zipBytes, `${slugifyProjectName(project.meta.name)}.zip`, 'application/zip');
}
