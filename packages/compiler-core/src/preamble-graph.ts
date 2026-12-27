import type { ProjectFileValue } from './types.js';

export type PreambleGraphResult =
  | {
      cacheable: true;
      splitIndex: number;
      splitLine: number;
      preambleSource: string;
      dependencies: string[];
    }
  | {
      cacheable: false;
      reason: 'no-begin-document' | 'dynamic-input' | 'missing-main-file';
      detail?: string;
    };

function isAsciiLetter(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function isEscaped(source: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && source.charCodeAt(i) === 92; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

const NON_FI_IF_COMMANDS = new Set([
  'iff',
  'ifthenelse',
  'ifdef',
  'ifundef',
  'ifcsdef',
  'ifcsundef',
  'ifblank',
  'ifnotblank',
  'ifstrempty',
  'ifstrequal',
  'ifbool',
  'ifboolexpr',
  'ifnumequal',
  'ifnumcomp',
  'ifdimequal',
  'ifdimcomp',
  'ifpackageloaded',
  'ifclassloaded',
  'iffileexists',
]);

function isConditionalCommand(cmd: string): boolean {
  return cmd.startsWith('if') && !NON_FI_IF_COMMANDS.has(cmd);
}

function maskCommentsAndIffalse(source: string): string {
  const len = source.length;
  const out = new Array<string>(len);
  let ifDepth = 0;
  let i = 0;

  while (i < len) {
    const ch = source[i];

    // Line comments run to end-of-line in both active and \iffalse regions.
    if (ch === '%' && !isEscaped(source, i)) {
      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        out[i] = ' ';
        i += 1;
      }
      continue;
    }

    if (ch === '\\' && !isEscaped(source, i)) {
      let end = i + 1;
      while (end < len && isAsciiLetter(source.charCodeAt(end))) {
        end += 1;
      }
      const cmd = source.slice(i + 1, end);

      if (ifDepth === 0) {
        if (cmd === 'iffalse') {
          ifDepth = 1;
          for (let j = i; j < end; j += 1) {
            out[j] = ' ';
          }
          i = end;
          continue;
        }
      } else {
        if (cmd === 'fi') {
          ifDepth -= 1;
        } else if (cmd === 'else' && ifDepth === 1) {
          ifDepth = 0;
        } else if (isConditionalCommand(cmd)) {
          ifDepth += 1;
        }
        for (let j = i; j < end; j += 1) {
          out[j] = ' ';
        }
        i = end;
        continue;
      }
    }

    if (ifDepth > 0 && ch !== '\n' && ch !== '\r') {
      out[i] = ' ';
    } else {
      out[i] = ch;
    }
    i += 1;
  }

  return out.join('');
}

function normalizeVirtualPath(rawPath: string): string | null {
  const segments = rawPath.replace(/^\/+/, '').split('/');
  const resolved: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }

  return resolved.length > 0 ? resolved.join('/') : null;
}

function dirnameOf(normalizedPath: string): string {
  const slash = normalizedPath.lastIndexOf('/');
  return slash === -1 ? '' : normalizedPath.slice(0, slash);
}

function countLineBreaks(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\r') {
      count += 1;
      if (text[i + 1] === '\n') i += 1;
    } else if (ch === '\n') {
      count += 1;
    }
  }
  return count;
}

function skipWhitespace(text: string, start: number): number {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) {
    i += 1;
  }
  return i;
}

