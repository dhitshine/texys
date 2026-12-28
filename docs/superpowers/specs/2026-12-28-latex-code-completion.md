# LaTeX Code Completion Specification

**Date:** 2026-12-28

## Goal

Provide fast, context-aware LaTeX code completion inside `EditorPane` (CodeMirror 6) using both curated LaTeX catalogs and live project symbols (labels, citations, custom commands/environments, and project files).

## Scope

- Pure completion & symbol extraction module: `apps/web/src/components/latex-completion.ts`.
- Context-aware completion triggers inside `.tex`, `.sty`, `.cls`, `.ltx`, `.dtx`, `.ins` files (suppressed inside `%` comments, with `\%` vs `\\%` escape handling):
  1. **Commands (`\...`)**: curated LaTeX structure, sectioning, formatting, math, Greek/symbol commands (with CodeMirror 6 snippet tab-stops) plus project-defined `\newcommand`, `\renewcommand`, `\providecommand`, and `\DeclareMathOperator`.
  2. **Environments (`\begin{...}` / `\end{...}`)**: built-in + `\newenvironment`/`\renewenvironment` names; accepting `\begin{env}` expands into a matched `\begin{env}...\end{env}` block (consuming any adjacent `}`), and `\end{...}` boosts the nearest unclosed `\begin{env}` above the cursor.
  3. **Labels (`\ref`, `\eqref`, `\pageref`, `\autoref`, `\cref`, `\Cref`, `\nameref`)**: all `\label{...}` symbols across project text files and the live editor buffer, including comma-separated lists.
  4. **Citations (`\cite`, `\citep`, `\citet`, `\citeauthor`, `\citeyear`, `\autocite`, `\textcite`, `\parencite`, `\footcite`)**: BibTeX `@type{key,` entries across `.bib` files (ignoring `@comment`/`@preamble`/`@string`) and `\bibitem` entries across `.tex` files, supporting optional `[...]` and comma-separated keys.
  5. **Project files**:
     - `\input{...}`, `\include{...}`, `\subfile{...}` → `.tex` files (extensionless per LaTeX convention).
     - `\includegraphics[...]{...}` → `.png`, `.jpg`, `.jpeg`, `.pdf`, `.eps`, `.svg`, `.webp` files.
     - `\bibliography{...}` → `.bib` files without `.bib`; `\addbibresource{...}` → `.bib` files with `.bib`.
  6. **Packages & document classes**: `\usepackage[...]{...}` / `\RequirePackage[...]{...}` (curated packages + local `.sty` files, comma-separated) and `\documentclass[...]{...}` (curated classes + local `.cls` files).
- Integrated into `EditorPane` via `@codemirror/autocomplete` with semantic CSS token styling (light & dark themes, no raw hex, no emojis) and `Tab`/`Enter`/`Escape`/`Ctrl+Space` bindings.
- `EditorPage` passes `projectFiles={activeProject.files}` into `EditorPane` without re-mounting CodeMirror on edits.

## Non-goals

- Full TeX macro expansion or language-server (TexLab) execution.
- Autocompletion inside `.bib` or non-TeX text files.
