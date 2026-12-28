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
  pathname?: string;
  resources?: string[];
}

async function register(
  container: ServiceWorkerContainerLike,
  options: RegisterServiceWorkerOptions,
): Promise<void> {
  try {
    const registration = await container.register('/sw.js');
    const ready = await container.ready;
    const active = ready.active ?? registration.active ?? container.controller ?? null;
    if (!active) return;

    const pathname =
      options.pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
    const resources =
      options.resources ??
      (typeof performance !== 'undefined'
        ? performance.getEntriesByType('resource').map((entry) => entry.name)
        : []);

    active.postMessage({
      type: 'CACHE_URLS',
      urls: resources,
      cacheAllAssets: pathname === '/editor' || pathname.startsWith('/editor/'),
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

  void register(container, options);
}
