import { describe, expect, it, vi } from 'vitest';
import {
  registerServiceWorker,
  type ServiceWorkerContainerLike,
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

describe('registerServiceWorker', () => {
  it('does nothing when disabled or unsupported', () => {
    const { container, register } = createContainer();

    registerServiceWorker({ enabled: false, container, pathname: '/', resources: [] });
    registerServiceWorker({ enabled: true, container: null, pathname: '/', resources: [] });

    expect(register).not.toHaveBeenCalled();
  });

  it('registers and warms all build assets when opened on /editor', async () => {
    const { container, register, postMessage } = createContainer();
    const resources = ['/assets/EditorPage-abc.js', 'https://packages.siglum.org/releases/x.js'];

    registerServiceWorker({
      enabled: true,
      container,
      pathname: '/editor',
      resources,
    });

    await vi.waitFor(() => {
      expect(register).toHaveBeenCalledWith('/sw.js');
      expect(postMessage).toHaveBeenCalledWith({
        type: 'CACHE_URLS',
        urls: resources,
        cacheAllAssets: true,
      });
    });
  });

  it('warms only observed resources on the landing page', async () => {
    const { container, postMessage } = createContainer();
    const resources = ['/assets/index-abc.js'];

    registerServiceWorker({
      enabled: true,
      container,
      pathname: '/',
      resources,
    });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith({
        type: 'CACHE_URLS',
        urls: resources,
        cacheAllAssets: false,
      });
    });
  });
});
