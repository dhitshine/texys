import {
  CaretDown,
  CaretRight,
  Check,
  FileCode,
  File as FileIcon,
  FileImage,
  FilePdf,
  FilePlus,
  Folder,
  FolderOpen,
  FolderPlus,
  PencilSimple,
  Star,
  TextAa,
  Trash,
  UploadSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ProjectFileEntry } from '../store/project-db';

export interface UploadedFileItem {
  path: string;
  file: File;
}

export interface FileTreeProps {
  files: Record<string, ProjectFileEntry>;
  activePath: string | null;
  mainFile: string;
  onSelectFile: (path: string) => void;
  onCreateFile: (path: string) => void | Promise<void>;
  onCreateFolder: (path: string) => void | Promise<void>;
  onRenamePath: (oldPath: string, newPath: string) => void | Promise<void>;
  onDeletePath: (path: string) => void | Promise<void>;
  onUploadFiles: (files: UploadedFileItem[]) => void | Promise<void>;
  onSetMainFile: (path: string) => void | Promise<void>;
}

interface FolderNode {
  type: 'folder';
  name: string;
  path: string;
  children: TreeNode[];
}

interface FileNode {
  type: 'file';
  name: string;
  path: string;
  entry: ProjectFileEntry;
  isMain: boolean;
}

type TreeNode = FolderNode | FileNode;

type InlineFormState =
  | { mode: 'create-file'; draft: string; error: string | null }
  | { mode: 'create-folder'; draft: string; error: string | null }
  | {
      mode: 'rename';
      targetPath: string;
      targetType: 'file' | 'folder';
      draft: string;
      error: string | null;
    };

interface DeleteDialogState {
  path: string;
  type: 'file' | 'folder';
  isSoleTex: boolean;
  includesMainFile: boolean;
}

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}

interface FileSystemFileEntryLike extends FileSystemEntryLike {
  file(successCallback: (file: File) => void, errorCallback?: (error: Error) => void): void;
}

interface FileSystemDirectoryEntryLike extends FileSystemEntryLike {
  createReader(): {
    readEntries(
      successCallback: (entries: FileSystemEntryLike[]) => void,
      errorCallback?: (error: Error) => void,
    ): void;
  };
}

const CODE_EXTENSIONS = new Set([
  '.tex',
  '.sty',
  '.cls',
  '.bib',
  '.bst',
  '.bbl',
  '.ltx',
  '.dtx',
  '.ins',
  '.cfg',
  '.def',
  '.tikz',
  '.pgf',
]);

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.tif',
  '.tiff',
  '.ico',
]);

const FONT_EXTENSIONS = new Set(['.ttf', '.otf', '.ttc', '.pfb', '.woff', '.woff2']);

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const rowActionBaseClass = `inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground transition-colors duration-150 ${focusRingClass}`;

const rowActionDefaultClass = `${rowActionBaseClass} hover:bg-secondary hover:text-foreground`;

const rowActionAccentClass = `${rowActionBaseClass} hover:bg-accent/15 hover:text-accent-foreground`;

const rowActionDestructiveClass = `${rowActionBaseClass} hover:bg-destructive/10 hover:text-destructive-foreground`;

function getExtension(path: string): string {
  const slashIdx = path.lastIndexOf('/');
  const base = slashIdx === -1 ? path : path.slice(slashIdx + 1);
  const dotIdx = base.lastIndexOf('.');
  return dotIdx === -1 ? '' : base.slice(dotIdx).toLowerCase();
}

function isTexFile(path: string): boolean {
  return getExtension(path) === '.tex';
}

