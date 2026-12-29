import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cacheRuntimeAssets,
  RUNTIME_CACHE_NAME,
  registerServiceWorker,
  type ServiceWorkerContainerLike,
  warmEditorServiceWorkerAssets,
} from '../src/services/service-worker';

function createContainer() {
  const postMessage = vi.fn();
  const register = vi.fn().mockResolvedValue({ active: { postMessage } });
  const container: ServiceWorkerContainerLike = {
    register,
    ready: Promise.resolve({ active: { postMessage } }),
    controller: null,
  };
  return { container, register, postMessage };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('registerServiceWorker', () => {
  it('does nothing when disabled or unsupported', () => {
    const { container, register } = createContainer();

    registerServiceWorker({ enabled: false, container, resources: [] });
    registerServiceWorker({ enabled: true, container: null, resources: [] });

    expect(register).not.toHaveBeenCalled();
  });

  it('registers and posts observed resource URLs', async () => {
    const { container, register, postMessage } = createContainer();
    const resources = ['/assets/index-abc.js', 'https://packages.siglum.org/releases/x.js'];

    registerServiceWorker({ enabled: true, container, resources });

    await vi.waitFor(() => {
      expect(register).toHaveBeenCalledWith('/sw.js');
      expect(postMessage).toHaveBeenCalledWith({
        type: 'CACHE_URLS',
        urls: resources,
        cacheAllAssets: false,
      });
    });
  });

  it('warms all build assets when the editor route opens', async () => {
    const { container, postMessage } = createContainer();

    warmEditorServiceWorkerAssets({ container });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith({
        type: 'CACHE_URLS',
        urls: [],
        cacheAllAssets: true,
      });
    });
  });
});

describe('cacheRuntimeAssets', () => {
  it('caches runtime JS and manifests while skipping engine-managed assets', async () => {
    const stored = new Map<string, unknown>();
    const cache = {
      match: vi.fn(async (key: string) => stored.get(key)),
      put: vi.fn(async (key: string, response: unknown) => {
        stored.set(key, response);
      }),
    };
    const open = vi.fn(async () => cache);
    const fetchMock = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('caches', { open });
    vi.stubGlobal('fetch', fetchMock);

    await cacheRuntimeAssets([
      'https://example.test/releases/tl/wasm/busytex.js',
      'https://example.test/releases/tl/wasm/busytex.wasm',
      'https://example.test/releases/tl/bundles/core.data.gz',
      'https://example.test/releases/tl/bundles/core.raw',
      'https://example.test/releases/tl/api/texlive/foo',
    ]);

    expect(open).toHaveBeenCalledWith(RUNTIME_CACHE_NAME);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://example.test/releases/tl/wasm/busytex.js');
    expect(cache.put).toHaveBeenCalledTimes(1);
  });
});
