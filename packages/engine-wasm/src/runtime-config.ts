import { resolveRuntime } from '@siglum/engine';
import { sha256Hex } from '@texys/compiler-core';

const DEFAULT_TEXLIVE_YEAR = 2026;
const DEFAULT_TEXAM_URL = '/texam';
const DEFAULT_RUNTIME_BASE_URL = 'https://packages.siglum.org';
const TEXAM_PROGRAMS = ['pdftex', 'xetex', 'xdvipdfmx', 'bibtex8'] as const;
const TEXAM_FORMATS = ['pdflatex', 'xelatex'] as const;

export type TexamProgram = (typeof TEXAM_PROGRAMS)[number];
export type TexamBaseFormat = (typeof TEXAM_FORMATS)[number];

export interface ResolvedTexamModule {
  wasmUrl: string;
  jsUrl: string;
}

export interface ResolvedTexamFormat {
  url: string;
  mountPath: string;
}

export interface ResolvedTexamAssets {
  baseUrl: string;
  manifestUrl: string;
  release: string;
  macroSnapshotId: string;
  modules: Record<TexamProgram, ResolvedTexamModule>;
  formats: Record<TexamBaseFormat, ResolvedTexamFormat>;
}

export interface TexysRuntimeEnv {
  texamUrl?: string;
  runtimeUrl?: string;
  bundlesUrl?: string;
  ctanProxyUrl?: string;
  xzwasmUrl?: string;
  disableCtan?: boolean;
}

export interface ResolvedTexysRuntime {
  releaseId: string;
  texLiveYear: number;
  texam: ResolvedTexamAssets;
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
    texamUrl: readStringEnv(source, 'VITE_TEXYS_TEXAM_URL'),
    runtimeUrl: readStringEnv(source, 'VITE_TEXYS_RUNTIME_URL'),
    bundlesUrl: readStringEnv(source, 'VITE_TEXYS_BUNDLES_URL'),
    ctanProxyUrl: readStringEnv(source, 'VITE_TEXYS_CTAN_PROXY_URL'),
    xzwasmUrl: readStringEnv(source, 'VITE_TEXYS_XZWASM_URL'),
    disableCtan: readBooleanEnv(source, 'VITE_TEXYS_DISABLE_CTAN'),
  };
}

function mergeRuntimeEnv(defaults: TexysRuntimeEnv, override?: TexysRuntimeEnv): TexysRuntimeEnv {
  if (!override) return defaults;
  return {
    texamUrl: override.texamUrl ?? defaults.texamUrl,
    runtimeUrl: override.runtimeUrl ?? defaults.runtimeUrl,
    bundlesUrl: override.bundlesUrl ?? defaults.bundlesUrl,
    ctanProxyUrl: override.ctanProxyUrl ?? defaults.ctanProxyUrl,
    xzwasmUrl: override.xzwasmUrl ?? defaults.xzwasmUrl,
    disableCtan: override.disableCtan ?? defaults.disableCtan,
  };
}

function stripTrailingSlashes(raw: string): string {
  const stripped = raw.replace(/\/+$/, '');
  return stripped.length > 0 ? stripped : '/';
}

function joinBaseUrl(baseUrl: string, relPath: string): string {
  const cleanRel = relPath.replace(/^\/+/, '');
  return baseUrl === '/' ? `/${cleanRel}` : `${baseUrl}/${cleanRel}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRequiredString(
  obj: Record<string, unknown>,
  key: string,
  manifestUrl: string,
  label: string,
): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Invalid TeXam manifest (${manifestUrl}): missing required ${label}`);
  }
  return value.trim();
}

