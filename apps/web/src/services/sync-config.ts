import type { WebDavConfig } from './sync-types.js';

export const SYNC_CONFIG_STORAGE_KEY = 'texys-webdav-config-v1';

// ponytail: app password stored in localStorage; use OS credential vault if shared-device threat matters
export function normalizeWebDavUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.search || parsed.hash) return null;
  const path = parsed.pathname.replace(/\/+$/, '');
  return parsed.origin + path;
}

export function validateSyncConfig(input: {
  url: string;
  username: string;
  password: string;
  autoSync?: boolean;
}): { config: WebDavConfig | null; error: string | null } {
  const url = normalizeWebDavUrl(input.url);
  if (!url) return { config: null, error: 'Enter a WebDAV URL starting with http:// or https://.' };
  const username = input.username.trim();
  if (!username) return { config: null, error: 'Username is required.' };
  if (input.password.trim().length === 0) {
    return { config: null, error: 'App password is required.' };
  }
  return {
    config: {
      url,
      username,
      password: input.password,
      autoSync: input.autoSync ?? false,
    },
    error: null,
  };
}

function defaultStorage<T>(pick: (storage: Storage) => T): T | null {
  try {
    return typeof window !== 'undefined' ? pick(window.localStorage) : null;
  } catch {
    return null;
  }
}

export function loadSyncConfig(storage?: Pick<Storage, 'getItem'> | null): WebDavConfig | null {
  const store = storage === undefined ? defaultStorage((s) => s) : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(SYNC_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const record = data as Record<string, unknown>;
    if (
      typeof record.url !== 'string' ||
      typeof record.username !== 'string' ||
      typeof record.password !== 'string'
    ) {
      return null;
    }
    const { config, error } = validateSyncConfig({
      url: record.url,
      username: record.username,
      password: record.password,
      autoSync: record.autoSync === true,
    });
    return error ? null : config;
  } catch {
    return null;
  }
}

export function saveSyncConfig(
  config: WebDavConfig,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const store = storage === undefined ? defaultStorage((s) => s) : storage;
  if (!store) return;
  try {
    store.setItem(SYNC_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore quota/security errors
  }
}

export function clearSyncConfig(storage?: Pick<Storage, 'removeItem'> | null): void {
  const store = storage === undefined ? defaultStorage((s) => s) : storage;
  if (!store) return;
  try {
    store.removeItem(SYNC_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}
