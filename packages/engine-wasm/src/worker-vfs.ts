/**
 * TeXys TeXam Virtual FileSystem & fontconfig helpers.
 *
 * Adapted from Siglum (https://github.com/SiglumProject/siglum, MIT License).
 * See LICENSE and THIRD_PARTY_NOTICES.md for full attribution.
 */

import type { ProjectFileValue } from '@texys/compiler-core';

export const TEXLIVE_ROOT = '/texlive';
export const TEXMF_DIST = '/texlive/texmf-dist';
export const PDFTEX_MAP_PATH = '/texlive/texmf-dist/texmf-var/fonts/map/pdftex/updmap/pdftex.map';
export const LSR_PATH = '/texlive/texmf-dist/ls-R';
export const FONTS_CONF_PATH = '/texlive/fonts.conf';
export const FONTCONFIG_CACHE_DIR = '/tmp/fontconfig-cache';
export const DEFAULT_PDFLATEX_FMT = '/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex.fmt';
export const DEFAULT_XELATEX_FMT = '/texlive/texmf-dist/texmf-var/web2c/xetex/xelatex.fmt';
export const CUSTOM_FMT_PATH = '/custom.fmt';

// Deterministic PDF /CreationDate, /ModDate, and /ID without forcing \today.
export const SOURCE_DATE_EPOCH = '1577836800';

export const FONTS_CONF = `<?xml version="1.0"?>
<!DOCTYPE fontconfig SYSTEM "fonts.dtd">
<fontconfig>
  <cachedir>/tmp/fontconfig-cache</cachedir>
  <dir>/texlive/texmf-dist/fonts/opentype</dir>
  <dir>/texlive/texmf-dist/fonts/truetype</dir>
  <dir>/texlive/texmf-dist/fonts/type1</dir>
</fontconfig>
`;

const SNAPSHOT_PRUNE_DIRS = new Set([
  'texlive',
  'bin',
  'dev',
  'proc',
  'tmp',
  'home',
  'sys',
  'lib',
  'etc',
]);

const AUX_EXTENSIONS = [
  '.aux',
  '.toc',
  '.lof',
  '.lot',
  '.out',
  '.nav',
  '.snm',
  '.bbl',
  '.blg',
  '-blx.bib',
];

const DOC_FILE_EXT_RE = /\.(sty|cls|def|clo|fd|cfg|ldf)$/i;
const CUSTOM_FONT_EXT_RE = /\.(otf|ttf|ttc|pfb)$/i;
const MAX_FETCHED_FILES_CACHE = 200;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface BundleFileEntry {
  bundle?: string;
  start: number;
  end: number;
  size?: number;
}

export type FileManifest = Record<string, BundleFileEntry>;

export interface BundleMeta {
  files?: Array<{ path: string; name: string; start: number; end: number }>;
}

export interface BundleDepsData {
  engines?: Record<string, { required?: string[] }>;
  bundles?: Record<string, { requires?: string[] }>;
  deferred?: string[];
}

export interface ManifestIndex {
  filesByBundle: Map<string, Array<[string, BundleFileEntry]>>;
  fontFileToBundle: Map<string, string>;
  docFileToBundle: Map<string, string>;
  bstFileToBundle: Map<string, string>;
}

export interface FinalizeOutput {
  pdftexMap: Uint8Array | null;
  lsR: Uint8Array | null;
}

export interface EmscriptenStat {
  mode: number;
  size?: number;
}

interface LazyOrDeferredMarker {
  __texys_lazy__?: true;
  __texys_deferred__?: true;
  bundleName: string;
  start: number;
  end: number;
  length: number;
  byteLength: number;
}

interface MemfsNode {
  contents:
    | Uint8Array
    | Int8Array
    | number[]
    | LazyOrDeferredMarker
    | Record<string, MemfsNode>
    | null;
  usedBytes: number;
  path?: string;
}

interface MemfsStreamOps {
  read(
    stream: { node: MemfsNode },
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ): number;
  mmap?: (
    stream: { node: MemfsNode },
    length: number,
    position: number,
    prot: number,
    flags: number,
  ) => unknown;
}

interface MemfsLike {
  createNode(parent: MemfsNode, name: string, mode: number, dev: number): MemfsNode;
  stream_ops: MemfsStreamOps;
  getFileDataAsTypedArray?: (node: MemfsNode) => Uint8Array;
  expandFileStorage?: (node: MemfsNode, newCapacity: number) => void;
  resizeFileStorage?: (node: MemfsNode, newSize: number) => void;
  ops_table?: {
    file?: { stream?: { read: MemfsStreamOps['read']; mmap?: MemfsStreamOps['mmap'] } };
  };
  _lazyVfs?: { vfs: TexysVfs | null };
}

export interface EmscriptenFS {
  filesystems: { MEMFS: MemfsLike };
  mkdir(path: string): void;
  mkdirTree?(path: string): void;
  rmdir(path: string): void;
  readdir(path: string): string[];
  stat(path: string): EmscriptenStat;
  isDir(mode: number): boolean;
  unlink(path: string): void;
  readFile(path: string, opts: { encoding: 'utf8' }): string;
  readFile(path: string, opts?: { encoding?: 'binary' }): Uint8Array;
  writeFile(path: string, data: string | Uint8Array): void;
  chdir(path: string): void;
  lookupPath(path: string): { node: MemfsNode };
  analyzePath?(path: string): { exists: boolean };
  unmount?(mountpoint: string): void;
  root?: { mount?: { mounts?: Array<{ mountpoint: string }> } };
}

