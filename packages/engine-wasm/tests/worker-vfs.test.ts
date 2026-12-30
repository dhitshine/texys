import { describe, expect, it } from 'vitest';
import {
  captureFontconfigCache,
  computeFontFingerprint,
  configureTexEnvironment,
  type EmscriptenFS,
  FONTCONFIG_CACHE_DIR,
  FONTS_CONF,
  PDFTEX_MAP_PATH,
  restoreFontconfigCache,
  TexysVfs,
} from '../src/worker-vfs.js';

function createMinimalFs() {
  const files = new Map<string, Uint8Array>();
  const dirs = new Set<string>(['/']);

  const ensureDir = (raw: string) => {
    let cur = '';
    for (const part of raw.split('/').filter(Boolean)) {
      cur += `/${part}`;
      dirs.add(cur);
    }
  };

  const fs = {
    filesystems: {
      MEMFS: {
        createNode() {
          return { contents: {}, usedBytes: 0 };
        },
        stream_ops: { read: () => 0 },
      },
    },
    mkdir(path: string) {
      dirs.add(path);
    },
    mkdirTree(path: string) {
      ensureDir(path);
    },
    rmdir(path: string) {
      dirs.delete(path);
    },
    readdir(dir: string) {
      if (!dirs.has(dir)) throw new Error(`ENOENT: ${dir}`);
      const prefix = dir === '/' ? '/' : `${dir}/`;
      const names = new Set<string>();
      for (const filePath of files.keys()) {
        if (!filePath.startsWith(prefix)) continue;
        const rest = filePath.slice(prefix.length);
        const slash = rest.indexOf('/');
        names.add(slash >= 0 ? rest.slice(0, slash) : rest);
      }
      for (const d of dirs) {
        if (!d.startsWith(prefix) || d === dir) continue;
        const rest = d.slice(prefix.length);
        const slash = rest.indexOf('/');
        names.add(slash >= 0 ? rest.slice(0, slash) : rest);
      }
      return [...names];
    },
    stat(path: string) {
      if (dirs.has(path)) return { mode: 0o040755 };
      const data = files.get(path);
      if (data) return { mode: 0o100644, size: data.byteLength };
      throw new Error(`ENOENT: ${path}`);
    },
    isDir(mode: number) {
      return (mode & 0o170000) === 0o040000;
    },
    unlink(path: string) {
      files.delete(path);
    },
    readFile(path: string, opts?: { encoding?: 'utf8' | 'binary' }) {
      const data = files.get(path);
      if (!data) throw new Error(`ENOENT: ${path}`);
      return opts?.encoding === 'utf8' ? new TextDecoder().decode(data) : data.slice();
    },
    writeFile(path: string, data: string | Uint8Array) {
      const slash = path.lastIndexOf('/');
      if (slash > 0) ensureDir(path.slice(0, slash));
      files.set(
        path,
        typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data),
      );
    },
    chdir() {},
    lookupPath(path: string) {
      return { node: { contents: {}, usedBytes: 0, path } };
    },
  } as unknown as EmscriptenFS;

  return { fs, files, dirs };
}

