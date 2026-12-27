export { COMPILER_CORE_VERSION } from '@texys/compiler-core';

export const ENGINE_WASM_VERSION = '0.1.0';

export {
  resolveTexysRuntime,
  type ResolvedTexysRuntime,
  type TexysRuntimeEnv,
} from './runtime-config.js';

export {
  DEFAULT_MAX_DISK_BYTES,
  DEFAULT_MAX_NEGATIVE_KEYS,
  DEFAULT_MAX_RAM_ENTRIES,
  FormatCacheStore,
  createOpfsOrIdbDiskBackend,
  type CachedFormatEntry,
  type FormatCacheHit,
  type FormatCacheStats,
  type FormatCacheStoreOptions,
  type FormatDiskBackend,
  type FormatDiskMeta,
} from './format-cache.js';

export {
  shouldRunAnotherTexPass,
  shouldRunBibtex,
  shouldRunXdvipdfmx,
  shouldUseFormatCache,
  type ShouldRunAnotherTexPassInput,
  type ShouldRunBibtexInput,
  type ShouldRunBibtexResult,
  type ShouldRunXdvipdfmxInput,
} from './pass-planner.js';

export {
  WasmCompilerAdapter,
  type BundleManagerLike,
  type CtanFetcherLike,
  type WasmCompilerAdapterOptions,
  type WorkerLike,
} from './wasm-adapter.js';

export type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from './texys-worker.js';
