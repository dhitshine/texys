import {
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippet,
  snippetCompletion,
} from '@codemirror/autocomplete';
import type { ProjectFileEntry } from '../store/project-db';

export interface LatexLabelSymbol {
  name: string;
  file: string;
}

export interface LatexCitationSymbol {
  key: string;
  entryType: string;
  file: string;
  title?: string;
}

export interface LatexCustomCommandSymbol {
  name: string;
  argCount: number;
  file: string;
}

export interface LatexCustomEnvSymbol {
  name: string;
  file: string;
}

export interface LatexProjectSymbols {
  labels: LatexLabelSymbol[];
  citations: LatexCitationSymbol[];
  customCommands: LatexCustomCommandSymbol[];
  customEnvironments: LatexCustomEnvSymbol[];
  texFiles: string[];
  bibFiles: string[];
  imageFiles: string[];
  styFiles: string[];
  clsFiles: string[];
}

export interface LatexCompletionSourceOptions {
  getProjectFiles: () => Record<string, ProjectFileEntry>;
  getActivePath: () => string | null;
}

interface CommandSpec {
  label: string;
  detail: string;
  template?: string;
  type?: string;
  boost?: number;
}

const TEX_SOURCE_EXT = /\.(tex|sty|cls|ltx|dtx|ins)$/i;
const IMAGE_FILE_EXT = /\.(png|jpe?g|pdf|eps|svg|webp)$/i;
const BIB_IGNORE_TYPES = new Set(['comment', 'preamble', 'string']);

const LIST_ENVIRONMENTS = new Set(['itemize', 'enumerate']);
const DESCRIPTION_ENVIRONMENTS = new Set(['description']);

const BUILTIN_ENVIRONMENTS: ReadonlyArray<{ name: string; detail: string; boost?: number }> = [
  { name: 'document', detail: 'Document body', boost: 5 },
  { name: 'abstract', detail: 'Abstract block' },
  { name: 'figure', detail: 'Floating figure', boost: 4 },
  { name: 'figure*', detail: 'Two-column figure' },
  { name: 'table', detail: 'Floating table', boost: 4 },
  { name: 'table*', detail: 'Two-column table' },
  { name: 'tabular', detail: 'Table grid', boost: 3 },
  { name: 'tabularx', detail: 'Fixed-width table' },
  { name: 'equation', detail: 'Numbered equation', boost: 5 },
  { name: 'equation*', detail: 'Unnumbered equation', boost: 4 },
  { name: 'align', detail: 'Aligned equations', boost: 5 },
  { name: 'align*', detail: 'Unnumbered aligned equations', boost: 4 },
  { name: 'gather', detail: 'Centered equations' },
  { name: 'gather*', detail: 'Unnumbered centered equations' },
  { name: 'multline', detail: 'Multi-line equation' },
  { name: 'split', detail: 'Split equation' },
  { name: 'cases', detail: 'Piecewise cases' },
  { name: 'matrix', detail: 'Plain matrix' },
  { name: 'pmatrix', detail: 'Parenthesized matrix' },
  { name: 'bmatrix', detail: 'Bracketed matrix' },
  { name: 'vmatrix', detail: 'Determinant matrix' },
  { name: 'itemize', detail: 'Bulleted list', boost: 5 },
  { name: 'enumerate', detail: 'Numbered list', boost: 5 },
  { name: 'description', detail: 'Labeled list' },
  { name: 'quote', detail: 'Short quotation' },
  { name: 'quotation', detail: 'Multi-paragraph quote' },
  { name: 'verbatim', detail: 'Raw text block' },
  { name: 'lstlisting', detail: 'Code listing' },
  { name: 'minted', detail: 'Highlighted code listing' },
  { name: 'center', detail: 'Centered content' },
  { name: 'flushleft', detail: 'Left-aligned block' },
  { name: 'flushright', detail: 'Right-aligned block' },
  { name: 'minipage', detail: 'Inline subpage' },
  { name: 'theorem', detail: 'Theorem block' },
  { name: 'lemma', detail: 'Lemma block' },
  { name: 'proposition', detail: 'Proposition block' },
  { name: 'corollary', detail: 'Corollary block' },
  { name: 'definition', detail: 'Definition block' },
  { name: 'remark', detail: 'Remark block' },
  { name: 'proof', detail: 'Proof block' },
  { name: 'frame', detail: 'Beamer slide frame' },
  { name: 'tikzpicture', detail: 'TikZ drawing' },
  { name: 'thebibliography', detail: 'Manual bibliography' },
];

const BUILTIN_PACKAGES: ReadonlyArray<{ name: string; detail: string }> = [
  { name: 'amsmath', detail: 'AMS math environments & operators' },
  { name: 'amssymb', detail: 'AMS math symbols' },
  { name: 'amsthm', detail: 'Theorem & proof environments' },
  { name: 'mathtools', detail: 'Extensions to amsmath' },
  { name: 'graphicx', detail: 'Include external graphics' },
  { name: 'hyperref', detail: 'Hyperlinks & PDF bookmarks' },
  { name: 'cleveref', detail: 'Smart cross-references' },
  { name: 'geometry', detail: 'Page margins & layout' },
  { name: 'xcolor', detail: 'Color support' },
  { name: 'booktabs', detail: 'Publication-quality tables' },
  { name: 'array', detail: 'Extended tabular column specs' },
  { name: 'tabularx', detail: 'Auto-width table columns' },
  { name: 'multirow', detail: 'Multi-row table cells' },
  { name: 'enumitem', detail: 'Customizable lists' },
  { name: 'microtype', detail: 'Subtle typographic refinements' },
  { name: 'fontspec', detail: 'OpenType fonts (XeLaTeX)' },
  { name: 'unicode-math', detail: 'Unicode math fonts (XeLaTeX)' },
  { name: 'polyglossia', detail: 'Multilingual typesetting (XeLaTeX)' },
  { name: 'babel', detail: 'Multilingual hyphenation & labels' },
  { name: 'biblatex', detail: 'Modern bibliography management' },
  { name: 'natbib', detail: 'Author-year & numeric citations' },
  { name: 'tikz', detail: 'Vector graphics' },
  { name: 'pgfplots', detail: 'Data plots in TikZ' },
  { name: 'listings', detail: 'Source code listings' },
  { name: 'minted', detail: 'Pygments syntax highlighting' },
  { name: 'algorithm2e', detail: 'Algorithm floats' },
  { name: 'algpseudocode', detail: 'Algorithmic pseudocode' },
  { name: 'siunitx', detail: 'SI units & aligned numbers' },
  { name: 'subcaption', detail: 'Subfigures & subtables' },
  { name: 'float', detail: 'Float placement [H]' },
  { name: 'fancyhdr', detail: 'Custom headers & footers' },
  { name: 'setspace', detail: 'Line spacing control' },
  { name: 'csquotes', detail: 'Context-sensitive quotations' },
  { name: 'xeCJK', detail: 'CJK typesetting (XeLaTeX)' },
  { name: 'lipsum', detail: 'Placeholder text' },
];

