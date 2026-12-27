import type { Diagnostic } from './types.js';

const FILE_LINE_ERROR_RE =
  /^((?:\.\.?[\\/]|\/)?[^:<>|*?\r\n]+?\.(?:tex|sty|cls|ltx|bib|bbl|aux|def|cfg|clo|fd|tikz|pgf)):(\d+):\s*(.+)$/i;
const PKG_CLASS_ERROR_RE =
  /^(?:LaTeX|Package\s+([^\s]+)|Class\s+([^\s]+))\s+Error:\s*(.+)$/;
const PKG_CLASS_WARNING_RE =
  /^(?:LaTeX(?:\s+Font)?|Package\s+([^\s]+)|Class\s+([^\s]+))\s+Warning:\s*(.+)$/;
const INPUT_LINE_RE = /on input line (\d+)/i;
const ERROR_LINE_RE = /^l\.(\d+)\b/;
const CONTINUATION_PREFIX_RE = /^\(([a-zA-Z0-9_-]+)\)(?:\s+(.*)|\s*)$/;
const TEX_PATH_EXT_RE = /\.(?:tex|sty|cls|ltx|bib|bbl|aux|def|cfg|clo|fd|out|toc)$/i;

const RERUN_PATTERNS = [
  /Rerun to get\b/i,
  /Label\(s\) may have changed/i,
  /Citation\b[^\n]*\bundefined\b/i,
  /Table widths have changed/i,
  /Please\s+\(re\)run\s+LaTeX/i,
  /Rerun LaTeX/i,
];

const BIBER_LOG_RE = /(?:Please\s+\(re\)run\s+Biber|Run\s+biber\s+on\b)/i;

const MISSING_FONT_PATTERNS = [
  /The font\s+"([^"]+)"\s+cannot be found/i,
  /Font\s+\\[^/]+\/([^(/]+)(?:\([^)]*\))?\/[^\s]*\s+not loadable:\s*Metric \(TFM\) file or installed font not found/i,
  /font\s+"([^"]+)"\s+not found/i,
];

const AUX_BIB_CMD_RE = /\\(citation|bibdata|bibstyle)\{([^}]*)\}/g;

function normalizePath(rawPath: string): string {
  const slashes = rawPath.trim().replace(/\\/g, '/');
  const segments = slashes.split('/');
  const resolved: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..' && resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }

  return resolved.join('/');
}

function isLikelyTexFilePath(token: string): boolean {
  if (!token) return false;
  if (token.startsWith('./') || token.startsWith('/') || token.startsWith('.\\')) return true;
  if (token.includes('/') || token.includes('\\')) return TEX_PATH_EXT_RE.test(token);
  return TEX_PATH_EXT_RE.test(token);
}

function updateFileStack(line: string, stack: Array<string | null>): void {
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    if (ch === '(') {
      let end = i + 1;
      while (end < line.length && !/[\s()[\]]/.test(line[end])) {
        end += 1;
      }
      const token = line.slice(i + 1, end);
      stack.push(isLikelyTexFilePath(token) ? normalizePath(token) : null);
      i = end;
      continue;
    }
    if (ch === ')') {
      if (stack.length > 0) stack.pop();
    }
    i += 1;
  }
}

function currentFileFromStack(stack: Array<string | null>, fallback: string): string {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i];
    if (entry !== null) return entry;
  }
  return fallback;
}

function buildHintForMessage(message: string): string | undefined {
  const missingFont = detectMissingFont(message);
  if (missingFont) {
    return `Upload the "${missingFont}" font file (.ttf/.otf/.ttc/.pfb) to your project or switch to a bundled TeX Live font (such as Latin Modern or DejaVu Sans).`;
  }

  if (BIBER_LOG_RE.test(message)) {
    return 'Biber is not available in the browser engine. Switch biblatex to backend=bibtex or provide a pre-generated .bbl file in your project.';
  }

  return undefined;
}

