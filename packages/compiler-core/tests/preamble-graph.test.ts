import { describe, expect, it } from 'vitest';
import {
  computePreambleCacheKey,
  extractPreambleDependencyGraph,
  type ProjectFileValue,
  padStrippedPreambleLines,
  sha256Hex,
} from '../src/index.js';

describe('extractPreambleDependencyGraph', () => {
  it('discovers direct and transitive local dependencies in preamble and ignores body inputs and commented/iffalse begin document', () => {
    const main = [
      '\\documentclass[11pt]{thesis}',
      '% \\begin{document}',
      '\\iffalse',
      '\\begin{document}',
      '\\fi',
      '\\usepackage{amsmath, custom}',
      '\\input{config/preamble}',
      '\\begin{document}',
      '\\input{chapters/ch1}',
      '\\end{document}',
    ].join('\n');

    const files: Record<string, ProjectFileValue> = {
      'main.tex': main,
      'thesis.cls': '\\LoadClass{article}\n\\RequirePackage{sub}\n',
      'sub.sty': '\\ProvidesPackage{sub}\n',
      'custom.sty': '\\ProvidesPackage{custom}\n',
      'config/preamble.tex': '\\usepackage{graphicx}\n\\input{config/macros}\n',
      'config/macros.tex': '\\newcommand{\\R}{\\mathbb{R}}\n',
      'chapters/ch1.tex': '\\section{Intro}\n',
    };

    const result = extractPreambleDependencyGraph('main.tex', files);

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;

    const expectedSplitIndex = main.lastIndexOf('\\begin{document}');
    expect(result.splitIndex).toBe(expectedSplitIndex);
    expect(result.splitLine).toBe(8);
    expect(result.preambleSource).toBe(main.slice(0, expectedSplitIndex));
    expect(result.dependencies).toEqual([
      'config/macros.tex',
      'config/preamble.tex',
      'custom.sty',
      'sub.sty',
      'thesis.cls',
    ]);
  });

  it('ignores escaped percent signs when checking comments before \\begin{document}', () => {
    const main = [
      '\\documentclass{article}',
      '\\newcommand{\\pct}{100\\%} % real comment \\begin{document}',
      '\\begin{document}',
      'Body',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('main.tex', { 'main.tex': main });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;
    expect(result.splitLine).toBe(3);
  });

  it('splits at explicit \\endofdump instead of \\begin{document}', () => {
    const main = [
      '\\documentclass{article}',
      '\\usepackage{custom}',
      '\\endofdump',
      '\\input{config/dynamic-late}',
      '\\begin{document}',
      'Hello',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': main,
      'custom.sty': '\\ProvidesPackage{custom}\n',
      'config/dynamic-late.tex': '\\def\\x{1}\n',
    });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;

    expect(result.splitIndex).toBe(main.indexOf('\\endofdump'));
    expect(result.splitLine).toBe(3);
    expect(result.preambleSource).not.toContain('dynamic-late');
    expect(result.dependencies).toEqual(['custom.sty']);
  });

  it('resolves dependencies relative to mainFileDir before project root', () => {
    const main = [
      '\\documentclass{paper}',
      '\\input{defs}',
      '\\begin{document}',
      'Hi',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('paper/main.tex', {
      'paper/main.tex': main,
      'paper/paper.cls': '\\ProvidesClass{paper}\n',
      'defs.tex': '\\newcommand{\\foo}{bar}\n',
    });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;
    expect(result.dependencies).toEqual(['defs.tex', 'paper/paper.cls']);
  });

  it('prefers mainFileDir over the including file directory when resolving bare \\input paths', () => {
    const main = [
      '\\documentclass{article}',
      '\\input{sections/setup}',
      '\\begin{document}',
      'Hi',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('paper/main.tex', {
      'paper/main.tex': main,
      'paper/sections/setup.tex': '\\input{macros}\n',
      'paper/macros.tex': '\\newcommand{\\fromMain}{1}\n',
      'paper/sections/macros.tex': '\\newcommand{\\fromSibling}{2}\n',
    });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;
    expect(result.dependencies).toEqual(['paper/macros.tex', 'paper/sections/setup.tex']);
  });

  it('does not misbalance \\iffalse blocks containing non-\\fi \\if* macros', () => {
    const main = [
      '\\documentclass{article}',
      '\\iffalse',
      '\\ifdef{\\foo}{yes}{no}',
      '\\ifundef{\\foo}{yes}{no}',
      '\\ifcsdef{foo}{yes}{no}',
      '\\ifblank{x}{yes}{no}',
      '\\ifstrempty{x}{yes}{no}',
      '\\ifstrequal{a}{b}{yes}{no}',
      '\\ifbool{flag}{yes}{no}',
      '\\ifboolexpr{test}{yes}{no}',
      '\\ifnumequal{1}{1}{yes}{no}',
      '\\ifnumcomp{1}{<}{2}{yes}{no}',
      '\\ifdimequal{1pt}{1pt}{yes}{no}',
      '\\ifdimcomp{1pt}{<}{2pt}{yes}{no}',
      '\\ifpackageloaded{amsmath}{yes}{no}',
      '\\ifclassloaded{article}{yes}{no}',
      '\\iffileexists{foo.tex}{yes}{no}',
      '\\fi',
      '\\usepackage{after}',
      '\\begin{document}',
      'Body',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': main,
      'after.sty': '\\ProvidesPackage{after}\n',
    });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;
    expect(result.splitLine).toBe(20);
    expect(result.dependencies).toEqual(['after.sty']);
  });

  it('continues scanning main preamble after recursing into a dependency longer than main.tex', () => {
    const main = [
      '\\documentclass{bigclass}',
      '\\usepackage{custom}',
      '\\input{config/preamble}',
      '\\begin{document}',
      'Hi',
      '\\end{document}',
    ].join('\n');

    const longClass = `${'\\ProvidesClass{bigclass}\n'}${'% padding comment line\n'.repeat(3)}\\RequirePackage{sub}\n`;

    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': main,
      'bigclass.cls': longClass,
      'sub.sty': '\\ProvidesPackage{sub}\n',
      'custom.sty': '\\ProvidesPackage{custom}\n',
      'config/preamble.tex': '\\newcommand{\\x}{1}\n',
    });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;
    expect(result.dependencies).toEqual([
      'bigclass.cls',
      'config/preamble.tex',
      'custom.sty',
      'sub.sty',
    ]);
  });

  it('detects dynamic \\input inside a transitive preamble dependency (Review Focus #1)', () => {
    const main = [
      '\\documentclass{article}',
      '\\input{preamble}',
      '\\begin{document}',
      'Hi',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': main,
      'preamble.tex': '\\input{\\chaptervar}\n',
    });

    expect(result.cacheable).toBe(false);
    if (result.cacheable) return;
    expect(result.reason).toBe('dynamic-input');
  });

  it('returns missing-main-file when mainFile is absent', () => {
    expect(extractPreambleDependencyGraph('missing.tex', {})).toEqual({
      cacheable: false,
      reason: 'missing-main-file',
      detail: 'missing.tex',
    });
  });

  it('returns no-begin-document when \\begin{document} is missing', () => {
    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': '\\documentclass{article}\n\\newcommand{\\a}{1}\n',
    });

    expect(result).toEqual({
      cacheable: false,
      reason: 'no-begin-document',
    });
  });

  it('terminates cleanly on cyclic .sty/.cls/\\input dependencies (Review Focus #1)', () => {
    const main = [
      '\\documentclass{article}',
      '\\usepackage{a}',
      '\\begin{document}',
      'Hello',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': main,
      'a.sty': '\\RequirePackage{b}\n',
      'b.sty': '\\RequirePackage{a}\n',
    });

    expect(result.cacheable).toBe(true);
    if (!result.cacheable) return;
    expect(result.dependencies).toEqual(['a.sty', 'b.sty']);
  });

  it('bypasses caching on dynamic \\input{\\mypreamble} macro path (Review Focus #1)', () => {
    const main = [
      '\\documentclass{article}',
      '\\newcommand{\\mypreamble}{config/alt}',
      '\\input{\\mypreamble}',
      '\\begin{document}',
      'Hello',
      '\\end{document}',
    ].join('\n');

    const result = extractPreambleDependencyGraph('main.tex', {
      'main.tex': main,
      'config/alt.tex': '\\usepackage{amsmath}\n',
    });

    expect(result.cacheable).toBe(false);
    if (result.cacheable) return;
    expect(result.reason).toBe('dynamic-input');
  });

  it('invalidates preambleCacheKey transitively when an included preamble or class changes while ignoring body edits (Review Focus #2)', async () => {
    const buildKey = async (files: Record<string, string>) => {
      const graph = extractPreambleDependencyGraph('main.tex', files);
      expect(graph.cacheable).toBe(true);
      if (!graph.cacheable) throw new Error('expected cacheable');

      const depHashes = await Promise.all(
        graph.dependencies.map(
          async (dep): Promise<[string, string]> => [dep, await sha256Hex(files[dep])],
        ),
      );

      return computePreambleCacheKey({
        runtimeKey: 'tl2026-r1',
        engine: 'pdflatex',
        mainFileDir: '',
        splitLine: graph.splitLine,
        preambleSource: graph.preambleSource,
        depHashes,
      });
    };

    const baseFiles = {
      'main.tex': [
        '\\documentclass{thesis}',
        '\\input{preamble}',
        '\\begin{document}',
        '\\input{chapters/ch1}',
        '\\end{document}',
      ].join('\n'),
      'thesis.cls': '\\LoadClass{article}\n\\newcommand{\\school}{MIT}\n',
      'preamble.tex': '\\usepackage{amsmath}\n',
      'chapters/ch1.tex': 'Draft one.\n',
    };

    const baseKey = await buildKey(baseFiles);
    const bodyEditedKey = await buildKey({
      ...baseFiles,
      'chapters/ch1.tex': 'Draft two with major body rewrite.\n',
    });
    const preambleEditedKey = await buildKey({
      ...baseFiles,
      'preamble.tex': '\\usepackage{amsmath,amssymb}\n',
    });
    const classEditedKey = await buildKey({
      ...baseFiles,
      'thesis.cls': '\\LoadClass{article}\n\\newcommand{\\school}{ETH}\n',
    });

    expect(bodyEditedKey).toBe(baseKey);
    expect(preambleEditedKey).not.toBe(baseKey);
    expect(classEditedKey).not.toBe(baseKey);
  });
});

