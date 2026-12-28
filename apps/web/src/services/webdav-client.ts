export class WebDavHttpError extends Error {
  readonly status: number;
  readonly path: string;

  constructor(status: number, path: string) {
    super(`WebDAV request failed (${status}): ${path}`);
    this.name = 'WebDavHttpError';
    this.status = status;
    this.path = path;
  }
}

export interface WebDavClient {
  testConnection(): Promise<void>;
  ensureDirectory(path: string): Promise<void>;
  getText(path: string): Promise<string | null>;
  getBytes(path: string): Promise<Uint8Array | null>;
  putFile(path: string, body: string | Uint8Array, contentType?: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
}

function encodeSegments(path: string): string {
  const normalized = path.replace(/^\/+/, '');
  const segments = normalized.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..' || segment.includes('\0')) {
      throw new Error('Invalid WebDAV path');
    }
  }
  return segments.map(encodeURIComponent).join('/');
}

function resolveWebDavUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/${encodeSegments(path)}`;
}

async function basicAuthHeader(username: string, password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

export function createWebDavClient(options: {
  url: string;
  username: string;
  password: string;
  fetchImpl?: typeof fetch;
}): WebDavClient {
  const doFetch: typeof fetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const baseUrl = options.url.replace(/\/+$/, '');
  let authHeader: Promise<string> | null = null;
  const authorization = () => {
    authHeader ??= basicAuthHeader(options.username, options.password);
    return authHeader;
  };

  async function ensureDirectory(path: string): Promise<void> {
    const encoded = encodeSegments(path);
    const segments = encoded.split('/');
    let prefix = '';
    for (const segment of segments) {
      prefix = prefix ? `${prefix}/${segment}` : segment;
      const response = await doFetch(`${baseUrl}/${prefix}`, {
        method: 'MKCOL',
        headers: { Authorization: await authorization() },
      });
      if (![200, 201, 204, 405].includes(response.status)) {
        throw new WebDavHttpError(response.status, decodeURIComponent(prefix));
      }
    }
  }

  return {
    testConnection: () => ensureDirectory('texys-sync'),

    ensureDirectory,

    async getText(path: string): Promise<string | null> {
      const response = await doFetch(resolveWebDavUrl(baseUrl, path), {
        method: 'GET',
        headers: { Authorization: await authorization() },
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new WebDavHttpError(response.status, path);
      return response.text();
    },

    async getBytes(path: string): Promise<Uint8Array | null> {
      const response = await doFetch(resolveWebDavUrl(baseUrl, path), {
        method: 'GET',
        headers: { Authorization: await authorization() },
      });
      if (response.status === 404) return null;
      if (!response.ok) throw new WebDavHttpError(response.status, path);
      return new Uint8Array(await response.arrayBuffer());
    },

    async putFile(
      path: string,
      body: string | Uint8Array,
      contentType = 'application/octet-stream',
    ): Promise<void> {
      const response = await doFetch(resolveWebDavUrl(baseUrl, path), {
        method: 'PUT',
        headers: {
          Authorization: await authorization(),
          'Content-Type': contentType,
        },
        body: body as BodyInit,
      });
      if (![200, 201, 204].includes(response.status)) {
        throw new WebDavHttpError(response.status, path);
      }
    },

    async deleteFile(path: string): Promise<void> {
      const response = await doFetch(resolveWebDavUrl(baseUrl, path), {
        method: 'DELETE',
        headers: { Authorization: await authorization() },
      });
      if (response.status === 404) return;
      if (response.status < 200 || response.status >= 300) {
        throw new WebDavHttpError(response.status, path);
      }
    },
  };
}
