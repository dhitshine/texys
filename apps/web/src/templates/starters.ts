import { sha256Hex } from '@texys/compiler-core';
import type { ProjectData, ProjectFileEntry } from '../store/project-db.js';

const ACADEMIC_MAIN_TEX = `\\input{preamble}

\\title{Incremental Format Caching for Browser-Based TeX Compilation}
\\author{texys Research Group}
\\date{\\today}

\\begin{document}
\\maketitle

\\begin{abstract}
We present a local-first multi-file \\LaTeX{} authoring workflow powered by
WebAssembly. By compiling stable multi-file preambles into reusable \\texttt{.fmt}
snapshots and synchronizing only changed source files across worker boundaries,
iterative body edits complete in a fraction of a cold compilation pass.
\\end{abstract}

\\input{chapters/intro}
\\input{chapters/methodology}

\\bibliographystyle{plain}
\\bibliography{refs}

\\end{document}
`;

const ACADEMIC_PREAMBLE_TEX = `\\documentclass[11pt]{article}

\\usepackage[margin=1in]{geometry}
\\usepackage{amsmath}
\\usepackage{amssymb}
\\usepackage{graphicx}
\\usepackage{booktabs}
\\usepackage{hyperref}
\\usepackage{custom}

\\hypersetup{
  colorlinks=true,
  linkcolor=blue,
  citecolor=blue,
  urlcolor=blue
}
`;

const ACADEMIC_CUSTOM_STY = `\\NeedsTeXFormat{LaTeX2e}
\\ProvidesPackage{custom}[2026/12/27 texys starter macros]

\\newcommand{\\texys}{\\textsc{texys}}
\\newcommand{\\R}{\\mathbb{R}}
\\newcommand{\\E}{\\mathbb{E}}

\\newenvironment{keyinsight}{%
  \\par\\medskip\\noindent\\textbf{Key Insight.}\\ %
}{%
  \\par\\medskip
}
`;

const ACADEMIC_INTRO_TEX = `\\section{Introduction}
\\label{sec:intro}

Academic manuscripts commonly load dozens of macro packages in a shared preamble
before entering the document body. Traditional WebAssembly \\LaTeX{} runners
re-parse that entire preamble on every keystroke \\cite{knuth1984texbook}.

In \\texys{}, preamble dependencies such as \\texttt{preamble.tex} and
\\texttt{custom.sty} are hashed transitively. When only body text changes,
the engine loads a cached format image and skips straight to the document body:
\\begin{equation}
  T_{\\text{edit}} = T_{\\text{fmt-load}} + T_{\\text{body}} \\ll T_{\\text{cold}}.
  \\label{eq:speedup}
\\end{equation}
Section~\\ref{sec:methodology} outlines the delta synchronization and multi-pass
strategy \\cite{lamport1994latex}.
`;

const ACADEMIC_METHODOLOGY_TEX = `\\section{Methodology}
\\label{sec:methodology}

Each edit computes a deterministic file delta and updates only modified paths
inside the worker virtual filesystem. Stable auxiliary files persist across
rebuilds so cross-references converge quickly.

\\begin{align}
  \\Delta(S_{t-1}, S_t) &= \\{ f \\in S_t \\mid h(f) \\neq h_{t-1}(f) \\}, \\\\
  \\E[T_{\\text{pass}}] &= \\int_{\\R} p(\\tau)\\,\\tau\\,d\\tau.
\\end{align}

\\begin{table}[h]
  \\centering
  \\caption{Compilation stages in the \\texys{} browser pipeline.}
  \\label{tab:stages}
  \\begin{tabular}{lll}
    \\toprule
    Stage & Input & Reuse Policy \\\\
    \\midrule
    Format cache & Preamble dependency graph & L1 RAM / OPFS L2 \\\\
    File sync & SHA-256 content hashes & Incremental delta \\\\
    Reference pass & Persistent \\texttt{.aux}/\\texttt{.bbl} & Skip when unchanged \\\\
    \\bottomrule
  \\end{tabular}
\\end{table}

\\begin{keyinsight}
Edit any sentence in \\texttt{chapters/intro.tex} or this chapter and recompile
to experience warm \\texttt{.fmt} reuse while keeping exact source line numbers.
\\end{keyinsight}
`;

