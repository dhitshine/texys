import {
  type CompileResult,
  type CompilerAdapter,
  computeFileDelta,
  computeProjectMerkleHash,
  type ProjectFileValue,
} from '@texys/compiler-core';
import type { ProjectData } from '../store/project-db.js';

export type CompileSchedulerStatus = 'idle' | 'warming' | 'compiling' | 'ready' | 'error';

export interface CompileSchedulerSnapshot {
  status: CompileSchedulerStatus;
  stage: string;
  result: CompileResult | null;
  intermediatePdf: Uint8Array | null;
}

export interface CompileSchedulerOptions {
  debounceMs?: number;
  timeoutMs?: number;
  onCompileStart?: () => void;
  onLog?: (chunk: string) => void;
}

interface QueuedCompileRequest {
  project: ProjectData;
  version: number;
  forceFullRebuild: boolean;
}

const DEFAULT_DEBOUNCE_MS = 350;
const DEFAULT_TIMEOUT_MS = 20_000;

function cloneProjectSnapshot(project: ProjectData): ProjectData {
  return {
    meta: { ...project.meta },
    files: { ...project.files },
  };
}

function formatStage(stage: string, detail?: string): string {
  return detail ? `${stage}: ${detail}` : stage;
}

export class CompileScheduler {
  private readonly adapter: CompilerAdapter;
  private readonly debounceMs: number;
  private readonly timeoutMs: number;
  private readonly onCompileStart?: () => void;
  private readonly onLog?: (chunk: string) => void;

  private readonly listeners = new Set<() => void>();
  private snapshot: CompileSchedulerSnapshot = {
    status: 'idle',
    stage: '',
    result: null,
    intermediatePdf: null,
  };

  private initialized = false;
  private inFlight = false;
  private activeGeneration = 0;
  private latestScheduledVersion = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private timeoutTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRequest: QueuedCompileRequest | null = null;
  private readonly syncedHashesByProject = new Map<string, Record<string, string>>();

