export interface ServiceWorkerClientLike {
  postMessage(message: unknown): void;
}

export interface ServiceWorkerRegistrationLike {
  active: ServiceWorkerClientLike | null;
}

export interface ServiceWorkerContainerLike {
  register(scriptUrl: string): Promise<ServiceWorkerRegistrationLike>;
  ready: Promise<ServiceWorkerRegistrationLike>;
  controller?: ServiceWorkerClientLike | null;
}

export interface RegisterServiceWorkerOptions {
  enabled?: boolean;
  container?: ServiceWorkerContainerLike | null;
  resources?: string[];
}

export interface WarmEditorAssetsOptions {
  container?: ServiceWorkerContainerLike | null;
}

export const RUNTIME_CACHE_NAME = 'texys-runtime-v1';
const SERVICE_WORKER_URL = '/sw.js';

let registeredContainer: ServiceWorkerContainerLike | null = null;

function collectResourceUrls(): string[] {
  return typeof performance !== 'undefined'
    ? performance.getEntriesByType('resource').map((entry) => entry.name)
    : [];
}

function isEngineCachedRuntimePath(pathname: string): boolean {
  return (
    pathname.endsWith('.wasm') ||
    pathname.endsWith('.data.gz') ||
    pathname.endsWith('.raw') ||
    pathname.includes('/api/')
  );
}

export async function cacheRuntimeAssets(urls: string[]): Promise<void> {
  if (typeof caches === 'undefined' || typeof fetch !== 'function') return;
  try {
    const baseHref = typeof window !== 'undefined' ? window.location.href : 'http://localhost/';
    const cache = await caches.open(RUNTIME_CACHE_NAME);
    await Promise.all(
      urls.map(async (rawUrl) => {
        try {
          const url = new URL(rawUrl, baseHref);
          if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
          if (isEngineCachedRuntimePath(url.pathname)) return;
          if (await cache.match(url.href, { ignoreVary: true })) return;
          const response = await fetch(url.href);
          if (response.ok) {
            await cache.put(url.href, response);
          }
        } catch {
          // Best-effort cache warm-up.
        }
      }),
    );
  } catch {
    // Cache Storage may be unavailable in private or restricted contexts.
  }
}

async function register(
  container: ServiceWorkerContainerLike,
  options: RegisterServiceWorkerOptions,
): Promise<void> {
  try {
    const registration = await container.register(SERVICE_WORKER_URL);
    const ready = await container.ready;
    const active = ready.active ?? registration.active ?? container.controller ?? null;
    if (!active) return;

    active.postMessage({
      type: 'CACHE_URLS',
      urls: options.resources ?? collectResourceUrls(),
      cacheAllAssets: false,
    });
  } catch {
    // Service workers are optional progressive enhancement.
  }
}

export function registerServiceWorker(options: RegisterServiceWorkerOptions = {}): void {
  const enabled = options.enabled ?? import.meta.env.PROD;
  if (!enabled) return;

  const container =
    options.container !== undefined
      ? options.container
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null;
  if (!container) return;

  registeredContainer = container;
  void register(container, options);
}

export function warmEditorServiceWorkerAssets(options: WarmEditorAssetsOptions = {}): void {
  const container = options.container !== undefined ? options.container : registeredContainer;
  if (!container) return;

  void (async () => {
    try {
      const ready = await container.ready;
      const active = ready.active ?? container.controller ?? null;
      if (!active) return;
      active.postMessage({ type: 'CACHE_URLS', urls: [], cacheAllAssets: true });
    } catch {
      // Service workers are optional progressive enhancement.
    }
  })();
}