const BUILTIN_DOCUMENT_CLASSES: ReadonlyArray<{ name: string; detail: string }> = [
  { name: 'article', detail: 'Standard article class' },
  { name: 'report', detail: 'Multi-chapter report' },
  { name: 'book', detail: 'Two-sided book class' },
  { name: 'letter', detail: 'Formal letter' },
  { name: 'beamer', detail: 'Presentation slides' },
  { name: 'standalone', detail: 'Cropped single figure/diagram' },
  { name: 'scrartcl', detail: 'KOMA-Script article' },
  { name: 'scrreprt', detail: 'KOMA-Script report' },
  { name: 'scrbook', detail: 'KOMA-Script book' },
  { name: 'IEEEtran', detail: 'IEEE Transactions format' },
  { name: 'acmart', detail: 'ACM article format' },
  { name: 'memoir', detail: 'Configurable book/report class' },
];

const BUILTIN_COMMANDS: readonly CommandSpec[] = [
  // Structure & preamble
  {
    label: '\\documentclass',
    detail: 'Document class',
    template: '\\documentclass{${1:article}}${0}',
    type: 'keyword',
    boost: 5,
  },
  {
    label: '\\usepackage',
    detail: 'Load package',
    template: '\\usepackage{${1:package}}${0}',
    type: 'keyword',
    boost: 5,
  },
  {
    label: '\\RequirePackage',
    detail: 'Require package (.sty/.cls)',
    template: '\\RequirePackage{${1:package}}${0}',
    type: 'keyword',
  },
  {
    label: '\\begin',
    detail: 'Begin environment',
    template: '\\begin{${1:env}}',
    type: 'keyword',
    boost: 8,
  },
  {
    label: '\\end',
    detail: 'End environment',
    template: '\\end{${1:env}}${0}',
    type: 'keyword',
    boost: 4,
  },
  {
    label: '\\input',
    detail: 'Include TeX file',
    template: '\\input{${1:file}}${0}',
    type: 'keyword',
    boost: 4,
  },
  {
    label: '\\include',
    detail: 'Include chapter with page break',
    template: '\\include{${1:file}}${0}',
    type: 'keyword',
  },
  {
    label: '\\title',
    detail: 'Document title',
    template: '\\title{${1:Title}}${0}',
    type: 'function',
  },
  {
    label: '\\author',
    detail: 'Document author',
    template: '\\author{${1:Author}}${0}',
    type: 'function',
  },
  {
    label: '\\date',
    detail: 'Document date',
    template: '\\date{${1:\\today}}${0}',
    type: 'function',
  },
  { label: '\\maketitle', detail: 'Render title block', type: 'function' },
  { label: '\\tableofcontents', detail: 'Insert table of contents', type: 'function' },
  {
    label: '\\bibliography',
    detail: 'BibTeX bibliography',
    template: '\\bibliography{${1:refs}}${0}',
    type: 'function',
  },
  {
    label: '\\bibliographystyle',
    detail: 'BibTeX style',
    template: '\\bibliographystyle{${1:plain}}${0}',
    type: 'function',
  },
  {
    label: '\\addbibresource',
    detail: 'BibLaTeX resource',
    template: '\\addbibresource{${1:refs.bib}}${0}',
    type: 'function',
  },
  { label: '\\printbibliography', detail: 'Render BibLaTeX bibliography', type: 'function' },
  {
    label: '\\newcommand',
    detail: 'Define macro',
    template: '\\newcommand{\\${1:name}}{${2:definition}}${0}',
    type: 'keyword',
  },
  {
    label: '\\renewcommand',
    detail: 'Redefine macro',
    template: '\\renewcommand{\\${1:name}}{${2:definition}}${0}',
    type: 'keyword',
  },
  {
    label: '\\providecommand',
    detail: 'Define macro if absent',
    template: '\\providecommand{\\${1:name}}{${2:definition}}${0}',
    type: 'keyword',
  },
  {
    label: '\\newenvironment',
    detail: 'Define environment',
    template: '\\newenvironment{${1:name}}{${2:begin}}{${3:end}}${0}',
    type: 'keyword',
  },
  {
    label: '\\DeclareMathOperator',
    detail: 'Define math operator',
    template: '\\DeclareMathOperator{\\${1:op}}{${2:text}}${0}',
    type: 'keyword',
  },
  {
    label: '\\setmainfont',
    detail: 'Main font (fontspec)',
    template: '\\setmainfont{${1:Font Name}}${0}',
    type: 'function',
  },
  {
    label: '\\setsansfont',
    detail: 'Sans font (fontspec)',
    template: '\\setsansfont{${1:Font Name}}${0}',
    type: 'function',
  },
  {
    label: '\\setmonofont',
    detail: 'Mono font (fontspec)',
    template: '\\setmonofont{${1:Font Name}}${0}',
    type: 'function',
  },

  // Sectioning
  { label: '\\part', detail: 'Part heading', template: '\\part{${1:Title}}${0}', type: 'function' },
  {
    label: '\\chapter',
    detail: 'Chapter heading',
    template: '\\chapter{${1:Title}}${0}',
    type: 'function',
  },
  {
    label: '\\section',
    detail: 'Section heading',
    template: '\\section{${1:Title}}${0}',
    type: 'function',
    boost: 7,
  },
  {
    label: '\\section*',
    detail: 'Unnumbered section',
    template: '\\section*{${1:Title}}${0}',
    type: 'function',
  },
  {
    label: '\\subsection',
    detail: 'Subsection heading',
    template: '\\subsection{${1:Title}}${0}',
    type: 'function',
    boost: 6,
  },
  {
    label: '\\subsection*',
    detail: 'Unnumbered subsection',
    template: '\\subsection*{${1:Title}}${0}',
    type: 'function',
  },
  {
    label: '\\subsubsection',
    detail: 'Subsubsection heading',
    template: '\\subsubsection{${1:Title}}${0}',
    type: 'function',
  },
  {
    label: '\\paragraph',
    detail: 'Paragraph heading',
    template: '\\paragraph{${1:Title}}${0}',
    type: 'function',
  },
  {
    label: '\\subparagraph',
    detail: 'Subparagraph heading',
    template: '\\subparagraph{${1:Title}}${0}',
    type: 'function',
  },

  // Cross-references, citations, media
  {
    label: '\\label',
    detail: 'Define label',
    template: '\\label{${1:key}}${0}',
    type: 'function',
    boost: 6,
  },
  {
    label: '\\ref',
    detail: 'Reference label',
    template: '\\ref{${1:key}}${0}',
    type: 'function',
    boost: 6,
  },
  {
    label: '\\eqref',
    detail: 'Equation reference',
    template: '\\eqref{${1:key}}${0}',
    type: 'function',
    boost: 4,
  },
  {
    label: '\\pageref',
    detail: 'Page reference',
    template: '\\pageref{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\autoref',
    detail: 'Named reference (hyperref)',
    template: '\\autoref{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\cref',
    detail: 'Clever reference',
    template: '\\cref{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\Cref',
    detail: 'Capitalized clever reference',
    template: '\\Cref{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\cite',
    detail: 'Cite reference',
    template: '\\cite{${1:key}}${0}',
    type: 'function',
    boost: 6,
  },
  {
    label: '\\citep',
    detail: 'Parenthetical citation (natbib)',
    template: '\\citep{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\citet',
    detail: 'Textual citation (natbib)',
    template: '\\citet{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\autocite',
    detail: 'Auto citation (biblatex)',
    template: '\\autocite{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\textcite',
    detail: 'Text citation (biblatex)',
    template: '\\textcite{${1:key}}${0}',
    type: 'function',
  },
  {
    label: '\\includegraphics',
    detail: 'Insert image',
    template: '\\includegraphics[width=${1:0.8\\linewidth}]{${2:file}}${0}',
    type: 'function',
    boost: 5,
  },
  {
    label: '\\href',
    detail: 'Hyperlink with label',
    template: '\\href{${1:url}}{${2:text}}${0}',
    type: 'function',
  },
  { label: '\\url', detail: 'Formatted URL', template: '\\url{${1:url}}${0}', type: 'function' },

  // Formatting & layout
  {
    label: '\\textbf',
    detail: 'Bold text',
    template: '\\textbf{${1:text}}${0}',
    type: 'function',
    boost: 5,
  },
  {
    label: '\\textit',
    detail: 'Italic text',
    template: '\\textit{${1:text}}${0}',
    type: 'function',
    boost: 5,
  },
  {
    label: '\\emph',
    detail: 'Emphasized text',
    template: '\\emph{${1:text}}${0}',
    type: 'function',
    boost: 4,
  },
  {
    label: '\\texttt',
    detail: 'Monospace text',
    template: '\\texttt{${1:code}}${0}',
    type: 'function',
    boost: 4,
  },
  {
    label: '\\textsc',
    detail: 'Small caps text',
    template: '\\textsc{${1:text}}${0}',
    type: 'function',
  },
  {
    label: '\\underline',
    detail: 'Underlined text',
    template: '\\underline{${1:text}}${0}',
    type: 'function',
  },
  {
    label: '\\footnote',
    detail: 'Footnote',
    template: '\\footnote{${1:note}}${0}',
    type: 'function',
  },
  {
    label: '\\caption',
    detail: 'Figure/table caption',
    template: '\\caption{${1:Caption}}${0}',
    type: 'function',
    boost: 4,
  },
  { label: '\\centering', detail: 'Center float content', type: 'function' },
  { label: '\\item', detail: 'List item', type: 'function', boost: 4 },
  { label: '\\noindent', detail: 'Suppress paragraph indent', type: 'function' },
  { label: '\\newpage', detail: 'Start new page', type: 'function' },
  { label: '\\clearpage', detail: 'Flush floats & new page', type: 'function' },
  {
    label: '\\vspace',
    detail: 'Vertical space',
    template: '\\vspace{${1:1em}}${0}',
    type: 'function',
  },
  {
    label: '\\hspace',
    detail: 'Horizontal space',
    template: '\\hspace{${1:1em}}${0}',
    type: 'function',
  },
  { label: '\\linewidth', detail: 'Current line width', type: 'variable' },
  { label: '\\textwidth', detail: 'Page text width', type: 'variable' },
  { label: '\\hline', detail: 'Horizontal table rule', type: 'function' },
  { label: '\\toprule', detail: 'Top booktabs rule', type: 'function' },
  { label: '\\midrule', detail: 'Middle booktabs rule', type: 'function' },
  { label: '\\bottomrule', detail: 'Bottom booktabs rule', type: 'function' },
  {
    label: '\\multicolumn',
    detail: 'Span table columns',
    template: '\\multicolumn{${1:2}}{${2:c}}{${3:text}}${0}',
    type: 'function',
  },
  {
    label: '\\multirow',
    detail: 'Span table rows',
    template: '\\multirow{${1:2}}{*}{${2:text}}${0}',
    type: 'function',
  },
  { label: '\\today', detail: 'Current date', type: 'constant' },
  { label: '\\LaTeX', detail: 'LaTeX logo', type: 'constant' },
  { label: '\\TeX', detail: 'TeX logo', type: 'constant' },

  // Math constructs & operators
  {
    label: '\\frac',
    detail: 'Fraction',
    template: '\\frac{${1:num}}{${2:den}}${0}',
    type: 'function',
    boost: 6,
  },
  {
    label: '\\dfrac',
    detail: 'Display-style fraction',
    template: '\\dfrac{${1:num}}{${2:den}}${0}',
    type: 'function',
  },
  {
    label: '\\sqrt',
    detail: 'Square root',
    template: '\\sqrt{${1:x}}${0}',
    type: 'function',
    boost: 4,
  },
  {
    label: '\\sum',
    detail: 'Summation',
    template: '\\sum_{${1:i=1}}^{${2:n}}${0}',
    type: 'operator',
    boost: 4,
  },
  {
    label: '\\prod',
    detail: 'Product',
    template: '\\prod_{${1:i=1}}^{${2:n}}${0}',
    type: 'operator',
  },
  {
    label: '\\int',
    detail: 'Integral',
    template: '\\int_{${1:a}}^{${2:b}}${0}',
    type: 'operator',
    boost: 4,
  },
  { label: '\\iint', detail: 'Double integral', type: 'operator' },
  { label: '\\oint', detail: 'Contour integral', type: 'operator' },
  {
    label: '\\lim',
    detail: 'Limit',
    template: '\\lim_{${1:x \\to \\infty}}${0}',
    type: 'operator',
  },
  { label: '\\inf', detail: 'Infimum', type: 'operator' },
  { label: '\\sup', detail: 'Supremum', type: 'operator' },
  { label: '\\max', detail: 'Maximum', type: 'operator' },
  { label: '\\min', detail: 'Minimum', type: 'operator' },
  { label: '\\log', detail: 'Logarithm', type: 'operator' },
  { label: '\\ln', detail: 'Natural logarithm', type: 'operator' },
  { label: '\\exp', detail: 'Exponential', type: 'operator' },
  { label: '\\sin', detail: 'Sine', type: 'operator' },
  { label: '\\cos', detail: 'Cosine', type: 'operator' },
  { label: '\\tan', detail: 'Tangent', type: 'operator' },
  { label: '\\left', detail: 'Auto-sized left delimiter', type: 'keyword' },
  { label: '\\right', detail: 'Auto-sized right delimiter', type: 'keyword' },
  {
    label: '\\text',
    detail: 'Upright text in math',
    template: '\\text{${1:text}}${0}',
    type: 'function',
    boost: 4,
  },
  {
    label: '\\mathbb',
    detail: 'Blackboard bold',
    template: '\\mathbb{${1:R}}${0}',
    type: 'function',
    boost: 4,
  },
  {
    label: '\\mathcal',
    detail: 'Calligraphic math',
    template: '\\mathcal{${1:L}}${0}',
    type: 'function',
  },
  { label: '\\mathbf', detail: 'Bold math', template: '\\mathbf{${1:x}}${0}', type: 'function' },
  { label: '\\mathrm', detail: 'Roman math', template: '\\mathrm{${1:d}}${0}', type: 'function' },
  { label: '\\mathit', detail: 'Italic math', template: '\\mathit{${1:x}}${0}', type: 'function' },
  {
    label: '\\mathsf',
    detail: 'Sans-serif math',
    template: '\\mathsf{${1:A}}${0}',
    type: 'function',
  },
  {
    label: '\\operatorname',
    detail: 'Inline math operator',
    template: '\\operatorname{${1:op}}${0}',
    type: 'function',
  },
  { label: '\\hat', detail: 'Hat accent', template: '\\hat{${1:x}}${0}', type: 'function' },
  { label: '\\bar', detail: 'Bar accent', template: '\\bar{${1:x}}${0}', type: 'function' },
  { label: '\\tilde', detail: 'Tilde accent', template: '\\tilde{${1:x}}${0}', type: 'function' },
  { label: '\\vec', detail: 'Vector arrow', template: '\\vec{${1:v}}${0}', type: 'function' },
  { label: '\\overline', detail: 'Overline', template: '\\overline{${1:x}}${0}', type: 'function' },
  {
    label: '\\underbrace',
    detail: 'Underbrace',
    template: '\\underbrace{${1:expr}}_{${2:label}}${0}',
    type: 'function',
  },
  {
    label: '\\overbrace',
    detail: 'Overbrace',
    template: '\\overbrace{${1:expr}}^{${2:label}}${0}',
    type: 'function',
  },
  { label: '\\cdot', detail: 'Centered dot', type: 'operator' },
  { label: '\\cdots', detail: 'Centered ellipsis', type: 'operator' },
  { label: '\\ldots', detail: 'Baseline ellipsis', type: 'operator' },
  { label: '\\vdots', detail: 'Vertical ellipsis', type: 'operator' },
  { label: '\\ddots', detail: 'Diagonal ellipsis', type: 'operator' },
  { label: '\\times', detail: 'Multiplication cross', type: 'operator' },
  { label: '\\pm', detail: 'Plus-minus', type: 'operator' },
  { label: '\\mp', detail: 'Minus-plus', type: 'operator' },
  { label: '\\leq', detail: 'Less than or equal', type: 'operator' },
  { label: '\\geq', detail: 'Greater than or equal', type: 'operator' },
  { label: '\\neq', detail: 'Not equal', type: 'operator' },
  { label: '\\approx', detail: 'Approximately equal', type: 'operator' },
  { label: '\\equiv', detail: 'Equivalent', type: 'operator' },
  { label: '\\sim', detail: 'Similar / distributed as', type: 'operator' },
  { label: '\\simeq', detail: 'Asymptotically equal', type: 'operator' },
  { label: '\\cong', detail: 'Congruent', type: 'operator' },
  { label: '\\propto', detail: 'Proportional to', type: 'operator' },
  { label: '\\infty', detail: 'Infinity', type: 'constant' },
  { label: '\\partial', detail: 'Partial derivative', type: 'operator' },
  { label: '\\nabla', detail: 'Nabla / gradient', type: 'operator' },
  { label: '\\forall', detail: 'For all', type: 'operator' },
  { label: '\\exists', detail: 'There exists', type: 'operator' },
  { label: '\\in', detail: 'Element of', type: 'operator' },
  { label: '\\notin', detail: 'Not element of', type: 'operator' },
  { label: '\\subset', detail: 'Subset', type: 'operator' },
  { label: '\\subseteq', detail: 'Subset or equal', type: 'operator' },
  { label: '\\cup', detail: 'Set union', type: 'operator' },
  { label: '\\cap', detail: 'Set intersection', type: 'operator' },
  { label: '\\emptyset', detail: 'Empty set', type: 'constant' },
  { label: '\\to', detail: 'Right arrow', type: 'operator' },
  { label: '\\rightarrow', detail: 'Right arrow', type: 'operator' },
  { label: '\\leftarrow', detail: 'Left arrow', type: 'operator' },
  { label: '\\Rightarrow', detail: 'Implies', type: 'operator' },
  { label: '\\Leftarrow', detail: 'Implied by', type: 'operator' },
  { label: '\\Leftrightarrow', detail: 'If and only if', type: 'operator' },
  { label: '\\mapsto', detail: 'Maps to', type: 'operator' },
  { label: '\\quad', detail: '1em horizontal space', type: 'constant' },
  { label: '\\qquad', detail: '2em horizontal space', type: 'constant' },

  // Greek letters
  { label: '\\alpha', detail: 'Greek alpha', type: 'constant' },
  { label: '\\beta', detail: 'Greek beta', type: 'constant' },
  { label: '\\gamma', detail: 'Greek gamma', type: 'constant' },
  { label: '\\delta', detail: 'Greek delta', type: 'constant' },
  { label: '\\epsilon', detail: 'Greek epsilon', type: 'constant' },
  { label: '\\varepsilon', detail: 'Greek varepsilon', type: 'constant' },
  { label: '\\zeta', detail: 'Greek zeta', type: 'constant' },
  { label: '\\eta', detail: 'Greek eta', type: 'constant' },
  { label: '\\theta', detail: 'Greek theta', type: 'constant' },
  { label: '\\vartheta', detail: 'Greek vartheta', type: 'constant' },
  { label: '\\iota', detail: 'Greek iota', type: 'constant' },
  { label: '\\kappa', detail: 'Greek kappa', type: 'constant' },
  { label: '\\lambda', detail: 'Greek lambda', type: 'constant' },
  { label: '\\mu', detail: 'Greek mu', type: 'constant' },
  { label: '\\nu', detail: 'Greek nu', type: 'constant' },
  { label: '\\xi', detail: 'Greek xi', type: 'constant' },
  { label: '\\pi', detail: 'Greek pi', type: 'constant' },
  { label: '\\rho', detail: 'Greek rho', type: 'constant' },
  { label: '\\sigma', detail: 'Greek sigma', type: 'constant' },
  { label: '\\tau', detail: 'Greek tau', type: 'constant' },
  { label: '\\upsilon', detail: 'Greek upsilon', type: 'constant' },
  { label: '\\phi', detail: 'Greek phi', type: 'constant' },
  { label: '\\varphi', detail: 'Greek varphi', type: 'constant' },
  { label: '\\chi', detail: 'Greek chi', type: 'constant' },
  { label: '\\psi', detail: 'Greek psi', type: 'constant' },
  { label: '\\omega', detail: 'Greek omega', type: 'constant' },
  { label: '\\Gamma', detail: 'Capital Gamma', type: 'constant' },
  { label: '\\Delta', detail: 'Capital Delta', type: 'constant' },
  { label: '\\Theta', detail: 'Capital Theta', type: 'constant' },
  { label: '\\Lambda', detail: 'Capital Lambda', type: 'constant' },
  { label: '\\Xi', detail: 'Capital Xi', type: 'constant' },
  { label: '\\Pi', detail: 'Capital Pi', type: 'constant' },
  { label: '\\Sigma', detail: 'Capital Sigma', type: 'constant' },
  { label: '\\Phi', detail: 'Capital Phi', type: 'constant' },
  { label: '\\Psi', detail: 'Capital Psi', type: 'constant' },
  { label: '\\Omega', detail: 'Capital Omega', type: 'constant' },
];

