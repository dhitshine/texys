import type {
  CacheStats,
  CompileCallbacks,
  CompileRequest,
  CompileResult,
  CompilerAdapter,
  FileDelta,
} from '@texys/compiler-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CompileScheduler } from '../src/services/compile-scheduler.js';
import type { ProjectData } from '../src/store/project-db.js';

function makeResult(marker: number, success = true): CompileResult {
  return {
    success,
    pdf: success ? new Uint8Array([marker]) : undefined,
    log: `compile-${marker}`,
    diagnostics: [],
    stats: {
      totalMs: 100,
      texMs: 80,
      bibtexMs: 0,
      passes: 1,
      formatCache: 'hit-ram',
      pdfCacheHit: false,
      fetchedPackages: [],
    },
  };
}

function makeProject(version: number, extraFiles: Record<string, string> = {}): ProjectData {
  const files: ProjectData['files'] = {
    'main.tex': {
      content: `version ${version}`,
      hash: `hash-main-${version}`,
      isBinary: false,
    },
  };
  for (const [path, content] of Object.entries(extraFiles)) {
    files[path] = {
      content,
      hash: `hash-${path}-${content}`,
      isBinary: false,
    };
  }
  return {
    meta: {
      id: 'proj-1',
      name: 'Test Project',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: 1,
      updatedAt: version,
    },
    files,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: Error) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockAdapter(
  compileImpl: (req: CompileRequest, callbacks?: CompileCallbacks) => Promise<CompileResult>,
) {
  const syncedDeltas: Array<{ projectId: string; delta: FileDelta }> = [];
  const compileRequests: CompileRequest[] = [];

  const adapter: CompilerAdapter = {
    init: vi.fn(async () => undefined),
    getRuntimeKey: vi.fn(() => 'runtime-v1'),
    syncProjectFiles: vi.fn(async (projectId: string, delta: FileDelta) => {
      syncedDeltas.push({ projectId, delta });
    }),
    compile: vi.fn(async (req: CompileRequest, callbacks?: CompileCallbacks) => {
      compileRequests.push(req);
      return compileImpl(req, callbacks);
    }),
    cancel: vi.fn(async () => undefined),
    clearCache: vi.fn(async () => undefined),
    getCacheStats: vi.fn(
      async (): Promise<CacheStats> => ({
        bundleBytes: 0,
        packageBytes: 0,
        formatBytes: 0,
        formatCount: 0,
        totalBytes: 0,
        offlineReady: false,
      }),
    ),
    dispose: vi.fn(),
  };

  return { adapter, syncedDeltas, compileRequests };
}

const realSetTimeout = globalThis.setTimeout;

async function waitForCondition(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise<void>((resolve) => realSetTimeout(resolve, 2));
  }
}

