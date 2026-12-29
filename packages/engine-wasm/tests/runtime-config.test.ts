import type { ResolvedRuntime } from '@siglum/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockResolveRuntime = vi.fn<(...args: unknown[]) => Promise<ResolvedRuntime>>();

vi.mock('@siglum/engine', () => ({
  resolveRuntime: (...args: unknown[]) => mockResolveRuntime(...args),
}));

import { resolveTexysRuntime } from '../src/runtime-config.js';

const DEFAULT_RESOLVED: ResolvedRuntime = {
  engineVersion: '0.2.2',
  releaseId: 'tl2026-abcdef0123456789',
  texLiveYear: 2026,
  baseUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789',
  manifestUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789/runtime.json',
  manifestSha256: 'a'.repeat(64),
  wasmUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789/wasm/busytex.wasm',
  jsUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789/wasm/busytex.js',
  bundlesUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789/bundles',
  ctanProxyUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789',
  xzwasmUrl: 'https://packages.siglum.org/releases/tl2026-abcdef0123456789/xzwasm.js',
};

describe('resolveTexysRuntime', () => {
  beforeEach(() => {
    mockResolveRuntime.mockReset();
    mockResolveRuntime.mockResolvedValue(DEFAULT_RESOLVED);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('delegates to @siglum/engine resolveRuntime by default', async () => {
    const resolved = await resolveTexysRuntime();

    expect(mockResolveRuntime).toHaveBeenCalledTimes(1);
    expect(mockResolveRuntime).toHaveBeenCalledWith(undefined);
    expect(resolved).toEqual({
      releaseId: DEFAULT_RESOLVED.releaseId,
      texLiveYear: DEFAULT_RESOLVED.texLiveYear,
      wasmUrl: DEFAULT_RESOLVED.wasmUrl,
      jsUrl: DEFAULT_RESOLVED.jsUrl,
      bundlesUrl: DEFAULT_RESOLVED.bundlesUrl,
      ctanProxyUrl: DEFAULT_RESOLVED.ctanProxyUrl,
      xzwasmUrl: DEFAULT_RESOLVED.xzwasmUrl,
    });
  });

  it('passes explicit VITE_TEXYS_RUNTIME_URL env override as baseUrl', async () => {
    vi.stubEnv('VITE_TEXYS_RUNTIME_URL', 'https://tex-runtime.internal');

    await resolveTexysRuntime();

    expect(mockResolveRuntime).toHaveBeenCalledTimes(1);
    expect(mockResolveRuntime).toHaveBeenCalledWith({
      baseUrl: 'https://tex-runtime.internal',
    });
  });

  it('prefers explicit env.runtimeUrl over VITE_TEXYS_RUNTIME_URL', async () => {
    vi.stubEnv('VITE_TEXYS_RUNTIME_URL', 'https://env-runtime.internal');

    await resolveTexysRuntime({ runtimeUrl: 'https://arg-runtime.internal' });

    expect(mockResolveRuntime).toHaveBeenCalledWith({
      baseUrl: 'https://arg-runtime.internal',
    });
  });

  it('applies separate bundlesUrl, wasmUrl, jsUrl, xzwasmUrl, and ctanProxyUrl overrides', async () => {
    const resolved = await resolveTexysRuntime({
      bundlesUrl: 'https://cdn.example/bundles',
      wasmUrl: 'https://cdn.example/busytex.wasm',
      ctanProxyUrl: 'https://ctan.example',
    });

    expect(mockResolveRuntime).toHaveBeenCalledTimes(1);
    expect(resolved).toEqual({
      releaseId: DEFAULT_RESOLVED.releaseId,
      texLiveYear: DEFAULT_RESOLVED.texLiveYear,
      wasmUrl: 'https://cdn.example/busytex.wasm',
      jsUrl: DEFAULT_RESOLVED.jsUrl,
      bundlesUrl: 'https://cdn.example/bundles',
      ctanProxyUrl: 'https://ctan.example',
      xzwasmUrl: DEFAULT_RESOLVED.xzwasmUrl,
    });
  });

  it('supports static-only offline mode when disableCtan is true', async () => {
    const resolved = await resolveTexysRuntime({
      ctanProxyUrl: 'https://ctan.example',
      disableCtan: true,
    });

    expect(resolved.ctanProxyUrl).toBeNull();
  });

  it('skips resolveRuntime when all four asset URLs are explicitly provided without runtimeUrl', async () => {
    const resolved = await resolveTexysRuntime({
      bundlesUrl: 'https://offline.local/bundles',
      wasmUrl: 'https://offline.local/busytex.wasm',
      jsUrl: 'https://offline.local/busytex.js',
      xzwasmUrl: 'https://offline.local/xzwasm.js',
      disableCtan: true,
    });

    expect(mockResolveRuntime).not.toHaveBeenCalled();
    expect(resolved.releaseId).toMatch(/^custom-[a-f0-9]+$/);
    expect(resolved.texLiveYear).toBe(2026);
    expect(resolved.wasmUrl).toBe('https://offline.local/busytex.wasm');
    expect(resolved.jsUrl).toBe('https://offline.local/busytex.js');
    expect(resolved.bundlesUrl).toBe('https://offline.local/bundles');
    expect(resolved.xzwasmUrl).toBe('https://offline.local/xzwasm.js');
    expect(resolved.ctanProxyUrl).toBeNull();
  });
});