describe('worker-vfs TeXam environment & ls-R', () => {
  it('configures !! kpathsea prefixes, OpenType/TrueType paths, and omits ICU_DATA', () => {
    const env: Record<string, string> = {};
    configureTexEnvironment(env);

    expect(env.TEXMF).toBe('{/texlive/texmf-dist/texmf-var,!!/texlive/texmf-dist}');
    expect(env.TEXMFDBS).toBe('/texlive/texmf-dist');
    expect(env.TEXMFLOCAL).toBe('/nonexistent');
    expect(env.TEXMFHOME).toBe('/nonexistent');
    expect(env.TEXMFCONFIG).toBe('/nonexistent');
    expect(env.TEXMFSYSCONFIG).toBe('/nonexistent');
    expect(env.OPENTYPEFONTS).toBe('.:!!/texlive/texmf-dist/fonts/opentype//');
    expect(env.TTFONTS).toBe('.:!!/texlive/texmf-dist/fonts/truetype//');
    expect(env.TEXFONTMAPS).toBe(
      '.:!!/texlive/texmf-dist/fonts/map/dvips//:!!/texlive/texmf-dist/fonts/map/pdftex//:/texlive/texmf-dist/texmf-var/fonts/map//',
    );
    expect(env.TEXINPUTS).toBe(
      '.:!!/texlive/texmf-dist/tex/latex//:!!/texlive/texmf-dist/tex/generic//:!!/texlive/texmf-dist/tex//',
    );
    expect(env.SOURCE_DATE_EPOCH).toBe('1577836800');
    expect(env.ICU_DATA).toBeUndefined();
  });

  it('generates standard relative ./ ls-R headers and writes /texlive/texmf-dist/ls-R', () => {
    const { fs, files } = createMinimalFs();
    const vfs = new TexysVfs(fs);
    vfs.mount('/texlive/texmf-dist/tex/latex/base/article.cls', '\\ProvidesClass{article}');
    vfs.mount('/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex.fmt', new Uint8Array([1, 2]));

    const lsR = vfs.generateLsR();
    expect(
      lsR.startsWith('% ls-R -- filename database for kpathsea; do not change this line.\n'),
    ).toBe(true);
    expect(lsR).toContain('\n.:\n');
    expect(lsR).toContain('\n./tex/latex/base:\narticle.cls\n');
    expect(lsR).toContain('\n./texmf-var/web2c/pdftex:\npdflatex.fmt\n');
    expect(lsR).not.toContain('/texlive/texmf-dist:');

    const written = new TextDecoder().decode(files.get('/texlive/texmf-dist/ls-R'));
    expect(written).toBe(lsR);
  });

  it('adds generated pdftex.map to mountedFiles inside processFontMaps()', () => {
    const { fs } = createMinimalFs();
    const vfs = new TexysVfs(fs);
    vfs.mount('/texlive/texmf-dist/fonts/map/dvips/pkg/pkg.map', 'cmr10 CMR10 <cmr10.pfb\n');
    vfs.processFontMaps();
    expect(vfs.mountedFiles.has(PDFTEX_MAP_PATH)).toBe(true);
  });
});