  constructor(adapter: CompilerAdapter, options: CompileSchedulerOptions = {}) {
    this.adapter = adapter;
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.onCompileStart = options.onCompileStart;
    this.onLog = options.onLog;
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  public getSnapshot = (): CompileSchedulerSnapshot => {
    return this.snapshot;
  };

  public scheduleAutoCompile(project: ProjectData): void {
    const cloned = cloneProjectSnapshot(project);
    this.latestScheduledVersion += 1;
    const version = this.latestScheduledVersion;

    this.clearDebounceTimer();
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.enqueueOrRun({
        project: cloned,
        version,
        forceFullRebuild: false,
      });
    }, this.debounceMs);
  }

  public compileNow(project: ProjectData, options: { forceFullRebuild?: boolean } = {}): void {
    const cloned = cloneProjectSnapshot(project);
    this.clearDebounceTimer();
    this.latestScheduledVersion += 1;
    const version = this.latestScheduledVersion;

    this.enqueueOrRun({
      project: cloned,
      version,
      forceFullRebuild: options.forceFullRebuild ?? false,
    });
  }

  public cancel(): Promise<void> {
    return this.abortActive('');
  }

  public dispose(): void {
    this.clearDebounceTimer();
    this.clearTimeoutTimer();
    this.pendingRequest = null;
    this.activeGeneration += 1;
    this.inFlight = false;
    this.listeners.clear();
  }

  private setSnapshot(next: CompileSchedulerSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private clearTimeoutTimer(): void {
    if (this.timeoutTimer !== null) {
      clearTimeout(this.timeoutTimer);
      this.timeoutTimer = null;
    }
  }

  private armTimeout(generation: number): void {
    this.clearTimeoutTimer();
    this.timeoutTimer = setTimeout(() => {
      if (generation !== this.activeGeneration) return;
      this.timeoutTimer = null;
      void this.abortActive('Compilation timed out');
    }, this.timeoutMs);
  }

  private enqueueOrRun(request: QueuedCompileRequest): void {
    if (this.inFlight) {
      this.pendingRequest = {
        project: request.project,
        version: request.version,
        forceFullRebuild:
          (this.pendingRequest?.forceFullRebuild ?? false) || request.forceFullRebuild,
      };
      return;
    }
    void this.runCompile(request);
  }

  private abortActive(stage: string): Promise<void> {
    this.clearDebounceTimer();
    this.clearTimeoutTimer();
    this.pendingRequest = null;
    this.activeGeneration += 1;
    this.inFlight = false;
    this.syncedHashesByProject.clear();

    this.setSnapshot({
      status: 'idle',
      stage,
      result: this.snapshot.result,
      intermediatePdf: null,
    });

    return this.adapter.cancel().catch(() => undefined);
  }

  private async runCompile(request: QueuedCompileRequest): Promise<void> {
    this.inFlight = true;
    const generation = ++this.activeGeneration;
    const { project, version, forceFullRebuild } = request;
    const projectId = project.meta.id;

    try {
      if (!this.initialized) {
        this.setSnapshot({
          status: 'warming',
          stage: 'Initializing compiler...',
          result: this.snapshot.result,
          intermediatePdf: null,
        });
        await this.adapter.init((stage, detail) => {
          if (generation !== this.activeGeneration) return;
          this.setSnapshot({
            status: 'warming',
            stage: formatStage(stage, detail),
            result: this.snapshot.result,
            intermediatePdf: null,
          });
        });
        if (generation !== this.activeGeneration) return;
        this.initialized = true;
      }

      const prevHashes = this.syncedHashesByProject.get(projectId) ?? {};
      const nextFiles: Record<string, { content: ProjectFileValue; hash: string }> = {};
      const fileHashes: Record<string, string> = {};

      for (const [path, entry] of Object.entries(project.files)) {
        nextFiles[path] = { content: entry.content, hash: entry.hash };
        fileHashes[path] = entry.hash;
      }

      const delta = computeFileDelta(prevHashes, nextFiles);
      if (Object.keys(delta.upsert).length > 0 || delta.remove.length > 0) {
        this.setSnapshot({
          status: 'compiling',
          stage: 'Syncing project files...',
          result: this.snapshot.result,
          intermediatePdf: null,
        });
        await this.adapter.syncProjectFiles(projectId, delta);
        if (generation !== this.activeGeneration) return;
        this.syncedHashesByProject.set(projectId, fileHashes);
      }

      const projectMerkleHash = await computeProjectMerkleHash(
        fileHashes,
        project.meta.mainFile,
        project.meta.engine,
        this.adapter.getRuntimeKey(),
      );
      if (generation !== this.activeGeneration) return;

      this.setSnapshot({
        status: 'compiling',
        stage: 'Compiling...',
        result: this.snapshot.result,
        intermediatePdf: null,
      });

      this.armTimeout(generation);

      this.onCompileStart?.();

      const result = await this.adapter.compile(
        {
          projectId,
          mainFile: project.meta.mainFile,
          engine: project.meta.engine,
          projectMerkleHash,
          forceFullRebuild,
        },
        {
          onProgress: (stage, detail) => {
            if (generation !== this.activeGeneration) return;
            this.armTimeout(generation);
            const nextStatus: CompileSchedulerStatus = stage.toLowerCase().includes('warm')
              ? 'warming'
              : 'compiling';
            this.setSnapshot({
              status: nextStatus,
              stage: formatStage(stage, detail),
              result: this.snapshot.result,
              intermediatePdf: this.snapshot.intermediatePdf,
            });
          },
          onLog: this.onLog
            ? (chunk) => {
                if (generation !== this.activeGeneration) return;
                this.onLog?.(chunk);
              }
            : undefined,
          onIntermediatePdf: (pdf, pass) => {
            if (generation !== this.activeGeneration || version !== this.latestScheduledVersion) {
              return;
            }
            this.armTimeout(generation);
            this.setSnapshot({
              status: 'compiling',
              stage: `Pass ${pass} preview ready`,
              result: this.snapshot.result,
              intermediatePdf: pdf,
            });
          },
        },
      );

      if (generation !== this.activeGeneration) return;
      this.clearTimeoutTimer();

      if (this.pendingRequest !== null) {
        const next = this.pendingRequest;
        this.pendingRequest = null;
        void this.runCompile(next);
        return;
      }

      if (version !== this.latestScheduledVersion) {
        this.inFlight = false;
        return;
      }

      this.inFlight = false;
      if (result.success) {
        this.setSnapshot({
          status: 'ready',
          stage: 'Ready',
          result,
          intermediatePdf: null,
        });
      } else {
        this.setSnapshot({
          status: 'error',
          stage: result.error ?? 'Compilation failed',
          result,
          intermediatePdf: null,
        });
      }
    } catch (err) {
      if (generation !== this.activeGeneration) return;
      this.clearTimeoutTimer();
      this.syncedHashesByProject.delete(projectId);

      if (err instanceof Error && err.name === 'AbortError') {
        this.inFlight = false;
        this.setSnapshot({
          status: 'idle',
          stage: '',
          result: this.snapshot.result,
          intermediatePdf: null,
        });
        return;
      }

      if (this.pendingRequest !== null) {
        const next = this.pendingRequest;
        this.pendingRequest = null;
        void this.runCompile(next);
        return;
      }

      this.inFlight = false;
      const message = err instanceof Error ? err.message : String(err);
      this.setSnapshot({
        status: 'error',
        stage: message,
        result: this.snapshot.result,
        intermediatePdf: null,
      });
    }
  }
}