function compareNames(a: string, b: string): number {
  const cmp = a.localeCompare(b, undefined, { sensitivity: 'base' });
  if (cmp !== 0) return cmp;
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function sanitizeUploadedPath(rawPath: string): string | null {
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

  const baseName = cleanSegments[cleanSegments.length - 1];
  if (baseName === '.DS_Store' || baseName.startsWith('._')) {
    return null;
  }

  return cleanSegments.join('/');
}

function collectFolderPaths(filePaths: string[], virtualFolders: Set<string>): Set<string> {
  const folders = new Set<string>();
  const addAncestors = (path: string, includeSelf: boolean) => {
    const parts = path.split('/');
    const limit = includeSelf ? parts.length : parts.length - 1;
    for (let i = 1; i <= limit; i += 1) {
      const prefix = parts.slice(0, i).join('/');
      if (prefix) folders.add(prefix);
    }
  };

  for (const path of filePaths) {
    addAncestors(path, false);
  }
  for (const folder of virtualFolders) {
    addAncestors(folder, true);
  }
  return folders;
}

function buildTree(
  files: Record<string, ProjectFileEntry>,
  mainFile: string,
  virtualFolders: Set<string>,
): TreeNode[] {
  const rootNodes: TreeNode[] = [];

  const ensureFolder = (segments: string[]): FolderNode => {
    let currentChildren = rootNodes;
    let folderNode: FolderNode | undefined;

    for (let i = 0; i < segments.length; i += 1) {
      const name = segments[i];
      const path = segments.slice(0, i + 1).join('/');
      let existing = currentChildren.find(
        (node): node is FolderNode => node.type === 'folder' && node.name === name,
      );
      if (!existing) {
        existing = { type: 'folder', name, path, children: [] };
        currentChildren.push(existing);
      }
      folderNode = existing;
      currentChildren = existing.children;
    }

    return folderNode as FolderNode;
  };

  for (const folderPath of virtualFolders) {
    const segments = folderPath.split('/').filter(Boolean);
    if (segments.length > 0) {
      ensureFolder(segments);
    }
  }

  for (const [path, entry] of Object.entries(files)) {
    const segments = path.split('/').filter(Boolean);
    if (segments.length === 0) continue;

    const fileNode: FileNode = {
      type: 'file',
      name: segments[segments.length - 1],
      path,
      entry,
      isMain: path === mainFile,
    };

    if (segments.length === 1) {
      rootNodes.push(fileNode);
    } else {
      const parent = ensureFolder(segments.slice(0, -1));
      parent.children.push(fileNode);
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] =>
    nodes
      .map((node) =>
        node.type === 'folder' ? { ...node, children: sortNodes(node.children) } : node,
      )
      .sort((a, b) => {
        if (a.type !== b.type) {
          return a.type === 'folder' ? -1 : 1;
        }
        return compareNames(a.name, b.name);
      });

  return sortNodes(rootNodes);
}

function validatePathSyntax(
  raw: string,
): { path: string; error: null } | { path: null; error: string } {
  if (raw.includes('\0')) {
    return { path: null, error: 'Path cannot contain null bytes.' };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return { path: null, error: 'Name cannot be empty.' };
  }

  const slashPath = trimmed.replace(/\\/g, '/');
  if (slashPath.startsWith('/') || /^[a-zA-Z]:/.test(slashPath)) {
    return { path: null, error: 'Absolute paths are not allowed.' };
  }
  if (slashPath.endsWith('/')) {
    return { path: null, error: 'Name cannot end with a slash.' };
  }

  const segments = slashPath.split('/');
  for (const seg of segments) {
    if (!seg) {
      return { path: null, error: 'Path cannot contain empty segments.' };
    }
    if (seg === '.') {
      return { path: null, error: "Path cannot contain '.' segments." };
    }
    if (seg === '..') {
      return { path: null, error: "Path traversal ('..') is not allowed." };
    }
  }

  return { path: segments.join('/'), error: null };
}

function validateCreatePath(
  raw: string,
  filePaths: string[],
  folderPaths: Set<string>,
): { path: string; error: null } | { path: null; error: string } {
  const syntax = validatePathSyntax(raw);
  if (syntax.error !== null) {
    return syntax;
  }

  const target = syntax.path;
  const fileSet = new Set(filePaths);

  if (fileSet.has(target) || folderPaths.has(target)) {
    return { path: null, error: `"${target}" already exists.` };
  }

  const parts = target.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const ancestor = parts.slice(0, i).join('/');
    if (fileSet.has(ancestor)) {
      return { path: null, error: `Cannot place inside existing file "${ancestor}".` };
    }
  }

  return { path: target, error: null };
}

function validateRenamePath(
  raw: string,
  oldPath: string,
  targetType: 'file' | 'folder',
  filePaths: string[],
  virtualFolders: Set<string>,
): { path: string; noop?: boolean; error: null } | { path: null; error: string } {
  const syntax = validatePathSyntax(raw);
  if (syntax.error !== null) {
    return syntax;
  }

  const nextPath = syntax.path;
  if (nextPath === oldPath) {
    return { path: nextPath, noop: true, error: null };
  }

  if (targetType === 'folder' && nextPath.startsWith(`${oldPath}/`)) {
    return { path: null, error: 'Cannot move a folder into itself.' };
  }

  const oldPrefix = `${oldPath}/`;
  const untouchedFiles = new Set<string>();
  const movedTargets: string[] = [];

  for (const path of filePaths) {
    if (targetType === 'file' && path === oldPath) {
      movedTargets.push(nextPath);
    } else if (targetType === 'folder' && path.startsWith(oldPrefix)) {
      movedTargets.push(`${nextPath}/${path.slice(oldPrefix.length)}`);
    } else {
      untouchedFiles.add(path);
    }
  }

  const untouchedVirtualFolders = new Set<string>();
  for (const folder of virtualFolders) {
    if (targetType === 'folder' && (folder === oldPath || folder.startsWith(oldPrefix))) {
      continue;
    }
    untouchedVirtualFolders.add(folder);
  }
  const untouchedFolders = collectFolderPaths([...untouchedFiles], untouchedVirtualFolders);

  if (untouchedFiles.has(nextPath) || untouchedFolders.has(nextPath)) {
    return { path: null, error: `"${nextPath}" already exists.` };
  }

  const parts = nextPath.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const ancestor = parts.slice(0, i).join('/');
    if (untouchedFiles.has(ancestor)) {
      return { path: null, error: `Cannot move inside existing file "${ancestor}".` };
    }
  }

  for (const movedTarget of movedTargets) {
    if (untouchedFiles.has(movedTarget) || untouchedFolders.has(movedTarget)) {
      return { path: null, error: `"${movedTarget}" already exists.` };
    }
    for (const existing of untouchedFiles) {
      if (movedTarget.startsWith(`${existing}/`) || existing.startsWith(`${movedTarget}/`)) {
        return { path: null, error: `Conflicts with existing file "${existing}".` };
      }
    }
  }

  return { path: nextPath, error: null };
}

