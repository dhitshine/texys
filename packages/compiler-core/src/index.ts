export const COMPILER_CORE_VERSION = '0.1.0';

export type {
  CacheStats,
  CompileCallbacks,
  CompileRequest,
  CompileResult,
  CompileStats,
  CompilerAdapter,
  Diagnostic,
  DiagnosticSeverity,
  FileDelta,
  FileDeltaEntry,
  FormatCacheStatus,
  ProjectFileRecord,
  ProjectFileValue,
  TexEngine,
} from './types.js';

export {
  computeFileDelta,
  computePreambleCacheKey,
  computeProjectMerkleHash,
  sha256Hex,
} from './hash.js';

export {
  extractPreambleDependencyGraph,
  padStrippedPreambleLines,
  type PreambleGraphResult,
} from './preamble-graph.js';

export {
  detectBiberRequired,
  detectMissingFont,
  detectRerunNeeded,
  extractAuxCitationSignature,
  parseTexLog,
} from './log-parser.js';

export {
  parseSyncTex,
  syncTexForward,
  syncTexInverse,
  type SyncTexBox,
  type SyncTexDocument,
  type SyncTexSourceLoc,
} from './synctex.js';
