import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { sha256Hex } from '@texys/compiler-core';
import { exportProjectZip, importOverleafZip } from '../src/services/zip-io.js';
import type { ProjectData } from '../src/store/project-db.js';

describe('zip-io (Review Focus #5)', () => {
  it('sanitizes junk/traversal paths, unwraps root wrapper, detects main.tex + xelatex, and preserves binary bytes', async () => {
    const fontBytes = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) {
      fontBytes[i] = i;
    }

    const mainTex = [
      '\\documentclass{article}',
      '\\usepackage{fontspec}',
      '\\setmainfont{Custom}',
      '\\begin{document}',
      '\\input{chapters/ch1}',
      '\\end{document}',
      '',
    ].join('\n');

    const ch1Tex = '\\section{One}\nHello Overleaf!\n';

    const zipBytes = zipSync({
      'thesis-export/main.tex': strToU8(mainTex),
      'thesis-export/chapters/ch1.tex': strToU8(ch1Tex),
      'thesis-export/fonts/Custom.ttf': fontBytes,
      '__MACOSX/._main.tex': new Uint8Array([0, 5, 22, 7]),
      'thesis-export/.DS_Store': new Uint8Array([1, 2, 3, 4]),
      '../escape.tex': strToU8('\\documentclass{article}\\begin{document}bad\\end{document}'),
      '/abs/path.tex': strToU8('bad'),
      'thesis-export/sub/../../evil.tex': strToU8('bad'),
    });

    const imported = await importOverleafZip(zipBytes, 'fallback.zip');

    expect(imported.name).toBe('thesis-export');
    expect(imported.mainFile).toBe('main.tex');
    expect(imported.engine).toBe('xelatex');
    expect(Object.keys(imported.files).sort()).toEqual([
      'chapters/ch1.tex',
      'fonts/Custom.ttf',
      'main.tex',
    ]);
    expect(imported.files['main.tex'].isBinary).toBe(false);
    expect(imported.files['main.tex'].content).toBe(mainTex);
    expect(imported.files['main.tex'].hash).toBe(await sha256Hex(mainTex));
    expect(imported.files['chapters/ch1.tex'].content).toBe(ch1Tex);

    expect(imported.files['fonts/Custom.ttf'].isBinary).toBe(true);
    const outFont = imported.files['fonts/Custom.ttf'].content as Uint8Array;
    expect(Array.from(outFont)).toEqual(Array.from(fontBytes));
    expect(imported.files['fonts/Custom.ttf'].hash).toBe(await sha256Hex(fontBytes));
  });

  it('defaults to pdflatex when fontspec is commented out or absent', async () => {
    const zipBytes = zipSync({
      'chapters/intro.tex': strToU8('\\section{Intro}\n'),
      'paper.tex': strToU8(
        '\\documentclass{article}\n% \\usepackage{fontspec}\n\\begin{document}\nHi\n\\end{document}\n',
      ),
    });

    const imported = await importOverleafZip(zipBytes, 'My Paper.zip');
    expect(imported.name).toBe('My Paper');
    expect(imported.mainFile).toBe('paper.tex');
    expect(imported.engine).toBe('pdflatex');
  });

  it('round-trips text and binary assets losslessly through exportProjectZip -> importOverleafZip', async () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 255, 42, 99]);
    const mainTex =
      '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics{fig/logo.png}\n\\end{document}\n';

    const project: ProjectData = {
      meta: {
        id: 'proj-roundtrip',
        name: 'Roundtrip Paper',
        engine: 'pdflatex',
        mainFile: 'main.tex',
        autoCompile: true,
        createdAt: 1,
        updatedAt: 2,
      },
      files: {
        'main.tex': {
          content: mainTex,
          hash: await sha256Hex(mainTex),
          isBinary: false,
        },
        'fig/logo.png': {
          content: pngBytes,
          hash: await sha256Hex(pngBytes),
          isBinary: true,
        },
      },
    };

    const exported = exportProjectZip(project);
    const reimported = await importOverleafZip(exported, project.meta.name);

    expect(reimported.name).toBe('Roundtrip Paper');
    expect(reimported.mainFile).toBe('main.tex');
    expect(reimported.engine).toBe('pdflatex');
    expect(Object.keys(reimported.files).sort()).toEqual(['fig/logo.png', 'main.tex']);
    expect(reimported.files['main.tex'].content).toBe(mainTex);
    expect(reimported.files['fig/logo.png'].isBinary).toBe(true);
    expect(Array.from(reimported.files['fig/logo.png'].content as Uint8Array)).toEqual(
      Array.from(pngBytes),
    );
    expect(reimported.files['fig/logo.png'].hash).toBe(project.files['fig/logo.png'].hash);
  });

  it('does not unwrap nested directories when multiple top-level folders exist', async () => {
    const zipBytes = zipSync({
      'chapters/ch1.tex': strToU8('chapter'),
      'figures/plot.png': new Uint8Array([137, 80, 78, 71]),
      'main.tex': strToU8('\\documentclass{article}\\begin{document}Hi\\end{document}'),
    });

    const imported = await importOverleafZip(zipBytes, 'multi-root');
    expect(Object.keys(imported.files).sort()).toEqual([
      'chapters/ch1.tex',
      'figures/plot.png',
      'main.tex',
    ]);
  });

  it('prefers main.tex with \\begin{document} over preamble.tex containing only \\documentclass', async () => {
    const zipBytes = zipSync({
      'preamble.tex': strToU8('\\documentclass{article}\n\\usepackage{amsmath}\n'),
      'main.tex': strToU8('\\input{preamble}\n\\begin{document}\nHello\n\\end{document}\n'),
    });

    const imported = await importOverleafZip(zipBytes, 'paper.zip');
    expect(imported.mainFile).toBe('main.tex');
    expect(imported.engine).toBe('pdflatex');
  });

  it('throws when archive has no safe valid project files', async () => {
    const zipBytes = zipSync({
      '__MACOSX/._foo.tex': new Uint8Array([1, 2, 3]),
      '../escape.tex': strToU8('nope'),
    });

    await expect(importOverleafZip(zipBytes, 'empty.zip')).rejects.toThrow(/no valid/i);
  });
});
