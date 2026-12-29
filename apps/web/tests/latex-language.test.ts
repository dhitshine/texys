import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorState } from '@codemirror/state';
import { highlightTree, tags } from '@lezer/highlight';
import { describe, expect, it } from 'vitest';
import { latexLanguage } from '../src/components/latex-language';

interface StyledSpan {
  text: string;
  classes: string;
}

const probeStyle = HighlightStyle.define([
  { tag: tags.comment, class: 'tok-comment' },
  { tag: tags.keyword, class: 'tok-keyword' },
  { tag: tags.heading, class: 'tok-heading' },
  { tag: tags.macroName, class: 'tok-command' },
  { tag: tags.escape, class: 'tok-escape' },
  { tag: tags.className, class: 'tok-env' },
  { tag: tags.processingInstruction, class: 'tok-math-delim' },
  { tag: tags.variableName, class: 'tok-math' },
  { tag: tags.operator, class: 'tok-operator' },
  { tag: tags.bracket, class: 'tok-bracket' },
  { tag: tags.number, class: 'tok-number' },
]);

function tokenize(source: string): StyledSpan[] {
  const tree = latexLanguage.parser.parse(source);
  const spans: StyledSpan[] = [];
  highlightTree(tree, probeStyle, (from, to, classes) => {
    spans.push({ text: source.slice(from, to), classes });
  });
  return spans;
}

function classFor(spans: StyledSpan[], text: string): string | undefined {
  return spans.find((span) => span.text === text)?.classes;
}

describe('latexLanguage (MIT StreamLanguage)', () => {
  it('tokenizes % comments while respecting escaped \\% and \\\\%', () => {
    const spans = tokenize('100\\% real % trailing comment\n\\\\ % after break');
    expect(classFor(spans, '\\%')).toBe('tok-escape');
    expect(classFor(spans, 'real')).toBeUndefined();
    expect(classFor(spans, '% trailing comment')).toBe('tok-comment');
    expect(classFor(spans, '\\\\')).toBe('tok-escape');
    expect(classFor(spans, '% after break')).toBe('tok-comment');
  });

  it('tokenizes structural keywords, section commands, generic commands, and env names', () => {
    const spans = tokenize(
      '\\documentclass{article}\n\\usepackage{amsmath}\n\\begin{equation}\n\\section{Intro}\n\\alpha + 2\n\\end{equation}',
    );
    expect(classFor(spans, '\\documentclass')).toBe('tok-keyword');
    expect(classFor(spans, '\\usepackage')).toBe('tok-keyword');
    expect(classFor(spans, '\\begin')).toBe('tok-keyword');
    expect(classFor(spans, '\\end')).toBe('tok-keyword');
    expect(classFor(spans, 'equation')).toBe('tok-env');
    expect(classFor(spans, '\\section')).toBe('tok-heading');
    expect(classFor(spans, '\\alpha')).toBe('tok-command');
    expect(classFor(spans, '2')).toBe('tok-number');
  });

  it('tokenizes inline $...$, display $$...$$ math mode, and braces/brackets', () => {
    const source = 'Text $x + 1$ and $$y^2$$ with [opt]{arg}';
    const spans = tokenize(source);
    expect(classFor(spans, '$')).toBe('tok-math-delim');
    expect(classFor(spans, 'x')).toBe('tok-math');
    expect(classFor(spans, '+')).toBe('tok-operator');
    expect(classFor(spans, '1')).toBe('tok-number');
    expect(classFor(spans, '$$')).toBe('tok-math-delim');
    expect(classFor(spans, 'y')).toBe('tok-math');
    expect(classFor(spans, '^')).toBe('tok-operator');
    expect(classFor(spans, '2')).toBe('tok-number');
    expect(classFor(spans, '[')).toBe('tok-bracket');
    // highlightTree merges adjacent tokens sharing the same class (`]` + `{`)
    expect(classFor(spans, ']{')).toBe('tok-bracket');
    expect(classFor(spans, '}')).toBe('tok-bracket');
    expect(classFor(spans, 'Text')).toBeUndefined();
    expect(classFor(spans, 'and')).toBeUndefined();
  });

  it('treats verbatim contents as non-math text until matching \\end{verbatim}', () => {
    const spans = tokenize('\\begin{verbatim}\n$x + %\n\\end{verbatim}\nplain');
    expect(classFor(spans, '$x + %')).toBe('tok-comment');
    expect(classFor(spans, '\\end')).toBe('tok-keyword');
    expect(classFor(spans, 'plain')).toBeUndefined();
  });

  it('configures % as line comment token and mounts cleanly in EditorState', () => {
    const state = EditorState.create({
      doc: '\\section{Hello}\n',
      extensions: [latexLanguage, syntaxHighlighting(probeStyle)],
    });
    expect(state.languageDataAt('commentTokens', 0)).toEqual([{ line: '%' }]);
  });

  it('does not depend on AGPL codemirror-lang-latex in apps/web/package.json', () => {
    const pkgPath = resolve(process.cwd(), 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.dependencies?.['codemirror-lang-latex']).toBeUndefined();
    expect(pkg.devDependencies?.['codemirror-lang-latex']).toBeUndefined();
  });
});