const BUILTIN_COMMAND_COMPLETIONS: readonly Completion[] = BUILTIN_COMMANDS.map((spec) =>
  spec.template
    ? snippetCompletion(spec.template, {
        label: spec.label,
        detail: spec.detail,
        type: spec.type ?? 'function',
        boost: spec.boost,
      })
    : {
        label: spec.label,
        detail: spec.detail,
        type: spec.type ?? 'function',
        boost: spec.boost,
      },
);

function normalizeFilePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isLatexCompletionFile(filePath: string | null): boolean {
  if (!filePath) return true;
  return TEX_SOURCE_EXT.test(filePath);
}

/**
 * Returns true when `offset` on `lineText` lies inside an unescaped `%` comment.
 */
export function isInsideLatexComment(lineText: string, offset: number): boolean {
  const limit = Math.min(offset, lineText.length);
  for (let i = 0; i < limit; i += 1) {
    const ch = lineText[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '%') {
      return true;
    }
  }
  return false;
}

function stripLineComments(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => {
      for (let i = 0; i < line.length; i += 1) {
        if (line[i] === '\\') {
          i += 1;
          continue;
        }
        if (line[i] === '%') {
          return line.slice(0, i);
        }
      }
      return line;
    })
    .join('\n');
}

interface ParsedFileSymbols {
  labels: string[];
  citations: Array<{ key: string; entryType: string; title?: string }>;
  customCommands: Array<{ name: string; argCount: number }>;
  customEnvironments: string[];
}