export function configureTexEnvironment(env: Record<string, string>): void {
  env.TEXMFCNF = '/texlive/texmf-dist/web2c';
  env.TEXMFROOT = TEXLIVE_ROOT;
  env.TEXMFDIST = TEXMF_DIST;
  env.TEXMFVAR = '/texlive/texmf-dist/texmf-var';
  env.TEXMFSYSVAR = '/texlive/texmf-dist/texmf-var';
  env.TEXMFSYSCONFIG = '/nonexistent';
  env.TEXMFLOCAL = '/nonexistent';
  env.TEXMFHOME = '/nonexistent';
  env.TEXMFCONFIG = '/nonexistent';
  env.TEXMFAUXTREES = '';
  env.TEXMFDBS = TEXMF_DIST;
  env.TEXMF = '{/texlive/texmf-dist/texmf-var,!!/texlive/texmf-dist}';
  env.TEXFORMATS =
    '.:/texlive/texmf-dist/texmf-var/web2c/{$engine,}//:!!/texlive/texmf-dist/web2c/{$engine,}//';
  env.TEXMFDOTDIR = '.';
  env.BIBINPUTS = '.:!!/texlive/texmf-dist/bibtex/bib//';
  env.BSTINPUTS = '.:!!/texlive/texmf-dist/bibtex/bst//';
  env.TEXINPUTS =
    '.:!!/texlive/texmf-dist/tex/latex//:!!/texlive/texmf-dist/tex/generic//:!!/texlive/texmf-dist/tex//';
  env.T1FONTS = '.:!!/texlive/texmf-dist/fonts/type1//';
  env.ENCFONTS = '.:!!/texlive/texmf-dist/fonts/enc//';
  env.TFMFONTS = '.:!!/texlive/texmf-dist/fonts/tfm//';
  env.VFFONTS = '.:!!/texlive/texmf-dist/fonts/vf//';
  env.OPENTYPEFONTS = '.:!!/texlive/texmf-dist/fonts/opentype//';
  env.TTFONTS = '.:!!/texlive/texmf-dist/fonts/truetype//';
  env.TEXFONTMAPS =
    '.:!!/texlive/texmf-dist/fonts/map/dvips//:!!/texlive/texmf-dist/fonts/map/pdftex//:/texlive/texmf-dist/texmf-var/fonts/map//';
  env.TEXPSHEADERS =
    '.:!!/texlive/texmf-dist/dvips//:!!/texlive/texmf-dist/fonts/enc//:!!/texlive/texmf-dist/fonts/type1//:!!/texlive/texmf-dist/fonts/type42//';
  env.FONTCONFIG_PATH = TEXLIVE_ROOT;
  env.FONTCONFIG_FILE = FONTS_CONF_PATH;
  env.SOURCE_DATE_EPOCH = SOURCE_DATE_EPOCH;
}

export function normalizeProjectPath(rawPath: string): string {
  const slashes = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = slashes.split('/');
  const resolved: string[] = [];

  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length === 0) {
        throw new Error(`Invalid project path escaping root: ${rawPath}`);
      }
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }

  if (resolved.length === 0) {
    throw new Error(`Invalid empty project path: ${rawPath}`);
  }
  return resolved.join('/');
}

export function buildMainDocBase(mainFile: string): {
  normalizedMain: string;
  sourcePath: string;
  docBase: string;
  workingDirectory: string;
  jobName: string;
} {
  const normalizedMain = normalizeProjectPath(mainFile);
  const sourcePath = `/${normalizedMain}`;
  const docBase = sourcePath.replace(/\.tex$/i, '');
  const slash = sourcePath.lastIndexOf('/');
  const workingDirectory = slash > 0 ? sourcePath.slice(0, slash) : '/';
  const jobName = docBase.slice(docBase.lastIndexOf('/') + 1);
  return { normalizedMain, sourcePath, docBase, workingDirectory, jobName };
}

export function ensureDirectoryPath(
  fs: EmscriptenFS,
  dirPath: string,
  mountedDirs?: Set<string>,
): void {
  if (!dirPath || dirPath === '/') return;
  if (mountedDirs?.has(dirPath)) return;

  const parts = dirPath.split('/').filter(Boolean);
  let current = '';
  for (const part of parts) {
    current += `/${part}`;
    if (mountedDirs?.has(current)) continue;
    try {
      fs.stat(current);
    } catch {
      try {
        fs.mkdir(current);
      } catch {
        // Directory may already exist in concurrent or minimal FS stubs.
      }
    }
    mountedDirs?.add(current);
  }
}

export function fileExists(fs: EmscriptenFS, path: string): boolean {
  try {
    fs.stat(path);
    return true;
  } catch {
    return false;
  }
}

export function readFileUtf8(fs: EmscriptenFS, path: string): string | null {
  try {
    return fs.readFile(path, { encoding: 'utf8' });
  } catch {
    return null;
  }
}

export function readFileBytes(fs: EmscriptenFS, path: string): Uint8Array | null {
  try {
    const data = fs.readFile(path);
    return data instanceof Uint8Array ? data.slice() : new Uint8Array(data);
  } catch {
    return null;
  }
}

