export { COMPILER_CORE_VERSION } from '@texys/compiler-core';

export const ENGINE_WASM_VERSION = '0.1.0';

export {
  type CachedFormatEntry,
  createOpfsOrIdbDiskBackend,
  DEFAULT_MAX_DISK_BYTES,
  DEFAULT_MAX_NEGATIVE_KEYS,
  DEFAULT_MAX_RAM_ENTRIES,
  type FormatCacheHit,
  type FormatCacheStats,
  FormatCacheStore,
  type FormatCacheStoreOptions,
  type FormatDiskBackend,
  type FormatDiskMeta,
} from './format-cache.js';
export {
  type ShouldRunAnotherTexPassInput,
  type ShouldRunBibtexInput,
  type ShouldRunBibtexResult,
  type ShouldRunXdvipdfmxInput,
  shouldRunAnotherTexPass,
  shouldRunBibtex,
  shouldRunXdvipdfmx,
  shouldUseFormatCache,
} from './pass-planner.js';
export {
  type ResolvedTexamAssets,
  type ResolvedTexamFormat,
  type ResolvedTexamModule,
  type ResolvedTexysRuntime,
  resolveTexysRuntime,
  type TexamBaseFormat,
  type TexamProgram,
  type TexysRuntimeEnv,
} from './runtime-config.js';
export type { TexamModule, TexamRunResult } from './texam-runtime.js';
export type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from './texys-worker.js';
export {
  type BundleManagerLike,
  type CtanFetcherLike,
  WasmCompilerAdapter,
  type WasmCompilerAdapterOptions,
  type WorkerLike,
} from './wasm-adapter.js';
