import { describe, expect, it } from 'vitest';
import {
  decodeProjectFileBytes,
  detectProjectEngine,
  detectProjectMainFile,
  parseTexMagicComments,
} from '../src/services/project-detect.js';
import type { ProjectFileEntry } from '../src/store/project-db.js';

function textEntry(content: string): ProjectFileEntry {
  return { content, hash: 'h', isBinary: false };
}

function binaryEntry(bytes: Uint8Array): ProjectFileEntry {
  return { content: bytes, hash: 'h', isBinary: true };
}

describe('parseTexMagicComments', () => {
  it('parses program and root magic comments case-insensitively with flexible spacing', () => {
    expect(parseTexMagicComments('% !TEX program = xelatex\n\\documentclass{article}\n')).toEqual({
      program: 'xelatex',
    });

    expect(
      parseTexMagicComments('%!TeX   Program = PDFLATEX  \n% !TEX   root =  ../main.tex \n'),
    ).toEqual({
      program: 'pdflatex',
      root: '../main.tex',
    });

    expect(
      parseTexMagicComments('\n% regular comment\n% !TEX root = paper.tex\n\\section{Intro}\n'),
    ).toEqual({
      root: 'paper.tex',
    });
  });

  it('ignores unsupported programs and stops at the first non-comment line or line 20', () => {
    expect(
      parseTexMagicComments(
        '\\documentclass{article}\n% !TEX program = xelatex\n% !TEX root = other.tex\n',
      ),
    ).toEqual({});

    expect(parseTexMagicComments('% !TEX program = lualatex\n')).toEqual({});

    const twentyComments = Array.from({ length: 20 }, (_, i) => `% line ${i + 1}`).join('\n');
    expect(parseTexMagicComments(`${twentyComments}\n% !TEX program = xelatex\n`)).toEqual({});
  });
});

describe('detectProjectMainFile', () => {
  it('resolves a valid % !TEX root relative to the declaring file', () => {
    const files: Record<string, ProjectFileEntry> = {
      'chapters/intro.tex': textEntry('% !TEX root = ../thesis.tex\n\\section{Intro}\n'),
      'main.tex': textEntry(
        '\\documentclass{article}\n\\begin{document}\nOther\n\\end{document}\n',
      ),
      'thesis.tex': textEntry(
        '\\documentclass{book}\n\\begin{document}\n\\include{chapters/intro}\n\\end{document}\n',
      ),
    };

    expect(detectProjectMainFile(files)).toBe('thesis.tex');
  });

  it('normalizes ./ and nested ../ segments and falls back when target is missing or escapes root', () => {
    const missingTarget: Record<string, ProjectFileEntry> = {
      'chapters/intro.tex': textEntry('% !TEX root = ../missing.tex\n\\section{Intro}\n'),
      'main.tex': textEntry('\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n'),
    };
    expect(detectProjectMainFile(missingTarget)).toBe('main.tex');

    const escapingTarget: Record<string, ProjectFileEntry> = {
      'chapters/intro.tex': textEntry('% !TEX root = ../../main.tex\n\\section{Intro}\n'),
      'paper.tex': textEntry('\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n'),
    };
    expect(detectProjectMainFile(escapingTarget)).toBe('paper.tex');

    const nestedValid: Record<string, ProjectFileEntry> = {
      'sections/part1/intro.tex': textEntry('% !TEX root = ./../../root.tex\n\\section{Intro}\n'),
      'root.tex': textEntry('\\input{preamble}\n'),
      'other.tex': textEntry('\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n'),
    };
    expect(detectProjectMainFile(nestedValid)).toBe('root.tex');
  });

  it('falls back to documentclass/begin{document}/main.tex heuristics when no magic root applies', () => {
    const files: Record<string, ProjectFileEntry> = {
      'preamble.tex': textEntry('\\documentclass{article}\n'),
      'sub/main.tex': textEntry('\\begin{document}\nSub\n\\end{document}\n'),
      'appendix.tex': textEntry(
        '\\documentclass{article}\n\\begin{document}\nApp\n\\end{document}\n',
      ),
      'main.tex': textEntry('\\documentclass{article}\n\\begin{document}\nMain\n\\end{document}\n'),
    };

    expect(detectProjectMainFile(files)).toBe('main.tex');
  });
});

