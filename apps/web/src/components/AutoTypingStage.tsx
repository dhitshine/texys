import { FileCode, Pause, Play } from '@phosphor-icons/react';
import { m } from 'motion/react';
import { type ReactElement, type ReactNode, useEffect, useMemo, useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

type StageScenarioId = 'pdflatex' | 'xelatex' | 'synctex';
type StagePhase = 'typing' | 'compiling' | 'done';
type TokenTone = 'cmd' | 'kw' | 'brace' | 'str' | 'type' | 'math' | 'comment' | 'plain';

interface CodeToken {
  text: string;
  tone: TokenTone;
}

interface CodeLine {
  num: number;
  highlighted?: boolean;
  tokens: CodeToken[];
}

interface StageScenario {
  id: StageScenarioId;
  tabLabel: string;
  fileName: string;
  doneStatus: string;
  codeLines: CodeLine[];
  blockCount: number;
  paperTitle: string;
  paperAuthor: string;
  paperSection: string;
  paperBody: string;
  paperFooterLeft: string;
  paperFooterRight: string;
}

const TOKEN_TONE_CLASS: Record<TokenTone, string> = {
  cmd: 'text-syntax-command',
  kw: 'text-syntax-keyword',
  brace: 'text-syntax-brace',
  str: 'text-syntax-string',
  type: 'text-syntax-type',
  math: 'text-syntax-math',
  comment: 'text-syntax-comment italic',
  plain: 'text-foreground',
};

const DEFAULT_SCENARIO: StageScenario = {
  id: 'pdflatex',
  tabLabel: 'pdfLaTeX',
  fileName: 'chapters/method.tex',
  doneStatus: '0.6 s · cached .fmt',
  codeLines: [
    {
      num: 1,
      tokens: [
        { text: '\\input', tone: 'cmd' },
        { text: '{preamble}', tone: 'brace' },
        { text: ' % L1 .fmt', tone: 'comment' },
      ],
    },
    {
      num: 2,
      tokens: [
        { text: '\\section', tone: 'cmd' },
        { text: '{Incremental}', tone: 'plain' },
      ],
    },
    {
      num: 3,
      highlighted: true,
      tokens: [
        { text: '\\begin', tone: 'kw' },
        { text: '{equation}', tone: 'type' },
      ],
    },
    {
      num: 4,
      highlighted: true,
      tokens: [{ text: '  T_w = T_{fmt} + T_{body}', tone: 'math' }],
    },
    {
      num: 5,
      highlighted: true,
      tokens: [
        { text: '\\end', tone: 'kw' },
        { text: '{equation}', tone: 'type' },
      ],
    },
    {
      num: 6,
      tokens: [
        { text: 'Refs: ', tone: 'plain' },
        { text: '\\cite', tone: 'cmd' },
        { text: '{knuth1984}', tone: 'str' },
      ],
    },
  ],
  blockCount: 5,
  paperTitle: 'Incremental Format Caching in WebAssembly',
  paperAuthor: 'TeXys Research Group',
  paperSection: '2. Incremental Compilation',
  paperBody: 'Only changed file hashes cross the worker while the preamble stays warm:',
  paperFooterLeft: 'Zero white flash',
  paperFooterRight: 'HiDPI crisp canvas',
};

const SCENARIOS: readonly StageScenario[] = [
  DEFAULT_SCENARIO,
  {
    id: 'xelatex',
    tabLabel: 'XeLaTeX',
    fileName: 'main.tex',
    doneStatus: '360 ms · XeLaTeX',
    codeLines: [
      {
        num: 1,
        tokens: [
          { text: '\\usepackage', tone: 'cmd' },
          { text: '{fontspec}', tone: 'str' },
        ],
      },
      {
        num: 2,
        highlighted: true,
        tokens: [
          { text: '\\setmainfont', tone: 'cmd' },
          { text: '{DejaVuSans}', tone: 'str' },
        ],
      },
      {
        num: 3,
        tokens: [
          { text: '\\begin', tone: 'kw' },
          { text: '{document}', tone: 'type' },
        ],
      },
      {
        num: 4,
        highlighted: true,
        tokens: [{ text: 'α, β, Ω — café & Größe', tone: 'plain' }],
      },
      {
        num: 5,
        tokens: [{ text: '∀ x ∈ ℝ, ∃ ε > 0', tone: 'math' }],
      },
      {
        num: 6,
        tokens: [
          { text: '\\end', tone: 'kw' },
          { text: '{document}', tone: 'type' },
        ],
      },
    ],
    blockCount: 5,
    paperTitle: 'Unicode Typography with Project Fonts',
    paperAuthor: 'TeXys XeLaTeX Studio',
    paperSection: 'Custom OpenType & TrueType',
    paperBody: 'Uploaded .ttf and .otf fonts register directly with fontconfig in the worker:',
    paperFooterLeft: 'Warm VFS',
    paperFooterRight: 'Final xdvipdfmx',
  },
  {
    id: 'synctex',
    tabLabel: 'SyncTeX',
    fileName: 'chapters/results.tex',
    doneStatus: 'Line 14 ⇄ p. 1',
    codeLines: [
      {
        num: 11,
        tokens: [
          { text: '\\section', tone: 'cmd' },
          { text: '{Benchmarks}', tone: 'plain' },
        ],
      },
      {
        num: 12,
        tokens: [{ text: '% Ctrl/Cmd+J jumps to PDF', tone: 'comment' }],
      },
      {
        num: 13,
        tokens: [{ text: 'Warm edits keep exact lines', tone: 'plain' }],
      },
      {
        num: 14,
        highlighted: true,
        tokens: [
          { text: 'after ', tone: 'plain' },
          { text: '\\texttt', tone: 'cmd' },
          { text: '{.fmt}', tone: 'str' },
          { text: ' caching.', tone: 'plain' },
        ],
      },
      {
        num: 15,
        tokens: [{ text: 'Double-click PDF to return.', tone: 'plain' }],
      },
    ],
    blockCount: 5,
    paperTitle: 'Bidirectional SyncTeX',
    paperAuthor: 'TeXys SyncTeX Bridge',
    paperSection: 'Benchmarks',
    paperBody: 'Warm edits keep exact lines for 1-to-1 source-to-PDF navigation:',
    paperFooterLeft: 'Ctrl/Cmd+J: to PDF',
    paperFooterRight: 'Double-click: to source',
  },
];

const EASE_OUT = [0.22, 1, 0.36, 1] as const;
const CHAR_STEP = 4;
const TYPE_INTERVAL_MS = 45;
const COMPILE_SETTLE_MS = 120;
const COMPILE_DURATION_MS = 680;
const BLOCK_REVEAL_MS = 75;
const CYCLE_PAUSE_MS = 3200;

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getTotalChars(lines: CodeLine[]): number {
  return lines.reduce(
    (sum, line) => sum + line.tokens.reduce((lineSum, token) => lineSum + token.text.length, 0),
    0,
  );
}

function findScenario(id: StageScenarioId): StageScenario {
  return SCENARIOS.find((item) => item.id === id) ?? DEFAULT_SCENARIO;
}

function getNextScenarioId(current: StageScenarioId): StageScenarioId {
  const index = SCENARIOS.findIndex((item) => item.id === current);
  const next = SCENARIOS[(index + 1) % SCENARIOS.length];
  return next ? next.id : 'pdflatex';
}

function renderSlicedLine(
  line: CodeLine,
  lineStart: number,
  charLimit: number,
  showCaret: boolean,
): ReactElement {
  let offset = lineStart;
  const nodes: ReactElement[] = [];

  for (let i = 0; i < line.tokens.length; i += 1) {
    const token = line.tokens[i];
    if (!token) continue;
    const remaining = charLimit - offset;
    if (remaining <= 0) break;
    const slice = token.text.slice(0, remaining);
    nodes.push(
      <span key={`${line.num}-${i}`} className={TOKEN_TONE_CLASS[token.tone]}>
        {slice}
      </span>,
    );
    offset += token.text.length;
  }

  return (
    <span className="inline whitespace-pre">
      {nodes}
      {showCaret && (
        <span
          aria-hidden="true"
          className="ml-px inline-block h-[0.95em] w-[1.5px] translate-y-[0.15em] bg-accent align-baseline"
        />
      )}
    </span>
  );
}

export function AutoTypingStage(): ReactElement {
  const [reducedMotion, setReducedMotion] = useState<boolean>(readReducedMotion);
  const [scenarioId, setScenarioId] = useState<StageScenarioId>('pdflatex');
  const [phase, setPhase] = useState<StagePhase>('typing');
  const [charCount, setCharCount] = useState(0);
  const [revealedBlocks, setRevealedBlocks] = useState(0);
  const [userPausedCycle, setUserPausedCycle] = useState(false);
  const [isManuallyPaused, setIsManuallyPaused] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  const scenario = useMemo(() => findScenario(scenarioId), [scenarioId]);
  const totalChars = useMemo(() => getTotalChars(scenario.codeLines), [scenario]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(media.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setReducedMotion(event.matches);
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange);
      return () => media.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (reducedMotion || isManuallyPaused) {
      return undefined;
    }

    if (phase === 'typing') {
      if (charCount < totalChars) {
        const timer = window.setTimeout(() => {
          setCharCount((prev) => Math.min(totalChars, prev + CHAR_STEP));
        }, TYPE_INTERVAL_MS);
        return () => window.clearTimeout(timer);
      }
      const timer = window.setTimeout(() => {
        setPhase('compiling');
      }, COMPILE_SETTLE_MS);
      return () => window.clearTimeout(timer);
    }

    if (phase === 'compiling') {
      const timer = window.setTimeout(() => {
        setPhase('done');
        setRevealedBlocks(1);
      }, COMPILE_DURATION_MS);
      return () => window.clearTimeout(timer);
    }

    if (revealedBlocks < scenario.blockCount) {
      const timer = window.setTimeout(() => {
        setRevealedBlocks((prev) => Math.min(scenario.blockCount, prev + 1));
      }, BLOCK_REVEAL_MS);
      return () => window.clearTimeout(timer);
    }

    if (!userPausedCycle && !isHovered && !isFocused) {
      const timer = window.setTimeout(() => {
        setScenarioId((current) => getNextScenarioId(current));
        setPhase('typing');
        setCharCount(0);
        setRevealedBlocks(0);
      }, CYCLE_PAUSE_MS);
      return () => window.clearTimeout(timer);
    }

    return undefined;
  }, [
    reducedMotion,
    isManuallyPaused,
    phase,
    charCount,
    totalChars,
    revealedBlocks,
    scenario.blockCount,
    userPausedCycle,
    isHovered,
    isFocused,
  ]);

  const displayPhase: StagePhase = reducedMotion ? 'done' : phase;
  const displayCharCount = reducedMotion ? totalChars : charCount;
  const displayBlocks = reducedMotion ? scenario.blockCount : revealedBlocks;

  const statusText =
    displayPhase === 'typing'
      ? 'Typing…'
      : displayPhase === 'compiling'
        ? 'Compiling…'
        : scenario.doneStatus;

  const statusDotClass =
    displayPhase === 'done'
      ? 'bg-success'
      : displayPhase === 'compiling'
        ? 'bg-accent animate-pulse'
        : 'bg-warning';

  const handleTogglePause = () => {
    if (userPausedCycle) {
      setUserPausedCycle(false);
      setIsManuallyPaused(false);
    } else {
      setUserPausedCycle(true);
      setIsManuallyPaused(true);
    }
  };

  const handleTabChange = (nextValue: string) => {
    if (nextValue !== 'pdflatex' && nextValue !== 'xelatex' && nextValue !== 'synctex') {
      return;
    }
    setUserPausedCycle(true);
    setIsManuallyPaused(false);
    setScenarioId(nextValue);
    if (reducedMotion) {
      setPhase('done');
      setRevealedBlocks(findScenario(nextValue).blockCount);
      return;
    }
    setPhase('typing');
    setCharCount(0);
    setRevealedBlocks(0);
  };

  let cursorOffset = 0;

  return (
    <section
      aria-label="TeXys live compilation preview"
      onPointerEnter={() => setIsHovered(true)}
      onPointerLeave={() => setIsHovered(false)}
      onFocusCapture={() => setIsFocused(true)}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsFocused(false);
        }
      }}
      className="relative rounded-[26px] border border-border bg-gradient-to-b from-primary/90 via-card/85 to-card/70 p-2 shadow-lg"
    >
      <div className="overflow-hidden rounded-[17px] border border-border-subtle bg-card shadow-md">
        <Tabs value={scenarioId} onValueChange={handleTabChange} className="gap-0">
          <div className="relative flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-card px-3 py-2.5">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-1.5" aria-hidden="true">
                <span className="size-2.5 rounded-full bg-border" />
                <span className="size-2.5 rounded-full bg-border" />
                <span className="size-2.5 rounded-full bg-border" />
              </div>

              <TabsList aria-label="Compilation scenario" className="h-7 bg-muted p-0.5">
                {SCENARIOS.map((item) => (
                  <TabsTrigger
                    key={item.id}
                    value={item.id}
                    className="h-6 px-2.5 py-0.5 text-[11px] font-medium data-active:bg-secondary data-active:text-foreground dark:data-active:border-transparent dark:data-active:bg-secondary"
                  >
                    {item.tabLabel}
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

            <div className="flex items-center gap-1.5">
              {!reducedMotion && (
                <button
                  type="button"
                  onClick={handleTogglePause}
                  aria-pressed={userPausedCycle}
                  aria-label={
                    userPausedCycle ? 'Play preview animation' : 'Pause preview animation'
                  }
                  title={userPausedCycle ? 'Play preview animation' : 'Pause preview animation'}
                  className="inline-flex size-6 items-center justify-center rounded-full border border-border-subtle bg-primary text-muted-foreground transition-[color,background-color] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
                >
                  {userPausedCycle ? (
                    <Play size={12} weight="fill" aria-hidden="true" />
                  ) : (
                    <Pause size={12} weight="fill" aria-hidden="true" />
                  )}
                </button>
              )}

              <span
                data-testid="stage-status"
                className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-primary px-2.5 py-0.5 font-mono text-[11px] font-medium text-foreground tabular-nums"
              >
                <span aria-hidden="true" className={cn('size-1.5 rounded-full', statusDotClass)} />
                <span>{statusText}</span>
              </span>
            </div>

            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden">
              {!reducedMotion && displayPhase === 'compiling' && (
                <m.div
                  key={`beam-${scenarioId}`}
                  aria-hidden="true"
                  initial={{ scaleX: 0, opacity: 1 }}
                  animate={{ scaleX: 1, opacity: [1, 1, 0.25] }}
                  transition={{ duration: COMPILE_DURATION_MS / 1000, ease: EASE_OUT }}
                  className="h-full w-full origin-left bg-accent rtl:origin-right"
                />
              )}
            </div>
          </div>

          <TabsContent value={scenarioId} className="grid grid-cols-1 sm:grid-cols-[1.06fr_0.94fr]">
            {/* Non-editable LaTeX code pane */}
            <div className="flex min-h-[268px] flex-col border-b border-border-subtle bg-background sm:border-r sm:border-b-0">
              <div className="flex items-center gap-1.5 border-b border-border-subtle bg-card/60 px-3 py-1.5 font-mono text-[11px] text-muted-foreground">
                <FileCode
                  size={13}
                  className="shrink-0 text-accent-foreground"
                  aria-hidden="true"
                />
                <span className="truncate">{scenario.fileName}</span>
              </div>

              <div className="flex-1 overflow-x-auto px-2.5 py-3 font-mono text-[11.5px] leading-6">
                {scenario.codeLines.map((line) => {
                  const lineStart = cursorOffset;
                  const lineLen = line.tokens.reduce((sum, token) => sum + token.text.length, 0);
                  const lineEnd = lineStart + lineLen;
                  cursorOffset = lineEnd;

                  const isActiveCaret =
                    displayPhase === 'typing' &&
                    displayCharCount >= lineStart &&
                    (displayCharCount < lineEnd ||
                      (lineEnd === totalChars && displayCharCount === totalChars));
                  const isLineHighlighted =
                    displayPhase === 'done' && scenarioId === 'synctex' && line.highlighted;

                  return (
                    <div
                      key={`${scenarioId}-${line.num}`}
                      className={cn(
                        'flex min-h-6 items-baseline gap-2.5 rounded-[3px] px-1.5 transition-colors',
                        isLineHighlighted
                          ? 'border-l-2 border-synctex-highlight-border bg-synctex-highlight pl-1'
                          : line.highlighted && displayPhase === 'done'
                            ? 'bg-primary/65'
                            : 'bg-transparent',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className="w-4 shrink-0 text-right text-[10px] text-muted-foreground select-none tabular-nums"
                      >
                        {line.num}
                      </span>
                      {renderSlicedLine(line, lineStart, displayCharCount, isActiveCaret)}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* White STIX Two Text typeset preview sheet */}
            <div className="flex min-h-[268px] flex-col bg-pdf-backdrop p-3">
              <div className="flex flex-1 flex-col justify-between gap-3 rounded-[4px] bg-pdf-page p-4 font-display text-pdf-ink shadow-sm ring-1 ring-black/10">
                <div className="flex flex-col gap-2.5">
                  <BlockReveal show={displayBlocks >= 1} reducedMotion={reducedMotion}>
                    <div className="border-b border-black/10 pb-2 text-center">
                      <p className="text-[14px] leading-tight font-semibold text-pdf-ink">
                        {scenario.paperTitle}
                      </p>
                      <p className="mt-0.5 text-[10px] text-pdf-muted">{scenario.paperAuthor}</p>
                    </div>
                  </BlockReveal>

                  <BlockReveal show={displayBlocks >= 2} reducedMotion={reducedMotion}>
                    <div>
                      <p className="text-[11px] font-semibold text-pdf-ink">
                        {scenario.paperSection}
                      </p>
                      <p className="mt-0.5 text-[10px] leading-relaxed text-pdf-muted">
                        {scenario.paperBody}
                      </p>
                    </div>
                  </BlockReveal>

                  <BlockReveal show={displayBlocks >= 3} reducedMotion={reducedMotion}>
                    {scenarioId === 'pdflatex' && (
                      <div className="rounded-[3px] bg-black/[0.03] px-2.5 py-2 ring-1 ring-black/10">
                        <div className="flex flex-col gap-1.5 font-sans text-[10px]">
                          <div className="flex items-center justify-between gap-2 text-pdf-muted">
                            <span>Cold 13.0 s</span>
                            <span className="tabular-nums">1×</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10">
                            <div className="h-full w-full rounded-full bg-pdf-muted/50" />
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2 font-medium text-pdf-ink">
                            <span>Warm 0.6 s</span>
                            <span className="font-semibold text-pdf-ink tabular-nums">21.6×</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10">
                            {reducedMotion ? (
                              <div className="h-full w-[8%] rounded-full bg-accent" />
                            ) : (
                              <m.div
                                initial={{ scaleX: 0 }}
                                animate={{ scaleX: 1 }}
                                transition={{ duration: 0.55, ease: EASE_OUT }}
                                className="h-full w-[8%] origin-left rounded-full bg-accent rtl:origin-right"
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {scenarioId === 'xelatex' && (
                      <div className="rounded-[3px] bg-black/[0.03] px-2.5 py-2 text-center ring-1 ring-black/10">
                        <p className="text-[11px] font-medium text-pdf-ink">
                          α, β, Ω — café &amp; Größe
                        </p>
                      </div>
                    )}

                    {scenarioId === 'synctex' && (
                      <div className="rounded-[3px] bg-pdf-highlight px-2.5 py-1.5 ring-1 ring-pdf-highlight-border">
                        <p className="text-[11px] font-medium text-pdf-ink">after .fmt caching.</p>
                      </div>
                    )}
                  </BlockReveal>

                  <BlockReveal show={displayBlocks >= 4} reducedMotion={reducedMotion}>
                    <div className="text-center font-mono text-[9.5px] text-pdf-muted tabular-nums">
                      {scenarioId === 'pdflatex' && 'T_warm = T_fmt + T_body'}
                      {scenarioId === 'xelatex' && '∀ x ∈ ℝ, ∃ ε > 0 : |x − y| ≤ ε'}
                      {scenarioId === 'synctex' && 'Editor line 14 ⇄ PDF p. 1 (72pt, 214pt)'}
                    </div>
                  </BlockReveal>
                </div>

                <BlockReveal show={displayBlocks >= 5} reducedMotion={reducedMotion}>
                  <div className="flex items-center justify-between border-t border-black/10 pt-2 font-sans text-[9.5px] text-pdf-muted">
                    <span>{scenario.paperFooterLeft}</span>
                    <span>{scenario.paperFooterRight}</span>
                  </div>
                </BlockReveal>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}

interface BlockRevealProps {
  show: boolean;
  reducedMotion: boolean;
  children: ReactNode;
}

function BlockReveal({ show, reducedMotion, children }: BlockRevealProps): ReactElement {
  if (reducedMotion) {
    return <div>{children}</div>;
  }

  return (
    <m.div
      initial={false}
      animate={show ? { opacity: 1, y: 0 } : { opacity: 0.14, y: 4 }}
      transition={{ duration: 0.24, ease: EASE_OUT }}
    >
      {children}
    </m.div>
  );
}