interface CachedParsedFile {
  kind: 'tex' | 'bib';
  symbols: ParsedFileSymbols;
}

const parsedFileCache = new WeakMap<ProjectFileEntry, CachedParsedFile>();

function parseTexSource(source: string): ParsedFileSymbols {
  const clean = stripLineComments(source);
  const labels: string[] = [];
  const labelSeen = new Set<string>();
  const citations: Array<{ key: string; entryType: string; title?: string }> = [];
  const citationSeen = new Set<string>();
  const customCommands: Array<{ name: string; argCount: number }> = [];
  const cmdSeen = new Set<string>();
  const customEnvironments: string[] = [];
  const envSeen = new Set<string>();

  const labelRe = /\\label\{([^}\s]+)\}/g;
  for (const match of clean.matchAll(labelRe)) {
    const name = match[1]?.trim();
    if (name && !labelSeen.has(name)) {
      labelSeen.add(name);
      labels.push(name);
    }
  }

  const bibitemRe = /\\bibitem(?:\[[^\]]*\])?\{([^}\s]+)\}/g;
  for (const match of clean.matchAll(bibitemRe)) {
    const key = match[1]?.trim();
    if (key && !citationSeen.has(key)) {
      citationSeen.add(key);
      citations.push({ key, entryType: 'bibitem' });
    }
  }

  const cmdRe =
    /\\(?:newcommand|renewcommand|providecommand)\*?\s*(?:\{\\([a-zA-Z]+)\}|\\([a-zA-Z]+))(?:\s*\[(\d+)\])?/g;
  for (const match of clean.matchAll(cmdRe)) {
    const rawName = match[1] ?? match[2];
    if (!rawName) continue;
    const name = `\\${rawName}`;
    const argCount = match[3] ? Math.min(9, Number.parseInt(match[3], 10)) : 0;
    if (!cmdSeen.has(name)) {
      cmdSeen.add(name);
      customCommands.push({ name, argCount });
    }
  }

  const mathOpRe = /\\DeclareMathOperator\*?\s*\{\\([a-zA-Z]+)\}/g;
  for (const match of clean.matchAll(mathOpRe)) {
    const rawName = match[1];
    if (!rawName) continue;
    const name = `\\${rawName}`;
    if (!cmdSeen.has(name)) {
      cmdSeen.add(name);
      customCommands.push({ name, argCount: 0 });
    }
  }

  const envRe = /\\(?:newenvironment|renewenvironment)\*?\s*\{([A-Za-z0-9*._-]+)\}/g;
  for (const match of clean.matchAll(envRe)) {
    const name = match[1]?.trim();
    if (name && !envSeen.has(name)) {
      envSeen.add(name);
      customEnvironments.push(name);
    }
  }

  return { labels, citations, customCommands, customEnvironments };
}