describe('padStrippedPreambleLines', () => {
  it('preserves exact 1-based line numbers for \\begin{document} and all subsequent lines (Review Focus #2)', () => {
    const source = [
      '\\documentclass{article}',
      '\\usepackage{amsmath}',
      '\\newcommand{\\x}{1}',
      '\\begin{document}',
      'Line five',
      'Line six error here',
      '\\end{document}',
    ].join('\n');

    const splitIndex = source.indexOf('\\begin{document}');
    const padded = padStrippedPreambleLines(source, splitIndex);

    const originalLines = source.split('\n');
    const paddedLines = padded.split('\n');

    expect(paddedLines).toHaveLength(originalLines.length);
    expect(paddedLines.slice(0, 3)).toEqual(['%', '%', '%']);
    expect(paddedLines.slice(3)).toEqual(originalLines.slice(3));
    expect(paddedLines.indexOf('\\begin{document}') + 1).toBe(4);
    expect(paddedLines.indexOf('Line six error here') + 1).toBe(6);
  });

  it('preserves line numbers when source uses CRLF endings', () => {
    const source =
      '\\documentclass{article}\r\n\\usepackage{booktabs}\r\n\\begin{document}\r\nHi\r\n';
    const splitIndex = source.indexOf('\\begin{document}');
    const padded = padStrippedPreambleLines(source, splitIndex);

    expect(padded).toBe('%\n%\n\\begin{document}\r\nHi\r\n');
  });
});
