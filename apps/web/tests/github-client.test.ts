import { describe, expect, it, vi } from 'vitest';
import { createGitHubClient } from '../src/services/github-client';
import { GitHubApiError } from '../src/services/github-types';

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  const headerMap = new Headers(headers);
  if (!headerMap.has('content-type')) {
    headerMap.set('content-type', 'application/json');
  }
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `HTTP ${status}`,
    headers: headerMap,
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
    text: async () => textBody,
    arrayBuffer: async () => new TextEncoder().encode(textBody).buffer,
  } as unknown as Response;
}

function bytesResponse(
  status: number,
  bytes: Uint8Array,
  headers: Record<string, string> = {},
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: `HTTP ${status}`,
    headers: new Headers(headers),
    json: async () => {
      throw new Error('not json');
    },
    text: async () => new TextDecoder().decode(bytes),
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as Response;
}

function wrapBase64(b64: string, width = 60): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += width) {
    lines.push(b64.slice(i, i + width));
  }
  return `${lines.join('\n')}\n`;
}

describe('github-client', () => {
  describe('headers and auth mode', () => {
    it('sends bearer auth and GitHub API headers when token is configured', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          login: 'octocat',
          avatar_url: 'https://avatars.githubusercontent.com/u/1',
        }),
      );
      const client = createGitHubClient({ token: '  ghp_secret  ', fetchImpl });

      expect(client.hasToken()).toBe(true);
      const user = await client.validateToken();

      expect(user).toEqual({
        username: 'octocat',
        avatarUrl: 'https://avatars.githubusercontent.com/u/1',
      });
      expect(fetchImpl).toHaveBeenCalledWith('https://api.github.com/user', {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: 'Bearer ghp_secret',
        },
      });
    });

    it('omits Authorization header for unauthenticated API requests', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          owner: { login: 'org' },
          name: 'paper',
          full_name: 'org/paper',
          default_branch: 'main',
          private: false,
          html_url: 'https://github.com/org/paper',
        }),
      );
      const client = createGitHubClient({ fetchImpl });

      expect(client.hasToken()).toBe(false);
      await client.getRepo('org', 'paper');

      expect(fetchImpl).toHaveBeenCalledWith('https://api.github.com/repos/org/paper', {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
      const headers = fetchImpl.mock.calls[0]![1]?.headers as Record<string, string>;
      expect(headers.Authorization).toBeUndefined();
    });

    it('rejects validateToken immediately with unauthorized when token is missing', async () => {
      const fetchImpl = vi.fn();
      const client = createGitHubClient({ token: '   ', fetchImpl });

      expect(client.hasToken()).toBe(false);
      await expect(client.validateToken()).rejects.toMatchObject({
        name: 'GitHubApiError',
        status: 401,
        code: 'unauthorized',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('repos and branches', () => {
    it('lists user repos and maps summary fields', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse(200, [
          {
            owner: { login: 'acme' },
            name: 'thesis',
            full_name: 'acme/thesis',
            default_branch: 'main',
            private: true,
            html_url: 'https://github.com/acme/thesis',
            description: 'PhD thesis',
            updated_at: '2026-12-29T00:00:00Z',
            permissions: { push: true },
          },
        ]),
      );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const repos = await client.listUserRepos();

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/user/repos?sort=updated&per_page=100',
        expect.objectContaining({ method: 'GET' }),
      );
      expect(repos).toEqual([
        {
          owner: 'acme',
          name: 'thesis',
          fullName: 'acme/thesis',
          defaultBranch: 'main',
          private: true,
          htmlUrl: 'https://github.com/acme/thesis',
          description: 'PhD thesis',
          updatedAt: '2026-12-29T00:00:00Z',
          canPush: true,
        },
      ]);
    });

    it('lists repository branches with SHA and protected status', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse(200, [
          { name: 'main', commit: { sha: 'sha-main' }, protected: true },
          { name: 'feat/intro', commit: { sha: 'sha-feat' }, protected: false },
        ]),
      );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const branches = await client.listBranches('org', 'repo');

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/repo/branches?per_page=100',
        expect.objectContaining({ method: 'GET' }),
      );
      expect(branches).toEqual([
        { name: 'main', sha: 'sha-main', protected: true },
        { name: 'feat/intro', sha: 'sha-feat', protected: false },
      ]);
    });
  });

  describe('branch refs and slash encoding', () => {
    it('preserves slashes and encodes each segment in getBranchRef', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(jsonResponse(200, { object: { sha: 'abc123' } }, { etag: '"v1"' }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const ref = await client.getBranchRef('org', 'repo', 'feat/intro #1');

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/repo/git/ref/heads/feat/intro%20%231',
        expect.objectContaining({ method: 'GET' }),
      );
      expect(ref).toEqual({ sha: 'abc123', etag: '"v1"' });
    });

    it('sends If-None-Match and returns notModified on HTTP 304', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(304, '', { etag: '"v2"' }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const ref = await client.getBranchRef('org', 'repo', 'feat/intro', '"v1"');

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/repo/git/ref/heads/feat/intro',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({
            'If-None-Match': '"v1"',
          }),
        }),
      );
      expect(ref).toEqual({ sha: '', notModified: true, etag: '"v2"' });
    });

    it('does not echo stale request etag on HTTP 200 when response omits etag header', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(jsonResponse(200, { object: { sha: 'new-sha' } }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const ref = await client.getBranchRef('org', 'repo', 'main', '"stale-etag"');

      expect(ref).toEqual({ sha: 'new-sha' });
      expect(ref.etag).toBeUndefined();
    });

    it('creates branch ref at refs/heads/<newBranch>', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(201, { ref: 'refs/heads/feat/x' }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      await client.createBranchRef('org', 'repo', 'feat/x', 'base-sha');

      expect(fetchImpl).toHaveBeenCalledWith('https://api.github.com/repos/org/repo/git/refs', {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: 'Bearer ghp_test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ ref: 'refs/heads/feat/x', sha: 'base-sha' }),
      });
    });

    it('updates branch ref with force: false and segment-encoded slash branch', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(jsonResponse(200, { object: { sha: 'new-sha' } }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      await client.updateBranchRef('org', 'repo', 'feat/intro', 'new-sha');

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/repo/git/refs/heads/feat/intro',
        {
          method: 'PATCH',
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            Authorization: 'Bearer ghp_test',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ sha: 'new-sha', force: false }),
        },
      );
    });
  });

  describe('resolveScopedTree', () => {
    it('walks non-recursive trees to basePath and only recurses inside target subtree', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(200, { tree: { sha: 'root-tree-sha' } }))
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'root-tree-sha',
            truncated: false,
            tree: [
              { path: 'other', mode: '040000', type: 'tree', sha: 'other-tree-sha' },
              { path: 'paper', mode: '040000', type: 'tree', sha: 'paper-tree-sha' },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'paper-tree-sha',
            truncated: false,
            tree: [
              { path: '2026', mode: '040000', type: 'tree', sha: 'target-tree-sha' },
              { path: 'notes.tex', mode: '100644', type: 'blob', sha: 'notes-sha', size: 12 },
            ],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'target-tree-sha',
            truncated: false,
            tree: [
              { path: 'main.tex', mode: '100644', type: 'blob', sha: 'main-sha', size: 100 },
              { path: 'figures', mode: '040000', type: 'tree', sha: 'fig-tree-sha' },
              {
                path: 'figures/arch.pdf',
                mode: '100644',
                type: 'blob',
                sha: 'pdf-sha',
                size: 2048,
              },
            ],
          }),
        );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const result = await client.resolveScopedTree('org', 'repo', 'commit-1', 'paper/2026');

      expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
        'https://api.github.com/repos/org/repo/git/commits/commit-1',
        'https://api.github.com/repos/org/repo/git/trees/root-tree-sha',
        'https://api.github.com/repos/org/repo/git/trees/paper-tree-sha',
        'https://api.github.com/repos/org/repo/git/trees/target-tree-sha?recursive=1',
      ]);
      expect(result).toEqual({
        basePathExists: true,
        truncated: false,
        entries: [
          { path: 'main.tex', mode: '100644', type: 'blob', sha: 'main-sha', size: 100 },
          { path: 'figures', mode: '040000', type: 'tree', sha: 'fig-tree-sha' },
          { path: 'figures/arch.pdf', mode: '100644', type: 'blob', sha: 'pdf-sha', size: 2048 },
        ],
      });
    });

    it('returns basePathExists: false when a segment is missing', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(200, { tree: { sha: 'root-tree-sha' } }))
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'root-tree-sha',
            truncated: false,
            tree: [{ path: 'paper', mode: '040000', type: 'tree', sha: 'paper-tree-sha' }],
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'paper-tree-sha',
            truncated: false,
            tree: [{ path: '2026', mode: '100644', type: 'blob', sha: 'not-a-dir' }],
          }),
        );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const result = await client.resolveScopedTree('org', 'repo', 'commit-1', 'paper/2026');

      expect(result).toEqual({ entries: [], basePathExists: false, truncated: false });
      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('queries root tree directly with recursive=1 when basePath is empty', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(200, { tree: { sha: 'root-tree-sha' } }))
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'root-tree-sha',
            truncated: false,
            tree: [{ path: 'main.tex', mode: '100644', type: 'blob', sha: 'main-sha', size: 42 }],
          }),
        );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const result = await client.resolveScopedTree('org', 'repo', 'commit-1', '');

      expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
        'https://api.github.com/repos/org/repo/git/commits/commit-1',
        'https://api.github.com/repos/org/repo/git/trees/root-tree-sha?recursive=1',
      ]);
      expect(result.basePathExists).toBe(true);
      expect(result.entries).toHaveLength(1);
    });

    it('throws GitHubApiError with code truncated_tree when tree response is truncated', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(200, { tree: { sha: 'root-tree-sha' } }))
        .mockResolvedValueOnce(
          jsonResponse(200, {
            sha: 'root-tree-sha',
            truncated: true,
            tree: [],
          }),
        );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      await expect(client.resolveScopedTree('org', 'repo', 'commit-1', '')).rejects.toMatchObject({
        name: 'GitHubApiError',
        code: 'truncated_tree',
      });
    });

    it('rejects traversal basePath before calling fetch', async () => {
      const fetchImpl = vi.fn();
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      await expect(
        client.resolveScopedTree('org', 'repo', 'commit-1', '../secret'),
      ).rejects.toBeInstanceOf(GitHubApiError);
      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('getFileBytes and base64 handling', () => {
    it('decodes newline-wrapped base64 UTF-8 LaTeX blob content into exact bytes when authenticated', async () => {
      const sample = `café — 日本語 ${'\\section{Intro} '.repeat(8)}`;
      const expected = new Uint8Array(new TextEncoder().encode(sample));
      const wrapped = wrapBase64(Buffer.from(expected).toString('base64'));
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          sha: 'blob-1',
          encoding: 'base64',
          content: wrapped,
        }),
      );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const actual = await client.getFileBytes({
        owner: 'org',
        repo: 'repo',
        commitSha: 'commit-1',
        repoPath: 'paper/main.tex',
        blobSha: 'blob-1',
      });

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/repo/git/blobs/blob-1',
        expect.objectContaining({
          method: 'GET',
          headers: expect.objectContaining({ Authorization: 'Bearer ghp_test' }),
        }),
      );
      expect(actual).toEqual(expected);
      expect(new TextDecoder('utf-8', { fatal: true }).decode(actual)).toBe(sample);
    });

    it('decodes binary bytes accurately including NUL and high bytes', async () => {
      const expected = new Uint8Array([0, 255, 137, 80, 78, 71, 13, 10, 26, 10]);
      const fetchImpl = vi.fn().mockResolvedValue(
        jsonResponse(200, {
          sha: 'blob-bin',
          encoding: 'base64',
          content: `${Buffer.from(expected).toString('base64')}\n`,
        }),
      );
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const actual = await client.getFileBytes({
        owner: 'org',
        repo: 'repo',
        commitSha: 'commit-1',
        repoPath: 'figures/logo.png',
        blobSha: 'blob-bin',
      });

      expect(actual).toEqual(expected);
    });

    it('fetches raw.githubusercontent.com with zero custom headers when unauthenticated', async () => {
      const expected = new Uint8Array([0, 255, 137, 80]);
      const fetchImpl = vi.fn().mockResolvedValue(bytesResponse(200, expected));
      const client = createGitHubClient({ fetchImpl });

      const actual = await client.getFileBytes({
        owner: 'org',
        repo: 'repo',
        commitSha: 'commit-1',
        repoPath: 'paper/my figures/diagram #1.pdf',
        blobSha: 'blob-ignored',
      });

      expect(fetchImpl).toHaveBeenCalledWith(
        'https://raw.githubusercontent.com/org/repo/commit-1/paper/my%20figures/diagram%20%231.pdf',
        { method: 'GET' },
      );
      expect(fetchImpl.mock.calls[0]![1]?.headers).toBeUndefined();
      expect(actual).toEqual(expected);
    });

    it('round-trips large binary payload (>128 KB) via chunked base64 in createBlob and getFileBytes', async () => {
      const large = new Uint8Array(150_000);
      for (let i = 0; i < large.length; i += 1) {
        large[i] = i % 256;
      }
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(201, { sha: 'large-sha' }))
        .mockImplementationOnce(async () => {
          const sent = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)) as {
            content: string;
            encoding: string;
          };
          expect(sent.encoding).toBe('base64');
          return jsonResponse(200, {
            sha: 'large-sha',
            encoding: 'base64',
            content: wrapBase64(sent.content),
          });
        });
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const sha = await client.createBlob('org', 'repo', large);
      expect(sha).toBe('large-sha');

      const downloaded = await client.getFileBytes({
        owner: 'org',
        repo: 'repo',
        commitSha: 'commit-1',
        repoPath: 'figures/big.bin',
        blobSha: sha,
      });
      expect(Buffer.from(downloaded).equals(Buffer.from(large))).toBe(true);
    });
  });

  describe('Git Data writes and contents bootstrap', () => {
    it('createBlob uses utf-8 encoding for strings and base64 for Uint8Array', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(201, { sha: 'text-sha' }))
        .mockResolvedValueOnce(jsonResponse(201, { sha: 'bin-sha' }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      expect(await client.createBlob('org', 'repo', 'café')).toBe('text-sha');
      expect(await client.createBlob('org', 'repo', new Uint8Array([0, 255, 137, 80]))).toBe(
        'bin-sha',
      );

      expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))).toEqual({
        content: 'café',
        encoding: 'utf-8',
      });
      expect(JSON.parse(String(fetchImpl.mock.calls[1]![1]?.body))).toEqual({
        content: Buffer.from([0, 255, 137, 80]).toString('base64'),
        encoding: 'base64',
      });
    });

    it('createTree sends base_tree and entries including null-sha deletions', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(201, { sha: 'new-tree' }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const sha = await client.createTree('org', 'repo', 'base-tree', [
        { path: 'main.tex', mode: '100644', type: 'blob', sha: 'blob-1' },
        { path: 'old.tex', mode: '100644', type: 'blob', sha: null },
      ]);

      expect(sha).toBe('new-tree');
      expect(fetchImpl).toHaveBeenCalledWith('https://api.github.com/repos/org/repo/git/trees', {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          Authorization: 'Bearer ghp_test',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          base_tree: 'base-tree',
          tree: [
            { path: 'main.tex', mode: '100644', type: 'blob', sha: 'blob-1' },
            { path: 'old.tex', mode: '100644', type: 'blob', sha: null },
          ],
        }),
      });
    });

    it('createCommit omits author so GitHub attributes to authenticated PAT user', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(201, { sha: 'commit-new' }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const sha = await client.createCommit('org', 'repo', 'Update main.tex', 'tree-1', 'parent-1');

      expect(sha).toBe('commit-new');
      const body = JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body)) as Record<string, unknown>;
      expect(body).toEqual({
        message: 'Update main.tex',
        tree: 'tree-1',
        parents: ['parent-1'],
      });
      expect(body.author).toBeUndefined();
    });

    it('putContentsFile base64-encodes UTF-8 strings and encodes repoPath segments', async () => {
      const fetchImpl = vi
        .fn()
        .mockResolvedValue(jsonResponse(201, { commit: { sha: 'init-commit' } }));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      const result = await client.putContentsFile(
        'org',
        'repo',
        'main',
        'paper/my main.tex',
        'café — 日本語',
        'Initial commit',
      );

      expect(result).toEqual({ commitSha: 'init-commit' });
      expect(fetchImpl).toHaveBeenCalledWith(
        'https://api.github.com/repos/org/repo/contents/paper/my%20main.tex',
        {
          method: 'PUT',
          headers: {
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            Authorization: 'Bearer ghp_test',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: 'Initial commit',
            content: Buffer.from('café — 日本語', 'utf8').toString('base64'),
            branch: 'main',
          }),
        },
      );
    });
  });

  describe('error classification', () => {
    it.each<{
      name: string;
      status: number;
      body: Record<string, unknown>;
      headers: Record<string, string>;
      expectedCode: string;
      expectedResetAt?: number;
    }>([
      {
        name: '401 unauthorized',
        status: 401,
        body: { message: 'Bad credentials' },
        headers: {},
        expectedCode: 'unauthorized',
      },
      {
        name: '409 empty repository',
        status: 409,
        body: { message: 'Git Repository is empty.' },
        headers: {},
        expectedCode: 'empty_repo',
      },
      {
        name: '409 generic conflict',
        status: 409,
        body: { message: 'Reference update failed' },
        headers: {},
        expectedCode: 'conflict',
      },
      {
        name: '403 rate limited via X-RateLimit-Remaining: 0',
        status: 403,
        body: { message: 'API rate limit exceeded' },
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1767000000' },
        expectedCode: 'rate_limited',
        expectedResetAt: 1767000000 * 1000,
      },
      {
        name: '429 rate limited',
        status: 429,
        body: { message: 'Too many requests' },
        headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1767000123' },
        expectedCode: 'rate_limited',
        expectedResetAt: 1767000123 * 1000,
      },
      {
        name: '422 non-fast-forward',
        status: 422,
        body: { message: 'Update is not a fast forward' },
        headers: {},
        expectedCode: 'non_fast_forward',
      },
      {
        name: '422 protected branch',
        status: 422,
        body: { message: 'Repository rule violations found: protected branch hook declined' },
        headers: {},
        expectedCode: 'protected_branch',
      },
      {
        name: '403 protected branch',
        status: 403,
        body: { message: 'Protected branch update failed' },
        headers: {},
        expectedCode: 'protected_branch',
      },
      {
        name: '403 generic forbidden',
        status: 403,
        body: { message: 'Resource not accessible by personal access token' },
        headers: {},
        expectedCode: 'forbidden',
      },
      {
        name: '422 generic validation error',
        status: 422,
        body: { message: 'Reference already exists' },
        headers: {},
        expectedCode: 'validation_failed',
      },
      {
        name: '404 not found',
        status: 404,
        body: { message: 'Not Found' },
        headers: {},
        expectedCode: 'not_found',
      },
    ])('classifies $name', async ({ status, body, headers, expectedCode, expectedResetAt }) => {
      const fetchImpl = vi.fn().mockResolvedValue(jsonResponse(status, body, headers));
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      let caught: unknown;
      try {
        await client.updateBranchRef('org', 'repo', 'main', 'sha-1');
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(GitHubApiError);
      const apiError = caught as GitHubApiError;
      expect(apiError.status).toBe(status);
      expect(apiError.code).toBe(expectedCode);
      if (expectedResetAt !== undefined) {
        expect(apiError.rateLimitResetAt).toBe(expectedResetAt);
      }
    });

    it('wraps fetch rejections as network_error GitHubApiError', async () => {
      const cause = new TypeError('Failed to fetch');
      const fetchImpl = vi.fn().mockRejectedValue(cause);
      const client = createGitHubClient({ token: 'ghp_test', fetchImpl });

      await expect(client.getRepo('org', 'repo')).rejects.toMatchObject({
        name: 'GitHubApiError',
        status: 0,
        code: 'network_error',
        cause,
      });
    });

    it('classifies non-OK raw.githubusercontent.com responses', async () => {
      const fetchImpl = vi.fn().mockResolvedValue(bytesResponse(404, new Uint8Array()));
      const client = createGitHubClient({ fetchImpl });

      await expect(
        client.getFileBytes({
          owner: 'org',
          repo: 'repo',
          commitSha: 'commit-1',
          repoPath: 'missing.tex',
          blobSha: 'blob-1',
        }),
      ).rejects.toMatchObject({
        name: 'GitHubApiError',
        status: 404,
        code: 'not_found',
      });
    });
  });
});
