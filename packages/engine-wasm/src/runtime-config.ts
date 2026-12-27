import { resolveRuntime } from '@siglum/engine';
import { sha256Hex } from '@texys/compiler-core';

const DEFAULT_TEXLIVE_YEAR = 2026;

export interface TexysRuntimeEnv {
  runtimeUrl?: string;
  bundlesUrl?: string;
  wasmUrl?: string;
  jsUrl?: string;
  ctanProxyUrl?: string;
  xzwasmUrl?: string;
  disableCtan?: boolean;
}

export interface ResolvedTexysRuntime {
  releaseId: string;
  texLiveYear: number;
  wasmUrl: string;
  jsUrl: string;
  bundlesUrl: string;
  ctanProxyUrl: string | null;
  xzwasmUrl: string;
}

function readStringEnv(meta: Record<string, unknown>, key: string): string | undefined {
  const value = meta[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readBooleanEnv(meta: Record<string, unknown>, key: string): boolean | undefined {
  const value = meta[key];
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return undefined;
}

function readViteRuntimeEnv(): TexysRuntimeEnv {
  const metaEnv = (import.meta as { env?: Record<string, unknown> }).env;
  const procEnv = (globalThis as { process?: { env?: Record<string, unknown> } }).process?.env;
  const source: Record<string, unknown> = {
    ...(metaEnv ?? {}),
    ...(procEnv ?? {}),
  };
  return {
    runtimeUrl: readStringEnv(source, 'VITE_TEXYS_RUNTIME_URL'),
    bundlesUrl: readStringEnv(source, 'VITE_TEXYS_BUNDLES_URL'),
    wasmUrl: readStringEnv(source, 'VITE_TEXYS_WASM_URL'),
    jsUrl: readStringEnv(source, 'VITE_TEXYS_JS_URL'),
    ctanProxyUrl: readStringEnv(source, 'VITE_TEXYS_CTAN_PROXY_URL'),
    xzwasmUrl: readStringEnv(source, 'VITE_TEXYS_XZWASM_URL'),
    disableCtan: readBooleanEnv(source, 'VITE_TEXYS_DISABLE_CTAN'),
  };
}

function mergeRuntimeEnv(defaults: TexysRuntimeEnv, override?: TexysRuntimeEnv): TexysRuntimeEnv {
  if (!override) return defaults;
  return {
    runtimeUrl: override.runtimeUrl ?? defaults.runtimeUrl,
    bundlesUrl: override.bundlesUrl ?? defaults.bundlesUrl,
    wasmUrl: override.wasmUrl ?? defaults.wasmUrl,
    jsUrl: override.jsUrl ?? defaults.jsUrl,
    ctanProxyUrl: override.ctanProxyUrl ?? defaults.ctanProxyUrl,
    xzwasmUrl: override.xzwasmUrl ?? defaults.xzwasmUrl,
    disableCtan: override.disableCtan ?? defaults.disableCtan,
  };
}

export async function resolveTexysRuntime(env?: TexysRuntimeEnv): Promise<ResolvedTexysRuntime> {
  const merged = mergeRuntimeEnv(readViteRuntimeEnv(), env);
  const disableCtan = merged.disableCtan === true;

  if (
    !merged.runtimeUrl &&
    merged.bundlesUrl &&
    merged.wasmUrl &&
    merged.jsUrl &&
    merged.xzwasmUrl
  ) {
    const hash = await sha256Hex(
      JSON.stringify({
        wasmUrl: merged.wasmUrl,
        jsUrl: merged.jsUrl,
        bundlesUrl: merged.bundlesUrl,
        xzwasmUrl: merged.xzwasmUrl,
      }),
    );
    return {
      releaseId: `custom-${hash.slice(0, 12)}`,
      texLiveYear: DEFAULT_TEXLIVE_YEAR,
      wasmUrl: merged.wasmUrl,
      jsUrl: merged.jsUrl,
      bundlesUrl: merged.bundlesUrl,
      ctanProxyUrl: disableCtan ? null : (merged.ctanProxyUrl ?? null),
      xzwasmUrl: merged.xzwasmUrl,
    };
  }

  const resolved = await resolveRuntime(
    merged.runtimeUrl ? { baseUrl: merged.runtimeUrl } : undefined,
  );

  return {
    releaseId: resolved.releaseId,
    texLiveYear: resolved.texLiveYear,
    wasmUrl: merged.wasmUrl ?? resolved.wasmUrl,
    jsUrl: merged.jsUrl ?? resolved.jsUrl,
    bundlesUrl: merged.bundlesUrl ?? resolved.bundlesUrl,
    ctanProxyUrl: disableCtan ? null : (merged.ctanProxyUrl ?? resolved.ctanProxyUrl),
    xzwasmUrl: merged.xzwasmUrl ?? resolved.xzwasmUrl,
  };
}