function renderFileIcon(path: string) {
  const ext = getExtension(path);
  if (CODE_EXTENSIONS.has(ext)) {
    return <FileCode size={15} className="shrink-0 text-accent-foreground" aria-hidden="true" />;
  }
  if (IMAGE_EXTENSIONS.has(ext)) {
    return <FileImage size={15} className="shrink-0 text-ring" aria-hidden="true" />;
  }
  if (ext === '.pdf') {
    return (
      <FilePdf size={15} className="shrink-0 text-destructive-foreground" aria-hidden="true" />
    );
  }
  if (FONT_EXTENSIONS.has(ext)) {
    return <TextAa size={15} className="shrink-0 text-warning-foreground" aria-hidden="true" />;
  }
  return <FileIcon size={15} className="shrink-0 text-muted-foreground" aria-hidden="true" />;
}

async function readDirectoryEntries(
  dirEntry: FileSystemDirectoryEntryLike,
): Promise<FileSystemEntryLike[]> {
  const reader = dirEntry.createReader();
  const all: FileSystemEntryLike[] = [];

  while (true) {
    const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, (err) => reject(err));
    });
    if (batch.length === 0) {
      break;
    }
    all.push(...batch);
  }

  return all;
}

async function collectEntryFiles(
  entry: FileSystemEntryLike,
  parentPrefix: string,
  out: Array<{ rawPath: string; file: File }>,
  skipped: { count: number },
): Promise<void> {
  const relPath = parentPrefix ? `${parentPrefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntryLike).file(resolve, (err) => reject(err));
    });
    out.push({ rawPath: relPath, file });
  } else if (entry.isDirectory) {
    if (entry.name === '__MACOSX') {
      skipped.count += 1;
      return;
    }
    const children = await readDirectoryEntries(entry as FileSystemDirectoryEntryLike);
    for (const child of children) {
      await collectEntryFiles(child, relPath, out, skipped);
    }
  }
}

export function FileTree({
  files,
  activePath,
  mainFile,
  onSelectFile,
  onCreateFile,
  onCreateFolder,
  onRenamePath,
  onDeletePath,
  onUploadFiles,
  onSetMainFile,
}: FileTreeProps) {
  const [virtualFolders, setVirtualFolders] = useState<Set<string>>(() => new Set());
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [inlineForm, setInlineForm] = useState<InlineFormState | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<DeleteDialogState | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [uploadWarning, setUploadWarning] = useState<string | null>(null);

  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inlineInputRef = useRef<HTMLInputElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);
  const lastFocusRef = useRef<HTMLElement | null>(null);

  const inlineErrorId = useId();
  const deleteTitleId = useId();
  const deleteDescId = useId();

  const filePaths = useMemo(() => Object.keys(files), [files]);
  const folderPaths = useMemo(
    () => collectFolderPaths(filePaths, virtualFolders),
    [filePaths, virtualFolders],
  );
  const treeNodes = useMemo(
    () => buildTree(files, mainFile, virtualFolders),
    [files, mainFile, virtualFolders],
  );

  const inlineFocusKey = inlineForm
    ? inlineForm.mode === 'rename'
      ? `rename:${inlineForm.targetPath}`
      : inlineForm.mode
    : '';

  useEffect(() => {
    if (!inlineFocusKey) return;
    const input = inlineInputRef.current;
    if (!input) return;
    input.focus();
    if (inlineFocusKey.startsWith('rename:')) {
      input.select();
    } else {
      const len = input.value.length;
      input.setSelectionRange(len, len);
    }
  }, [inlineFocusKey]);

  useEffect(() => {
    if (!deleteDialog) return;
    cancelDeleteBtnRef.current?.focus();

    function handleEscape(event: globalThis.KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDeleteDialog(null);
        const prev = lastFocusRef.current;
        lastFocusRef.current = null;
        if (prev?.isConnected) {
          prev.focus();
        }
      }
    }

    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [deleteDialog]);

  function expandFolderAndAncestors(folderPath: string) {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      const parts = folderPath.split('/');
      for (let i = 1; i <= parts.length; i += 1) {
        next.delete(parts.slice(0, i).join('/'));
      }
      return next;
    });
  }

  function toggleFolder(path: string) {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  function setFolderExpanded(path: string, expanded: boolean) {
    setCollapsedFolders((prev) => {
      const next = new Set(prev);
      if (expanded) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  }

  function openCreateFile(prefix = '') {
    if (prefix) {
      expandFolderAndAncestors(prefix);
    }
    setInlineForm({
      mode: 'create-file',
      draft: prefix ? `${prefix}/` : '',
      error: null,
    });
  }

  function openCreateFolder(prefix = '') {
    if (prefix) {
      expandFolderAndAncestors(prefix);
    }
    setInlineForm({
      mode: 'create-folder',
      draft: prefix ? `${prefix}/` : '',
      error: null,
    });
  }

  function openRename(path: string, type: 'file' | 'folder') {
    setInlineForm({
      mode: 'rename',
      targetPath: path,
      targetType: type,
      draft: path,
      error: null,
    });
  }

  function handleInlineSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!inlineForm) return;

    if (inlineForm.mode === 'create-file') {
      const result = validateCreatePath(inlineForm.draft, filePaths, folderPaths);
      if (result.error !== null) {
        setInlineForm({ ...inlineForm, error: result.error });
        return;
      }
      setInlineForm(null);
      void onCreateFile(result.path);
      return;
    }

    if (inlineForm.mode === 'create-folder') {
      const result = validateCreatePath(inlineForm.draft, filePaths, folderPaths);
      if (result.error !== null) {
        setInlineForm({ ...inlineForm, error: result.error });
        return;
      }
      setVirtualFolders((prev) => {
        const next = new Set(prev);
        next.add(result.path);
        return next;
      });
      expandFolderAndAncestors(result.path);
      setInlineForm(null);
      void onCreateFolder(result.path);
      return;
    }

    const result = validateRenamePath(
      inlineForm.draft,
      inlineForm.targetPath,
      inlineForm.targetType,
      filePaths,
      virtualFolders,
    );
    if (result.error !== null) {
      setInlineForm({ ...inlineForm, error: result.error });
      return;
    }
    if (!result.noop) {
      if (inlineForm.targetType === 'folder') {
        const oldPrefix = `${inlineForm.targetPath}/`;
        setVirtualFolders((prev) => {
          const next = new Set<string>();
          for (const folder of prev) {
            if (folder === inlineForm.targetPath) {
              next.add(result.path);
            } else if (folder.startsWith(oldPrefix)) {
              next.add(`${result.path}/${folder.slice(oldPrefix.length)}`);
            } else {
              next.add(folder);
            }
          }
          return next;
        });
        setCollapsedFolders((prev) => {
          const next = new Set<string>();
          for (const folder of prev) {
            if (folder === inlineForm.targetPath) {
              next.add(result.path);
            } else if (folder.startsWith(oldPrefix)) {
              next.add(`${result.path}/${folder.slice(oldPrefix.length)}`);
            } else {
              next.add(folder);
            }
          }
          return next;
        });
      }
      void onRenamePath(inlineForm.targetPath, result.path);
    }
    setInlineForm(null);
  }

  function requestDelete(path: string, type: 'file' | 'folder') {
    lastFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const allTexFiles = filePaths.filter(isTexFile);
    const affectedTexFiles =
      type === 'file'
        ? isTexFile(path)
          ? [path]
          : []
        : allTexFiles.filter((filePath) => filePath.startsWith(`${path}/`));

    const isSoleTex = allTexFiles.length > 0 && affectedTexFiles.length >= allTexFiles.length;
    const includesMainFile = type === 'file' ? path === mainFile : mainFile.startsWith(`${path}/`);

    setDeleteDialog({ path, type, isSoleTex, includesMainFile });
  }

  function closeDeleteDialog() {
    setDeleteDialog(null);
    const prev = lastFocusRef.current;
    lastFocusRef.current = null;
    if (prev?.isConnected) {
      prev.focus();
    }
  }

  function confirmDelete() {
    if (!deleteDialog || deleteDialog.isSoleTex) return;
    const { path, type } = deleteDialog;
    if (type === 'folder') {
      const prefix = `${path}/`;
      setVirtualFolders((prev) => {
        const next = new Set<string>();
        for (const folder of prev) {
          if (folder !== path && !folder.startsWith(prefix)) {
            next.add(folder);
          }
        }
        return next;
      });
      setCollapsedFolders((prev) => {
        const next = new Set<string>();
        for (const folder of prev) {
          if (folder !== path && !folder.startsWith(prefix)) {
            next.add(folder);
          }
        }
        return next;
      });
    }
    setDeleteDialog(null);
    lastFocusRef.current = null;
    void onDeletePath(path);
  }

  function processUploadedEntries(
    rawEntries: Array<{ rawPath: string; file: File }>,
    initialSkipped = 0,
  ) {
    const accepted: UploadedFileItem[] = [];
    let skippedCount = initialSkipped;

    for (const item of rawEntries) {
      const cleanPath = sanitizeUploadedPath(item.rawPath);
      if (!cleanPath) {
        skippedCount += 1;
        continue;
      }
      accepted.push({ path: cleanPath, file: item.file });
    }

    if (skippedCount > 0) {
      setUploadWarning(
        `Skipped ${skippedCount} unsafe or system file${skippedCount === 1 ? '' : 's'}.`,
      );
    } else {
      setUploadWarning(null);
    }

    if (accepted.length > 0) {
      void onUploadFiles(accepted);
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const list = event.target.files;
    if (list && list.length > 0) {
      const rawEntries = Array.from(list).map((file) => ({
        rawPath: file.webkitRelativePath || file.name,
        file,
      }));
      processUploadedEntries(rawEntries);
    }
    event.target.value = '';
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  }

  function handleDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!isDragOver) {
      setIsDragOver(true);
    }
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  }

  async function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);

    // Snapshot DataTransfer synchronously before the first await because
    // browsers clear items/files as soon as the drop handler yields.
    const droppedEntries: FileSystemEntryLike[] = [];
    for (const item of Array.from(event.dataTransfer?.items ?? [])) {
      const entry =
        typeof item.webkitGetAsEntry === 'function'
          ? (item.webkitGetAsEntry() as FileSystemEntryLike | null)
          : null;
      if (entry) {
        droppedEntries.push(entry);
      }
    }
    const fallbackFiles = Array.from(event.dataTransfer?.files ?? []);

    const rawEntries: Array<{ rawPath: string; file: File }> = [];
    const skipped = { count: 0 };

    if (droppedEntries.length > 0) {
      for (const entry of droppedEntries) {
        try {
          await collectEntryFiles(entry, '', rawEntries, skipped);
        } catch {
          skipped.count += 1;
        }
      }
    } else {
      for (const file of fallbackFiles) {
        rawEntries.push({ rawPath: file.webkitRelativePath || file.name, file });
      }
    }

    if (rawEntries.length > 0 || skipped.count > 0) {
      processUploadedEntries(rawEntries, skipped.count);
    }
  }

  function moveFocusRelative(current: HTMLElement, delta: number) {
    const items = Array.from(
      treeRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [],
    );
    const idx = items.indexOf(current);
    if (idx === -1) return;
    const next = items[idx + delta];
    if (next) {
      next.focus();
    }
  }

  function handleTreeItemKeyDown(node: TreeNode, event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveFocusRelative(event.currentTarget, 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveFocusRelative(event.currentTarget, -1);
      return;
    }
    if (node.type === 'folder') {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        toggleFolder(node.path);
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setFolderExpanded(node.path, true);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setFolderExpanded(node.path, false);
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelectFile(node.path);
    }
  }

  function renderInlineForm(ariaLabel: string, placeholder: string) {
    if (!inlineForm) return null;
    return (
      <form
        onSubmit={handleInlineSubmit}
        className="flex flex-col gap-1 border-b border-border-subtle bg-primary/60 px-2.5 py-2"
      >
        <div className="flex items-center gap-1">
          <input
            ref={inlineInputRef}
            type="text"
            aria-label={ariaLabel}
            aria-invalid={inlineForm.error ? 'true' : undefined}
            aria-describedby={inlineForm.error ? inlineErrorId : undefined}
            placeholder={placeholder}
            value={inlineForm.draft}
            onChange={(event) =>
              setInlineForm((prev) =>
                prev ? { ...prev, draft: event.target.value, error: null } : null,
              )
            }
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                setInlineForm(null);
              }
            }}
            className={`h-7 min-w-0 flex-1 rounded-sm border bg-background px-2 font-mono text-xs text-foreground placeholder:text-muted-foreground ${
              inlineForm.error ? 'border-destructive' : 'border-border'
            } ${focusRingClass}`}
          />
          <button
            type="submit"
            aria-label="Confirm"
            className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-sm bg-accent text-on-accent transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
          >
            <Check size={13} weight="bold" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Cancel"
            onClick={() => setInlineForm(null)}
            className={`inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-border-subtle bg-card text-muted-foreground transition-colors duration-150 hover:bg-secondary hover:text-foreground ${focusRingClass}`}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
        {inlineForm.error && (
          <p
            id={inlineErrorId}
            role="alert"
            className="flex items-start gap-1 text-[11px] leading-snug text-destructive-foreground"
          >
            <WarningCircle size={12} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{inlineForm.error}</span>
          </p>
        )}
      </form>
    );
  }

  function renderNodes(nodes: TreeNode[], depth: number) {
    return nodes.map((node) => {
      const indentPx = 8 + depth * 12;
      const isRenamingThis = inlineForm?.mode === 'rename' && inlineForm.targetPath === node.path;

      if (node.type === 'folder') {
        const isExpanded = !collapsedFolders.has(node.path);
        return (
          <div key={node.path} role="none" className="flex flex-col">
            <div className="group flex min-h-7 items-center gap-0.5 rounded-sm pr-1 transition-colors duration-150 hover:bg-primary">
              <button
                type="button"
                role="treeitem"
                aria-level={depth + 1}
                aria-expanded={isExpanded}
                onClick={() => toggleFolder(node.path)}
                onKeyDown={(event) => handleTreeItemKeyDown(node, event)}
                style={{ paddingLeft: `${indentPx}px` }}
                className={`flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs font-medium text-foreground ${focusRingClass}`}
              >
                {isExpanded ? (
                  <CaretDown
                    size={11}
                    weight="bold"
                    className="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <CaretRight
                    size={11}
                    weight="bold"
                    className="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                {isExpanded ? (
                  <FolderOpen size={15} className="shrink-0 text-ring" aria-hidden="true" />
                ) : (
                  <Folder size={15} className="shrink-0 text-ring" aria-hidden="true" />
                )}
                <span className="truncate">{node.name}</span>
              </button>
              <div className="flex shrink-0 items-center opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
                <button
                  type="button"
                  aria-label={`New file in ${node.path}`}
                  onClick={() => openCreateFile(node.path)}
                  className={rowActionDefaultClass}
                >
                  <FilePlus size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Rename ${node.path}`}
                  onClick={() => openRename(node.path, 'folder')}
                  className={rowActionDefaultClass}
                >
                  <PencilSimple size={13} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${node.path}`}
                  onClick={() => requestDelete(node.path, 'folder')}
                  className={rowActionDestructiveClass}
                >
                  <Trash size={13} aria-hidden="true" />
                </button>
              </div>
            </div>

            {isRenamingThis && renderInlineForm('Rename path', 'New folder path')}

            {isExpanded && node.children.length > 0 && (
              // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA tree branch group
              <div role="group" className="flex flex-col">
                {renderNodes(node.children, depth + 1)}
              </div>
            )}
          </div>
        );
      }

      const isActive = activePath === node.path;
      const canSetMain = isTexFile(node.path) && !node.isMain;

      return (
        <div key={node.path} role="none" className="flex flex-col">
          <div
            className={`group flex min-h-7 items-center gap-0.5 rounded-sm pr-1 transition-colors duration-150 ${
              isActive ? 'bg-secondary text-foreground' : 'hover:bg-primary'
            }`}
          >
            <button
              type="button"
              role="treeitem"
              aria-level={depth + 1}
              aria-selected={isActive}
              aria-current={isActive ? 'true' : undefined}
              onClick={() => onSelectFile(node.path)}
              onKeyDown={(event) => handleTreeItemKeyDown(node, event)}
              style={{ paddingLeft: `${indentPx + 15}px` }}
              className={`flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs ${
                isActive ? 'font-semibold text-foreground' : 'font-normal text-foreground'
              } ${focusRingClass}`}
            >
              {renderFileIcon(node.path)}
              <span className="truncate font-mono">{node.name}</span>
              {node.isMain && (
                <span className="ml-auto inline-flex shrink-0 items-center gap-0.5 rounded-sm border border-accent/40 bg-primary px-1 py-px text-[10px] font-semibold uppercase tracking-wide text-accent-foreground">
                  <Star size={10} weight="fill" aria-hidden="true" />
                  <span>Main</span>
                </span>
              )}
            </button>
            <div className="flex shrink-0 items-center opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
              {canSetMain && (
                <button
                  type="button"
                  aria-label={`Set ${node.path} as main file`}
                  onClick={() => void onSetMainFile(node.path)}
                  className={rowActionAccentClass}
                >
                  <Star size={13} aria-hidden="true" />
                </button>
              )}
              <button
                type="button"
                aria-label={`Rename ${node.path}`}
                onClick={() => openRename(node.path, 'file')}
                className={rowActionDefaultClass}
              >
                <PencilSimple size={13} aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${node.path}`}
                onClick={() => requestDelete(node.path, 'file')}
                className={rowActionDestructiveClass}
              >
                <Trash size={13} aria-hidden="true" />
              </button>
            </div>
          </div>

          {isRenamingThis && renderInlineForm('Rename path', 'New file path')}
        </div>
      );
    });
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drag-and-drop upload zone paired with keyboard-accessible Upload files button
    <div
      data-testid="file-tree-dropzone"
      data-drag-over={isDragOver ? 'true' : 'false'}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(event) => void handleDrop(event)}
      className={`relative flex h-full min-h-0 flex-col bg-card text-foreground transition-colors duration-150 ${
        isDragOver ? 'bg-ring/10 ring-2 ring-inset ring-ring' : ''
      }`}
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-border-subtle px-2.5">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          Files
        </h2>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-label="New file"
            onClick={() => openCreateFile()}
            className={rowActionDefaultClass}
          >
            <FilePlus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="New folder"
            onClick={() => openCreateFolder()}
            className={rowActionDefaultClass}
          >
            <FolderPlus size={15} aria-hidden="true" />
          </button>
        </div>
      </div>

      {inlineForm?.mode === 'create-file' &&
        renderInlineForm('New file path', 'e.g. chapters/summary.tex')}
      {inlineForm?.mode === 'create-folder' &&
        renderInlineForm('New folder path', 'e.g. appendices')}

      {uploadWarning && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 border-b border-warning/30 bg-primary px-2.5 py-1.5 text-[11px] text-warning-foreground"
        >
          <span className="flex items-start gap-1.5">
            <WarningCircle size={13} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{uploadWarning}</span>
          </span>
          <button
            type="button"
            aria-label="Dismiss upload warning"
            onClick={() => setUploadWarning(null)}
            className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X size={11} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {treeNodes.length === 0 ? (
          <p className="px-3 py-4 text-xs text-muted-foreground">
            No files yet. Create a file or upload assets below.
          </p>
        ) : (
          <div
            ref={treeRef}
            role="tree"
            aria-label="Project files"
            className="flex flex-col gap-0.5 px-1"
          >
            {renderNodes(treeNodes, 0)}
          </div>
        )}
      </div>

      {isDragOver && (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 bg-card/85 px-4 text-center">
          <UploadSimple size={24} className="text-ring" aria-hidden="true" />
          <span className="text-xs font-semibold text-foreground">
            Drop files or folders to upload
          </span>
        </div>
      )}

      <div className="shrink-0 border-t border-border-subtle p-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className={`flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-dashed border-border bg-primary px-2 text-xs font-medium text-foreground transition-colors duration-150 hover:border-ring hover:bg-secondary ${focusRingClass}`}
        >
          <UploadSimple size={14} aria-hidden="true" />
          <span>Upload files</span>
        </button>
        <p className="mt-1 text-center text-[10px] text-muted-foreground">
          or drag &amp; drop files or folders
        </p>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          tabIndex={-1}
          aria-label="Choose files to upload"
          onChange={handleFileInputChange}
        />
      </div>

      {deleteDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close dialog"
            tabIndex={-1}
            onClick={closeDeleteDialog}
            className="fixed inset-0 bg-background/70"
          />
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={deleteTitleId}
            aria-describedby={deleteDescId}
            className="relative z-10 w-full max-w-sm rounded-lg border border-border-subtle bg-card p-4 text-foreground shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-start gap-2.5">
              <WarningCircle
                size={20}
                weight="fill"
                className={`mt-0.5 shrink-0 ${
                  deleteDialog.isSoleTex ? 'text-warning-foreground' : 'text-destructive-foreground'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0 flex-1">
                <h3 id={deleteTitleId} className="text-sm font-semibold text-foreground">
                  {deleteDialog.isSoleTex
                    ? 'Cannot delete sole .tex file'
                    : `Delete ${deleteDialog.type === 'folder' ? 'folder' : 'file'}?`}
                </h3>
                <p
                  id={deleteDescId}
                  className="mt-1.5 text-xs leading-relaxed text-muted-foreground"
                >
                  {deleteDialog.isSoleTex ? (
                    <>
                      <span className="font-mono text-foreground">{deleteDialog.path}</span>{' '}
                      {deleteDialog.type === 'folder'
                        ? 'contains the only .tex file in this project.'
                        : 'is the only .tex file in this project.'}{' '}
                      Create another .tex file before deleting it.
                    </>
                  ) : (
                    <>
                      This will remove{' '}
                      <span className="font-mono text-foreground">{deleteDialog.path}</span>
                      {deleteDialog.type === 'folder' ? ' and all files inside it' : ''}.
                      {deleteDialog.includesMainFile && (
                        <>
                          {' '}
                          This is your current main file — select another .tex file as the
                          entrypoint afterward.
                        </>
                      )}
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-end gap-2">
              {deleteDialog.isSoleTex ? (
                <button
                  ref={cancelDeleteBtnRef}
                  type="button"
                  onClick={closeDeleteDialog}
                  className={`inline-flex h-8 cursor-pointer items-center rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-secondary ${focusRingClass}`}
                >
                  Keep file
                </button>
              ) : (
                <>
                  <button
                    ref={cancelDeleteBtnRef}
                    type="button"
                    onClick={closeDeleteDialog}
                    className={`inline-flex h-8 cursor-pointer items-center rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-secondary ${focusRingClass}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={confirmDelete}
                    className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-destructive px-3 text-xs font-semibold text-on-destructive transition-opacity duration-150 hover:opacity-90 ${focusRingClass}`}
                  >
                    <Trash size={14} aria-hidden="true" />
                    <span>Delete</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