describe('detectProjectEngine', () => {
  it('honors % !TEX program on mainFile or other tex files before package heuristics', () => {
    const forcePdf: Record<string, ProjectFileEntry> = {
      'main.tex': textEntry(
        '% !TEX program = pdflatex\n\\documentclass{article}\n\\usepackage{fontspec}\n\\begin{document}\nHi\n\\end{document}\n',
      ),
      'chapters/ch1.tex': textEntry('% !TEX program = xelatex\n\\section{One}\n'),
    };
    expect(detectProjectEngine(forcePdf, 'main.tex')).toBe('pdflatex');

    const forceXe: Record<string, ProjectFileEntry> = {
      'paper.tex': textEntry(
        '% !TEX program = xelatex\n\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n',
      ),
    };
    expect(detectProjectEngine(forceXe)).toBe('xelatex');
  });

  it('falls back to fontspec/unicode-math/polyglossia/xeCJK/setmainfont detection', () => {
    const withUnicodeMath: Record<string, ProjectFileEntry> = {
      'main.tex': textEntry(
        '\\documentclass{article}\n\\usepackage{unicode-math}\n\\begin{document}\n$x$\n\\end{document}\n',
      ),
    };
    expect(detectProjectEngine(withUnicodeMath, 'main.tex')).toBe('xelatex');

    const withCommentedFontspec: Record<string, ProjectFileEntry> = {
      'main.tex': textEntry(
        '\\documentclass{article}\n% \\usepackage{fontspec}\n\\begin{document}\nHi\n\\end{document}\n',
      ),
    };
    expect(detectProjectEngine(withCommentedFontspec, 'main.tex')).toBe('pdflatex');

    const withSetMainFontInStyle: Record<string, ProjectFileEntry> = {
      'main.tex': textEntry(
        '\\documentclass{article}\n\\usepackage{custom}\n\\begin{document}\nHi\n\\end{document}\n',
      ),
      'custom.sty': textEntry('\\setmainfont{Libertinus Serif}\n'),
    };
    expect(detectProjectEngine(withSetMainFontInStyle, 'main.tex')).toBe('xelatex');
  });
});

describe('decodeProjectFileBytes', () => {
  it('treats binary extensions and NUL-byte payloads as binary', () => {
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const pdfBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    const ttfBytes = new Uint8Array([0, 1, 0, 0, 0, 15]);
    const nulInTex = new TextEncoder().encode('\\section{Hi}\0');

    expect(decodeProjectFileBytes('fig/logo.png', pngBytes)).toEqual({
      isBinary: true,
      content: pngBytes,
    });
    expect(decodeProjectFileBytes('doc.pdf', pdfBytes)).toEqual({
      isBinary: true,
      content: pdfBytes,
    });
    expect(decodeProjectFileBytes('fonts/Body.ttf', ttfBytes)).toEqual({
      isBinary: true,
      content: ttfBytes,
    });
    expect(decodeProjectFileBytes('weird.tex', nulInTex)).toEqual({
      isBinary: true,
      content: nulInTex,
    });
  });

  it('decodes valid UTF-8 text including multi-byte Unicode characters', () => {
    const texSource = '\\section{Résumé — αβγ 日本語}\n';
    const bibSource = '@article{knuth1984, title={The {\\TeX}book}, author={Knuth, Donald E.}}\n';

    const texDecoded = decodeProjectFileBytes('main.tex', new TextEncoder().encode(texSource));
    const bibDecoded = decodeProjectFileBytes('refs.bib', new TextEncoder().encode(bibSource));

    expect(texDecoded).toEqual({ isBinary: false, content: texSource });
    expect(bibDecoded).toEqual({ isBinary: false, content: bibSource });
  });

  it('treats invalid UTF-8 on unknown extensions as binary and on known text extensions as text', () => {
    const invalidUtf8 = new Uint8Array([0xff, 0xfe, 0x41]);
    expect(decodeProjectFileBytes('data.bin', invalidUtf8)).toEqual({
      isBinary: true,
      content: invalidUtf8,
    });

    const texInvalid = decodeProjectFileBytes('legacy.tex', invalidUtf8);
    expect(texInvalid.isBinary).toBe(false);
    expect(typeof texInvalid.content).toBe('string');
  });

  it('ignores binary files when detecting mainFile', () => {
    const files: Record<string, ProjectFileEntry> = {
      'figure.png': binaryEntry(new Uint8Array([1, 2, 3])),
      'notes.tex': textEntry('\\section{Notes}\n'),
    };
    expect(detectProjectMainFile(files)).toBe('notes.tex');
  });
});