function parseBibSource(source: string): ParsedFileSymbols {
  const citations: Array<{ key: string; entryType: string; title?: string }> = [];
  const citationSeen = new Set<string>();
  const entryRe = /@([a-zA-Z]+)\s*[{(]\s*([^,\s{}()]+)\s*,/g;
  for (const match of source.matchAll(entryRe)) {
    const entryType = (match[1] ?? '').toLowerCase();
    const key = (match[2] ?? '').trim();
    if (!key || BIB_IGNORE_TYPES.has(entryType) || citationSeen.has(key)) continue;

    const startIdx = (match.index ?? 0) + match[0].length;
    const nextEntryIdx = source.indexOf('\n@', startIdx);
    const body = source.slice(
      startIdx,
      nextEntryIdx === -1
        ? Math.min(source.length, startIdx + 800)
        : Math.min(nextEntryIdx, startIdx + 800),
    );
    const titleMatch = /\btitle\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|"([^"]*)")/i.exec(body);
    const rawTitle = (titleMatch?.[1] ?? titleMatch?.[2] ?? '')
      .replace(/[{}]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    citationSeen.add(key);
    citations.push({
      key,
      entryType,
      title: rawTitle || undefined,
    });
  }
  return { labels: [], citations, customCommands: [], customEnvironments: [] };
}

function getCachedEntrySymbols(path: string, entry: ProjectFileEntry): ParsedFileSymbols | null {
  if (entry.isBinary || typeof entry.content !== 'string') return null;
  const kind: 'tex' | 'bib' | null = TEX_SOURCE_EXT.test(path)
    ? 'tex'
    : /\.bib$/i.test(path)
      ? 'bib'
      : null;
  if (!kind) return null;

  const cached = parsedFileCache.get(entry);
  if (cached && cached.kind === kind) return cached.symbols;

  const parsed = kind === 'tex' ? parseTexSource(entry.content) : parseBibSource(entry.content);
  parsedFileCache.set(entry, { kind, symbols: parsed });
  return parsed;
}

function mergeParsedSymbols(
  filePath: string,
  parsed: ParsedFileSymbols,
  labels: Map<string, LatexLabelSymbol>,
  citations: Map<string, LatexCitationSymbol>,
  customCommands: Map<string, LatexCustomCommandSymbol>,
  customEnvironments: Map<string, LatexCustomEnvSymbol>,
): void {
  for (const name of parsed.labels) {
    if (!labels.has(name)) labels.set(name, { name, file: filePath });
  }
  for (const cit of parsed.citations) {
    if (!citations.has(cit.key)) {
      citations.set(cit.key, {
        key: cit.key,
        entryType: cit.entryType,
        file: filePath,
        ...(cit.title ? { title: cit.title } : {}),
      });
    }
  }
  for (const cmd of parsed.customCommands) {
    if (!customCommands.has(cmd.name)) {
      customCommands.set(cmd.name, { name: cmd.name, argCount: cmd.argCount, file: filePath });
    }
  }
  for (const env of parsed.customEnvironments) {
    if (!customEnvironments.has(env)) {
      customEnvironments.set(env, { name: env, file: filePath });
    }
  }
}

export function extractLatexProjectSymbols(
  files: Record<string, ProjectFileEntry>,
  liveOverlay?: { path: string | null; content: string } | null,
): LatexProjectSymbols {
  const labels = new Map<string, LatexLabelSymbol>();
  const citations = new Map<string, LatexCitationSymbol>();
  const customCommands = new Map<string, LatexCustomCommandSymbol>();
  const customEnvironments = new Map<string, LatexCustomEnvSymbol>();
  const texFiles: string[] = [];
  const bibFiles: string[] = [];
  const imageFiles: string[] = [];
  const styFiles: string[] = [];
  const clsFiles: string[] = [];

  const normalizedOverlayPath = liveOverlay?.path ? normalizeFilePath(liveOverlay.path) : null;
  const projectEntries = new Map<string, ProjectFileEntry>();

  for (const [rawPath, entry] of Object.entries(files)) {
    projectEntries.set(normalizeFilePath(rawPath), entry);
  }

  const allPaths = new Set(projectEntries.keys());
  if (normalizedOverlayPath) {
    allPaths.add(normalizedOverlayPath);
  }

  const sortedPaths = Array.from(allPaths).sort((a, b) => a.localeCompare(b));

  for (const path of sortedPaths) {
    if (/\.tex$/i.test(path)) {
      texFiles.push(path);
    } else if (/\.bib$/i.test(path)) {
      bibFiles.push(path);
    } else if (/\.sty$/i.test(path)) {
      styFiles.push(path);
    } else if (/\.cls$/i.test(path)) {
      clsFiles.push(path);
    }

    if (IMAGE_FILE_EXT.test(path)) {
      imageFiles.push(path);
    }

    if (normalizedOverlayPath === path && liveOverlay) {
      if (TEX_SOURCE_EXT.test(path)) {
        mergeParsedSymbols(
          path,
          parseTexSource(liveOverlay.content),
          labels,
          citations,
          customCommands,
          customEnvironments,
        );
      } else if (/\.bib$/i.test(path)) {
        mergeParsedSymbols(
          path,
          parseBibSource(liveOverlay.content),
          labels,
          citations,
          customCommands,
          customEnvironments,
        );
      }
      continue;
    }

    const entry = projectEntries.get(path);
    if (!entry) continue;
    const parsed = getCachedEntrySymbols(path, entry);
    if (parsed) {
      mergeParsedSymbols(path, parsed, labels, citations, customCommands, customEnvironments);
    }
  }

  // If liveOverlay has no path (direct callers/tests with activePath: null), scan its symbols
  // without injecting a synthetic filename into texFiles.
  if (liveOverlay && !normalizedOverlayPath) {
    mergeParsedSymbols(
      'current.tex',
      parseTexSource(liveOverlay.content),
      labels,
      citations,
      customCommands,
      customEnvironments,
    );
  }

  return {
    labels: Array.from(labels.values()).sort((a, b) => a.name.localeCompare(b.name)),
    citations: Array.from(citations.values()).sort((a, b) => a.key.localeCompare(b.key)),
    customCommands: Array.from(customCommands.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    customEnvironments: Array.from(customEnvironments.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
    texFiles,
    bibFiles,
    imageFiles,
    styFiles,
    clsFiles,
  };
}

/**
 * Finds the nearest unclosed `\begin{env}` environment above `pos` so `\end{...}` can prioritize it.
 */
export function findNearestUnclosedEnvironment(docBeforeCursor: string): string | null {
  const clean = stripLineComments(docBeforeCursor);
  const stack: string[] = [];
  const tokenRe = /\\(begin|end)\{([A-Za-z0-9*._-]+)\}/g;
  for (const match of clean.matchAll(tokenRe)) {
    const kind = match[1];
    const name = match[2];
    if (!name) continue;
    if (kind === 'begin') {
      stack.push(name);
    } else {
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i] === name) {
          stack.splice(i, 1);
          break;
        }
      }
    }
  }
  return stack.length > 0 ? stack[stack.length - 1] : null;
}