function makeDiagnostic(
  severity: Diagnostic['severity'],
  file: string,
  line: number,
  message: string,
): Diagnostic {
  const hint = buildHintForMessage(message);
  return hint ? { severity, file, line, message, hint } : { severity, file, line, message };
}

function collectContinuations(
  lines: string[],
  startIndex: number,
  packageName: string | null,
): { extra: string[]; nextIndex: number } {
  const extra: string[] = [];
  let idx = startIndex;

  while (idx < lines.length) {
    const nextLine = lines[idx];
    const contMatch = CONTINUATION_PREFIX_RE.exec(nextLine);
    if (contMatch && (!packageName || contMatch[1].toLowerCase() === packageName.toLowerCase())) {
      const piece = (contMatch[2] ?? '').trim();
      if (piece) extra.push(piece);
      idx += 1;
      continue;
    }
    break;
  }

  return { extra, nextIndex: idx };
}

function findNearbyErrorLine(lines: string[], startIndex: number): number {
  const limit = Math.min(lines.length, startIndex + 5);
  for (let i = startIndex; i < limit; i += 1) {
    const line = lines[i];
    if (
      FILE_LINE_ERROR_RE.test(line) ||
      line.startsWith('! ') ||
      PKG_CLASS_ERROR_RE.test(line) ||
      PKG_CLASS_WARNING_RE.test(line)
    ) {
      break;
    }
    const errLineMatch = ERROR_LINE_RE.exec(line);
    if (errLineMatch) return Number(errLineMatch[1]);
    const inputLineMatch = INPUT_LINE_RE.exec(line);
    if (inputLineMatch) return Number(inputLineMatch[1]);
  }
  return 0;
}

function appendUniqueCsvKeys(raw: string, seen: Set<string>, out: string[]): void {
  for (const part of raw.split(',')) {
    const key = part.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
}

export function detectRerunNeeded(log: string): boolean {
  return RERUN_PATTERNS.some((pattern) => pattern.test(log));
}

export function detectMissingFont(log: string): string | null {
  const unwrapped = log.replace(/\r?\n\([a-zA-Z0-9_-]+\)\s+/g, ' ');
  for (const pattern of MISSING_FONT_PATTERNS) {
    const match = pattern.exec(unwrapped);
    if (match?.[1]) {
      return match[1].replace(/\s+/g, ' ').trim();
    }
  }
  return null;
}

export function detectBiberRequired(log: string, hasBcf: boolean, hasBbl: boolean): boolean {
  if (hasBcf && !hasBbl) return true;
  return BIBER_LOG_RE.test(log);
}

export function extractAuxCitationSignature(auxContent: string): {
  hasCitations: boolean;
  signature: string;
} {
  const citations: string[] = [];
  const bibdata: string[] = [];
  const bibstyles: string[] = [];
  const seenCitations = new Set<string>();
  const seenBibdata = new Set<string>();
  const seenBibstyles = new Set<string>();

  AUX_BIB_CMD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = AUX_BIB_CMD_RE.exec(auxContent)) !== null) {
    const cmd = match[1];
    const value = match[2];
    if (cmd === 'citation') {
      appendUniqueCsvKeys(value, seenCitations, citations);
    } else if (cmd === 'bibdata') {
      appendUniqueCsvKeys(value, seenBibdata, bibdata);
    } else if (cmd === 'bibstyle') {
      appendUniqueCsvKeys(value, seenBibstyles, bibstyles);
    }
  }

  const hasCitations = citations.length > 0;
  if (!hasCitations && bibdata.length === 0 && bibstyles.length === 0) {
    return { hasCitations: false, signature: '' };
  }

  return {
    hasCitations,
    signature: `c:${citations.join(',')}|d:${bibdata.join(',')}|s:${bibstyles.join(',')}`,
  };
}