export function buildManifestIndex(manifest: FileManifest | null): ManifestIndex {
  const filesByBundle = new Map<string, Array<[string, BundleFileEntry]>>();
  const fontFileToBundle = new Map<string, string>();
  const docFileToBundle = new Map<string, string>();
  const bstFileToBundle = new Map<string, string>();

  if (!manifest) {
    return { filesByBundle, fontFileToBundle, docFileToBundle, bstFileToBundle };
  }

  for (const [path, info] of Object.entries(manifest)) {
    const bundle = info.bundle;
    if (!bundle) continue;

    let list = filesByBundle.get(bundle);
    if (!list) {
      list = [];
      filesByBundle.set(bundle, list);
    }
    list.push([path, info]);

    const basename = path.slice(path.lastIndexOf('/') + 1);
    if (path.endsWith('.pfb') || path.endsWith('.tfm')) {
      if (!fontFileToBundle.has(basename)) fontFileToBundle.set(basename, bundle);
    } else if (path.endsWith('.bst')) {
      if (!bstFileToBundle.has(basename)) bstFileToBundle.set(basename, bundle);
    } else if (DOC_FILE_EXT_RE.test(basename)) {
      if (!docFileToBundle.has(basename)) docFileToBundle.set(basename, bundle);
    }
  }

  return { filesByBundle, fontFileToBundle, docFileToBundle, bstFileToBundle };
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface TexysVfsOptions {
  onLog?: (msg: string) => void;
  lazyEnabled?: boolean;
  manifestIndex?: ManifestIndex | null;
  fetchedFilesCache?: Map<string, Uint8Array>;
}

export class TexysVfs {
  readonly fs: EmscriptenFS;
  readonly mountedFiles = new Set<string>();
  readonly mountedDirs = new Set<string>();
  readonly pendingFontMaps = new Set<string>();
  readonly bundleCache = new Map<string, ArrayBuffer | Uint8Array>();
  readonly deferredBundles = new Map<
    string,
    { files: Array<[string, BundleFileEntry]>; manifest: FileManifest; meta: BundleMeta | null }
  >();
  readonly fontFileLocations = new Map<string, string>();
  readonly fetchedFiles: Map<string, Uint8Array>;
  hasCustomFonts = false;
  lazyEnabled: boolean;

  private readonly onLog: (msg: string) => void;
  private readonly manifestIndex: ManifestIndex | null;
  private pendingDeferredFiles: Array<{ bundleName: string; start: number; end: number }> = [];

  constructor(fs: EmscriptenFS, options: TexysVfsOptions = {}) {
    this.fs = fs;
    this.onLog = options.onLog ?? (() => {});
    this.lazyEnabled = options.lazyEnabled ?? false;
    this.manifestIndex = options.manifestIndex ?? null;
    this.fetchedFiles = options.fetchedFilesCache ?? new Map<string, Uint8Array>();
  }

  mount(path: string, content: ProjectFileValue, trackFontMaps = true): void {
    const slash = path.lastIndexOf('/');
    ensureDirectoryPath(this.fs, slash > 0 ? path.slice(0, slash) : '/', this.mountedDirs);
    const data = typeof content === 'string' ? textEncoder.encode(content) : content;
    try {
      this.fs.writeFile(path, data);
      this.mountedFiles.add(path);
      if (trackFontMaps) this.trackFontFile(path);
    } catch (err) {
      this.onLog(`Failed to mount ${path}: ${(err as Error).message}`);
    }
  }

  private createLazyMarker(bundleName: string, start: number, end: number): LazyOrDeferredMarker {
    return {
      __texys_lazy__: true,
      bundleName,
      start,
      end,
      length: end - start,
      byteLength: end - start,
    };
  }

  private createDeferredMarker(
    bundleName: string,
    start: number,
    end: number,
  ): LazyOrDeferredMarker {
    return {
      __texys_deferred__: true,
      bundleName,
      start,
      end,
      length: end - start,
      byteLength: end - start,
    };
  }

  isLazyMarker(obj: unknown): obj is LazyOrDeferredMarker {
    return Boolean(
      obj && typeof obj === 'object' && (obj as LazyOrDeferredMarker).__texys_lazy__ === true,
    );
  }

  isDeferredMarker(obj: unknown): obj is LazyOrDeferredMarker {
    return Boolean(
      obj && typeof obj === 'object' && (obj as LazyOrDeferredMarker).__texys_deferred__ === true,
    );
  }

  mountLazy(
    path: string,
    bundleName: string,
    start: number,
    end: number,
    trackFontMaps = true,
  ): void {
    const slash = path.lastIndexOf('/');
    const dirPath = slash > 0 ? path.slice(0, slash) : '/';
    const fileName = path.slice(slash + 1);
    ensureDirectoryPath(this.fs, dirPath, this.mountedDirs);
    try {
      const parentNode = this.fs.lookupPath(dirPath).node;
      const contents = parentNode.contents;
      if (
        contents &&
        !ArrayBuffer.isView(contents) &&
        !Array.isArray(contents) &&
        !this.isLazyMarker(contents) &&
        !this.isDeferredMarker(contents)
      ) {
        if (contents[fileName]) return;
        const node = this.fs.filesystems.MEMFS.createNode(parentNode, fileName, 33206, 0);
        node.contents = this.createLazyMarker(bundleName, start, end);
        node.usedBytes = end - start;
        this.mountedFiles.add(path);
        if (trackFontMaps) this.trackFontFile(path);
      }
    } catch (err) {
      this.onLog(`Failed to mount lazy ${path}: ${(err as Error).message}`);
    }
  }

  mountDeferredBundle(
    bundleName: string,
    manifest: FileManifest,
    bundleMeta: BundleMeta | null = null,
  ): number {
    const bundleFiles = this.getBundleFiles(bundleName, manifest, bundleMeta);
    if (bundleFiles.length === 0) return 0;

    this.deferredBundles.set(bundleName, { files: bundleFiles, manifest, meta: bundleMeta });

    let mounted = 0;
    for (const [path, info] of bundleFiles) {
      if (this.mountedFiles.has(path)) continue;
      const slash = path.lastIndexOf('/');
      const dirPath = slash > 0 ? path.slice(0, slash) : '/';
      const fileName = path.slice(slash + 1);
      ensureDirectoryPath(this.fs, dirPath, this.mountedDirs);
      try {
        const parentNode = this.fs.lookupPath(dirPath).node;
        const contents = parentNode.contents;
        if (
          contents &&
          !ArrayBuffer.isView(contents) &&
          !Array.isArray(contents) &&
          !this.isLazyMarker(contents) &&
          !this.isDeferredMarker(contents)
        ) {
          if (contents[fileName]) continue;
          const node = this.fs.filesystems.MEMFS.createNode(parentNode, fileName, 33206, 0);
          node.contents = this.createDeferredMarker(bundleName, info.start, info.end);
          node.usedBytes = info.end - info.start;
          this.mountedFiles.add(path);
          mounted += 1;
        }
      } catch (err) {
        this.onLog(`Failed to mount deferred ${path}: ${(err as Error).message}`);
      }
    }
    return mounted;
  }

  private getBundleFiles(
    bundleName: string,
    manifest: FileManifest,
    bundleMeta: BundleMeta | null,
  ): Array<[string, BundleFileEntry]> {
    const indexed = this.manifestIndex?.filesByBundle.get(bundleName);
    if (indexed) return indexed;

    const bundleFiles: Array<[string, BundleFileEntry]> = [];
    for (const [path, info] of Object.entries(manifest)) {
      if (info.bundle === bundleName) bundleFiles.push([path, info]);
    }
    if (bundleFiles.length === 0 && bundleMeta?.files) {
      for (const fileInfo of bundleMeta.files) {
        bundleFiles.push([
          `${fileInfo.path}/${fileInfo.name}`,
          { start: fileInfo.start, end: fileInfo.end },
        ]);
      }
    }
    return bundleFiles;
  }

  mountBundle(
    bundleName: string,
    bundleData: ArrayBuffer | Uint8Array,
    manifest: FileManifest,
    bundleMeta: BundleMeta | null = null,
  ): number {
    this.bundleCache.set(bundleName, bundleData);
    const bundleFiles = this.getBundleFiles(bundleName, manifest, bundleMeta);
    const isFontBundle = bundleFiles.some(
      ([p]) =>
        p.endsWith('.pfb') ||
        p.endsWith('.enc') ||
        (p.includes('/fonts/map/') && p.endsWith('.map')),
    );

    let mounted = 0;
    for (const [path, info] of bundleFiles) {
      if (this.mountedFiles.has(path)) continue;
      if (this.lazyEnabled && !this.shouldEagerLoad(path)) {
        this.mountLazy(path, bundleName, info.start, info.end, false);
      } else {
        const content = this.copyFromBundle(bundleData, info.start, info.end);
        this.mount(path, content, false);
      }
      mounted += 1;

      if (isFontBundle && (path.endsWith('.pfb') || path.endsWith('.enc'))) {
        this.fontFileLocations.set(path.slice(path.lastIndexOf('/') + 1), path);
      }
      if (
        isFontBundle &&
        bundleName !== 'core' &&
        path.includes('/fonts/map/dvips/') &&
        path.endsWith('.map')
      ) {
        this.pendingFontMaps.add(path);
      }
    }
    return mounted;
  }

  mountCtanFiles(
    files: Map<string, ProjectFileValue> | Record<string, ProjectFileValue>,
    options: { forceOverride?: boolean } = {},
  ): number {
    const forceOverride = options.forceOverride ?? false;
    const entries = files instanceof Map ? files.entries() : Object.entries(files);
    let mounted = 0;

    for (const [path, content] of entries) {
      if (this.mountedFiles.has(path) && !forceOverride) continue;
      const data =
        typeof content === 'string'
          ? content.startsWith('base64:')
            ? decodeBase64(content.slice(7))
            : textEncoder.encode(content)
          : content;
      this.mount(path, data, true);
      this.mirrorCustomFontForFontconfig(path, data);
      mounted += 1;
    }
    return mounted;
  }

  mountProjectFiles(files: Iterable<[string, ProjectFileValue]>): number {
    let mounted = 0;
    for (const [rawPath, content] of files) {
      const normalized = normalizeProjectPath(rawPath);
      const absPath = `/${normalized}`;
      const data = typeof content === 'string' ? textEncoder.encode(content) : content;
      this.mount(absPath, data, false);
      this.mirrorCustomFontForFontconfig(absPath, data);
      mounted += 1;
    }
    return mounted;
  }

  mirrorCustomFontForFontconfig(path: string, data: Uint8Array): void {
    if (path.startsWith(`${TEXLIVE_ROOT}/`)) return;
    const match = CUSTOM_FONT_EXT_RE.exec(path);
    if (!match) return;
    const ext = match[1].toLowerCase();
    const subdir = ext === 'otf' ? 'opentype' : ext === 'pfb' ? 'type1' : 'truetype';
    const fileName = path.slice(path.lastIndexOf('/') + 1);
    const dest = `${TEXMF_DIST}/fonts/${subdir}/custom/${fileName}`;
    if (this.mountedFiles.has(dest)) return;
    this.mount(dest, data, false);
    this.hasCustomFonts = true;
    this.onLog(`Mirrored custom font ${fileName} to ${dest}`);
  }

  private copyFromBundle(
    bundleData: ArrayBuffer | Uint8Array,
    start: number,
    end: number,
  ): Uint8Array {
    if (bundleData instanceof ArrayBuffer) {
      return new Uint8Array(bundleData.slice(start, end));
    }
    return bundleData.slice(start, end);
  }

  resolveLazy(marker: LazyOrDeferredMarker): Uint8Array {
    const bundleData = this.bundleCache.get(marker.bundleName);
    if (!bundleData) {
      this.onLog(`Bundle not in cache for lazy read: ${marker.bundleName}`);
      return new Uint8Array(0);
    }
    return this.copyFromBundle(bundleData, marker.start, marker.end);
  }

  resolveDeferred(marker: LazyOrDeferredMarker): Uint8Array {
    const bundleData = this.bundleCache.get(marker.bundleName);
    if (bundleData) {
      return this.copyFromBundle(bundleData, marker.start, marker.end);
    }

    const fileKey = `${marker.bundleName}:${marker.start}:${marker.end}`;
    const cached = this.fetchedFiles.get(fileKey);
    if (cached) return cached;

    const alreadyPending = this.pendingDeferredFiles.some(
      (f) => f.bundleName === marker.bundleName && f.start === marker.start && f.end === marker.end,
    );
    if (!alreadyPending) {
      this.pendingDeferredFiles.push({
        bundleName: marker.bundleName,
        start: marker.start,
        end: marker.end,
      });
    }
    return new Uint8Array(0);
  }

  storeFetchedFile(bundleName: string, start: number, end: number, data: Uint8Array): void {
    const key = `${bundleName}:${start}:${end}`;
    while (this.fetchedFiles.size >= MAX_FETCHED_FILES_CACHE) {
      const oldestKey = this.fetchedFiles.keys().next().value;
      if (oldestKey === undefined) break;
      this.fetchedFiles.delete(oldestKey);
    }
    this.fetchedFiles.set(key, data);
  }

  getPendingDeferredFiles(): Array<{ bundleName: string; start: number; end: number }> {
    const pending = this.pendingDeferredFiles;
    this.pendingDeferredFiles = [];
    return pending;
  }

  patchForLazyLoading(): void {
    const memfs = this.fs.filesystems.MEMFS;
    if (!memfs._lazyVfs) {
      memfs._lazyVfs = { vfs: null };
      const holder = memfs._lazyVfs;

      const resolveNode = (node: MemfsNode): void => {
        const vfs = holder.vfs;
        if (!vfs) return;
        const contents = node.contents;
        if (!contents || ArrayBuffer.isView(contents) || Array.isArray(contents)) return;
        if (vfs.isLazyMarker(contents)) {
          const resolved = vfs.resolveLazy(contents);
          node.contents = resolved;
          node.usedBytes = resolved.length;
        } else if (vfs.isDeferredMarker(contents)) {
          const resolved = vfs.resolveDeferred(contents);
          node.contents = resolved;
          node.usedBytes = resolved.length;
        }
      };

      const lazyRead: MemfsStreamOps['read'] = (stream, buffer, offset, length, position) => {
        resolveNode(stream.node);
        const contents = stream.node.contents;
        if (!contents || position >= stream.node.usedBytes) return 0;
        const size = Math.min(stream.node.usedBytes - position, length);
        if (ArrayBuffer.isView(contents)) {
          const view = new Uint8Array(contents.buffer, contents.byteOffset, contents.byteLength);
          if (size > 8) {
            buffer.set(view.subarray(position, position + size), offset);
          } else {
            for (let i = 0; i < size; i += 1) buffer[offset + i] = view[position + i];
          }
          return size;
        }
        if (Array.isArray(contents)) {
          for (let i = 0; i < size; i += 1) buffer[offset + i] = contents[position + i];
          return size;
        }
        return 0;
      };

      memfs.stream_ops.read = lazyRead;
      if (memfs.ops_table?.file?.stream) {
        memfs.ops_table.file.stream.read = lazyRead;
      }

      const origMmap = memfs.stream_ops.mmap;
      if (typeof origMmap === 'function') {
        const lazyMmap: NonNullable<MemfsStreamOps['mmap']> = function (
          this: unknown,
          stream,
          length,
          position,
          prot,
          flags,
        ) {
          resolveNode(stream.node);
          return origMmap.call(this, stream, length, position, prot, flags);
        };
        memfs.stream_ops.mmap = lazyMmap;
        if (memfs.ops_table?.file?.stream) {
          memfs.ops_table.file.stream.mmap = lazyMmap;
        }
      }

      const origGetFileData = memfs.getFileDataAsTypedArray;
      if (typeof origGetFileData === 'function') {
        memfs.getFileDataAsTypedArray = function (this: unknown, node) {
          resolveNode(node);
          return origGetFileData.call(this, node);
        };
      }

      const origExpand = memfs.expandFileStorage;
      if (typeof origExpand === 'function') {
        memfs.expandFileStorage = function (this: unknown, node, newCapacity) {
          resolveNode(node);
          return origExpand.call(this, node, newCapacity);
        };
      }

      const origResize = memfs.resizeFileStorage;
      if (typeof origResize === 'function') {
        memfs.resizeFileStorage = function (this: unknown, node, newSize) {
          const vfs = holder.vfs;
          const contents = node.contents;
          if (
            vfs &&
            contents &&
            !ArrayBuffer.isView(contents) &&
            !Array.isArray(contents) &&
            (vfs.isLazyMarker(contents) || vfs.isDeferredMarker(contents))
          ) {
            // Avoid unnecessary lazy decompression when truncating to empty (e.g., O_TRUNC overwrite).
            if (newSize === 0) {
              node.contents = new Uint8Array(0);
              node.usedBytes = 0;
              return;
            }
            resolveNode(node);
          }
          return origResize.call(this, node, newSize);
        };
      }
    }

    memfs._lazyVfs.vfs = this;
    this.lazyEnabled = true;
  }

  processFontMaps(): void {
    if (this.pendingFontMaps.size === 0) return;
    let existingMap = readFileUtf8(this.fs, PDFTEX_MAP_PATH) ?? '';
    if (!existingMap) {
      ensureDirectoryPath(
        this.fs,
        PDFTEX_MAP_PATH.slice(0, PDFTEX_MAP_PATH.lastIndexOf('/')),
        this.mountedDirs,
      );
    }

    let appended = 0;
    for (const mapPath of this.pendingFontMaps) {
      const mapContent = readFileUtf8(this.fs, mapPath);
      if (mapContent === null) continue;
      existingMap += `\n% Added from ${mapPath}\n${this.rewriteMapPaths(mapContent, mapPath)}\n`;
      appended += 1;
    }

    if (appended > 0) {
      this.fs.writeFile(PDFTEX_MAP_PATH, existingMap);
      this.mountedFiles.add(PDFTEX_MAP_PATH);
    }
    this.pendingFontMaps.clear();
  }

  private rewriteMapPaths(mapContent: string, mapFilePath: string): string {
    const mapDir = mapFilePath.slice(0, mapFilePath.lastIndexOf('/'));
    const pkgMatch = /\/([^/]+)\/[^/]+\.map$/.exec(mapFilePath);
    const pkgName = pkgMatch?.[1] ?? '';
    const searchPaths: Record<string, string[]> = {
      pfb: [
        `${TEXMF_DIST}/fonts/type1/public/${pkgName}`,
        `${TEXMF_DIST}/fonts/type1/public/cm-super`,
        mapDir,
      ],
      enc: [
        `${TEXMF_DIST}/fonts/enc/dvips/${pkgName}`,
        `${TEXMF_DIST}/fonts/enc/dvips/cm-super`,
        `${TEXMF_DIST}/fonts/type1/public/${pkgName}`,
        mapDir,
      ],
    };

    return mapContent
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('%')) return line;
        let rewritten = line;
        const pattern = /<<?([a-zA-Z0-9_-]+\.(pfb|enc))/g;
        for (const match of line.matchAll(pattern)) {
          const [fullMatch, filename, ext] = match;
          const prefix = fullMatch.startsWith('<<') ? '<<' : '<';
          for (const dir of searchPaths[ext] ?? []) {
            const candidate = `${dir}/${filename}`;
            const exists = this.fs.analyzePath
              ? this.fs.analyzePath(candidate).exists
              : fileExists(this.fs, candidate);
            if (exists) {
              rewritten = rewritten.replace(fullMatch, `${prefix}${candidate}`);
              break;
            }
          }
        }
        return rewritten;
      })
      .join('\n');
  }

  rewritePdftexMapPaths(): void {
    if (this.fontFileLocations.size === 0) return;
    const mapContent = readFileUtf8(this.fs, PDFTEX_MAP_PATH);
    if (mapContent === null) return;

    let modified = 0;
    const rewrittenLines = mapContent.split('\n').map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('%')) return line;
      let rewritten = line;
      const pattern = /<<?([a-zA-Z0-9_-]+\.(pfb|enc))/g;
      for (const match of line.matchAll(pattern)) {
        const [fullMatch, filename] = match;
        const absPath = this.fontFileLocations.get(filename);
        if (absPath) {
          const prefix = fullMatch.startsWith('<<') ? '<<' : '<';
          rewritten = rewritten.replace(fullMatch, `${prefix}${absPath}`);
          modified += 1;
        }
      }
      return rewritten;
    });

    if (modified > 0) {
      this.fs.writeFile(PDFTEX_MAP_PATH, rewrittenLines.join('\n'));
    }
  }

  generateLsR(basePath = TEXMF_DIST): string {
    const dirContents = new Map<string, { files: string[]; subdirs: string[] }>();
    const getDir = (dirPath: string) => {
      let entry = dirContents.get(dirPath);
      if (!entry) {
        entry = { files: [], subdirs: [] };
        dirContents.set(dirPath, entry);
      }
      return entry;
    };
    getDir(basePath);

    const prefix = `${basePath}/`;
    for (const path of this.mountedFiles) {
      if (!path.startsWith(prefix)) continue;
      const slash = path.lastIndexOf('/');
      if (slash < 0) continue;
      const dirPath = path.slice(0, slash);
      const fileName = path.slice(slash + 1);
      let current = basePath;
      for (const part of dirPath.slice(prefix.length).split('/').filter(Boolean)) {
        const parent = getDir(current);
        current = `${current}/${part}`;
        if (!parent.subdirs.includes(part)) parent.subdirs.push(part);
        getDir(current);
      }
      getDir(dirPath).files.push(fileName);
    }

    const output = ['% ls-R -- filename database for kpathsea; do not change this line.', ''];
    const emitDir = (dirPath: string, relPath: string): void => {
      const contents = dirContents.get(dirPath);
      if (!contents) return;
      output.push(`${relPath}:`);
      for (const f of [...contents.files].sort()) output.push(f);
      const sortedSubdirs = [...contents.subdirs].sort();
      for (const d of sortedSubdirs) output.push(d);
      output.push('');
      for (const sub of sortedSubdirs) emitDir(`${dirPath}/${sub}`, `${relPath}/${sub}`);
    };
    emitDir(basePath, '.');

    const lsRContent = output.join('\n');
    ensureDirectoryPath(this.fs, basePath, this.mountedDirs);
    this.fs.writeFile(`${basePath}/ls-R`, lsRContent);
    return lsRContent;
  }

  writeFontconfig(): void {
    try {
      ensureDirectoryPath(this.fs, TEXLIVE_ROOT, this.mountedDirs);
      this.fs.writeFile(FONTS_CONF_PATH, FONTS_CONF);
    } catch (err) {
      this.onLog(`[fontconfig] failed to write fonts.conf: ${(err as Error).message}`);
    }
  }

  finalize(): void {
    this.processFontMaps();
    this.rewritePdftexMapPaths();
    this.generateLsR();
    this.writeFontconfig();
  }

  captureFinalizeOutput(): FinalizeOutput {
    return {
      pdftexMap: readFileBytes(this.fs, PDFTEX_MAP_PATH),
      lsR: readFileBytes(this.fs, LSR_PATH),
    };
  }

  applyFinalizeOutput(cached: FinalizeOutput): void {
    this.pendingFontMaps.clear();
    if (cached.pdftexMap) {
      ensureDirectoryPath(
        this.fs,
        PDFTEX_MAP_PATH.slice(0, PDFTEX_MAP_PATH.lastIndexOf('/')),
        this.mountedDirs,
      );
      this.fs.writeFile(PDFTEX_MAP_PATH, cached.pdftexMap);
      this.mountedFiles.add(PDFTEX_MAP_PATH);
    }
    if (cached.lsR) {
      ensureDirectoryPath(this.fs, TEXMF_DIST, this.mountedDirs);
      this.fs.writeFile(LSR_PATH, cached.lsR);
    }
    this.writeFontconfig();
  }

  private shouldEagerLoad(path: string): boolean {
    return (
      path.endsWith('.fmt') ||
      path.endsWith('texmf.cnf') ||
      path.endsWith('.map') ||
      path.endsWith('.pfb') ||
      path.endsWith('.enc')
    );
  }

  private trackFontFile(path: string): void {
    if (path.endsWith('.map') && !path.endsWith('pdftex.map')) {
      this.pendingFontMaps.add(path);
    }
  }
}

