import {
  CaretDown,
  CaretUp,
  Check,
  CheckCircle,
  CloudCheck,
  CloudSlash,
  Copy,
  Database,
  Info,
  Lightbulb,
  TerminalWindow,
  Trash,
  WarningCircle,
  XCircle,
} from '@phosphor-icons/react';
import type { CacheStats, Diagnostic, DiagnosticSeverity } from '@texys/compiler-core';
import { m } from 'motion/react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Item, ItemGroup } from '@/components/ui/item';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { pluralize } from '@/lib/pluralize';

export interface DiagnosticsDrawerProps {
  diagnostics: Diagnostic[];
  rawLogs: string[];
  logSessionId?: number | string;
  cacheStats: CacheStats | null;
  isOpen: boolean;
  onToggle: () => void;
  onJumpToDiagnostic: (file: string, line: number) => void;
  onClearCache: (scope: 'formats' | 'all') => void;
}

type DrawerTabId = 'problems' | 'logs' | 'cache';

const MAX_LOG_LINES = 5000;
const TAB_SPRING = { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.7 };

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

function splitChunkIntoLines(chunk: string): string[] {
  if (chunk.length === 0) return [];
  const trimmed = chunk.endsWith('\r\n')
    ? chunk.slice(0, -2)
    : chunk.endsWith('\n')
      ? chunk.slice(0, -1)
      : chunk;
  return trimmed.split(/\r?\n/);
}

function renderSeverityMeta(severity: DiagnosticSeverity) {
  switch (severity) {
    case 'error':
      return {
        label: 'Error',
        icon: (
          <XCircle
            size={14}
            weight="fill"
            className="shrink-0 text-destructive-foreground"
            aria-hidden="true"
          />
        ),
        labelClass: 'text-destructive-foreground',
      };
    case 'warning':
      return {
        label: 'Warning',
        icon: (
          <WarningCircle
            size={14}
            weight="fill"
            className="shrink-0 text-warning-foreground"
            aria-hidden="true"
          />
        ),
        labelClass: 'text-warning-foreground',
      };
    case 'info':
      return {
        label: 'Info',
        icon: (
          <Info
            size={14}
            weight="fill"
            className="shrink-0 text-info-foreground"
            aria-hidden="true"
          />
        ),
        labelClass: 'text-info-foreground',
      };
  }
}

