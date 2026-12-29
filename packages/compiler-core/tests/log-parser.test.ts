import { describe, expect, it } from 'vitest';
import {
  detectBiberRequired,
  detectMissingFont,
  detectRerunNeeded,
  extractAuxCitationSignature,
  parseTexLog,
} from '../src/index.js';

describe('parseTexLog', () => {
  it('parses --file-line-error entries into error diagnostics with normalized file paths', () => {
    const log = [
      'This is pdfTeX, Version 3.141592653-2.6-1.40.26 (TeX Live 2026)',
      '(./main.tex',
      '(./chapters/method.tex',
      './chapters/method.tex:42: Undefined control sequence.',
      'l.42 \\undefinedcmd',
      '                   {arg}',
      ')',
      ')',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toContainEqual({
      severity: 'error',
      file: 'chapters/method.tex',
      line: 42,
      message: 'Undefined control sequence.',
    });
    expect(diagnostics).toHaveLength(1);
  });

  it('normalizes Windows backslashes and leading slashes in file-line-error paths', () => {
    const log = '.\\chapters\\intro.tex:9: Missing $ inserted.\nl.9 foo_bar\n';
    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toEqual([
      {
        severity: 'error',
        file: 'chapters/intro.tex',
        line: 9,
        message: 'Missing $ inserted.',
      },
    ]);
  });

  it('parses LaTeX and Package warnings with input line numbers', () => {
    const log = [
      '(./main.tex',
      "LaTeX Warning: Reference 'fig:1' on page 2 undefined on input line 17.",
      'Package hyperref Warning: Token not allowed in a PDF string',
      "(hyperref)                removing `math shift' on input line 31.",
      ')',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toContainEqual({
      severity: 'warning',
      file: 'main.tex',
      line: 17,
      message: "LaTeX Warning: Reference 'fig:1' on page 2 undefined on input line 17.",
    });
    expect(diagnostics).toContainEqual({
      severity: 'warning',
      file: 'main.tex',
      line: 31,
      message:
        "Package hyperref Warning: Token not allowed in a PDF string removing `math shift' on input line 31.",
    });
  });

  it('tracks nested input file context for warnings without file-line prefix', () => {
    const log = [
      '(./main.tex',
      '(./chapters/results.tex',
      "LaTeX Warning: Citation 'doe2024' on page 3 undefined on input line 55.",
      ')',
      ')',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toEqual([
      {
        severity: 'warning',
        file: 'chapters/results.tex',
        line: 55,
        message: "LaTeX Warning: Citation 'doe2024' on page 3 undefined on input line 55.",
      },
    ]);
  });

  it('attaches an actionable hint for missing XeTeX/fontspec OS fonts', () => {
    const log = [
      '(./main.tex',
      'Package fontspec Error: The font "Times New Roman" cannot be found.',
      'l.5 \\setmainfont{Times New Roman}',
      ')',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('error');
    expect(diagnostics[0].file).toBe('main.tex');
    expect(diagnostics[0].line).toBe(5);
    expect(diagnostics[0].message).toContain('Times New Roman');
    expect(diagnostics[0].hint).toBeDefined();
    expect(diagnostics[0].hint).toMatch(/\.ttf|\.otf/i);
    expect(diagnostics[0].hint).toMatch(/TeX Live/i);
  });

  it('handles multiline fontspec error with file-line-error prefix and continuation line', () => {
    const log = [
      './main.tex:8: Package fontspec Error: The font "Comic Sans MS"',
      '(fontspec)                cannot be found.',
      'l.8 \\setmainfont{Comic Sans MS}',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('error');
    expect(diagnostics[0].file).toBe('main.tex');
    expect(diagnostics[0].line).toBe(8);
    expect(diagnostics[0].message).toContain('Comic Sans MS');
    expect(diagnostics[0].hint).toMatch(/\.ttf|\.otf/i);
  });

  it('attaches an actionable hint when log reports Biber is required', () => {
    const log = [
      'Package biblatex Warning: Please (re)run Biber on the file:',
      '(biblatex)                main',
      '(biblatex)                and rerun LaTeX afterwards.',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].hint).toBeDefined();
    expect(diagnostics[0].hint).toMatch(/backend=bibtex/i);
    expect(diagnostics[0].hint).toMatch(/\.bbl/i);
  });

  it('parses classic bang-prefixed TeX errors without duplicating file-line errors', () => {
    const log = ['! Emergency stop.', '<*> main.tex', 'l.12 \\badmacro'].join('\n');

    const diagnostics = parseTexLog(log, './main.tex');

    expect(diagnostics).toEqual([
      {
        severity: 'error',
        file: 'main.tex',
        line: 12,
        message: 'Emergency stop.',
      },
    ]);
  });

  it('returns an empty list on a clean log', () => {
    const cleanLog = [
      'This is pdfTeX, Version 3.141592653-2.6-1.40.26 (TeX Live 2026)',
      '(./main.tex',
      '[1]',
      ')',
      'Output written on main.pdf (1 page, 12345 bytes).',
    ].join('\n');

    expect(parseTexLog(cleanLog, 'main.tex')).toEqual([]);
  });
});

describe('detectRerunNeeded', () => {
  it.each([
    'LaTeX Warning: Label(s) may have changed. Rerun to get cross-references right.',
    'LaTeX Warning: Label(s) may have changed.',
    "LaTeX Warning: Citation 'smith2020' on page 1 undefined on input line 12.",
    'Package longtable Warning: Table widths have changed. Rerun LaTeX.',
    "Package rerunfilecheck Warning: File `main.out' has changed.\n(rerunfilecheck) Rerun to get outlines right.",
  ])('returns true for rerun message: %s', (log) => {
    expect(detectRerunNeeded(log)).toBe(true);
  });

  it('returns false on clean logs', () => {
    const cleanLog = [
      'This is pdfTeX, Version 3.141592653-2.6-1.40.26 (TeX Live 2026)',
      'Output written on main.pdf (2 pages, 45123 bytes).',
    ].join('\n');
    expect(detectRerunNeeded(cleanLog)).toBe(false);
  });
});

describe('detectMissingFont', () => {
  it('extracts font name from fontspec error message', () => {
    const log = 'Package fontspec Error: The font "Times New Roman" cannot be found.';
    expect(detectMissingFont(log)).toBe('Times New Roman');
  });

  it('extracts font name from wrapped fontspec error message', () => {
    const log = [
      'Package fontspec Error: The font "Fira Code"',
      '(fontspec)                cannot be found.',
    ].join('\n');
    expect(detectMissingFont(log)).toBe('Fira Code');
  });

  it('returns null when no missing font error is present', () => {
    expect(detectMissingFont('Output written on main.pdf (1 page).')).toBeNull();
  });
});

describe('multi-line empty-first-line package errors and warnings', () => {
  it('joins continuation lines for TeX Live 2026 --file-line-error Package fontspec Error with empty first line and attaches font hint', () => {
    const log = [
      '/main.tex:6: Package fontspec Error: ',
      '(fontspec)                The font "NonExistentOSFont" cannot be found.',
      'For immediate help type H <return>.',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('error');
    expect(diagnostics[0].file).toBe('main.tex');
    expect(diagnostics[0].line).toBe(6);
    expect(diagnostics[0].message).toContain('NonExistentOSFont');
    expect(diagnostics[0].hint).toMatch(/\.ttf\/\.otf/i);
  });

  it('joins continuation lines for standalone Package fontspec Warning with empty first line', () => {
    const log = [
      'Package fontspec Warning: ',
      '(fontspec)                Font "SampleFont" does not contain requested Script.',
      '(fontspec)                Falling back to default shaping on input line 12.',
    ].join('\n');

    const diagnostics = parseTexLog(log, 'main.tex');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].file).toBe('main.tex');
    expect(diagnostics[0].line).toBe(12);
    expect(diagnostics[0].message).toContain('SampleFont');
    expect(diagnostics[0].message).toContain('Falling back to default shaping');
  });
});

describe('detectBiberRequired', () => {
  it('returns true when .bcf exists without .bbl', () => {
    expect(detectBiberRequired('Output written on main.pdf.', true, false)).toBe(true);
  });

  it('returns true when log asks to (re)run Biber even if .bbl already exists', () => {
    expect(
      detectBiberRequired(
        'Package biblatex Warning: Please (re)run Biber on the file: main',
        true,
        true,
      ),
    ).toBe(true);
    expect(
      detectBiberRequired(
        'Package biblatex Warning: Please (re)run Biber on the file: main',
        false,
        false,
      ),
    ).toBe(true);
  });

  it('returns false when no .bcf/.bbl mismatch and no Biber prompt', () => {
    expect(detectBiberRequired('Output written on main.pdf.', false, false)).toBe(false);
    expect(detectBiberRequired('Output written on main.pdf.', true, true)).toBe(false);
  });
});

describe('extractAuxCitationSignature', () => {
  it('produces stable deterministic signatures ignoring unrelated \\newlabel lines', () => {
    const auxA = [
      '\\relax',
      '\\citation{knuth1984}',
      '\\newlabel{sec:intro}{{1}{1}}',
      '\\citation{lamport1994,turing1936}',
      '\\bibdata{refs}',
      '\\bibstyle{plain}',
    ].join('\n');

    const auxB = [
      '\\relax',
      '\\newlabel{sec:intro}{{1}{2}}',
      '\\newlabel{fig:arch}{{1}{3}}',
      '\\citation{knuth1984}',
      '\\citation{lamport1994}',
      '\\citation{turing1936}',
      '\\bibdata{refs}',
      '\\bibstyle{plain}',
    ].join('\n');

    const sigA = extractAuxCitationSignature(auxA);
    const sigB = extractAuxCitationSignature(auxB);

    expect(sigA.hasCitations).toBe(true);
    expect(sigB.hasCitations).toBe(true);
    expect(sigA.signature).toBe(sigB.signature);
  });

  it('changes signature when citations, bibdata, or bibstyle change', () => {
    const base = extractAuxCitationSignature(
      ['\\citation{a}', '\\bibdata{refs}', '\\bibstyle{plain}'].join('\n'),
    );
    const addedCite = extractAuxCitationSignature(
      ['\\citation{a}', '\\citation{b}', '\\bibdata{refs}', '\\bibstyle{plain}'].join('\n'),
    );
    const changedData = extractAuxCitationSignature(
      ['\\citation{a}', '\\bibdata{refs,extra}', '\\bibstyle{plain}'].join('\n'),
    );
    const changedStyle = extractAuxCitationSignature(
      ['\\citation{a}', '\\bibdata{refs}', '\\bibstyle{unsrt}'].join('\n'),
    );

    expect(addedCite.signature).not.toBe(base.signature);
    expect(changedData.signature).not.toBe(base.signature);
    expect(changedStyle.signature).not.toBe(base.signature);
  });

  it('reports hasCitations false when aux has no citation entries', () => {
    const result = extractAuxCitationSignature('\\relax\n\\newlabel{sec:1}{{1}{1}}\n');
    expect(result.hasCitations).toBe(false);
    expect(result.signature).toBe('');
  });

  it('deduplicates repeated citations while preserving first-seen order', () => {
    const first = extractAuxCitationSignature(
      '\\citation{alpha}\n\\citation{beta}\n\\citation{alpha}\n',
    );
    const second = extractAuxCitationSignature('\\citation{alpha}\n\\citation{beta}\n');
    const reordered = extractAuxCitationSignature('\\citation{beta}\n\\citation{alpha}\n');

    expect(first.signature).toBe(second.signature);
    expect(reordered.signature).not.toBe(first.signature);
  });
});
