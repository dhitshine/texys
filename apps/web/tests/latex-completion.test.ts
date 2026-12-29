// @vitest-environment jsdom

import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createLatexCompletionSource,
  extractLatexProjectSymbols,
  findNearestUnclosedEnvironment,
  isInsideLatexComment,
  isLatexCompletionFile,
} from '../src/components/latex-completion';
import type { ProjectFileEntry } from '../src/store/project-db';

beforeAll(() => {
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = () =>
      ({ length: 0, item: () => null }) as unknown as DOMRectList;
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = () =>
      ({
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
  }
});

function textEntry(content: string): ProjectFileEntry {
  return { content, hash: 'test-hash', isBinary: false };
}

function binaryEntry(): ProjectFileEntry {
  return { content: new Uint8Array([1, 2, 3]), hash: 'bin-hash', isBinary: true };
}

function queryCompletion(
  doc: string,
  pos: number,
  options: {
    files?: Record<string, ProjectFileEntry>;
    activePath?: string | null;
    explicit?: boolean;
  } = {},
) {
  const source = createLatexCompletionSource({
    getProjectFiles: () => options.files ?? {},
    getActivePath: () => (options.activePath === undefined ? 'main.tex' : options.activePath),
  });
  const state = EditorState.create({ doc, selection: { anchor: pos } });
  const ctx = new CompletionContext(state, pos, options.explicit ?? false);
  return source(ctx);
}

describe('latex-completion', () => {
  it('detects comments accurately while ignoring escaped percent signs', () => {
    expect(isInsideLatexComment('Hello % comment', 10)).toBe(true);
    expect(isInsideLatexComment('100\\% accurate', 10)).toBe(false);
    expect(isInsideLatexComment('line break \\\\% comment', 16)).toBe(true);
    expect(isInsideLatexComment('no comment here', 5)).toBe(false);
  });

  it('extracts labels, citations, custom commands, environments, and categorized files', () => {
    const files: Record<string, ProjectFileEntry> = {
      'main.tex': textEntry(
        '\\input{chapters/intro}\n\\label{sec:main}\n% \\label{sec:commented}\n',
      ),
      'chapters/intro.tex': textEntry(
        '\\section{Intro}\n\\label{sec:intro}\n\\bibitem{manual2026} Manual.\n',
      ),
      'custom.sty': textEntry(
        '\\newcommand{\\texys}{\\textsc{TeXys}}\n\\newcommand{\\pair}[2]{(#1,#2)}\n\\DeclareMathOperator*{\\argmax}{arg\\,max}\n\\newenvironment{keyinsight}{}{}\n',
      ),
      'myclass.cls': textEntry('\\ProvidesClass{myclass}\n'),
      'refs.bib': textEntry(
        '@preamble{"ignored"}\n@article{knuth1984texbook,\n  title = {The {TeX}book},\n  author = {Knuth}\n}\n@book{lamport1994latex,\n  title = "LaTeX: A Document Preparation System"\n}\n',
      ),
      'figures/plot.png': binaryEntry(),
      'figures/diagram.pdf': binaryEntry(),
    };

    const symbols = extractLatexProjectSymbols(files);
    expect(symbols.labels.map((l) => l.name)).toEqual(['sec:intro', 'sec:main']);
    expect(symbols.citations).toEqual([
      {
        key: 'knuth1984texbook',
        entryType: 'article',
        file: 'refs.bib',
        title: 'The TeXbook',
      },
      {
        key: 'lamport1994latex',
        entryType: 'book',
        file: 'refs.bib',
        title: 'LaTeX: A Document Preparation System',
      },
      {
        key: 'manual2026',
        entryType: 'bibitem',
        file: 'chapters/intro.tex',
      },
    ]);
    expect(symbols.customCommands).toEqual([
      { name: '\\argmax', argCount: 0, file: 'custom.sty' },
      { name: '\\pair', argCount: 2, file: 'custom.sty' },
      { name: '\\texys', argCount: 0, file: 'custom.sty' },
    ]);
    expect(symbols.customEnvironments).toEqual([{ name: 'keyinsight', file: 'custom.sty' }]);
    expect(symbols.texFiles).toEqual(['chapters/intro.tex', 'main.tex']);
    expect(symbols.bibFiles).toEqual(['refs.bib']);
    expect(symbols.imageFiles).toEqual(['figures/diagram.pdf', 'figures/plot.png']);
    expect(symbols.styFiles).toEqual(['custom.sty']);
    expect(symbols.clsFiles).toEqual(['myclass.cls']);
  });

  it('completes built-in and custom commands and suppresses single backslash unless explicit', () => {
    const files = {
      'custom.sty': textEntry('\\newcommand{\\texys}{TeXys}\n\\newcommand{\\pair}[2]{#1#2}\n'),
    };

    expect(queryCompletion('\\', 1, { files, explicit: false })).toBeNull();

    const explicitRes = queryCompletion('\\', 1, { files, explicit: true });
    expect(explicitRes).not.toBeNull();
    expect(explicitRes!.options.some((o) => o.label === '\\section')).toBe(true);
    expect(explicitRes!.options.some((o) => o.label === '\\texys')).toBe(true);

    const typedRes = queryCompletion('\\se', 3, { files });
    expect(typedRes).not.toBeNull();
    expect(typedRes!.from).toBe(0);
    expect(typedRes!.options.some((o) => o.label === '\\section')).toBe(true);
    expect(typedRes!.options.some((o) => o.label === '\\pair')).toBe(true);

    // Suppresses inside comments and non-TeX files
    expect(queryCompletion('% \\se', 5, { files })).toBeNull();
    expect(queryCompletion('\\se', 3, { files, activePath: 'refs.bib' })).toBeNull();
    expect(isLatexCompletionFile('refs.bib')).toBe(false);
    expect(isLatexCompletionFile('chapters/intro.tex')).toBe(true);
  });

  it('completes \\begin{env} into matched blocks and prioritizes nearest unclosed env for \\end{...}', () => {
    const doc = '\\begin{document}\n\\begin{align}\n  x = 1\n\\end{';
    expect(findNearestUnclosedEnvironment(doc.slice(0, doc.lastIndexOf('\\end{')))).toBe('align');

    const endRes = queryCompletion(doc, doc.length);
    expect(endRes).not.toBeNull();
    expect(endRes!.options[0]?.label).toBe('align');
    expect(endRes!.options[0]?.boost).toBe(99);

    // Applying a \begin{itemize} completion expands into \begin{itemize}...\item...\end{itemize}
    const beginDoc = '\\begin{item}';
    const cursorPos = '\\begin{item'.length;
    const beginRes = queryCompletion(beginDoc, cursorPos);
    expect(beginRes).not.toBeNull();
    const itemizeOption = beginRes!.options.find((o) => o.label === 'itemize');
    expect(itemizeOption).toBeDefined();

    const host = document.createElement('div');
    const view = new EditorView({
      state: EditorState.create({ doc: beginDoc, selection: { anchor: cursorPos } }),
      parent: host,
    });
    if (typeof itemizeOption!.apply === 'function') {
      itemizeOption!.apply(view, itemizeOption!, beginRes!.from, cursorPos);
    }
    expect(view.state.doc.toString()).toBe('\\begin{itemize}\n  \\item \n\\end{itemize}');
    view.destroy();
  });

  it('completes labels from project files and live unsaved buffer, including comma lists', () => {
    const files = {
      'chapters/intro.tex': textEntry('\\label{sec:intro}\n'),
    };
    const liveDoc = '\\label{eq:live}\nSee \\cref{sec:intro,eq:';
    const res = queryCompletion(liveDoc, liveDoc.length, { files, activePath: 'main.tex' });
    expect(res).not.toBeNull();
    expect(res!.from).toBe(liveDoc.lastIndexOf('eq:'));
    expect(res!.options.map((o) => o.label)).toEqual(['eq:live', 'sec:intro']);
  });

  it('completes BibTeX and bibitem citations with optional args and comma-separated keys', () => {
    const files = {
      'refs.bib': textEntry(
        '@article{knuth1984, title={TeXbook}}\n@book{lamport1994, title={LaTeX}}\n',
      ),
    };
    const doc = 'As shown \\citep[Ch.~2]{knuth1984, lam';
    const res = queryCompletion(doc, doc.length, { files });
    expect(res).not.toBeNull();
    expect(res!.from).toBe(doc.lastIndexOf('lam'));
    expect(res!.options.map((o) => o.label)).toEqual(['knuth1984', 'lamport1994']);
    expect(res!.options[0]?.detail).toBe('TeXbook');
  });

  it('completes project files for \\input, \\includegraphics, \\bibliography, \\addbibresource, \\usepackage, and \\documentclass', () => {
    const files = {
      'main.tex': textEntry(''),
      'chapters/intro.tex': textEntry(''),
      'refs.bib': textEntry(''),
      'custom.sty': textEntry(''),
      'thesis.cls': textEntry(''),
      'img/arch.png': binaryEntry(),
    };

    const inputRes = queryCompletion('\\input{ch', '\\input{ch'.length, {
      files,
      activePath: 'main.tex',
    });
    expect(inputRes!.options.map((o) => o.label)).toContain('chapters/intro');

    const imgRes = queryCompletion(
      '\\includegraphics[width=0.5\\linewidth]{img/',
      '\\includegraphics[width=0.5\\linewidth]{img/'.length,
      { files },
    );
    expect(imgRes!.options.map((o) => o.label)).toEqual(['img/arch.png']);

    const bibRes = queryCompletion('\\bibliography{re', '\\bibliography{re'.length, { files });
    expect(bibRes!.options.map((o) => o.label)).toEqual(['refs']);

    const biblatexRes = queryCompletion('\\addbibresource{re', '\\addbibresource{re'.length, {
      files,
    });
    expect(biblatexRes!.options.map((o) => o.label)).toEqual(['refs.bib']);

    const pkgRes = queryCompletion('\\usepackage{amsmath,cu', '\\usepackage{amsmath,cu'.length, {
      files,
    });
    expect(pkgRes!.options[0]?.label).toBe('custom');
    expect(pkgRes!.options.some((o) => o.label === 'graphicx')).toBe(true);

    const clsRes = queryCompletion('\\documentclass[11pt]{th', '\\documentclass[11pt]{th'.length, {
      files,
    });
    expect(clsRes!.options[0]?.label).toBe('thesis');
    expect(clsRes!.options.some((o) => o.label === 'article')).toBe(true);
  });

  it('ignores LaTeX line breaks (\\\\) while allowing commands after line breaks (\\\\\\cmd)', () => {
    const files = { 'chapters/intro.tex': textEntry('\\label{sec:intro}\n') };
    expect(queryCompletion('a &= b \\\\x', 'a &= b \\\\x'.length, { files })).toBeNull();
    expect(queryCompletion('Row 1 \\\\begin{', 'Row 1 \\\\begin{'.length, { files })).toBeNull();
    expect(queryCompletion('Row 1 \\\\ref{', 'Row 1 \\\\ref{'.length, { files })).toBeNull();

    const afterLineBreak = queryCompletion('a &= b \\\\\\se', 'a &= b \\\\\\se'.length, { files });
    expect(afterLineBreak).not.toBeNull();
    expect(afterLineBreak!.from).toBe('a &= b \\\\'.length);
    expect(afterLineBreak!.options.some((o) => o.label === '\\section')).toBe(true);
  });

  it('evaluates long closed comma lists in linear time without regex backtracking', () => {
    const keys = Array.from({ length: 30 }, (_, i) => `ref${i}`).join(',  ');
    const longClosedLine = `See \\cite{${keys}} and more prose text here`;
    const started = performance.now();
    const res = queryCompletion(longClosedLine, longClosedLine.length);
    const elapsed = performance.now() - started;
    expect(res).toBeNull();
    expect(elapsed).toBeLessThan(20);
  });

  it('handles description env, alreadyHasEnd, mid-word env completion, \\end brace consumption, and comma-space validFor', () => {
    const files = { 'refs.bib': textEntry('@article{k1, title={One}}\n') };
    const citeComma = queryCompletion('\\cite{k1,', '\\cite{k1,'.length, { files });
    expect(citeComma).not.toBeNull();
    expect((citeComma!.validFor as RegExp).test(' ')).toBe(false);

    // description env expands with \item[label]
    const host = document.createElement('div');
    const descDoc = '\\begin{desc}';
    const descPos = '\\begin{desc'.length;
    const descRes = queryCompletion(descDoc, descPos)!;
    const descOpt = descRes.options.find((o) => o.label === 'description')!;
    const descView = new EditorView({
      state: EditorState.create({ doc: descDoc, selection: { anchor: descPos } }),
      parent: host,
    });
    if (typeof descOpt.apply === 'function') {
      descOpt.apply(descView, descOpt, descRes.from, descPos);
    }
    expect(descView.state.doc.toString()).toBe(
      '\\begin{description}\n  \\item[label] \n\\end{description}',
    );
    descView.destroy();

    // mid-word cursor inside \begin{al|ign} with existing \end{align} does not duplicate \end
    const existingDoc = '\\begin{alfoo}\n  x = 1\n\\end{align}';
    const existingPos = '\\begin{al'.length;
    const existingRes = queryCompletion(existingDoc, existingPos)!;
    const alignOpt = existingRes.options.find((o) => o.label === 'align')!;
    const existingView = new EditorView({
      state: EditorState.create({ doc: existingDoc, selection: { anchor: existingPos } }),
      parent: host,
    });
    if (typeof alignOpt.apply === 'function') {
      alignOpt.apply(existingView, alignOpt, existingRes.from, existingPos);
    }
    expect(existingView.state.doc.toString()).toBe('\\begin{align}\n  x = 1\n\\end{align}');
    existingView.destroy();

    // \end{al|ign} replaces cleanly and consumes trailing brace
    const endDoc = '\\begin{align}\n\\end{alfoo}';
    const endPos = '\\begin{align}\n\\end{al'.length;
    const endRes = queryCompletion(endDoc, endPos)!;
    const endAlignOpt = endRes.options.find((o) => o.label === 'align')!;
    const endView = new EditorView({
      state: EditorState.create({ doc: endDoc, selection: { anchor: endPos } }),
      parent: host,
    });
    if (typeof endAlignOpt.apply === 'function') {
      endAlignOpt.apply(endView, endAlignOpt, endRes.from, endPos);
    }
    expect(endView.state.doc.toString()).toBe('\\begin{align}\n\\end{align}');
    endView.destroy();

    // activePath: null does not inject synthetic current.tex into texFiles
    const nullPathSymbols = extractLatexProjectSymbols({}, { path: null, content: '\\label{x}' });
    expect(nullPathSymbols.texFiles).toEqual([]);
    expect(nullPathSymbols.labels).toEqual([{ name: 'x', file: 'current.tex' }]);

    // Nested \begin{itemize} inside an outer \begin{itemize}...\end{itemize} still expands its own block
    const nestedDoc = '\\begin{itemize}\n  \\item Outer\n  \\begin{item\n\\end{itemize}';
    const nestedPos = nestedDoc.lastIndexOf('\\begin{item') + '\\begin{item'.length;
    const nestedRes = queryCompletion(nestedDoc, nestedPos)!;
    const nestedItemize = nestedRes.options.find((o) => o.label === 'itemize')!;
    const nestedView = new EditorView({
      state: EditorState.create({ doc: nestedDoc, selection: { anchor: nestedPos } }),
      parent: host,
    });
    if (typeof nestedItemize.apply === 'function') {
      nestedItemize.apply(nestedView, nestedItemize, nestedRes.from, nestedPos);
    }
    expect(nestedView.state.doc.toString()).toBe(
      '\\begin{itemize}\n  \\item Outer\n  \\begin{itemize}\n    \\item \n  \\end{itemize}\n\\end{itemize}',
    );
    nestedView.destroy();
  });
});
