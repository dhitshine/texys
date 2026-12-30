/* global caches, fetch, self */
const PRECACHE_URLS = __TEXYS_PRECACHE_URLS__;
const ALL_ASSET_URLS = __TEXYS_ALL_ASSET_URLS__;
const RUNTIME_ORIGINS = new Set(__TEXYS_RUNTIME_ORIGINS__);
const TEXAM_BASE_PATH = __TEXYS_TEXAM_BASE_PATH__;
const SW_VERSION = __TEXYS_SW_VERSION__;

const SHELL_CACHE_PREFIX = 'texys-shell-';
const SHELL_CACHE = `${SHELL_CACHE_PREFIX}${SW_VERSION}`;
const RUNTIME_CACHE = 'texys-runtime-v1';
const APP_ASSET_PATHS = new Set(ALL_ASSET_URLS);

function isAppShellPath(url) {
  return (
    url.origin === self.location.origin &&
    (APP_ASSET_PATHS.has(url.pathname) ||
      url.pathname === '/' ||
      url.pathname === '/index.html' ||
      url.pathname === '/editor' ||
      url.pathname === '/sw.js')
  );
}

function isTexamSameOriginPath(url) {
  return (
    Boolean(TEXAM_BASE_PATH) &&
    url.origin === self.location.origin &&
    url.pathname.startsWith(TEXAM_BASE_PATH)
  );
}

function isEngineCachedAsset(url) {
  return (
    url.pathname.endsWith('.data.gz') ||
    url.pathname.endsWith('.raw') ||
    url.pathname.includes('/api/')
  );
}

function isRuntimeAssetUrl(url) {
  if (isTexamSameOriginPath(url)) return true;
  if (!RUNTIME_ORIGINS.has(url.origin)) return false;
  if (url.origin === self.location.origin && isAppShellPath(url)) return false;
  return true;
}

async function cacheSameOrigin(cache, url) {
  try {
    if (url.origin !== self.location.origin || url.pathname === '/sw.js') return;
    if (await cache.match(url.href, { ignoreVary: true })) return;
    const response = await fetch(url.href);
    if (response?.ok) {
      await cache.put(url.href, response);
    }
  } catch {
    // Best-effort warm-up; offline reload remains available for already-cached files.
  }
}

async function cacheRuntime(cache, url) {
  try {
    if (!isRuntimeAssetUrl(url)) return;
    // Engine caches Siglum bundles and CTAN packages in its own persistent storage.
    if (isEngineCachedAsset(url)) return;
    if (await cache.match(url.href, { ignoreVary: true })) return;
    const response = await fetch(url.href);
    if (response?.ok) {
      await cache.put(url.href, response);
    }
  } catch {
    // Best-effort runtime warm-up.
  }
}

async function cacheUrl(shellCache, runtimeCache, rawUrl) {
  try {
    const url = new URL(rawUrl, self.location.origin);
    if (isRuntimeAssetUrl(url)) {
      await cacheRuntime(runtimeCache, url);
    } else if (url.origin === self.location.origin) {
      await cacheSameOrigin(shellCache, url);
    }
  } catch {
    // Ignore malformed or unsupported resource URLs.
  }
}

async function handleShellRequest(request) {
  const cache = await caches.open(SHELL_CACHE);
  if (request.mode === 'navigate') {
    const shell = await cache.match('/index.html', { ignoreVary: true });
    if (shell) return shell;
  }

  const cached = await cache.match(request, { ignoreVary: true });
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response?.ok && response.type === 'basic') {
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
  const immutable = url.pathname.includes('/releases/') || isTexamSameOriginPath(url);

  if (immutable) {
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
  }

  try {
    const response = await fetch(request);
    if (response?.ok) {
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
      const staleShellKeys = keys.filter(
        (key) => key.startsWith(SHELL_CACHE_PREFIX) && key !== SHELL_CACHE,
      );
      await Promise.all(staleShellKeys.map((key) => caches.delete(key)));
      // Evict previous same-origin TeXam binaries when SW_VERSION rotates.
      if (staleShellKeys.length > 0 && TEXAM_BASE_PATH) {
        const runtimeCache = await caches.open(RUNTIME_CACHE);
        const prefix = `${self.location.origin}${TEXAM_BASE_PATH}`;
        const cachedRequests = await runtimeCache.keys();
        await Promise.all(
          cachedRequests
            .filter((req) => req.url.startsWith(prefix))
            .map((req) => runtimeCache.delete(req)),
        );
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  const message = event.data;
  if (message?.type !== 'CACHE_URLS') return;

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
      await Promise.all(urls.map((rawUrl) => cacheUrl(shellCache, runtimeCache, rawUrl)));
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

  const sameOrigin = url.origin === self.location.origin;
  if (sameOrigin && url.pathname === '/sw.js') return;

  if (isTexamSameOriginPath(url)) {
    event.respondWith(handleRuntimeRequest(request, url));
    return;
  }

  if (
    sameOrigin &&
    (request.mode === 'navigate' || isAppShellPath(url) || !RUNTIME_ORIGINS.has(url.origin))
  ) {
    event.respondWith(handleShellRequest(request));
    return;
  }

  if (isRuntimeAssetUrl(url)) {
    if (isEngineCachedAsset(url)) return;
    event.respondWith(handleRuntimeRequest(request, url));
    return;
  }

  if (sameOrigin) {
    event.respondWith(handleShellRequest(request));
  }
});
