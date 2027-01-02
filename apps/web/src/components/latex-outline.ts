export interface LatexOutlineItem {
  level: number;
  command: 'part' | 'chapter' | 'section' | 'subsection' | 'subsubsection';
  title: string;
  line: number;
}

const OUTLINE_LEVELS: Record<LatexOutlineItem['command'], number> = {
  part: 0,
  chapter: 1,
  section: 2,
  subsection: 3,
  subsubsection: 4,
};

const HEADING_PREFIX_PATTERN =
  /\\(part|chapter|section|subsection|subsubsection)(?![a-zA-Z])\*?(?:\[[^\]]*\])?\{/g;

function extractBalancedBraceContent(
  line: string,
  startIndex: number,
): { title: string; endIndex: number } | null {
  let depth = 1;
  for (let i = startIndex; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return { title: line.slice(startIndex, i), endIndex: i + 1 };
      }
    }
  }
  return null;
}

function stripLatexComment(line: string): string {
  let backslashes = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\') {
      backslashes += 1;
    } else if (ch === '%' && backslashes % 2 === 0) {
      return line.slice(0, i);
    } else {
      backslashes = 0;
    }
  }
  return line;
}

export function extractLatexOutline(source: string): LatexOutlineItem[] {
  const items: LatexOutlineItem[] = [];
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const cleanLine = stripLatexComment(lines[index]);
    if (!cleanLine.includes('\\')) continue;

    HEADING_PREFIX_PATTERN.lastIndex = 0;
    for (;;) {
      const match = HEADING_PREFIX_PATTERN.exec(cleanLine);
      if (!match) break;
      const command = match[1] as LatexOutlineItem['command'];
      const contentStart = match.index + match[0].length;
      const scanned = extractBalancedBraceContent(cleanLine, contentStart);
      if (!scanned) break;
      HEADING_PREFIX_PATTERN.lastIndex = scanned.endIndex;
      const title = scanned.title.trim();
      if (!title) continue;
      items.push({
        level: OUTLINE_LEVELS[command],
        command,
        title,
        line: index + 1,
      });
    }
  }

  return items;
}

export function countLatexWords(source: string): number {
  const withoutComments = source.split(/\r?\n/).map(stripLatexComment).join('\n');
  const withoutCommands = withoutComments
    .replace(/\\[a-zA-Z@]+\*?/g, ' ')
    .replace(/\\./g, ' ')
    .replace(/[{}[\]$&~^_]+/g, ' ');
  const matches = withoutCommands.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}