export function snapshotWorkTree(fs: EmscriptenFS): Set<string> {
  const files = new Set<string>();
  const walk = (dir: string): void => {
    let entries: string[];
    try {
      entries = fs.readdir(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === '.' || name === '..') continue;
      if (dir === '/' && SNAPSHOT_PRUNE_DIRS.has(name)) continue;
      const fullPath = dir === '/' ? `/${name}` : `${dir}/${name}`;
      let stat: EmscriptenStat;
      try {
        stat = fs.stat(fullPath);
      } catch {
        continue;
      }
      if (fs.isDir(stat.mode)) walk(fullPath);
      else files.add(fullPath);
    }
  };
  walk('/');
  return files;
}

export function collectSideEffectFiles(
  fs: EmscriptenFS,
  filesBefore: Set<string>,
  excludePrefix?: string,
): Record<string, Uint8Array> {
  const sideEffects: Record<string, Uint8Array> = {};
  for (const path of snapshotWorkTree(fs)) {
    if (filesBefore.has(path)) continue;
    const trimmed = path.replace(/^\/+/, '');
    if (excludePrefix && trimmed.startsWith(excludePrefix)) continue;
    const data = readFileBytes(fs, path);
    if (data) sideEffects[path] = data;
  }
  return sideEffects;
}

