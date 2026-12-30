import type { ResolvedRuntime } from '@siglum/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockResolveRuntime = vi.fn<(...args: unknown[]) => Promise<ResolvedRuntime>>();

vi.mock('@siglum/engine', () => ({
  resolveRuntime: (...args: unknown[]) => mockResolveRuntime(...args),
}));

import { resolveTexysRuntime } from '../src/runtime-config.js';

const PINNED_SNAPSHOT = 'tl2026-0cc2592f50103429';
const PINNED_RELEASE = 'v0.2.0-tl2026.20260301';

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

function makeTexamManifest(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    release: PINNED_RELEASE,
    provenance: {
      macroSnapshotId: PINNED_SNAPSHOT,
    },
    modules: {
      pdftex: { wasm: { path: 'pdftex.wasm' }, js: { path: 'pdftex.mjs' } },
      xetex: { wasm: { path: 'xetex.wasm' }, js: { path: 'xetex.mjs' } },
      xdvipdfmx: { wasm: { path: 'xdvipdfmx.wasm' }, js: { path: 'xdvipdfmx.mjs' } },
      bibtex8: { wasm: { path: 'bibtex8.wasm' }, js: { path: 'bibtex8.mjs' } },
    },
    formats: {
      pdflatex: {
        path: 'formats/pdflatex.fmt',
        mountPath: '/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex.fmt',
      },
      xelatex: {
        path: 'formats/xelatex.fmt',
        mountPath: '/texlive/texmf-dist/texmf-var/web2c/xetex/xelatex.fmt',
      },
    },
    ...overrides,
  };
}

function mockManifestFetch(manifest: unknown, status = 200, textBody?: string): typeof fetch {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => {
      if (textBody !== undefined) {
        return JSON.parse(textBody);
      }
      return manifest;
    },
    text: async () => textBody ?? JSON.stringify(manifest),
  })) as unknown as typeof fetch;
}

