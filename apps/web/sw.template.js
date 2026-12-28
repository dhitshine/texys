/* global caches, fetch, self */
const PRECACHE_URLS = __TEXYS_PRECACHE_URLS__;
const ALL_ASSET_URLS = __TEXYS_ALL_ASSET_URLS__;
const RUNTIME_ORIGINS = new Set(__TEXYS_RUNTIME_ORIGINS__);
const SW_VERSION = __TEXYS_SW_VERSION__;

const SHELL_CACHE_PREFIX = 'texys-shell-';
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${SW_VERSION}`;
const RUNTIME_CACHE = 'texys-runtime-v1';

function isCacheableSameOrigin(url) {
  return url.origin === self.location.origin && url.pathname !== '/sw.js';
}

function isEngineCachedAsset(url) {
  return (
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('.data.gz') ||
    url.pathname.endsWith('.raw') ||
    url.pathname.includes('/api/')
  );
}

async function cacheSameOrigin(cache, rawUrl) {
  try {
    const url = new URL(rawUrl, self.location.origin);
    if (!isCacheableSameOrigin(url)) return;
    if (await cache.match(url.href, { ignoreVary: true })) return;
    const response = await fetch(url.href);
    if (response && response.ok) {
      await cache.put(url.href, response);
    }
  } catch {
    // Best-effort warm-up; offline reload remains available for already-cached files.
  }
}

async function cacheRuntime(cache, rawUrl) {
  try {
    const url = new URL(rawUrl, self.location.origin);
    if (!RUNTIME_ORIGINS.has(url.origin)) return;
    // Engine caches WASM, bundles, and CTAN packages in its own persistent storage.
    if (isEngineCachedAsset(url)) return;
    if (await cache.match(url.href, { ignoreVary: true })) return;
    const response = await fetch(url.href);
    if (response && response.ok) {
      await cache.put(url.href, response);
    }
  } catch {
    // Best-effort runtime warm-up.
  }
}

async function handleShellRequest(request, url) {
  const cache = await caches.open(SHELL_CACHE);
  if (request.mode === 'navigate') {
    const shell = await cache.match('/index.html', { ignoreVary: true });
    if (shell) return shell;
  }

  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    if (request.mode === 'navigate') {
      const shell = await cache.match('/index.html', { ignoreVary: true });
      if (shell) return shell;
    }
    throw error;
  }
}

async function handleRuntimeRequest(request, url) {
  const cache = await caches.open(RUNTIME_CACHE);
  const immutable = url.pathname.includes('/releases/');

  if (immutable) {
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
  }

  try {
    const response = await fetch(request);
    if (response && response.ok) {
      cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch (error) {
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(PRECACHE_URLS);
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const message = event.data;
  if (!message || message.type !== 'CACHE_URLS') return;

  const requested = Array.isArray(message.urls)
    ? message.urls.filter((url) => typeof url === 'string')
    : [];
  const urls =
    message.cacheAllAssets === true ? [...new Set([...ALL_ASSET_URLS, ...requested])] : requested;

  event.waitUntil(
    (async () => {
      const [shellCache, runtimeCache] = await Promise.all([
        caches.open(SHELL_CACHE),
        caches.open(RUNTIME_CACHE),
      ]);
      await Promise.all(
        urls.map(async (rawUrl) => {
          await cacheSameOrigin(shellCache, rawUrl);
          await cacheRuntime(runtimeCache, rawUrl);
        }),
      );
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.headers.has('range')) return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (url.origin === self.location.origin) {
    if (url.pathname === '/sw.js') return;
    event.respondWith(handleShellRequest(request, url));
    return;
  }

  if (RUNTIME_ORIGINS.has(url.origin)) {
    if (isEngineCachedAsset(url)) return;
    event.respondWith(handleRuntimeRequest(request, url));
  }
});