export function restoreSideEffectFiles(
  fs: EmscriptenFS,
  sideEffectFiles: Record<string, Uint8Array> | null | undefined,
): number {
  if (!sideEffectFiles) return 0;
  let count = 0;
  for (const [path, data] of Object.entries(sideEffectFiles)) {
    const slash = path.lastIndexOf('/');
    ensureDirectoryPath(fs, slash > 0 ? path.slice(0, slash) : '/');
    fs.writeFile(path, data instanceof Uint8Array ? data : new Uint8Array(data));
    count += 1;
  }
  return count;
}

export function collectAuxFiles(fs: EmscriptenFS, docBase: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const ext of AUX_EXTENSIONS) {
    const content = readFileUtf8(fs, docBase + ext);
    if (content !== null) files[ext] = content;
  }
  for (const path of snapshotWorkTree(fs)) {
    if (path.endsWith('.aux') && path !== `${docBase}.aux`) {
      const content = readFileUtf8(fs, path);
      if (content !== null) files[`@${path}`] = content;
    }
  }
  return files;
}

export function restoreAuxFiles(
  fs: EmscriptenFS,
  docBase: string,
  auxFiles: Record<string, string> | null | undefined,
): number {
  if (!auxFiles) return 0;
  let count = 0;
  for (const [key, content] of Object.entries(auxFiles)) {
    const path = key.startsWith('@/') ? key.slice(1) : docBase + key;
    const slash = path.lastIndexOf('/');
    ensureDirectoryPath(fs, slash > 0 ? path.slice(0, slash) : '/');
    fs.writeFile(path, content);
    count += 1;
  }
  return count;
}