function computeEnvReplaceTo(docSliceAfterTo: string, to: number): number {
  const trailingMatch = /^[A-Za-z0-9*._-]*\}?/.exec(docSliceAfterTo);
  return to + (trailingMatch ? trailingMatch[0].length : 0);
}

function hasMatchingEndAhead(
  docBeforeBegin: string,
  docAfterBegin: string,
  envName: string,
): boolean {
  const escaped = envName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\\\(begin|end)\\{${escaped}\\}`, 'g');

  let unclosedBeginsBefore = 0;
  for (const match of stripLineComments(docBeforeBegin).matchAll(re)) {
    if (match[1] === 'begin') {
      unclosedBeginsBefore += 1;
    } else {
      unclosedBeginsBefore = Math.max(0, unclosedBeginsBefore - 1);
    }
  }

  let depth = 0;
  let unmatchedEndsAfter = 0;
  for (const match of stripLineComments(docAfterBegin).matchAll(re)) {
    if (match[1] === 'begin') {
      depth += 1;
    } else if (depth > 0) {
      depth -= 1;
    } else {
      unmatchedEndsAfter += 1;
    }
  }

  return unmatchedEndsAfter > unclosedBeginsBefore;
}

function buildBeginEnvCompletion(envName: string, detail: string, boost?: number): Completion {
  return {
    label: envName,
    detail,
    type: 'class',
    boost,
    apply(view, completion, from, to) {
      const afterTo = view.state.sliceDoc(to, Math.min(view.state.doc.length, to + 64));
      const replaceTo = computeEnvReplaceTo(afterTo, to);
      const beginStart = Math.max(0, from - '\\begin{'.length);
      const before = view.state.sliceDoc(Math.max(0, beginStart - 4096), beginStart);
      const tail = view.state.sliceDoc(
        replaceTo,
        Math.min(view.state.doc.length, replaceTo + 4096),
      );

      if (hasMatchingEndAhead(before, tail, envName)) {
        snippet(`${envName}}\${0}`)(view, completion, from, replaceTo);
        return;
      }

      if (LIST_ENVIRONMENTS.has(envName)) {
        snippet(`${envName}}\n\t\\item \${0}\n\\end{${envName}}`)(
          view,
          completion,
          from,
          replaceTo,
        );
        return;
      }

      if (DESCRIPTION_ENVIRONMENTS.has(envName)) {
        snippet(`${envName}}\n\t\\item[\${1:label}] \${0}\n\\end{${envName}}`)(
          view,
          completion,
          from,
          replaceTo,
        );
        return;
      }

      snippet(`${envName}}\n\t\${0}\n\\end{${envName}}`)(view, completion, from, replaceTo);
    },
  };
}

function buildEndEnvCompletion(envName: string, detail: string, boost?: number): Completion {
  return {
    label: envName,
    detail,
    type: 'class',
    boost,
    apply(view, completion, from, to) {
      const afterTo = view.state.sliceDoc(to, Math.min(view.state.doc.length, to + 64));
      const replaceTo = computeEnvReplaceTo(afterTo, to);
      snippet(`${envName}}\${0}`)(view, completion, from, replaceTo);
    },
  };
}

function buildCustomCommandCompletion(sym: LatexCustomCommandSymbol): Completion {
  if (sym.argCount <= 0) {
    return {
      label: sym.name,
      detail: `macro (${sym.file})`,
      type: 'function',
      boost: 6,
    };
  }
  const placeholders = Array.from({ length: sym.argCount }, (_, idx) => `{\${${idx + 1}}}`).join(
    '',
  );
  return snippetCompletion(`${sym.name}${placeholders}\${0}`, {
    label: sym.name,
    detail: `macro (${sym.file})`,
    type: 'function',
    boost: 6,
  });
}

function stripExtension(filePath: string, ext: string): string {
  return filePath.toLowerCase().endsWith(ext) ? filePath.slice(0, -ext.length) : filePath;
}

/**
 * Returns true when the backslash at `matchIndex` starts a real LaTeX command
 * (even number of contiguous preceding backslashes, so `\\` line breaks do not trigger).
 */
function isUnescapedCommandStart(text: string, matchIndex: number): boolean {
  let precedingBackslashes = 0;
  for (let i = matchIndex - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    precedingBackslashes += 1;
  }
  return precedingBackslashes % 2 === 0;
}

export function createLatexCompletionSource(
  options: LatexCompletionSourceOptions,
): (context: CompletionContext) => CompletionResult | null {
  return (context: CompletionContext): CompletionResult | null => {
    const activePath = options.getActivePath();
    if (!isLatexCompletionFile(activePath)) return null;

    const line = context.state.doc.lineAt(context.pos);
    const offsetInLine = context.pos - line.from;
    if (isInsideLatexComment(line.text, offsetInLine)) return null;

    const lineBefore = line.text.slice(0, offsetInLine);
    const getSymbols = () =>
      extractLatexProjectSymbols(options.getProjectFiles(), {
        path: activePath,
        content: context.state.doc.toString(),
      });

    // 1. \begin{...} and \end{...}
    const envMatch = /\\(begin|end)\{([A-Za-z0-9*._-]*)$/.exec(lineBefore);
    if (envMatch && isUnescapedCommandStart(lineBefore, envMatch.index)) {
      const kind = envMatch[1];
      const typed = envMatch[2] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      const seen = new Set<string>();
      const nearestUnclosed =
        kind === 'end'
          ? findNearestUnclosedEnvironment(
              context.state.sliceDoc(0, context.pos - envMatch[0].length),
            )
          : null;

      const completions: Completion[] = [];

      if (kind === 'end' && nearestUnclosed) {
        seen.add(nearestUnclosed);
        completions.push(buildEndEnvCompletion(nearestUnclosed, 'Closes open environment', 99));
      }

      for (const custom of symbols.customEnvironments) {
        if (seen.has(custom.name)) continue;
        seen.add(custom.name);
        completions.push(
          kind === 'begin'
            ? buildBeginEnvCompletion(custom.name, `env (${custom.file})`, 10)
            : buildEndEnvCompletion(custom.name, `env (${custom.file})`, 10),
        );
      }

      for (const builtIn of BUILTIN_ENVIRONMENTS) {
        if (seen.has(builtIn.name)) continue;
        seen.add(builtIn.name);
        completions.push(
          kind === 'begin'
            ? buildBeginEnvCompletion(builtIn.name, builtIn.detail, builtIn.boost)
            : buildEndEnvCompletion(builtIn.name, builtIn.detail, builtIn.boost),
        );
      }

      return {
        from,
        options: completions,
        validFor: /^[A-Za-z0-9*._-]*$/,
      };
    }

    // 2. \ref{...}, \eqref{...}, \pageref{...}, \autoref{...}, \cref{...}, \Cref{...}, \nameref{...}
    const refMatch =
      /\\(?:ref|eqref|pageref|autoref|cref|Cref|nameref)\{(?:[^}]*,)?[ \t]*([^},]*)$/.exec(
        lineBefore,
      );
    if (refMatch && isUnescapedCommandStart(lineBefore, refMatch.index)) {
      const typed = refMatch[1] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      if (symbols.labels.length === 0) return null;
      return {
        from,
        options: symbols.labels.map((label) => ({
          label: label.name,
          detail: label.file,
          type: 'variable',
        })),
        validFor: /^[^},\s]*$/,
      };
    }

    // 3. \cite[...]{...}, \citep, \citet, \autocite, \textcite, \parencite, \footcite, \citeauthor, \citeyear
    const citeMatch =
      /\\(?:cite|citep|citet|citeauthor|citeyear|autocite|textcite|parencite|footcite)\*?(?:\[[^\]]*\])*\{(?:[^}]*,)?[ \t]*([^},]*)$/.exec(
        lineBefore,
      );
    if (citeMatch && isUnescapedCommandStart(lineBefore, citeMatch.index)) {
      const typed = citeMatch[1] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      if (symbols.citations.length === 0) return null;
      return {
        from,
        options: symbols.citations.map((cit) => ({
          label: cit.key,
          detail: cit.title ? `${cit.title}` : `@${cit.entryType} (${cit.file})`,
          info: cit.title ? `@${cit.entryType} in ${cit.file}` : undefined,
          type: 'constant',
        })),
        validFor: /^[^},\s]*$/,
      };
    }

    // 4. \input{...}, \include{...}, \subfile{...}
    const inputMatch = /\\(?:input|include|subfile)\{([^}]*)$/.exec(lineBefore);
    if (inputMatch && isUnescapedCommandStart(lineBefore, inputMatch.index)) {
      const typed = inputMatch[1] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      const normalizedActive = activePath ? normalizeFilePath(activePath) : null;
      if (symbols.texFiles.length === 0) return null;
      return {
        from,
        options: symbols.texFiles.map((filePath) => ({
          label: stripExtension(filePath, '.tex'),
          detail: filePath,
          type: 'text',
          boost: filePath === normalizedActive ? -10 : 0,
        })),
        validFor: /^[^}]*$/,
      };
    }

    // 5. \includegraphics[...]{...}
    const graphicsMatch = /\\includegraphics\*?(?:\[[^\]]*\])?\{([^}]*)$/.exec(lineBefore);
    if (graphicsMatch && isUnescapedCommandStart(lineBefore, graphicsMatch.index)) {
      const typed = graphicsMatch[1] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      if (symbols.imageFiles.length === 0) return null;
      return {
        from,
        options: symbols.imageFiles.map((filePath) => ({
          label: filePath,
          detail: 'asset',
          type: 'text',
        })),
        validFor: /^[^}]*$/,
      };
    }

    // 6. \bibliography{...} / \addbibresource{...}
    const bibMatch = /\\(bibliography|addbibresource)\{(?:[^}]*,)?[ \t]*([^},]*)$/.exec(lineBefore);
    if (bibMatch && isUnescapedCommandStart(lineBefore, bibMatch.index)) {
      const command = bibMatch[1];
      const typed = bibMatch[2] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      if (symbols.bibFiles.length === 0) return null;
      return {
        from,
        options: symbols.bibFiles.map((filePath) => ({
          label: command === 'bibliography' ? stripExtension(filePath, '.bib') : filePath,
          detail: filePath,
          type: 'text',
        })),
        validFor: /^[^},\s]*$/,
      };
    }

    // 7. \usepackage[...]{...} / \RequirePackage[...]{...}
    const pkgMatch =
      /\\(?:usepackage|RequirePackage)(?:\[[^\]]*\])?\{(?:[^}]*,)?[ \t]*([^},]*)$/.exec(lineBefore);
    if (pkgMatch && isUnescapedCommandStart(lineBefore, pkgMatch.index)) {
      const typed = pkgMatch[1] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      const seen = new Set<string>();
      const completions: Completion[] = [];

      for (const styPath of symbols.styFiles) {
        const pkgName = stripExtension(styPath, '.sty');
        if (seen.has(pkgName)) continue;
        seen.add(pkgName);
        completions.push({
          label: pkgName,
          detail: `local (${styPath})`,
          type: 'namespace',
          boost: 10,
        });
      }

      for (const pkg of BUILTIN_PACKAGES) {
        if (seen.has(pkg.name)) continue;
        seen.add(pkg.name);
        completions.push({
          label: pkg.name,
          detail: pkg.detail,
          type: 'namespace',
        });
      }

      return {
        from,
        options: completions,
        validFor: /^[^},\s]*$/,
      };
    }

    // 8. \documentclass[...]{...}
    const clsMatch = /\\documentclass(?:\[[^\]]*\])?\{([^}]*)$/.exec(lineBefore);
    if (clsMatch && isUnescapedCommandStart(lineBefore, clsMatch.index)) {
      const typed = clsMatch[1] ?? '';
      const from = context.pos - typed.length;
      const symbols = getSymbols();
      const seen = new Set<string>();
      const completions: Completion[] = [];

      for (const clsPath of symbols.clsFiles) {
        const clsName = stripExtension(clsPath, '.cls');
        if (seen.has(clsName)) continue;
        seen.add(clsName);
        completions.push({
          label: clsName,
          detail: `local (${clsPath})`,
          type: 'class',
          boost: 10,
        });
      }

      for (const cls of BUILTIN_DOCUMENT_CLASSES) {
        if (seen.has(cls.name)) continue;
        seen.add(cls.name);
        completions.push({
          label: cls.name,
          detail: cls.detail,
          type: 'class',
        });
      }

      return {
        from,
        options: completions,
        validFor: /^[^}]*$/,
      };
    }

    // 9. General backslash commands (\sec, \frac, \custom...)
    const cmdMatch = /\\[a-zA-Z*]*$/.exec(lineBefore);
    if (cmdMatch && isUnescapedCommandStart(lineBefore, cmdMatch.index)) {
      const token = cmdMatch[0];
      // Require at least 1 character after `\` unless explicitly triggered (Ctrl+Space)
      if (token.length < 2 && !context.explicit) return null;
      const from = context.pos - token.length;
      const symbols = getSymbols();
      const seen = new Set<string>();
      const completions: Completion[] = [];

      for (const custom of symbols.customCommands) {
        if (seen.has(custom.name)) continue;
        seen.add(custom.name);
        completions.push(buildCustomCommandCompletion(custom));
      }

      for (const builtIn of BUILTIN_COMMAND_COMPLETIONS) {
        if (seen.has(builtIn.label)) continue;
        seen.add(builtIn.label);
        completions.push(builtIn);
      }

      return {
        from,
        options: completions,
        validFor: /^\\[a-zA-Z*]*$/,
      };
    }

    return null;
  };
}
