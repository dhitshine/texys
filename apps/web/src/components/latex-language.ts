import { StreamLanguage, type StringStream } from '@codemirror/language';
import { tags } from '@lezer/highlight';

type MathMode = 'none' | 'inline' | 'display' | 'paren' | 'bracket';

interface LatexStreamState {
  mathMode: MathMode;
  pendingEnv: 'begin' | 'end' | null;
  expectEnvName: boolean;
  verbatimEnv: string | null;
}

const STRUCTURAL_KEYWORDS = new Set([
  'documentclass',
  'usepackage',
  'RequirePackage',
  'begin',
  'end',
  'input',
  'include',
  'subfile',
  'newcommand',
  'renewcommand',
  'providecommand',
  'newenvironment',
  'renewenvironment',
  'def',
  'let',
]);

const SECTION_AND_REF_COMMANDS = new Set([
  'part',
  'chapter',
  'section',
  'subsection',
  'subsubsection',
  'paragraph',
  'subparagraph',
  'title',
  'author',
  'date',
  'maketitle',
  'bibliography',
  'bibliographystyle',
  'label',
  'ref',
  'eqref',
  'cite',
  'citep',
  'citet',
]);

const VERBATIM_ENVS = new Set(['verbatim', 'verbatim*', 'lstlisting', 'minted']);

const TOKEN_TABLE = {
  comment: tags.comment,
  keyword: tags.keyword,
  heading: tags.heading,
  command: tags.macroName,
  escape: tags.escape,
  envName: tags.className,
  mathDelim: tags.processingInstruction,
  math: tags.variableName,
  operator: tags.operator,
  bracket: tags.bracket,
  number: tags.number,
};

function tokenizeLatex(stream: StringStream, state: LatexStreamState): string | null {
  if (state.verbatimEnv !== null) {
    const endMarker = `\\end{${state.verbatimEnv}}`;
    if (stream.match(endMarker, false)) {
      state.verbatimEnv = null;
      stream.match('\\end');
      state.pendingEnv = 'end';
      return 'keyword';
    }
    const nextEnd = stream.string.indexOf(endMarker, stream.pos);
    if (nextEnd === -1) {
      stream.skipToEnd();
    } else if (nextEnd > stream.pos) {
      stream.pos = nextEnd;
    } else {
      stream.next();
    }
    return 'comment';
  }

  if (stream.eatSpace()) {
    return null;
  }

  if (state.expectEnvName) {
    const envMatch = stream.match(/^[A-Za-z0-9*._-]+/);
    if (envMatch && Array.isArray(envMatch)) {
      const envName = envMatch[0];
      const action = state.pendingEnv;
      state.expectEnvName = false;
      state.pendingEnv = null;
      if (action === 'begin' && VERBATIM_ENVS.has(envName)) {
        state.verbatimEnv = envName;
      }
      return 'envName';
    }
    state.expectEnvName = false;
    state.pendingEnv = null;
  }

  const ch = stream.peek();

  if (ch === '%') {
    state.pendingEnv = null;
    stream.skipToEnd();
    return 'comment';
  }

  if (ch === '\\') {
    state.pendingEnv = null;
    stream.next();

    if (stream.eol()) {
      return 'command';
    }

    const next = stream.peek();
    if (next === '(') {
      stream.next();
      if (state.mathMode === 'none') state.mathMode = 'paren';
      return 'mathDelim';
    }
    if (next === ')') {
      stream.next();
      if (state.mathMode === 'paren') state.mathMode = 'none';
      return 'mathDelim';
    }
    if (next === '[') {
      stream.next();
      if (state.mathMode === 'none') state.mathMode = 'bracket';
      return 'mathDelim';
    }
    if (next === ']') {
      stream.next();
      if (state.mathMode === 'bracket') state.mathMode = 'none';
      return 'mathDelim';
    }

    const cmdMatch = stream.match(/^[a-zA-Z]+\*?/);
    if (cmdMatch && Array.isArray(cmdMatch)) {
      const baseName = cmdMatch[0].replace(/\*$/, '');
      if (baseName === 'begin' || baseName === 'end') {
        state.pendingEnv = baseName;
        return 'keyword';
      }
      if (STRUCTURAL_KEYWORDS.has(baseName)) {
        return 'keyword';
      }
      if (SECTION_AND_REF_COMMANDS.has(baseName)) {
        return 'heading';
      }
      return 'command';
    }

    stream.next();
    return 'escape';
  }

  if (ch === '$') {
    state.pendingEnv = null;
    if (stream.match('$$')) {
      if (state.mathMode === 'none') state.mathMode = 'display';
      else if (state.mathMode === 'display') state.mathMode = 'none';
      return 'mathDelim';
    }
    stream.next();
    if (state.mathMode === 'none') state.mathMode = 'inline';
    else if (state.mathMode === 'inline') state.mathMode = 'none';
    return 'mathDelim';
  }

  if (ch === '{') {
    stream.next();
    if (state.pendingEnv !== null) {
      state.expectEnvName = true;
    }
    return 'bracket';
  }

  if (ch === '}' || ch === '[' || ch === ']') {
    state.pendingEnv = null;
    stream.next();
    return 'bracket';
  }

  state.pendingEnv = null;

  if (stream.match(/^\d+(?:\.\d+)?/)) {
    return 'number';
  }

  if (state.mathMode !== 'none') {
    if (stream.match(/^[+\-=^_/*&~<>!.,:;()|]+/)) {
      return 'operator';
    }
    stream.match(/^[^\s%\\${}[\]\d+\-=^_/*&~<>!.,:;()|]+/);
    return 'math';
  }

  stream.match(/^[^\s%\\${}[\]\d]+/);
  return null;
}

export const latexLanguage = StreamLanguage.define<LatexStreamState>({
  name: 'latex',
  startState: () => ({
    mathMode: 'none',
    pendingEnv: null,
    expectEnvName: false,
    verbatimEnv: null,
  }),
  copyState: (state) => ({ ...state }),
  token: tokenizeLatex,
  tokenTable: TOKEN_TABLE,
  languageData: {
    commentTokens: { line: '%' },
  },
});