export function parseTexLog(log: string, mainFile: string): Diagnostic[] {
  const defaultFile = normalizePath(mainFile) || mainFile;
  const lines = log.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const diagnostics: Diagnostic[] = [];
  const fileStack: Array<string | null> = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    const fileLineMatch = FILE_LINE_ERROR_RE.exec(line);
    if (fileLineMatch) {
      const file = normalizePath(fileLineMatch[1]) || defaultFile;
      const lineNum = Number(fileLineMatch[2]);
      let message = fileLineMatch[3].trim();
      const pkgMatch = PKG_CLASS_ERROR_RE.exec(message) ?? PKG_CLASS_WARNING_RE.exec(message);
      let nextIdx = i + 1;

      if (pkgMatch) {
        const pkgName = pkgMatch[1] ?? pkgMatch[2] ?? null;
        const cont = collectContinuations(lines, nextIdx, pkgName);
        if (cont.extra.length > 0) {
          message = `${message} ${cont.extra.join(' ')}`;
        }
        nextIdx = cont.nextIndex;
      }

      const severity: Diagnostic['severity'] = PKG_CLASS_WARNING_RE.test(message)
        ? 'warning'
        : 'error';
      diagnostics.push(makeDiagnostic(severity, file, lineNum, message));
      i = nextIdx;
      continue;
    }

    if (line.startsWith('! ')) {
      let message = line.slice(2).trim();
      const pkgMatch = PKG_CLASS_ERROR_RE.exec(message);
      let nextIdx = i + 1;

      if (pkgMatch) {
        const pkgName = pkgMatch[1] ?? pkgMatch[2] ?? null;
        const cont = collectContinuations(lines, nextIdx, pkgName);
        if (cont.extra.length > 0) {
          message = `${message} ${cont.extra.join(' ')}`;
        }
        nextIdx = cont.nextIndex;
      }

      const lineNum =
        Number(INPUT_LINE_RE.exec(message)?.[1] ?? 0) || findNearbyErrorLine(lines, nextIdx);
      diagnostics.push(
        makeDiagnostic('error', currentFileFromStack(fileStack, defaultFile), lineNum, message),
      );
      i = nextIdx;
      continue;
    }

    const pkgErrorMatch = PKG_CLASS_ERROR_RE.exec(line);
    if (pkgErrorMatch) {
      const pkgName = pkgErrorMatch[1] ?? pkgErrorMatch[2] ?? null;
      const cont = collectContinuations(lines, i + 1, pkgName);
      const message =
        cont.extra.length > 0 ? `${line.trim()} ${cont.extra.join(' ')}` : line.trim();
      const lineNum =
        Number(INPUT_LINE_RE.exec(message)?.[1] ?? 0) || findNearbyErrorLine(lines, cont.nextIndex);
      diagnostics.push(
        makeDiagnostic('error', currentFileFromStack(fileStack, defaultFile), lineNum, message),
      );
      i = cont.nextIndex;
      continue;
    }

    const pkgWarningMatch = PKG_CLASS_WARNING_RE.exec(line);
    if (pkgWarningMatch) {
      const pkgName = pkgWarningMatch[1] ?? pkgWarningMatch[2] ?? null;
      const cont = collectContinuations(lines, i + 1, pkgName);
      let message =
        cont.extra.length > 0 ? `${line.trim()} ${cont.extra.join(' ')}` : line.trim();
      let nextIdx = cont.nextIndex;

      if (!pkgName && !message.endsWith('.') && !INPUT_LINE_RE.test(message)) {
        while (nextIdx < lines.length && /^\s+\S/.test(lines[nextIdx])) {
          const piece = lines[nextIdx].trim();
          message = `${message} ${piece}`;
          nextIdx += 1;
          if (piece.endsWith('.')) break;
        }
      }

      const lineNum = Number(INPUT_LINE_RE.exec(message)?.[1] ?? 0);
      diagnostics.push(
        makeDiagnostic('warning', currentFileFromStack(fileStack, defaultFile), lineNum, message),
      );
      i = nextIdx;
      continue;
    }

    updateFileStack(line, fileStack);
    i += 1;
  }

  return diagnostics;
}