function removePathRecursive(fs: EmscriptenFS, targetPath: string): void {
  let stat: EmscriptenStat;
  try {
    stat = fs.stat(targetPath);
  } catch {
    return;
  }
  if (!fs.isDir(stat.mode)) {
    try {
      fs.unlink(targetPath);
    } catch {
      // Ignore missing files.
    }
    return;
  }

  let entries: string[];
  try {
    entries = fs.readdir(targetPath);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name === '.' || name === '..') continue;
    removePathRecursive(fs, targetPath === '/' ? `/${name}` : `${targetPath}/${name}`);
  }
  try {
    fs.rmdir(targetPath);
  } catch {
    // Ignore non-empty or protected dirs.
  }
}

export function captureFontconfigCache(fs: EmscriptenFS): Record<string, Uint8Array> {
  const captured: Record<string, Uint8Array> = {};
  const walk = (dir: string): void => {
    let entries: string[];
    try {
      entries = fs.readdir(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === '.' || name === '..') continue;
      const fullPath = dir === '/' ? `/${name}` : `${dir}/${name}`;
      let stat: EmscriptenStat;
      try {
        stat = fs.stat(fullPath);
      } catch {
        continue;
      }
      if (fs.isDir(stat.mode)) {
        walk(fullPath);
      } else {
        const data = readFileBytes(fs, fullPath);
        if (data) captured[fullPath] = data;
      }
    }
  };
  walk(FONTCONFIG_CACHE_DIR);
  return captured;
}