export function DiagnosticsDrawer({
  diagnostics,
  rawLogs,
  logSessionId,
  cacheStats,
  isOpen,
  onToggle,
  onJumpToDiagnostic,
  onClearCache,
}: DiagnosticsDrawerProps) {
  const [activeTab, setActiveTab] = useState<DrawerTabId>('problems');
  const [visibleLogs, setVisibleLogs] = useState<string[]>([]);
  const [truncatedCount, setTruncatedCount] = useState(0);
  const [copiedLog, setCopiedLog] = useState(false);
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false);

  const panelId = useId();
  const clearAllCancelRef = useRef<HTMLButtonElement>(null);
  const clearAllTriggerRef = useRef<HTMLButtonElement>(null);
  const logBufferRef = useRef<string[]>([]);
  const pendingLinesRef = useRef<string[]>([]);
  const processedCountRef = useRef(0);
  const firstEntryRef = useRef<string | undefined>(undefined);
  const lastSessionIdRef = useRef<number | string | undefined>(logSessionId);
  const truncatedCountRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const counts = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    let infos = 0;
    for (const diag of diagnostics) {
      if (diag.severity === 'error') errors += 1;
      else if (diag.severity === 'warning') warnings += 1;
      else infos += 1;
    }
    return { errors, warnings, infos };
  }, [diagnostics]);

  // Batch incoming raw log appends via requestAnimationFrame with a 5,000-line ring buffer cap
  useEffect(() => {
    const sessionChanged = logSessionId !== lastSessionIdRef.current;
    lastSessionIdRef.current = logSessionId;

    if (rawLogs.length === 0) {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      logBufferRef.current = [];
      pendingLinesRef.current = [];
      processedCountRef.current = 0;
      firstEntryRef.current = undefined;
      truncatedCountRef.current = 0;
      setVisibleLogs([]);
      setTruncatedCount(0);
      return;
    }

    const wasReplaced =
      sessionChanged ||
      rawLogs.length < processedCountRef.current ||
      (processedCountRef.current > 0 && rawLogs[0] !== firstEntryRef.current);

    if (wasReplaced) {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      logBufferRef.current = [];
      pendingLinesRef.current = [];
      processedCountRef.current = 0;
      truncatedCountRef.current = 0;
    }

    firstEntryRef.current = rawLogs[0];

    if (rawLogs.length > processedCountRef.current) {
      const incoming = rawLogs.slice(processedCountRef.current);
      processedCountRef.current = rawLogs.length;

      for (const chunk of incoming) {
        const lines = splitChunkIntoLines(chunk);
        for (const line of lines) {
          pendingLinesRef.current.push(line);
        }
      }

      if (wasReplaced && pendingLinesRef.current.length === 0) {
        setVisibleLogs([]);
        setTruncatedCount(0);
        return;
      }

      if (rafIdRef.current === null && pendingLinesRef.current.length > 0) {
        rafIdRef.current = window.requestAnimationFrame(() => {
          rafIdRef.current = null;
          const batch = pendingLinesRef.current;
          pendingLinesRef.current = [];
          if (batch.length === 0) return;

          const combined = logBufferRef.current.concat(batch);
          if (combined.length > MAX_LOG_LINES) {
            const overflow = combined.length - MAX_LOG_LINES;
            truncatedCountRef.current += overflow;
            logBufferRef.current = combined.slice(overflow);
          } else {
            logBufferRef.current = combined;
          }

          setVisibleLogs([...logBufferRef.current]);
          setTruncatedCount(truncatedCountRef.current);
        });
      }
    } else if (wasReplaced) {
      setVisibleLogs([]);
      setTruncatedCount(0);
    }
  }, [rawLogs, logSessionId]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  function handleClearLogView() {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    pendingLinesRef.current = [];
    logBufferRef.current = [];
    truncatedCountRef.current = 0;
    setVisibleLogs([]);
    setTruncatedCount(0);
  }

  async function handleCopyLog() {
    const text = logBufferRef.current.join('\n');
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedLog(true);
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedLog(false), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  }

  const errorLabel = `${counts.errors} ${pluralize(counts.errors, 'error', 'errors')}`;
  const warningLabel = `${counts.warnings} ${pluralize(counts.warnings, 'warning', 'warnings')}`;
  const infoLabel = `${counts.infos} info`;

  return (
    <section
      aria-label="Diagnostics and engine drawer"
      className="flex shrink-0 flex-col border-t border-border-subtle bg-card"
    >
      <Tabs
        value={activeTab}
        onValueChange={(value) => {
          if (value === 'problems' || value === 'logs' || value === 'cache') {
            setActiveTab(value);
          }
        }}
        className="gap-0"
      >
        <div className="flex h-9 shrink-0 items-center justify-between gap-3 px-2">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-expanded={isOpen}
            aria-controls={panelId}
            onClick={onToggle}
            className="h-7 gap-2.5 rounded-md px-2 text-xs font-medium text-foreground"
          >
            {isOpen ? (
              <CaretDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
            ) : (
              <CaretUp className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            <span>Diagnostics</span>
            <span
              data-testid="diagnostics-error-count"
              className={`inline-flex items-center gap-1 font-mono text-[11px] tabular-nums ${
                counts.errors > 0 ? 'text-destructive-foreground' : 'text-muted-foreground'
              }`}
            >
              <XCircle
                size={13}
                weight={counts.errors > 0 ? 'fill' : 'regular'}
                className="shrink-0"
                aria-hidden="true"
              />
              <span>{errorLabel}</span>
            </span>
            <span
              data-testid="diagnostics-warning-count"
              className={`inline-flex items-center gap-1 font-mono text-[11px] tabular-nums ${
                counts.warnings > 0 ? 'text-warning-foreground' : 'text-muted-foreground'
              }`}
            >
              <WarningCircle
                size={13}
                weight={counts.warnings > 0 ? 'fill' : 'regular'}
                className="shrink-0"
                aria-hidden="true"
              />
              <span>{warningLabel}</span>
            </span>
            {counts.infos > 0 && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-info-foreground tabular-nums">
                <Info size={13} weight="fill" className="shrink-0" aria-hidden="true" />
                <span>{infoLabel}</span>
              </span>
            )}
          </Button>

          {isOpen && (
            <TabsList
              variant="line"
              activateOnFocus
              aria-label="Diagnostics drawer views"
              className="h-9 items-center gap-1 p-0"
            >
              <TabsTrigger
                value="problems"
                className="relative h-7 flex-none rounded-md px-2.5 text-xs font-medium after:hidden data-active:bg-background data-active:text-foreground"
              >
                <WarningCircle className="size-3.5" aria-hidden="true" />
                <span>Problems</span>
                <Badge
                  variant="secondary"
                  className="h-4 min-w-4 rounded-sm px-1 py-0 font-mono text-[10px] tabular-nums"
                >
                  {diagnostics.length}
                </Badge>
                {activeTab === 'problems' && (
                  <m.span
                    layoutId="diag-tab-indicator"
                    transition={TAB_SPRING}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1.5 -bottom-1 h-0.5 rounded-full bg-accent"
                  />
                )}
              </TabsTrigger>

              <TabsTrigger
                value="logs"
                className="relative h-7 flex-none rounded-md px-2.5 text-xs font-medium after:hidden data-active:bg-background data-active:text-foreground"
              >
                <TerminalWindow className="size-3.5" aria-hidden="true" />
                <span>Build log</span>
                {activeTab === 'logs' && (
                  <m.span
                    layoutId="diag-tab-indicator"
                    transition={TAB_SPRING}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1.5 -bottom-1 h-0.5 rounded-full bg-accent"
                  />
                )}
              </TabsTrigger>

              <TabsTrigger
                value="cache"
                className="relative h-7 flex-none rounded-md px-2.5 text-xs font-medium after:hidden data-active:bg-background data-active:text-foreground"
              >
                <Database className="size-3.5" aria-hidden="true" />
                <span>Saved data</span>
                {activeTab === 'cache' && (
                  <m.span
                    layoutId="diag-tab-indicator"
                    transition={TAB_SPRING}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1.5 -bottom-1 h-0.5 rounded-full bg-accent"
                  />
                )}
              </TabsTrigger>
            </TabsList>
          )}
        </div>

        {isOpen && (
          <div
            id={panelId}
            className="h-52 min-h-0 animate-in fade-in-0 animate-out fade-out-0 overflow-y-auto overscroll-contain border-t border-border-subtle bg-background duration-[var(--duration-slow, 400ms)] ease-[var(--ease-smooth-out, cubic-bezier(0.22, 1, 0.36, 1))] data-closed:duration-[var(--duration-medium, 350ms)] data-closed:ease-[var(--ease-smooth-out, cubic-bezier(0.22, 1, 0.36, 1))]"
          >
            <TabsContent value="problems" className="p-2">
              {diagnostics.length === 0 ? (
                <div className="flex h-36 flex-col items-center justify-center gap-1.5 text-muted-foreground">
                  <CheckCircle
                    size={22}
                    weight="fill"
                    className="text-success"
                    aria-hidden="true"
                  />
                  <p className="text-xs font-medium text-foreground">No problems found.</p>
                </div>
              ) : (
                <ItemGroup className="gap-1.5">
                  {(() => {
                    const seenCounts = new Map<string, number>();
                    return diagnostics.map((diag) => {
                      const baseKey = `${diag.file}:${diag.line}:${diag.severity}:${diag.message}`;
                      const occurrence = seenCounts.get(baseKey) ?? 0;
                      seenCounts.set(baseKey, occurrence + 1);
                      const meta = renderSeverityMeta(diag.severity);
                      return (
                        <Item
                          key={`${baseKey}:${occurrence}`}
                          role="listitem"
                          size="xs"
                          className="flex-col items-stretch gap-0 overflow-hidden rounded-lg border border-border-subtle bg-card p-0"
                        >
                          <button
                            type="button"
                            onClick={() => onJumpToDiagnostic(diag.file, diag.line)}
                            className="flex w-full cursor-pointer items-start gap-2 px-2.5 py-2 text-left text-xs transition-colors duration-150 hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <span className="mt-0.5 inline-flex shrink-0 items-center gap-1">
                              {meta.icon}
                              <span className={`font-semibold ${meta.labelClass}`}>
                                {meta.label}
                              </span>
                            </span>
                            <Badge
                              variant="outline"
                              className="mt-0.5 h-5 shrink-0 rounded-sm border-border-subtle bg-primary px-1.5 py-0 font-mono text-[11px] font-normal text-foreground tabular-nums"
                            >
                              {diag.file}:{diag.line}
                            </Badge>
                            <span className="min-w-0 flex-1 break-words text-xs leading-relaxed text-foreground">
                              {diag.message}
                            </span>
                          </button>
                          {diag.hint && (
                            <div className="flex items-start gap-2 border-t border-border-subtle bg-primary px-2.5 py-1.5 text-[11px] leading-relaxed text-foreground">
                              <Lightbulb
                                size={13}
                                weight="fill"
                                className="mt-0.5 shrink-0 text-warning-foreground"
                                aria-hidden="true"
                              />
                              <span>
                                <strong className="font-semibold text-warning-foreground">
                                  Hint:{' '}
                                </strong>
                                {diag.hint}
                              </span>
                            </div>
                          )}
                        </Item>
                      );
                    });
                  })()}
                </ItemGroup>
              )}
            </TabsContent>

            <TabsContent value="logs" className="flex h-full min-h-0 flex-col">
              <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-2.5 text-[11px] text-muted-foreground">
                <span className="font-mono tabular-nums">
                  {truncatedCount > 0
                    ? `Showing last ${MAX_LOG_LINES.toLocaleString()} lines. ${truncatedCount.toLocaleString()} earlier lines hidden.`
                    : `${visibleLogs.length.toLocaleString()} ${pluralize(visibleLogs.length, 'line', 'lines')}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={visibleLogs.length === 0}
                    onClick={handleCopyLog}
                    className="h-6 rounded-sm border-border-subtle bg-primary px-2 text-[11px] font-medium text-foreground hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                  >
                    {copiedLog ? (
                      <>
                        <Check
                          data-icon="inline-start"
                          className="text-accent-foreground"
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy data-icon="inline-start" aria-hidden="true" />
                        <span>Copy log</span>
                      </>
                    )}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={visibleLogs.length === 0}
                    onClick={handleClearLogView}
                    className="h-6 rounded-sm border-border-subtle bg-primary px-2 text-[11px] font-medium text-foreground hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                  >
                    <Trash data-icon="inline-start" aria-hidden="true" />
                    <span>Clear log</span>
                  </Button>
                </div>
              </div>

              {visibleLogs.length === 0 ? (
                <div className="flex flex-1 items-center justify-center p-4 text-xs text-muted-foreground">
                  No compiler log output yet.
                </div>
              ) : (
                <pre
                  data-testid="raw-log-output"
                  className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-2.5 font-mono text-xs leading-relaxed text-foreground tabular-nums"
                >
                  {visibleLogs.join('\n')}
                </pre>
              )}
            </TabsContent>

            <TabsContent value="cache" className="p-3">
              {!cacheStats ? (
                <p className="text-xs text-muted-foreground">
                  Cache statistics are not available yet.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-card px-3 py-2">
                    <div className="inline-flex items-center gap-2 text-xs font-medium">
                      {cacheStats.offlineReady ? (
                        <>
                          <CloudCheck
                            size={16}
                            weight="fill"
                            className="shrink-0 text-success"
                            aria-hidden="true"
                          />
                          <span className="text-success">Ready offline</span>
                        </>
                      ) : (
                        <>
                          <CloudSlash
                            size={16}
                            weight="fill"
                            className="shrink-0 text-warning-foreground"
                            aria-hidden="true"
                          />
                          <span className="text-warning-foreground">
                            Go online to finish saving packages
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => onClearCache('formats')}
                        className="h-7 rounded-md border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
                      >
                        <Trash data-icon="inline-start" aria-hidden="true" />
                        <span>Reset preamble cache</span>
                      </Button>
                      <Button
                        ref={clearAllTriggerRef}
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => setConfirmClearAllOpen(true)}
                        className="h-7 rounded-md border-destructive/50 bg-primary px-2.5 text-xs font-medium text-destructive-foreground hover:bg-destructive hover:text-on-destructive dark:bg-primary dark:hover:bg-destructive"
                      >
                        <Trash data-icon="inline-start" aria-hidden="true" />
                        <span>Clear saved data</span>
                      </Button>
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div className="rounded-lg border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        Saved preamble setup
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.formatBytes)}
                      </dd>
                      <dd className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        {cacheStats.formatCount} saved{' '}
                        {pluralize(cacheStats.formatCount, 'item', 'items')}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        Core LaTeX files
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.bundleBytes)}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        Extra packages
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.packageBytes)}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">Total saved</dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.totalBytes)}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </TabsContent>
          </div>
        )}
      </Tabs>

      <AlertDialog
        open={confirmClearAllOpen}
        onOpenChange={(nextOpen) => setConfirmClearAllOpen(nextOpen)}
      >
        <AlertDialogContent
          aria-modal="true"
          initialFocus={clearAllCancelRef}
          finalFocus={clearAllTriggerRef}
          className="rounded-3xl"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Clear all saved data?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes saved setup and packages. Your projects stay safe. TeXys downloads
              packages again on the next build.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              ref={clearAllCancelRef}
              className="bg-primary hover:bg-secondary dark:bg-primary dark:hover:bg-secondary"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                setConfirmClearAllOpen(false);
                onClearCache('all');
              }}
            >
              <Trash data-icon="inline-start" aria-hidden="true" />
              <span>Clear saved data</span>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