const ACADEMIC_REFS_BIB = `@book{knuth1984texbook,
  author    = {Donald E. Knuth},
  title     = {The TeXbook},
  publisher = {Addison-Wesley},
  year      = {1984}
}

@book{lamport1994latex,
  author    = {Leslie Lamport},
  title     = {LaTeX: A Document Preparation System},
  edition   = {2nd},
  publisher = {Addison-Wesley},
  year      = {1994}
}
`;

const XELATEX_MAIN_TEX = `\\documentclass[11pt]{article}
\\usepackage[margin=1in]{geometry}
\\usepackage{fontspec}

\\setmainfont{DejaVuSans}[Path=fonts/, Extension=.ttf]

\\title{Unicode Typography with Custom Project Fonts}
\\author{texys XeLaTeX Starter}
\\date{\\today}

\\begin{document}
\\maketitle

This document compiles locally with \\textbf{XeLaTeX} using the bundled
\\texttt{fonts/DejaVuSans.ttf} OpenType/TrueType font asset.

\\section*{International Text}
\\begin{itemize}
  \\item French: L'\\'{e}criture scientifique en toute libert\\'{e} — caf\\'{e}, r\\'{e}sum\\'{e}, na\\"{i}ve.
  \\item German: Gr\\"{o}\\ss{}e, \\"{U}bersicht, Pr\\"{a}zision.
  \\item Spanish: Tipograf\\'{i}a moderna en espa\\~{n}ol.
  \\item Greek: α, β, γ, Δ, λ, π, σ, Ω — Γραφή και μαθηματικά.
  \\item Cyrillic: Привет, мир! Типографика и формулы.
\\end{itemize}

\\section*{Unicode Mathematical Symbols}
Direct UTF-8 glyphs render seamlessly inside running prose:

\\medskip
∀ x ∈ ℝ, ∃ ε > 0 : |x − y| ≤ ε → ∑ f(x) ≈ ∫ g(t) dt, π ≠ ∞, α + β ≥ γ.

\\medskip
Upload your own \\texttt{.ttf} or \\texttt{.otf} fonts into \\texttt{fonts/}
and reference them with \\texttt{\\textbackslash setmainfont}.

\\end{document}
`;

async function textFile(content: string): Promise<ProjectFileEntry> {
  return {
    content,
    hash: await sha256Hex(content),
    isBinary: false,
  };
}

async function binaryFile(bytes: Uint8Array): Promise<ProjectFileEntry> {
  const copy = new Uint8Array(bytes);
  return {
    content: copy,
    hash: await sha256Hex(copy),
    isBinary: true,
  };
}

export async function createAcademicPaperStarter(): Promise<ProjectData> {
  const now = Date.now();
  return {
    meta: {
      id: 'starter-academic-paper',
      name: 'Multi-File Academic Paper',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: now,
      updatedAt: now,
    },
    files: {
      'main.tex': await textFile(ACADEMIC_MAIN_TEX),
      'preamble.tex': await textFile(ACADEMIC_PREAMBLE_TEX),
      'custom.sty': await textFile(ACADEMIC_CUSTOM_STY),
      'chapters/intro.tex': await textFile(ACADEMIC_INTRO_TEX),
      'chapters/methodology.tex': await textFile(ACADEMIC_METHODOLOGY_TEX),
      'refs.bib': await textFile(ACADEMIC_REFS_BIB),
    },
  };
}

export async function createXeLatexFontStarter(
  fontBytesOverride?: Uint8Array,
): Promise<ProjectData> {
  const now = Date.now();
  const fontBytes =
    fontBytesOverride ??
    (await (async () => {
      const { loadDejaVuSansBytes } = await import('./assets/dejavu-sans.js');
      return loadDejaVuSansBytes();
    })());

  return {
    meta: {
      id: 'starter-xelatex-font',
      name: 'Custom-Font Document (XeLaTeX)',
      engine: 'xelatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: now,
      updatedAt: now,
    },
    files: {
      'main.tex': await textFile(XELATEX_MAIN_TEX),
      'fonts/DejaVuSans.ttf': await binaryFile(fontBytes),
    },
  };
}