export function restoreFontconfigCache(
  fs: EmscriptenFS,
  cache: Record<string, Uint8Array> | null | undefined,
): number {
  if (!cache) return 0;
  let restored = 0;
  for (const [path, data] of Object.entries(cache)) {
    const slash = path.lastIndexOf('/');
    ensureDirectoryPath(fs, slash > 0 ? path.slice(0, slash) : FONTCONFIG_CACHE_DIR);
    fs.writeFile(path, data instanceof Uint8Array ? data : new Uint8Array(data));
    restored += 1;
  }
  return restored;
}

export function computeFontFingerprint(
  bundleNames: Iterable<string>,
  projectFiles: Iterable<[string, string]>,
  ctanFonts: Iterable<[string, string]>,
): string {
  const sortedBundles = [...new Set(bundleNames)].sort();
  const projectFontEntries: Array<[string, string]> = [];
  for (const [rawPath, hash] of projectFiles) {
    if (CUSTOM_FONT_EXT_RE.test(rawPath)) {
      projectFontEntries.push([normalizeProjectPath(rawPath), hash]);
    }
  }
  projectFontEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const ctanFontEntries: Array<[string, string]> = [];
  for (const [path, hash] of ctanFonts) {
    if (CUSTOM_FONT_EXT_RE.test(path)) {
      ctanFontEntries.push([path, hash]);
    }
  }
  ctanFontEntries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return JSON.stringify({
    bundles: sortedBundles,
    projectFonts: projectFontEntries,
    ctanFonts: ctanFontEntries,
  });
}

