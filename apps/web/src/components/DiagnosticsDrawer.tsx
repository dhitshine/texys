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
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from 'react';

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

const DRAWER_TABS: readonly DrawerTabId[] = ['problems', 'logs', 'cache'];
const MAX_LOG_LINES = 5000;

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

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
        icon: <Info size={14} weight="fill" className="shrink-0 text-ring" aria-hidden="true" />,
        labelClass: 'text-ring',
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

  const panelId = useId();
  const problemsTabId = useId();
  const logsTabId = useId();
  const cacheTabId = useId();

  const tabRefs = useRef<Map<DrawerTabId, HTMLButtonElement>>(new Map());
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

  function handleTabKeyDown(index: number, event: KeyboardEvent<HTMLButtonElement>) {
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % DRAWER_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + DRAWER_TABS.length) % DRAWER_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = DRAWER_TABS.length - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = DRAWER_TABS[nextIndex];
    setActiveTab(nextTab);
    tabRefs.current.get(nextTab)?.focus();
  }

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

  const errorLabel = `${counts.errors} ${counts.errors === 1 ? 'error' : 'errors'}`;
  const warningLabel = `${counts.warnings} ${counts.warnings === 1 ? 'warning' : 'warnings'}`;
  const infoLabel = `${counts.infos} info`;

  const activeTabButtonId =
    activeTab === 'problems' ? problemsTabId : activeTab === 'logs' ? logsTabId : cacheTabId;

  return (
    <section
      aria-label="Diagnostics and engine drawer"
      className="flex shrink-0 flex-col border-t border-border-subtle bg-card"
    >
      <div className="flex h-9 shrink-0 items-center justify-between gap-3 px-2">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={panelId}
          onClick={onToggle}
          className={`inline-flex h-7 cursor-pointer items-center gap-2.5 rounded-sm px-2 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
        >
          {isOpen ? (
            <CaretDown size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <CaretUp size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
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
            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-ring tabular-nums">
              <Info size={13} weight="fill" className="shrink-0" aria-hidden="true" />
              <span>{infoLabel}</span>
            </span>
          )}
        </button>

        {isOpen && (
          <div
            role="tablist"
            aria-label="Diagnostics drawer views"
            className="flex items-center gap-1"
          >
            <button
              ref={(node) => {
                if (node) tabRefs.current.set('problems', node);
                else tabRefs.current.delete('problems');
              }}
              id={problemsTabId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'problems'}
              aria-controls={panelId}
              tabIndex={activeTab === 'problems' ? 0 : -1}
              onClick={() => setActiveTab('problems')}
              onKeyDown={(event) => handleTabKeyDown(0, event)}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors duration-150 ${
                activeTab === 'problems'
                  ? 'bg-background text-foreground'
                  : 'text-muted-foreground hover:bg-primary hover:text-foreground'
              } ${focusRingClass}`}
            >
              <WarningCircle size={13} aria-hidden="true" />
              <span>Problems</span>
              <span className="rounded-sm bg-muted px-1 py-0 font-mono text-[11px] text-foreground tabular-nums">
                {diagnostics.length}
              </span>
            </button>

            <button
              ref={(node) => {
                if (node) tabRefs.current.set('logs', node);
                else tabRefs.current.delete('logs');
              }}
              id={logsTabId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'logs'}
              aria-controls={panelId}
              tabIndex={activeTab === 'logs' ? 0 : -1}
              onClick={() => setActiveTab('logs')}
              onKeyDown={(event) => handleTabKeyDown(1, event)}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors duration-150 ${
                activeTab === 'logs'
                  ? 'bg-background text-foreground'
                  : 'text-muted-foreground hover:bg-primary hover:text-foreground'
              } ${focusRingClass}`}
            >
              <TerminalWindow size={13} aria-hidden="true" />
              <span>Raw Log</span>
            </button>

            <button
              ref={(node) => {
                if (node) tabRefs.current.set('cache', node);
                else tabRefs.current.delete('cache');
              }}
              id={cacheTabId}
              type="button"
              role="tab"
              aria-selected={activeTab === 'cache'}
              aria-controls={panelId}
              tabIndex={activeTab === 'cache' ? 0 : -1}
              onClick={() => setActiveTab('cache')}
              onKeyDown={(event) => handleTabKeyDown(2, event)}
              className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm px-2.5 text-xs font-medium transition-colors duration-150 ${
                activeTab === 'cache'
                  ? 'bg-background text-foreground'
                  : 'text-muted-foreground hover:bg-primary hover:text-foreground'
              } ${focusRingClass}`}
            >
              <Database size={13} aria-hidden="true" />
              <span>Engine Cache</span>
            </button>
          </div>
        )}
      </div>

      {isOpen && (
        <div
          id={panelId}
          role="tabpanel"
          aria-labelledby={activeTabButtonId}
          className="h-52 min-h-0 overflow-y-auto border-t border-border-subtle bg-background"
        >
          {activeTab === 'problems' && (
            <div className="p-2">
              {diagnostics.length === 0 ? (
                <div className="flex h-36 flex-col items-center justify-center gap-1.5 text-muted-foreground">
                  <CheckCircle
                    size={22}
                    weight="fill"
                    className="text-accent-foreground"
                    aria-hidden="true"
                  />
                  <p className="text-xs font-medium text-foreground">No problems detected.</p>
                </div>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {(() => {
                    const seenCounts = new Map<string, number>();
                    return diagnostics.map((diag) => {
                      const baseKey = `${diag.file}:${diag.line}:${diag.severity}:${diag.message}`;
                      const occurrence = seenCounts.get(baseKey) ?? 0;
                      seenCounts.set(baseKey, occurrence + 1);
                      const meta = renderSeverityMeta(diag.severity);
                      return (
                        <li
                          key={`${baseKey}:${occurrence}`}
                          className="overflow-hidden rounded-md border border-border-subtle bg-card"
                        >
                          <button
                            type="button"
                            onClick={() => onJumpToDiagnostic(diag.file, diag.line)}
                            className={`flex w-full cursor-pointer items-start gap-2 px-2.5 py-2 text-left text-xs transition-colors duration-150 hover:bg-primary ${focusRingClass}`}
                          >
                            <span className="mt-0.5 inline-flex shrink-0 items-center gap-1">
                              {meta.icon}
                              <span className={`font-semibold ${meta.labelClass}`}>
                                {meta.label}
                              </span>
                            </span>
                            <span className="mt-0.5 shrink-0 rounded-sm bg-primary px-1.5 py-0.5 font-mono text-[11px] text-foreground tabular-nums">
                              {diag.file}:{diag.line}
                            </span>
                            <span className="min-w-0 flex-1 break-words leading-relaxed text-foreground">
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
                        </li>
                      );
                    });
                  })()}
                </ul>
              )}
            </div>
          )}

          {activeTab === 'logs' && (
            <div className="flex h-full min-h-0 flex-col">
              <div className="flex h-8 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-card px-2.5 text-[11px] text-muted-foreground">
                <span className="font-mono tabular-nums">
                  {truncatedCount > 0
                    ? `Showing last ${MAX_LOG_LINES.toLocaleString()} lines (${truncatedCount.toLocaleString()} earlier truncated)`
                    : `${visibleLogs.length.toLocaleString()} ${visibleLogs.length === 1 ? 'line' : 'lines'}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={visibleLogs.length === 0}
                    onClick={handleCopyLog}
                    className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm border border-border-subtle bg-primary px-2 text-[11px] font-medium text-foreground transition-colors duration-150 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`}
                  >
                    {copiedLog ? (
                      <>
                        <Check size={12} className="text-accent-foreground" aria-hidden="true" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy size={12} aria-hidden="true" />
                        <span>Copy log</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={visibleLogs.length === 0}
                    onClick={handleClearLogView}
                    className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm border border-border-subtle bg-primary px-2 text-[11px] font-medium text-foreground transition-colors duration-150 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`}
                  >
                    <Trash size={12} aria-hidden="true" />
                    <span>Clear log</span>
                  </button>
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
            </div>
          )}

          {activeTab === 'cache' && (
            <div className="p-3">
              {!cacheStats ? (
                <p className="text-xs text-muted-foreground">
                  Cache statistics are not available yet.
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-card px-3 py-2">
                    <div className="inline-flex items-center gap-2 text-xs font-medium">
                      {cacheStats.offlineReady ? (
                        <>
                          <CloudCheck
                            size={16}
                            weight="fill"
                            className="shrink-0 text-accent-foreground"
                            aria-hidden="true"
                          />
                          <span className="text-accent-foreground">
                            Offline ready (this session)
                          </span>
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
                            Online required to finish caching
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onClearCache('formats')}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm border border-border-subtle bg-primary px-2.5 text-xs font-medium text-foreground transition-colors duration-150 hover:bg-secondary ${focusRingClass}`}
                      >
                        <Trash size={13} aria-hidden="true" />
                        <span>Clear .fmt cache</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onClearCache('all')}
                        className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm border border-destructive/50 bg-primary px-2.5 text-xs font-medium text-destructive-foreground transition-colors duration-150 hover:bg-destructive hover:text-on-destructive ${focusRingClass}`}
                      >
                        <Trash size={13} aria-hidden="true" />
                        <span>Clear all caches</span>
                      </button>
                    </div>
                  </div>

                  <dl className="grid grid-cols-4 gap-2">
                    <div className="rounded-md border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        Precompiled formats (.fmt)
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.formatBytes)}
                      </dd>
                      <dd className="mt-0.5 text-[11px] text-muted-foreground tabular-nums">
                        {cacheStats.formatCount} cached{' '}
                        {cacheStats.formatCount === 1 ? 'format' : 'formats'}
                      </dd>
                    </div>

                    <div className="rounded-md border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        TeX Live bundles
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.bundleBytes)}
                      </dd>
                    </div>

                    <div className="rounded-md border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        CTAN packages
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.packageBytes)}
                      </dd>
                    </div>

                    <div className="rounded-md border border-border-subtle bg-card px-3 py-2">
                      <dt className="text-[11px] font-medium text-muted-foreground">
                        Total cache size
                      </dt>
                      <dd className="mt-1 font-mono text-sm font-semibold text-foreground tabular-nums">
                        {formatBytes(cacheStats.totalBytes)}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