describe('CompileScheduler (Review Focus #4)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces 5 rapid edits within 150 ms into 1 compile of the 5th snapshot after 350 ms', async () => {
    const { adapter, syncedDeltas } = createMockAdapter(async () => makeResult(5));
    const scheduler = new CompileScheduler(adapter);

    for (let i = 1; i <= 5; i += 1) {
      scheduler.scheduleAutoCompile(makeProject(i));
      if (i < 5) {
        await vi.advanceTimersByTimeAsync(30);
      }
    }

    await vi.advanceTimersByTimeAsync(349);
    expect(adapter.syncProjectFiles).not.toHaveBeenCalled();
    expect(adapter.compile).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    await waitForCondition(() => scheduler.getSnapshot().status === 'ready');
    expect(adapter.compile).toHaveBeenCalledTimes(1);
    expect(adapter.syncProjectFiles).toHaveBeenCalledTimes(1);
    expect(syncedDeltas[0].delta.upsert['main.tex'].content).toBe('version 5');
    expect(scheduler.getSnapshot().status).toBe('ready');
    expect(Array.from(scheduler.getSnapshot().result?.pdf ?? [])).toEqual([5]);
  });

  it('coalesces mid-compile edits into one queued compile and ignores stale older results', async () => {
    const deferreds = [createDeferred<CompileResult>(), createDeferred<CompileResult>()];
    let callIdx = 0;

    const { adapter, syncedDeltas } = createMockAdapter(async () => {
      const idx = callIdx;
      callIdx += 1;
      return deferreds[idx].promise;
    });

    const scheduler = new CompileScheduler(adapter);
    const snapshots: Array<{ status: string; pdf: number | null }> = [];
    scheduler.subscribe(() => {
      const snap = scheduler.getSnapshot();
      snapshots.push({
        status: snap.status,
        pdf: snap.result?.pdf ? snap.result.pdf[0] : null,
      });
    });

    // Start Compile #1
    scheduler.compileNow(makeProject(1));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 1,
    );
    expect(adapter.compile).toHaveBeenCalledTimes(1);
    expect(syncedDeltas[0].delta.upsert['main.tex'].content).toBe('version 1');

    // Queue 3 edits while Compile #1 is running
    scheduler.scheduleAutoCompile(makeProject(2));
    await vi.advanceTimersByTimeAsync(50);
    scheduler.scheduleAutoCompile(makeProject(3));
    await vi.advanceTimersByTimeAsync(50);
    scheduler.scheduleAutoCompile(makeProject(4));
    await vi.advanceTimersByTimeAsync(350);

    // Still only Compile #1 running; versions 2/3/4 coalesced into pending slot
    expect(adapter.compile).toHaveBeenCalledTimes(1);

    // Resolve Compile #1 -> must immediately start Compile #2 with version 4 without publishing stale pdf 1
    deferreds[0].resolve(makeResult(1));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 2,
    );

    expect(adapter.compile).toHaveBeenCalledTimes(2);
    expect(syncedDeltas[1].delta.upsert['main.tex'].content).toBe('version 4');
    expect(snapshots.some((s) => s.pdf === 1)).toBe(false);

    // Resolve Compile #2 -> publishes pdf 4
    deferreds[1].resolve(makeResult(4));
    await waitForCondition(() => scheduler.getSnapshot().status === 'ready');

    expect(scheduler.getSnapshot().status).toBe('ready');
    expect(Array.from(scheduler.getSnapshot().result?.pdf ?? [])).toEqual([4]);
  });

  it('never lets a late stale Compile #1 overwrite Compile #2 after cancel()', async () => {
    const d1 = createDeferred<CompileResult>();
    const d2 = createDeferred<CompileResult>();
    let callIdx = 0;

    const { adapter, syncedDeltas } = createMockAdapter(async () => {
      const idx = callIdx;
      callIdx += 1;
      return idx === 0 ? d1.promise : d2.promise;
    });

    const scheduler = new CompileScheduler(adapter);

    scheduler.compileNow(makeProject(1, { 'extra.tex': 'keep' }));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 1,
    );
    expect(adapter.compile).toHaveBeenCalledTimes(1);

    await scheduler.cancel();
    expect(adapter.cancel).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot().status).toBe('idle');

    // Start Compile #2 after cancel — synced hashes were reset so full delta is re-sent
    scheduler.compileNow(makeProject(2, { 'extra.tex': 'keep' }));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 2,
    );
    expect(adapter.compile).toHaveBeenCalledTimes(2);
    expect(Object.keys(syncedDeltas[1].delta.upsert).sort()).toEqual(['extra.tex', 'main.tex']);

    // Resolve Compile #2 first, then resolve stale Compile #1 later
    d2.resolve(makeResult(2));
    await waitForCondition(() => scheduler.getSnapshot().status === 'ready');
    expect(Array.from(scheduler.getSnapshot().result?.pdf ?? [])).toEqual([2]);

    d1.resolve(makeResult(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduler.getSnapshot().status).toBe('ready');
    expect(Array.from(scheduler.getSnapshot().result?.pdf ?? [])).toEqual([2]);
  });

  it('invokes adapter.cancel() and transitions to idle when compile exceeds 20 s timeout', async () => {
    const never = createDeferred<CompileResult>();
    const { adapter } = createMockAdapter(async () => never.promise);

    const scheduler = new CompileScheduler(adapter);
    scheduler.compileNow(makeProject(1));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 1,
    );
    expect(adapter.compile).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot().status).toBe('compiling');

    await vi.advanceTimersByTimeAsync(19_999);
    expect(adapter.cancel).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(adapter.cancel).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot().status).toBe('idle');

    // Late resolution of timed-out compile is ignored
    never.resolve(makeResult(99));
    await vi.advanceTimersByTimeAsync(0);
    expect(scheduler.getSnapshot().status).toBe('idle');
    expect(scheduler.getSnapshot().result).toBeNull();
  });

  it('re-arms the 20 s inactivity watchdog on onProgress and onIntermediatePdf, then times out after 20 s of silence', async () => {
    const never = createDeferred<CompileResult>();
    let capturedCallbacks: CompileCallbacks | undefined;
    const { adapter } = createMockAdapter(async (_req, callbacks) => {
      capturedCallbacks = callbacks;
      return never.promise;
    });

    const scheduler = new CompileScheduler(adapter);
    scheduler.compileNow(makeProject(1));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 1,
    );
    expect(capturedCallbacks).toBeDefined();

    // Advance 15 s, then emit progress — watchdog must re-arm for another 20 s.
    await vi.advanceTimersByTimeAsync(15_000);
    expect(adapter.cancel).not.toHaveBeenCalled();
    capturedCallbacks?.onProgress?.('loading', 'Downloading TeX Live bundles...');

    // Advance 15 s more (30 s total elapsed, only 15 s since progress).
    await vi.advanceTimersByTimeAsync(15_000);
    expect(adapter.cancel).not.toHaveBeenCalled();
    capturedCallbacks?.onIntermediatePdf?.(new Uint8Array([37, 80, 68, 70]), 1);

    // Advance 19.999 s after intermediate PDF (49.999 s total) — still active.
    await vi.advanceTimersByTimeAsync(19_999);
    expect(adapter.cancel).not.toHaveBeenCalled();

    // 1 ms later: full 20 s of silence elapsed — must abort cleanly.
    await vi.advanceTimersByTimeAsync(1);
    expect(adapter.cancel).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot().status).toBe('idle');
    expect(scheduler.getSnapshot().stage).toBe('Compilation timed out');
  });

  it('provides stable snapshot references for useSyncExternalStore and tracks incremental file deltas', async () => {
    const { adapter, syncedDeltas } = createMockAdapter(async () => makeResult(1));
    const scheduler = new CompileScheduler(adapter);

    const snapA = scheduler.getSnapshot();
    const snapB = scheduler.getSnapshot();
    expect(snapA).toBe(snapB);

    const listener = vi.fn();
    const unsubscribe = scheduler.subscribe(listener);

    scheduler.compileNow(makeProject(1, { 'a.tex': 'A', 'b.tex': 'B' }));
    await waitForCondition(() => scheduler.getSnapshot().status === 'ready');
    expect(adapter.compile).toHaveBeenCalledTimes(1);
    expect(Object.keys(syncedDeltas[0].delta.upsert).sort()).toEqual([
      'a.tex',
      'b.tex',
      'main.tex',
    ]);
    expect(syncedDeltas[0].delta.remove).toEqual([]);
    expect(listener).toHaveBeenCalled();

    const snapAfter = scheduler.getSnapshot();
    expect(snapAfter).not.toBe(snapA);
    expect(scheduler.getSnapshot()).toBe(snapAfter);

    // Second compile only sends changed/removed files
    scheduler.compileNow(makeProject(1, { 'a.tex': 'A-edited' }));
    await waitForCondition(
      () => (adapter.compile as ReturnType<typeof vi.fn>).mock.calls.length === 2,
    );
    expect(Object.keys(syncedDeltas[1].delta.upsert)).toEqual(['a.tex']);
    expect(syncedDeltas[1].delta.remove).toEqual(['b.tex']);

    const countBeforeUnsub = listener.mock.calls.length;
    unsubscribe();
    await scheduler.cancel();
    expect(listener.mock.calls.length).toBe(countBeforeUnsub);
  });
});