describe('fontconfig cache persistence & invalidation', () => {
  it('declares /tmp/fontconfig-cache in FONTS_CONF and round-trips cache files across VFS instances', () => {
    expect(FONTCONFIG_CACHE_DIR).toBe('/tmp/fontconfig-cache');
    expect(FONTS_CONF).toContain('<cachedir>/tmp/fontconfig-cache</cachedir>');

    const first = createMinimalFs();
    const cacheBytes = new Uint8Array([10, 20, 30, 40]);
    first.fs.writeFile(`${FONTCONFIG_CACHE_DIR}/deadbeef.cache-9`, cacheBytes);

    const captured = captureFontconfigCache(first.fs);
    expect(Object.keys(captured)).toEqual([`${FONTCONFIG_CACHE_DIR}/deadbeef.cache-9`]);
    expect(captured[`${FONTCONFIG_CACHE_DIR}/deadbeef.cache-9`]).toEqual(cacheBytes);

    const second = createMinimalFs();
    const restoredCount = restoreFontconfigCache(second.fs, captured);
    expect(restoredCount).toBe(1);
    expect(second.files.get(`${FONTCONFIG_CACHE_DIR}/deadbeef.cache-9`)).toEqual(cacheBytes);
  });

  it('changes computeFontFingerprint only when bundles, CTAN fonts, or project fonts change', () => {
    const base = computeFontFingerprint(
      ['fonts-lm-otf', 'core'],
      [
        ['main.tex', 'tex-h1'],
        ['fonts/DejaVuSans.ttf', 'font-h1'],
      ],
      [],
    );

    const texEdited = computeFontFingerprint(
      ['core', 'fonts-lm-otf'],
      [
        ['main.tex', 'tex-h2'],
        ['fonts/DejaVuSans.ttf', 'font-h1'],
      ],
      [],
    );
    expect(texEdited).toBe(base);

    const fontEdited = computeFontFingerprint(
      ['core', 'fonts-lm-otf'],
      [
        ['main.tex', 'tex-h1'],
        ['fonts/DejaVuSans.ttf', 'font-h2'],
      ],
      [],
    );
    expect(fontEdited).not.toBe(base);

    const fontAdded = computeFontFingerprint(
      ['core', 'fonts-lm-otf'],
      [
        ['main.tex', 'tex-h1'],
        ['fonts/DejaVuSans.ttf', 'font-h1'],
        ['fonts/Custom.otf', 'font-h3'],
      ],
      [],
    );
    expect(fontAdded).not.toBe(base);

    const fontRemoved = computeFontFingerprint(
      ['core', 'fonts-lm-otf'],
      [['main.tex', 'tex-h1']],
      [],
    );
    expect(fontRemoved).not.toBe(base);

    const ctanFontAdded = computeFontFingerprint(
      ['core', 'fonts-lm-otf'],
      [
        ['main.tex', 'tex-h1'],
        ['fonts/DejaVuSans.ttf', 'font-h1'],
      ],
      [['/texlive/texmf-dist/fonts/opentype/public/inter/Inter.otf', 'ctan-h1']],
    );
    expect(ctanFontAdded).not.toBe(base);

    const ctanFontChanged = computeFontFingerprint(
      ['core', 'fonts-lm-otf'],
      [
        ['main.tex', 'tex-h1'],
        ['fonts/DejaVuSans.ttf', 'font-h1'],
      ],
      [['/texlive/texmf-dist/fonts/opentype/public/inter/Inter.otf', 'ctan-h2']],
    );
    expect(ctanFontChanged).not.toBe(ctanFontAdded);
  });

  it('handles Emscripten 7.0.5 MEMFS resizeFileStorage, expandFileStorage, and getFileDataAsTypedArray on lazy nodes', () => {
    const bundleBytes = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const lazyNode: {
      contents: unknown;
      usedBytes: number;
    } = {
      contents: {},
      usedBytes: 0,
    };

    const memfs = {
      createNode: () => lazyNode,
      stream_ops: { read: () => 0 },
      getFileDataAsTypedArray(node: { contents: unknown; usedBytes: number }) {
        return (node.contents as Uint8Array).subarray(0, node.usedBytes);
      },
      expandFileStorage(node: { contents: unknown; usedBytes: number }, newCapacity: number) {
        const oldContents = memfs.getFileDataAsTypedArray(node);
        const next = new Uint8Array(newCapacity);
        next.set(oldContents);
        node.contents = next;
      },
      resizeFileStorage(node: { contents: unknown; usedBytes: number }, newSize: number) {
        if (node.usedBytes === newSize) return;
        const oldContents = node.contents as Uint8Array;
        const next = new Uint8Array(newSize);
        next.set(oldContents.subarray(0, Math.min(newSize, node.usedBytes)));
        node.contents = next;
        node.usedBytes = newSize;
      },
    };

    const { fs } = createMinimalFs();
    (fs.filesystems as unknown as { MEMFS: typeof memfs }).MEMFS = memfs;
    const vfs = new TexysVfs(fs);
    vfs.patchForLazyLoading();
    vfs.bundleCache.set('core', bundleBytes);

    // Truncating a lazy node (e.g. fs.writeFile overwriting ls-R with O_TRUNC -> resize(0))
    vfs.mountLazy('/texlive/texmf-dist/ls-R', 'core', 0, 4, false);
    expect(() => memfs.resizeFileStorage(lazyNode, 0)).not.toThrow();
    expect(lazyNode.contents).toBeInstanceOf(Uint8Array);
    expect(lazyNode.usedBytes).toBe(0);

    // Resizing to non-zero resolves lazy marker bytes cleanly before slicing
    vfs.mountLazy('/texlive/texmf-dist/sample.txt', 'core', 2, 6, false);
    expect(() => memfs.resizeFileStorage(lazyNode, 3)).not.toThrow();
    expect([...(lazyNode.contents as Uint8Array)]).toEqual([3, 4, 5]);
    expect(lazyNode.usedBytes).toBe(3);

    // getFileDataAsTypedArray & expandFileStorage resolve lazy marker bytes
    vfs.mountLazy('/texlive/texmf-dist/sample2.txt', 'core', 1, 5, false);
    expect([...memfs.getFileDataAsTypedArray(lazyNode)]).toEqual([2, 3, 4, 5]);

    vfs.mountLazy('/texlive/texmf-dist/sample3.txt', 'core', 0, 3, false);
    expect(() => memfs.expandFileStorage(lazyNode, 8)).not.toThrow();
    expect([...(lazyNode.contents as Uint8Array).subarray(0, 3)]).toEqual([1, 2, 3]);
  });
});