function skipOptionalBracketArg(text: string, start: number): number {
  const i = skipWhitespace(text, start);
  if (text[i] !== '[') return i;

  let depth = 1;
  let pos = i + 1;
  while (pos < text.length && depth > 0) {
    const ch = text[pos];
    if (ch === '\\') {
      pos += 2;
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') depth -= 1;
    pos += 1;
  }
  return pos;
}

function readBracedArg(text: string, start: number): { value: string; end: number } | null {
  const i = skipWhitespace(text, start);
  if (text[i] !== '{') return null;

  let depth = 1;
  let pos = i + 1;
  while (pos < text.length && depth > 0) {
    const ch = text[pos];
    if (ch === '\\') {
      pos += 2;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') depth -= 1;
    pos += 1;
  }
  if (depth !== 0) return null;
  return { value: text.slice(i + 1, pos - 1), end: pos };
}

function readTeXInputTarget(text: string, start: number): { value: string; end: number } | null {
  const braced = readBracedArg(text, start);
  if (braced) return braced;

  const i = skipWhitespace(text, start);
  if (i >= text.length) return null;

  let pos = i;
  while (pos < text.length && !/\s/.test(text[pos]) && text[pos] !== '{' && text[pos] !== '}') {
    pos += 1;
  }
  if (pos === i) return null;
  return { value: text.slice(i, pos), end: pos };
}

function isDynamicTarget(raw: string): boolean {
  return raw.includes('\\') || raw.includes('#');
}

function resolveProjectFile(
  rawTarget: string,
  extensions: string[],
  currentDir: string,
  mainFileDir: string,
  fileMap: Map<string, ProjectFileValue>,
): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  const baseDirs = trimmed.startsWith('/')
    ? ['']
    : Array.from(new Set([mainFileDir, currentDir, '']));

  const candidates = new Set<string>([trimmed]);
  for (const ext of extensions) {
    if (!trimmed.endsWith(ext)) {
      candidates.add(`${trimmed}${ext}`);
    }
  }

  for (const dir of baseDirs) {
    for (const candidate of candidates) {
      const joined = candidate.startsWith('/')
        ? candidate
        : dir
          ? `${dir}/${candidate}`
          : candidate;
      const normalized = normalizeVirtualPath(joined);
      if (normalized && fileMap.has(normalized)) {
        return normalized;
      }
    }
  }

  return null;
}

const COMMAND_PATTERN_SOURCE =
  '\\\\(documentclass|LoadClassWithOptions|LoadClass|usepackage|RequirePackageWithOptions|RequirePackage|InputIfFileExists|input|include)(?![a-zA-Z])';

type DynamicInputError = { reason: 'dynamic-input'; detail: string };

function scanFileDependencies(
  maskedSource: string,
  currentDir: string,
  mainFileDir: string,
  fileMap: Map<string, ProjectFileValue>,
  visited: Set<string>,
  dependencies: string[],
): DynamicInputError | null {
  const commandPattern = new RegExp(COMMAND_PATTERN_SOURCE, 'g');
  let match: RegExpExecArray | null;

  while ((match = commandPattern.exec(maskedSource)) !== null) {
    const start = match.index;
    if (isEscaped(maskedSource, start)) continue;

    const command = match[1];
    const afterCmd = start + match[0].length;

    if (
      command === 'documentclass' ||
      command === 'LoadClass' ||
      command === 'LoadClassWithOptions' ||
      command === 'usepackage' ||
      command === 'RequirePackage' ||
      command === 'RequirePackageWithOptions'
    ) {
      const afterOpts = skipOptionalBracketArg(maskedSource, afterCmd);
      const arg = readBracedArg(maskedSource, afterOpts);
      if (!arg) continue;

      const isClass =
        command === 'documentclass' ||
        command === 'LoadClass' ||
        command === 'LoadClassWithOptions';
      const names = isClass ? [arg.value] : arg.value.split(',');

      for (const rawName of names) {
        const trimmed = rawName.trim();
        if (!trimmed) continue;
        if (isDynamicTarget(trimmed)) {
          return {
            reason: 'dynamic-input',
            detail: maskedSource.slice(start, arg.end).trim(),
          };
        }

        const resolved = resolveProjectFile(
          trimmed,
          isClass ? ['.cls'] : ['.sty'],
          currentDir,
          mainFileDir,
          fileMap,
        );
        if (resolved && !visited.has(resolved)) {
          visited.add(resolved);
          dependencies.push(resolved);
          const content = fileMap.get(resolved);
          if (typeof content === 'string') {
            const nestedError = scanFileDependencies(
              maskCommentsAndIffalse(content),
              dirnameOf(resolved),
              mainFileDir,
              fileMap,
              visited,
              dependencies,
            );
            if (nestedError) return nestedError;
          }
        }
      }
      continue;
    }

    // \input, \include, \InputIfFileExists
    const arg = readTeXInputTarget(maskedSource, afterCmd);
    if (!arg) continue;
    const trimmed = arg.value.trim();
    if (!trimmed) continue;

    if (isDynamicTarget(trimmed)) {
      return {
        reason: 'dynamic-input',
        detail: maskedSource.slice(start, arg.end).trim(),
      };
    }

    const resolved = resolveProjectFile(trimmed, ['.tex'], currentDir, mainFileDir, fileMap);
    if (resolved && !visited.has(resolved)) {
      visited.add(resolved);
      dependencies.push(resolved);
      const content = fileMap.get(resolved);
      if (typeof content === 'string') {
        const nestedError = scanFileDependencies(
          maskCommentsAndIffalse(content),
          dirnameOf(resolved),
          mainFileDir,
          fileMap,
          visited,
          dependencies,
        );
        if (nestedError) return nestedError;
      }
    }
  }

  return null;
}

export function extractPreambleDependencyGraph(
  mainFile: string,
  files: Record<string, ProjectFileValue>,
): PreambleGraphResult {
  const fileMap = new Map<string, ProjectFileValue>();
  for (const [rawPath, content] of Object.entries(files)) {
    const normalized = normalizeVirtualPath(rawPath);
    if (normalized) {
      fileMap.set(normalized, content);
    }
  }

  const normalizedMain = normalizeVirtualPath(mainFile);
  const mainContent = normalizedMain ? fileMap.get(normalizedMain) : undefined;
  if (!normalizedMain || typeof mainContent !== 'string') {
    return {
      cacheable: false,
      reason: 'missing-main-file',
      detail: mainFile,
    };
  }

  const maskedMain = maskCommentsAndIffalse(mainContent);
  const beginDocPattern = /\\begin\s*\{document\}/g;
  let validBeginDoc: RegExpExecArray | null = null;
  let candidate: RegExpExecArray | null;
  while ((candidate = beginDocPattern.exec(maskedMain)) !== null) {
    if (!isEscaped(maskedMain, candidate.index)) {
      validBeginDoc = candidate;
      break;
    }
  }
  if (!validBeginDoc) {
    return {
      cacheable: false,
      reason: 'no-begin-document',
    };
  }

  return buildResult(normalizedMain, mainContent, maskedMain, validBeginDoc.index, fileMap);
}

function buildResult(
  normalizedMain: string,
  mainContent: string,
  maskedMain: string,
  beginDocIndex: number,
  fileMap: Map<string, ProjectFileValue>,
): PreambleGraphResult {
  const beforeBeginDoc = maskedMain.slice(0, beginDocIndex);
  const endOfDumpPattern = /\\endofdump(?![a-zA-Z])/g;
  let splitIndex = beginDocIndex;
  let endOfDumpMatch: RegExpExecArray | null;
  while ((endOfDumpMatch = endOfDumpPattern.exec(beforeBeginDoc)) !== null) {
    if (!isEscaped(beforeBeginDoc, endOfDumpMatch.index)) {
      splitIndex = endOfDumpMatch.index;
      break;
    }
  }

  const mainFileDir = dirnameOf(normalizedMain);
  const preambleSource = mainContent.slice(0, splitIndex);
  const splitLine = countLineBreaks(preambleSource) + 1;
  const maskedPreamble = maskedMain.slice(0, splitIndex);

  const visited = new Set<string>([normalizedMain]);
  const dependencies: string[] = [];

  const scanError = scanFileDependencies(
    maskedPreamble,
    mainFileDir,
    mainFileDir,
    fileMap,
    visited,
    dependencies,
  );
  if (scanError) {
    return {
      cacheable: false,
      reason: scanError.reason,
      detail: scanError.detail,
    };
  }

  dependencies.sort();

  return {
    cacheable: true,
    splitIndex,
    splitLine,
    preambleSource,
    dependencies,
  };
}

export function padStrippedPreambleLines(fullSource: string, splitIndex: number): string {
  const clamped = Math.max(0, Math.min(splitIndex, fullSource.length));
  const lineCount = countLineBreaks(fullSource.slice(0, clamped));
  return `${'%\n'.repeat(lineCount)}${fullSource.slice(clamped)}`;
}
