export const COMPILER_CORE_VERSION = '0.1.0';

export {
  computeFileDelta,
  computePreambleCacheKey,
  computeProjectMerkleHash,
  sha256Hex,
} from './hash.js';
export {
  detectBiberRequired,
  detectMissingFont,
  detectRerunNeeded,
  extractAuxCitationSignature,
  parseTexLog,
} from './log-parser.js';

export {
  extractPreambleDependencyGraph,
  type PreambleGraphResult,
  padStrippedPreambleLines,
} from './preamble-graph.js';
export {
  parseSyncTex,
  type SyncTexBox,
  type SyncTexDocument,
  type SyncTexSourceLoc,
  syncTexForward,
  syncTexInverse,
} from './synctex.js';
export type {
  CacheStats,
  CompileCallbacks,
  CompileRequest,
  CompileResult,
  CompilerAdapter,
  CompileStats,
  Diagnostic,
  DiagnosticSeverity,
  FileDelta,
  FileDeltaEntry,
  FormatCacheStatus,
  ProjectFileRecord,
  ProjectFileValue,
  TexEngine,
} from './types.js';