export function resetWorkFS(fs: EmscriptenFS, docBase?: string): void {
  removePathRecursive(fs, TEXLIVE_ROOT);
  if (docBase) {
    for (const ext of ['.pdf', '.xdv', '.log', '.aux', '.synctex']) {
      removePathRecursive(fs, docBase + ext);
    }
  }
}

export function injectMicrotypeWorkaround(source: string): string {
  if (!source.includes('microtype')) return source;
  const match = /\\documentclass/.exec(source);
  if (!match) return source;
  return (
    source.slice(0, match.index) +
    '\\PassOptionsToPackage{expansion=false}{microtype}' +
    source.slice(match.index)
  );
}

export function injectKernelCompatShim(source: string): string {
  return source;
}

export function getPackageFromFile(
  filename: string,
  fontFileToBundle?: Map<string, string>,
): string {
  const baseName = filename.replace(/\.(pfb|tfm)$/i, '');
  if (fontFileToBundle) {
    const pfbBundle = fontFileToBundle.get(`${baseName}.pfb`);
    if (pfbBundle) return pfbBundle;
    const tfmBundle = fontFileToBundle.get(`${baseName}.tfm`);
    if (tfmBundle) return tfmBundle;
  }
  if (/^(rm|cs|ec|ts|qx|t5|l7x)-?lm/.test(baseName) || /^lm[a-z]{1,4}\d+$/.test(baseName)) {
    return 'lm';
  }
  return filename.replace(/\.(sty|cls|def|clo|fd|cfg|tex|code\.tex)$/, '');
}

export function extractAllMissingFiles(
  logContent: string,
  alreadyFetched?: Set<string>,
  fontFileToBundle?: Map<string, string>,
): string[] {
  const patterns = [
    /! LaTeX Error: File [`'\u2018]([^'\u2019]+)['\u2019] not found/g,
    /! I can't find file [`'\u2018]([^'\u2019]+)['\u2019]/g,
    /LaTeX Warning:.*File [`'\u2018]([^'\u2019]+)['\u2019] not found/g,
    /Package .* Error:.*[`'\u2018]([^'\u2019]+)['\u2019] not found/g,
    /! Font [^=]+=([a-z0-9-]+) at .* not loadable: Metric \(TFM\) file/g,
    /!pdfTeX error:.*\(file ([a-z0-9-]+)\): Font .* not found/g,
    /! Font ([a-z0-9-]+) at [0-9]+ not found/g,
    /I looked for files named ([a-z0-9_-]+\.code\.tex)/gi,
    /xdvipdfmx.*Could not locate.*TFM "([a-z0-9_-]+)"/gi,
    /xdvipdfmx.*mapped to.*"([a-z0-9_-]+\.pfb)"/gi,
  ];

  const fetchedSet = alreadyFetched ?? new Set<string>();
  const missingFiles: string[] = [];
  const seenPkgs = new Set<string>();

  for (const pattern of patterns) {
    for (const match of logContent.matchAll(pattern)) {
      const missingFile = match[1];
      const pkgName = getPackageFromFile(missingFile, fontFileToBundle);
      if (!fetchedSet.has(pkgName) && !seenPkgs.has(pkgName)) {
        seenPkgs.add(pkgName);
        missingFiles.push(missingFile);
      }
    }
  }

  return missingFiles;
}

export function decodeText(bytes: Uint8Array): string {
  return textDecoder.decode(bytes);
}