describe('resolveTexysRuntime', () => {
  beforeEach(() => {
    mockResolveRuntime.mockReset();
    mockResolveRuntime.mockResolvedValue(DEFAULT_RESOLVED);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('fetches /texam/manifest.json by default and pins bundlesUrl to macroSnapshotId', async () => {
    const fetchImpl = mockManifestFetch(makeTexamManifest());
    const resolved = await resolveTexysRuntime(undefined, { fetchImpl });

    expect(fetchImpl).toHaveBeenCalledWith('/texam/manifest.json');
    expect(mockResolveRuntime).toHaveBeenCalledTimes(1);
    expect(mockResolveRuntime).toHaveBeenCalledWith(undefined);
    expect(resolved).toEqual({
      releaseId: `texam-${PINNED_RELEASE}-${PINNED_SNAPSHOT}`,
      texLiveYear: 2026,
      texam: {
        baseUrl: '/texam',
        manifestUrl: '/texam/manifest.json',
        release: PINNED_RELEASE,
        macroSnapshotId: PINNED_SNAPSHOT,
        modules: {
          pdftex: { wasmUrl: '/texam/pdftex.wasm', jsUrl: '/texam/pdftex.mjs' },
          xetex: { wasmUrl: '/texam/xetex.wasm', jsUrl: '/texam/xetex.mjs' },
          xdvipdfmx: { wasmUrl: '/texam/xdvipdfmx.wasm', jsUrl: '/texam/xdvipdfmx.mjs' },
          bibtex8: { wasmUrl: '/texam/bibtex8.wasm', jsUrl: '/texam/bibtex8.mjs' },
        },
        formats: {
          pdflatex: {
            url: '/texam/formats/pdflatex.fmt',
            mountPath: '/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex.fmt',
          },
          xelatex: {
            url: '/texam/formats/xelatex.fmt',
            mountPath: '/texlive/texmf-dist/texmf-var/web2c/xetex/xelatex.fmt',
          },
        },
      },
      bundlesUrl: `https://packages.siglum.org/releases/${PINNED_SNAPSHOT}/bundles`,
      ctanProxyUrl: DEFAULT_RESOLVED.ctanProxyUrl,
      xzwasmUrl: DEFAULT_RESOLVED.xzwasmUrl,
    });
  });

  it('normalizes trailing slashes for VITE_TEXYS_TEXAM_URL and explicit env.texamUrl', async () => {
    vi.stubEnv('VITE_TEXYS_TEXAM_URL', 'https://env-cdn.example/texam///');
    const fetchImpl = mockManifestFetch(makeTexamManifest());

    const fromEnv = await resolveTexysRuntime(undefined, { fetchImpl });
    expect(fetchImpl).toHaveBeenCalledWith('https://env-cdn.example/texam/manifest.json');
    expect(fromEnv.texam.baseUrl).toBe('https://env-cdn.example/texam');
    expect(fromEnv.texam.modules.pdftex.wasmUrl).toBe('https://env-cdn.example/texam/pdftex.wasm');

    const fromArg = await resolveTexysRuntime(
      { texamUrl: 'https://arg-cdn.example/engine/' },
      { fetchImpl },
    );
    expect(fetchImpl).toHaveBeenCalledWith('https://arg-cdn.example/engine/manifest.json');
    expect(fromArg.texam.formats.xelatex.url).toBe(
      'https://arg-cdn.example/engine/formats/xelatex.fmt',
    );
  });

  it('passes VITE_TEXYS_RUNTIME_URL to resolveRuntime and pins default bundlesUrl under that base', async () => {
    vi.stubEnv('VITE_TEXYS_RUNTIME_URL', 'https://tex-runtime.internal///');
    const fetchImpl = mockManifestFetch(makeTexamManifest());

    const resolved = await resolveTexysRuntime(undefined, { fetchImpl });

    expect(mockResolveRuntime).toHaveBeenCalledWith({
      baseUrl: 'https://tex-runtime.internal///',
    });
    expect(resolved.bundlesUrl).toBe(
      `https://tex-runtime.internal/releases/${PINNED_SNAPSHOT}/bundles`,
    );
  });

  it('allows explicit bundlesUrl to override macroSnapshotId pinning and hashes releaseId', async () => {
    const fetchImpl = mockManifestFetch(makeTexamManifest());

    const resolved = await resolveTexysRuntime(
      {
        bundlesUrl: 'https://cdn.example/custom-bundles',
        ctanProxyUrl: 'https://ctan.example',
      },
      { fetchImpl },
    );

    expect(resolved.bundlesUrl).toBe('https://cdn.example/custom-bundles');
    expect(resolved.ctanProxyUrl).toBe('https://ctan.example');
    expect(resolved.releaseId).toMatch(
      new RegExp(`^texam-${PINNED_RELEASE.replace(/\./g, '\\.')}-custom-[a-f0-9]{12}$`),
    );
  });

  it('supports static-only offline mode when disableCtan is true', async () => {
    const fetchImpl = mockManifestFetch(makeTexamManifest());
    const resolved = await resolveTexysRuntime(
      {
        ctanProxyUrl: 'https://ctan.example',
        disableCtan: true,
      },
      { fetchImpl },
    );

    expect(resolved.ctanProxyUrl).toBeNull();
  });

  it('skips resolveRuntime when bundlesUrl and xzwasmUrl are provided without runtimeUrl', async () => {
    const fetchImpl = mockManifestFetch(makeTexamManifest());
    const resolved = await resolveTexysRuntime(
      {
        bundlesUrl: 'https://offline.local/bundles',
        xzwasmUrl: 'https://offline.local/xzwasm.js',
        disableCtan: true,
      },
      { fetchImpl },
    );

    expect(mockResolveRuntime).not.toHaveBeenCalled();
    expect(resolved.releaseId).toMatch(
      new RegExp(`^texam-${PINNED_RELEASE.replace(/\./g, '\\.')}-custom-[a-f0-9]{12}$`),
    );
    expect(resolved.texLiveYear).toBe(2026);
    expect(resolved.bundlesUrl).toBe('https://offline.local/bundles');
    expect(resolved.xzwasmUrl).toBe('https://offline.local/xzwasm.js');
    expect(resolved.ctanProxyUrl).toBeNull();
  });

  it('rejects incompatible or malformed TeXam manifest.json with actionable errors', async () => {
    await expect(
      resolveTexysRuntime(undefined, {
        fetchImpl: mockManifestFetch(makeTexamManifest({ schemaVersion: 2 })),
      }),
    ).rejects.toThrow(/\/texam\/manifest\.json.*schemaVersion/i);

    await expect(
      resolveTexysRuntime(undefined, {
        fetchImpl: mockManifestFetch(null, 200, '<!doctype html><html>404</html>'),
      }),
    ).rejects.toThrow(/\/texam\/manifest\.json.*JSON/i);

    const missingDpx = makeTexamManifest();
    delete (missingDpx.modules as Record<string, unknown>).xdvipdfmx;
    await expect(
      resolveTexysRuntime(undefined, { fetchImpl: mockManifestFetch(missingDpx) }),
    ).rejects.toThrow(/\/texam\/manifest\.json.*xdvipdfmx/i);

    const missingXeFmt = makeTexamManifest();
    delete (missingXeFmt.formats as Record<string, unknown>).xelatex;
    await expect(
      resolveTexysRuntime(undefined, { fetchImpl: mockManifestFetch(missingXeFmt) }),
    ).rejects.toThrow(/\/texam\/manifest\.json.*xelatex/i);
  });
});
