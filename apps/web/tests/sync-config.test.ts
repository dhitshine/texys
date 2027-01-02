import { describe, expect, it } from 'vitest';
import {
  clearSyncConfig,
  loadSyncConfig,
  normalizeWebDavUrl,
  saveSyncConfig,
  validateSyncConfig,
} from '../src/services/sync-config';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

describe('sync-config', () => {
  it('normalizes valid WebDAV URLs and rejects unsafe ones', () => {
    expect(normalizeWebDavUrl('  https://cloud.example/remote.php/dav/files/alice///  ')).toBe(
      'https://cloud.example/remote.php/dav/files/alice',
    );
    expect(normalizeWebDavUrl('http://localhost:8080')).toBe('http://localhost:8080');
    expect(normalizeWebDavUrl('ftp://cloud.example/x')).toBeNull();
    expect(normalizeWebDavUrl('https://user:pass@cloud.example/x')).toBeNull();
    expect(normalizeWebDavUrl('https://cloud.example/x?y=1')).toBeNull();
    expect(normalizeWebDavUrl('')).toBeNull();
  });

  it('validates required fields with exact messages', () => {
    expect(validateSyncConfig({ url: 'ftp://x', username: 'u', password: 'p' })).toEqual({
      config: null,
      error: 'Enter a WebDAV URL starting with http:// or https://.',
    });
    expect(
      validateSyncConfig({ url: 'https://cloud.example/x', username: ' ', password: 'p' }),
    ).toEqual({ config: null, error: 'Username is required.' });
    expect(
      validateSyncConfig({ url: 'https://cloud.example/x', username: 'u', password: '' }),
    ).toEqual({ config: null, error: 'App password is required.' });
    expect(
      validateSyncConfig({ url: 'https://cloud.example/x', username: 'u', password: 'p' }),
    ).toEqual({
      config: {
        url: 'https://cloud.example/x',
        username: 'u',
        password: 'p',
        autoSync: false,
      },
      error: null,
    });
  });

  it('saves, loads, and clears config; ignores corrupt stored data', () => {
    const storage = memoryStorage();
    saveSyncConfig(
      { url: 'https://cloud.example/x', username: 'alice', password: 'app-pass', autoSync: true },
      storage,
    );
    expect(loadSyncConfig(storage)).toEqual({
      url: 'https://cloud.example/x',
      username: 'alice',
      password: 'app-pass',
      autoSync: true,
    });

    storage.setItem('texys-webdav-config-v1', '{bad json');
    expect(loadSyncConfig(storage)).toBeNull();
    clearSyncConfig(storage);
    expect(loadSyncConfig(storage)).toBeNull();
  });
});