async function fetchAndValidateTexamManifest(
  rawBaseUrl: string,
  fetchImpl: typeof fetch,
): Promise<ResolvedTexamAssets> {
  const baseUrl = stripTrailingSlashes(rawBaseUrl);
  const manifestUrl = joinBaseUrl(baseUrl, 'manifest.json');

  const response = await fetchImpl(manifestUrl);
  if (!response.ok) {
    throw new Error(
      `Failed to fetch TeXam manifest (${manifestUrl}): HTTP ${response.status} ${response.statusText}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch (err) {
    throw new Error(
      `Invalid TeXam manifest (${manifestUrl}): response is not valid JSON (${err instanceof Error ? err.message : String(err)})`,
    );
  }

  if (!isRecord(parsed)) {
    throw new Error(`Invalid TeXam manifest (${manifestUrl}): expected a JSON object`);
  }
  if (parsed.schemaVersion !== 1) {
    throw new Error(
      `Incompatible TeXam manifest (${manifestUrl}): expected schemaVersion 1, got ${String(parsed.schemaVersion)}`,
    );
  }

  const release = readRequiredString(parsed, 'release', manifestUrl, 'release');
  const provenance = isRecord(parsed.provenance) ? parsed.provenance : null;
  if (!provenance) {
    throw new Error(`Invalid TeXam manifest (${manifestUrl}): missing provenance object`);
  }
  const macroSnapshotId = readRequiredString(
    provenance,
    'macroSnapshotId',
    manifestUrl,
    'provenance.macroSnapshotId',
  );

  const rawModules = isRecord(parsed.modules) ? parsed.modules : null;
  if (!rawModules) {
    throw new Error(`Invalid TeXam manifest (${manifestUrl}): missing modules object`);
  }
  const modules = {} as Record<TexamProgram, ResolvedTexamModule>;
  for (const program of TEXAM_PROGRAMS) {
    const entry = isRecord(rawModules[program]) ? rawModules[program] : null;
    if (!entry) {
      throw new Error(`Invalid TeXam manifest (${manifestUrl}): missing modules.${program}`);
    }
    const wasm = isRecord(entry.wasm) ? entry.wasm : null;
    const js = isRecord(entry.js) ? entry.js : null;
    if (!wasm || !js) {
      throw new Error(
        `Invalid TeXam manifest (${manifestUrl}): modules.${program} must define wasm and js entries`,
      );
    }
    modules[program] = {
      wasmUrl: joinBaseUrl(
        baseUrl,
        readRequiredString(wasm, 'path', manifestUrl, `modules.${program}.wasm.path`),
      ),
      jsUrl: joinBaseUrl(
        baseUrl,
        readRequiredString(js, 'path', manifestUrl, `modules.${program}.js.path`),
      ),
    };
  }

  const rawFormats = isRecord(parsed.formats) ? parsed.formats : null;
  if (!rawFormats) {
    throw new Error(`Invalid TeXam manifest (${manifestUrl}): missing formats object`);
  }
  const formats = {} as Record<TexamBaseFormat, ResolvedTexamFormat>;
  for (const fmt of TEXAM_FORMATS) {
    const entry = isRecord(rawFormats[fmt]) ? rawFormats[fmt] : null;
    if (!entry) {
      throw new Error(`Invalid TeXam manifest (${manifestUrl}): missing formats.${fmt}`);
    }
    formats[fmt] = {
      url: joinBaseUrl(
        baseUrl,
        readRequiredString(entry, 'path', manifestUrl, `formats.${fmt}.path`),
      ),
      mountPath: readRequiredString(entry, 'mountPath', manifestUrl, `formats.${fmt}.mountPath`),
    };
  }

  return {
    baseUrl,
    manifestUrl,
    release,
    macroSnapshotId,
    modules,
    formats,
  };
}

export async function resolveTexysRuntime(
  env?: TexysRuntimeEnv,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<ResolvedTexysRuntime> {
  const merged = mergeRuntimeEnv(readViteRuntimeEnv(), env);
  const disableCtan = merged.disableCtan === true;
  const fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));

  const texam = await fetchAndValidateTexamManifest(
    merged.texamUrl ?? DEFAULT_TEXAM_URL,
    fetchImpl,
  );

  if (!merged.runtimeUrl && merged.bundlesUrl && merged.xzwasmUrl) {
    const hash = await sha256Hex(
      JSON.stringify({
        bundlesUrl: merged.bundlesUrl,
        xzwasmUrl: merged.xzwasmUrl,
      }),
    );
    return {
      releaseId: `texam-${texam.release}-custom-${hash.slice(0, 12)}`,
      texLiveYear: DEFAULT_TEXLIVE_YEAR,
      texam,
      bundlesUrl: merged.bundlesUrl,
      ctanProxyUrl: disableCtan ? null : (merged.ctanProxyUrl ?? null),
      xzwasmUrl: merged.xzwasmUrl,
    };
  }

  const resolved = await resolveRuntime(
    merged.runtimeUrl ? { baseUrl: merged.runtimeUrl } : undefined,
  );
  const runtimeBase = stripTrailingSlashes(merged.runtimeUrl ?? DEFAULT_RUNTIME_BASE_URL);
  const pinnedBundlesUrl = `${runtimeBase}/releases/${texam.macroSnapshotId}/bundles`;
  const bundlesUrl = merged.bundlesUrl ?? pinnedBundlesUrl;

  const releaseId = merged.bundlesUrl
    ? `texam-${texam.release}-custom-${(await sha256Hex(JSON.stringify({ bundlesUrl }))).slice(0, 12)}`
    : `texam-${texam.release}-${texam.macroSnapshotId}`;

  return {
    releaseId,
    texLiveYear: resolved.texLiveYear,
    texam,
    bundlesUrl,
    ctanProxyUrl: disableCtan ? null : (merged.ctanProxyUrl ?? resolved.ctanProxyUrl),
    xzwasmUrl: merged.xzwasmUrl ?? resolved.xzwasmUrl,
  };
}
