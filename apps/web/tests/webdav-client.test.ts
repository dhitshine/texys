import { describe, expect, it, vi } from 'vitest';
import { createWebDavClient, WebDavHttpError } from '../src/services/webdav-client';

function response(
  status: number,
  body: string | ArrayBuffer = '',
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : ''),
    arrayBuffer: async () =>
      typeof body === 'string' ? new TextEncoder().encode(body).buffer : body,
  } as unknown as Response;
}

describe('webdav-client', () => {
  it('sends Basic Auth and encodes path segments', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(201));
    const client = createWebDavClient({
      url: 'https://cloud.example/remote.php/dav/files/alice',
      username: 'alice',
      password: 'app-pass',
      fetchImpl,
    });

    await client.putFile(
      'texys-sync/p1/files/chapters/my file.tex',
      'hello',
      'text/plain; charset=utf-8',
    );

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://cloud.example/remote.php/dav/files/alice/texys-sync/p1/files/chapters/my%20file.tex',
      expect.objectContaining({
        method: 'PUT',
        headers: expect.objectContaining({
          Authorization: 'Basic YWxpY2U6YXBwLXBhc3M=',
          'Content-Type': 'text/plain; charset=utf-8',
        }),
        body: 'hello',
      }),
    );
  });

  it('uses UTF-8 base64 for Basic Auth and default PUT content type', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(200));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'üser',
      password: 'päss',
      fetchImpl,
    });

    await client.putFile('a.txt', new Uint8Array([1, 2, 3]));

    const init = fetchImpl.mock.calls[0]![1] as RequestInit;
    expect(init.headers).toEqual({
      Authorization: `Basic ${Buffer.from('üser:päss', 'utf8').toString('base64')}`,
      'Content-Type': 'application/octet-stream',
    });
    expect(init.body).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('creates nested directories recursively and treats 405 as existing', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(201))
      .mockResolvedValueOnce(response(405))
      .mockResolvedValueOnce(response(201));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav/',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    await client.ensureDirectory('texys-sync/p1/files');

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      'https://cloud.example/dav/texys-sync',
      'https://cloud.example/dav/texys-sync/p1',
      'https://cloud.example/dav/texys-sync/p1/files',
    ]);
    for (const [, init] of fetchImpl.mock.calls) {
      expect(init).toMatchObject({ method: 'MKCOL' });
    }
  });

  it('rejects unexpected MKCOL status with WebDavHttpError', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(403));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    await expect(client.ensureDirectory('texys-sync/p1')).rejects.toMatchObject({
      status: 403,
      path: 'texys-sync',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('testConnection ensures the texys-sync directory', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(201));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    await client.testConnection();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]).toEqual([
      'https://cloud.example/dav/texys-sync',
      expect.objectContaining({ method: 'MKCOL' }),
    ]);
  });

  it('handles 404 as null for getText/getBytes and ignores 404 on delete', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(404))
      .mockResolvedValueOnce(response(404))
      .mockResolvedValueOnce(response(404));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    expect(await client.getText('missing.txt')).toBeNull();
    expect(await client.getBytes('missing.bin')).toBeNull();
    await expect(client.deleteFile('missing.txt')).resolves.toBeUndefined();
    expect(fetchImpl.mock.calls.map(([, init]) => init?.method)).toEqual([
      'GET',
      'GET',
      'DELETE',
    ]);
  });

  it('reads text and bytes from successful GET responses', async () => {
    const bytes = new Uint8Array([9, 8, 7]);
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response(200, 'content'))
      .mockResolvedValueOnce(response(200, bytes.buffer));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    expect(await client.getText('a.txt')).toBe('content');
    expect(await client.getBytes('a.bin')).toEqual(bytes);
  });

  it('throws WebDavHttpError on 401 and non-2xx writes; rejects traversal paths before fetch', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(401));
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    await expect(client.getText('a.txt')).rejects.toBeInstanceOf(WebDavHttpError);
    await expect(client.putFile('a.txt', 'x')).rejects.toMatchObject({
      status: 401,
      path: 'a.txt',
    });
    await expect(client.deleteFile('a.txt')).rejects.toMatchObject({ status: 401 });

    fetchImpl.mockClear();
    fetchImpl.mockResolvedValue(response(201));
    await expect(client.getText('../../etc')).rejects.toThrow('Invalid WebDAV path');
    await expect(client.putFile('/abs', 'x')).resolves.toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledWith(
      'https://cloud.example/dav/abs',
      expect.objectContaining({ method: 'PUT' }),
    );
  });

  it.each([
    '',
    '/',
    'a//b',
    'a/./b',
    'a/../b',
    'a/..',
    'a\0b',
    'a/b/',
  ])('rejects invalid path %j', async (path) => {
    const fetchImpl = vi.fn();
    const client = createWebDavClient({
      url: 'https://cloud.example/dav',
      username: 'alice',
      password: 'pw',
      fetchImpl,
    });

    await expect(client.getText(path)).rejects.toThrow('Invalid WebDAV path');
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
