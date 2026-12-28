export type TexEngine = 'pdflatex' | 'xelatex';

export type ProjectFileValue = string | Uint8Array;

export interface ProjectFileRecord {
  path: string;
  content: ProjectFileValue;
  hash: string;
  isBinary: boolean;
}

export interface FileDeltaEntry {
  content: ProjectFileValue;
  hash: string;
}

export interface FileDelta {
  upsert: Record<string, FileDeltaEntry>;
  remove: string[];
}

export type FormatCacheStatus =
  | 'hit-ram'
  | 'hit-disk'
  | 'miss-warming'
  | 'not-applicable'
  | 'bypassed';

export interface CompileStats {
  totalMs: number;
  texMs: number;
  bibtexMs: number;
  xdvipdfmxMs?: number;
  passes: number;
  formatCache: FormatCacheStatus;
  pdfCacheHit: boolean;
  fetchedPackages: string[];
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface Diagnostic {
  severity: DiagnosticSeverity;
  file: string;
  line: number;
  message: string;
  hint?: string;
}

export interface CompileRequest {
  projectId: string;
  mainFile: string;
  engine: TexEngine;
  projectMerkleHash: string;
  forceFullRebuild?: boolean;
}

export interface CompileCallbacks {
  onProgress?: (stage: string, detail?: string) => void;
  onLog?: (chunk: string) => void;
  onIntermediatePdf?: (pdf: Uint8Array, pass: number) => void;
}

export interface CompileResult {
  success: boolean;
  pdf?: Uint8Array;
  syncTexRaw?: string;
  log: string;
  diagnostics: Diagnostic[];
  stats: CompileStats;
  error?: string;
}

export interface CacheStats {
  bundleBytes: number;
  packageBytes: number;
  formatBytes: number;
  formatCount: number;
  totalBytes: number;
  offlineReady: boolean;
}

export interface CompilerAdapter {
  init(onProgress?: (stage: string, detail?: string) => void): Promise<void>;
  getRuntimeKey(): string;
  syncProjectFiles(projectId: string, delta: FileDelta): Promise<void>;
  compile(request: CompileRequest, callbacks?: CompileCallbacks): Promise<CompileResult>;
  cancel(): Promise<void>;
  clearCache(scope?: 'formats' | 'all'): Promise<void>;
  getCacheStats(): Promise<CacheStats>;
  dispose(): void;
}
