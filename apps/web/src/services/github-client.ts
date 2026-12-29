import { normalizeBasePath } from './github-config.js';
import {
  GitHubApiError,
  type GitHubApiErrorCode,
  type GitHubBranchSummary,
  type GitHubRepoSummary,
  type GitHubTreeEntry,
} from './github-types.js';

const GITHUB_API_BASE_URL = 'https://api.github.com';
const GITHUB_RAW_BASE_URL = 'https://raw.githubusercontent.com';
const GITHUB_API_VERSION = '2022-11-28';
const BASE64_CHUNK_SIZE = 0x8000;

export interface GitHubClientOptions {
  token?: string | null;
  fetchImpl?: typeof fetch;
}

export interface GitHubRefResponse {
  sha: string;
  etag?: string;
  notModified?: boolean;
}

export interface GitHubScopedTreeResult {
  entries: GitHubTreeEntry[];
  basePathExists: boolean;
  truncated: boolean;
}

export interface GitHubClient {
  hasToken(): boolean;
  validateToken(): Promise<{ username: string; avatarUrl?: string }>;
  listUserRepos(): Promise<GitHubRepoSummary[]>;
  getRepo(owner: string, repo: string): Promise<GitHubRepoSummary>;
  listBranches(owner: string, repo: string): Promise<GitHubBranchSummary[]>;
  getBranchRef(
    owner: string,
    repo: string,
    branch: string,
    etag?: string,
  ): Promise<GitHubRefResponse>;
  createBranchRef(owner: string, repo: string, newBranch: string, fromSha: string): Promise<void>;
  updateBranchRef(owner: string, repo: string, branch: string, commitSha: string): Promise<void>;
  resolveScopedTree(
    owner: string,
    repo: string,
    commitSha: string,
    basePath: string,
  ): Promise<GitHubScopedTreeResult>;
  getFileBytes(input: {
    owner: string;
    repo: string;
    commitSha: string;
    repoPath: string;
    blobSha: string;
  }): Promise<Uint8Array>;
  createBlob(owner: string, repo: string, content: string | Uint8Array): Promise<string>;
  createTree(
    owner: string,
    repo: string,
    baseTreeSha: string,
    entries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }>,
  ): Promise<string>;
  createCommit(
    owner: string,
    repo: string,
    message: string,
    treeSha: string,
    parentSha: string,
  ): Promise<string>;
  putContentsFile(
    owner: string,
    repo: string,
    branch: string,
    repoPath: string,
    content: string | Uint8Array,
    message: string,
  ): Promise<{ commitSha: string }>;
}

interface RawGitHubRepo {
  owner: { login: string };
  name: string;
  full_name: string;
  default_branch: string;
  private: boolean;
  html_url: string;
  description?: string | null;
  updated_at?: string;
  permissions?: { push?: boolean };
}

interface RawGitHubBranch {
  name: string;
  commit: { sha: string };
  protected: boolean;
}

interface RawGitHubTreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

interface RawGitHubTreeResponse {
  sha: string;
  truncated?: boolean;
  tree: RawGitHubTreeEntry[];
}

interface RawGitHubErrorPayload {
  message?: unknown;
  errors?: unknown;
}

const PROTECTED_BRANCH_PATTERN =
  /protected branch|branch protection|required status check|changes must be made through a pull request|repository rule violation/i;
const NON_FAST_FORWARD_PATTERN = /not a fast forward|non-fast-forward/i;

function encodeRepoPath(repoPath: string): string {
  const normalized = repoPath.replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    throw new GitHubApiError('Invalid GitHub repository path.', {
      status: 400,
      code: 'validation_failed',
    });
  }
  const segments = normalized.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new GitHubApiError('Invalid GitHub repository path.', {
        status: 400,
        code: 'validation_failed',
      });
    }
  }
  return segments.map(encodeURIComponent).join('/');
}

function encodeRefPath(branch: string): string {
  if (!branch || branch.includes('\0') || branch.startsWith('/') || branch.endsWith('/')) {
    throw new GitHubApiError('Invalid GitHub branch name.', {
      status: 400,
      code: 'validation_failed',
    });
  }
  const segments = branch.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') {
      throw new GitHubApiError('Invalid GitHub branch name.', {
        status: 400,
        code: 'validation_failed',
      });
    }
  }
  return segments.map(encodeURIComponent).join('/');
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    let binary = '';
    for (let i = 0; i < slice.length; i += 1) {
      binary += String.fromCharCode(slice[i]);
    }
    chunks.push(binary);
  }
  return btoa(chunks.join(''));
}

function base64ToBytes(base64: string): Uint8Array {
  const stripped = base64.replace(/\s+/g, '');
  const binary = atob(stripped);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function extractErrorMessage(rawText: string, fallback: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = JSON.parse(trimmed) as RawGitHubErrorPayload;
    const parts: string[] = [];
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      parts.push(parsed.message.trim());
    }
    if (Array.isArray(parsed.errors)) {
      for (const item of parsed.errors) {
        if (
          item &&
          typeof item === 'object' &&
          typeof (item as { message?: unknown }).message === 'string'
        ) {
          const detail = (item as { message: string }).message.trim();
          if (detail && !parts.includes(detail)) {
            parts.push(detail);
          }
        }
      }
    }
    return parts.length > 0 ? parts.join(' — ') : fallback;
  } catch {
    return trimmed;
  }
}

function parseRateLimitResetAt(response: Response): number | undefined {
  const raw = response.headers?.get('x-ratelimit-reset');
  if (!raw) return undefined;
  const seconds = Number.parseInt(raw, 10);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return seconds * 1000;
}

async function classifyResponseError(
  response: Response,
  fallbackMessage: string,
): Promise<GitHubApiError> {
  let rawText = '';
  try {
    rawText = await response.text();
  } catch {
    // ignore body read failures
  }
  const message = extractErrorMessage(rawText, fallbackMessage);
  const remaining = response.headers?.get('x-ratelimit-remaining');
  const status = response.status;

  let code: GitHubApiErrorCode = 'unknown';
  let rateLimitResetAt: number | undefined;

  if (status === 401) {
    code = 'unauthorized';
  } else if (
    status === 429 ||
    (status === 403 && (remaining === '0' || /rate limit/i.test(message)))
  ) {
    code = 'rate_limited';
    rateLimitResetAt = parseRateLimitResetAt(response);
  } else if (status === 409) {
    code = /empty/i.test(message) ? 'empty_repo' : 'conflict';
  } else if (status === 422) {
    if (NON_FAST_FORWARD_PATTERN.test(message)) {
      code = 'non_fast_forward';
    } else if (PROTECTED_BRANCH_PATTERN.test(message)) {
      code = 'protected_branch';
    } else {
      code = 'validation_failed';
    }
  } else if (status === 403) {
    code = PROTECTED_BRANCH_PATTERN.test(message) ? 'protected_branch' : 'forbidden';
  } else if (status === 404) {
    code = 'not_found';
  }

  return new GitHubApiError(message, {
    status,
    code,
    ...(rateLimitResetAt !== undefined ? { rateLimitResetAt } : {}),
  });
}

function mapRepoSummary(item: RawGitHubRepo): GitHubRepoSummary {
  return {
    owner: item.owner.login,
    name: item.name,
    fullName: item.full_name,
    defaultBranch: item.default_branch,
    private: Boolean(item.private),
    htmlUrl: item.html_url,
    ...(item.description !== undefined ? { description: item.description } : {}),
    ...(item.updated_at !== undefined ? { updatedAt: item.updated_at } : {}),
    ...(item.permissions?.push !== undefined ? { canPush: Boolean(item.permissions.push) } : {}),
  };
}

function mapTreeEntry(entry: RawGitHubTreeEntry): GitHubTreeEntry {
  return {
    path: entry.path,
    mode: entry.mode,
    type: entry.type,
    sha: entry.sha,
    ...(typeof entry.size === 'number' ? { size: entry.size } : {}),
  };
}

function repoPathPrefix(owner: string, repo: string): string {
  return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
}

/**
 * Creates a GitHub REST, Git Data API, and public `raw.githubusercontent.com` client.
 */
export function createGitHubClient(options: GitHubClientOptions = {}): GitHubClient {
  const token = options.token?.trim() || null;
  const doFetch: typeof fetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));

  function buildApiHeaders(options?: {
    hasJsonBody?: boolean;
    etag?: string;
  }): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': GITHUB_API_VERSION,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    if (options?.hasJsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    if (options?.etag) {
      headers['If-None-Match'] = options.etag;
    }
    return headers;
  }

  async function safeFetch(url: string, init: RequestInit): Promise<Response> {
    try {
      return await doFetch(url, init);
    } catch (cause) {
      throw new GitHubApiError('Network request to GitHub failed.', {
        status: 0,
        code: 'network_error',
        cause,
      });
    }
  }

  function requestApi(
    path: string,
    init: { method: string; body?: unknown; etag?: string } = { method: 'GET' },
  ): Promise<Response> {
    const hasJsonBody = init.body !== undefined;
    return safeFetch(`${GITHUB_API_BASE_URL}${path}`, {
      method: init.method,
      headers: buildApiHeaders({ hasJsonBody, etag: init.etag }),
      ...(hasJsonBody ? { body: JSON.stringify(init.body) } : {}),
    });
  }

  async function requestJson<T>(
    path: string,
    init: { method: string; body?: unknown } = { method: 'GET' },
  ): Promise<T> {
    const response = await requestApi(path, init);
    if (!response.ok) {
      throw await classifyResponseError(
        response,
        `GitHub API request failed (${response.status}).`,
      );
    }
    return (await response.json()) as T;
  }

  return {
    hasToken: () => token !== null,

    async validateToken(): Promise<{ username: string; avatarUrl?: string }> {
      if (!token) {
        throw new GitHubApiError('GitHub Personal Access Token is required.', {
          status: 401,
          code: 'unauthorized',
        });
      }
      const data = await requestJson<{ login: string; avatar_url?: string }>('/user');
      return {
        username: data.login,
        ...(data.avatar_url ? { avatarUrl: data.avatar_url } : {}),
      };
    },

    async listUserRepos(): Promise<GitHubRepoSummary[]> {
      const data = await requestJson<RawGitHubRepo[]>('/user/repos?sort=updated&per_page=100');
      return data.map(mapRepoSummary);
    },

    async getRepo(owner: string, repo: string): Promise<GitHubRepoSummary> {
      const data = await requestJson<RawGitHubRepo>(repoPathPrefix(owner, repo));
      return mapRepoSummary(data);
    },

    async listBranches(owner: string, repo: string): Promise<GitHubBranchSummary[]> {
      const data = await requestJson<RawGitHubBranch[]>(
        `${repoPathPrefix(owner, repo)}/branches?per_page=100`,
      );
      return data.map((branch) => ({
        name: branch.name,
        sha: branch.commit.sha,
        protected: Boolean(branch.protected),
      }));
    },

    async getBranchRef(
      owner: string,
      repo: string,
      branch: string,
      etag?: string,
    ): Promise<GitHubRefResponse> {
      const encodedBranch = encodeRefPath(branch);
      const response = await requestApi(
        `${repoPathPrefix(owner, repo)}/git/ref/heads/${encodedBranch}`,
        { method: 'GET', etag },
      );
      const headerEtag = response.headers?.get('etag') ?? undefined;
      if (response.status === 304) {
        const resolvedEtag = headerEtag ?? etag;
        return {
          sha: '',
          notModified: true,
          ...(resolvedEtag ? { etag: resolvedEtag } : {}),
        };
      }
      if (!response.ok) {
        throw await classifyResponseError(
          response,
          `GitHub ref request failed (${response.status}).`,
        );
      }
      const data = (await response.json()) as { object: { sha: string } };
      return {
        sha: data.object.sha,
        ...(headerEtag ? { etag: headerEtag } : {}),
      };
    },

    async createBranchRef(
      owner: string,
      repo: string,
      newBranch: string,
      fromSha: string,
    ): Promise<void> {
      encodeRefPath(newBranch);
      await requestJson(`${repoPathPrefix(owner, repo)}/git/refs`, {
        method: 'POST',
        body: {
          ref: `refs/heads/${newBranch}`,
          sha: fromSha,
        },
      });
    },

    async updateBranchRef(
      owner: string,
      repo: string,
      branch: string,
      commitSha: string,
    ): Promise<void> {
      const encodedBranch = encodeRefPath(branch);
      await requestJson(`${repoPathPrefix(owner, repo)}/git/refs/heads/${encodedBranch}`, {
        method: 'PATCH',
        body: {
          sha: commitSha,
          force: false,
        },
      });
    },

    async resolveScopedTree(
      owner: string,
      repo: string,
      commitSha: string,
      basePath: string,
    ): Promise<GitHubScopedTreeResult> {
      const normalized = normalizeBasePath(basePath);
      if (normalized.basePath === null) {
        throw new GitHubApiError(normalized.error ?? 'Invalid Base Path.', {
          status: 400,
          code: 'validation_failed',
        });
      }
      const prefix = repoPathPrefix(owner, repo);
      const commit = await requestJson<{ tree: { sha: string } }>(
        `${prefix}/git/commits/${encodeURIComponent(commitSha)}`,
      );
      let currentTreeSha = commit.tree.sha;

      if (normalized.basePath) {
        for (const segment of normalized.basePath.split('/')) {
          const level = await requestJson<RawGitHubTreeResponse>(
            `${prefix}/git/trees/${encodeURIComponent(currentTreeSha)}`,
          );
          if (level.truncated) {
            throw new GitHubApiError(
              'Repository tree is too large and was truncated by GitHub. Narrow your Base Path and try again.',
              { status: 200, code: 'truncated_tree' },
            );
          }
          const match = level.tree.find((entry) => entry.type === 'tree' && entry.path === segment);
          if (!match) {
            return { entries: [], basePathExists: false, truncated: false };
          }
          currentTreeSha = match.sha;
        }
      }

      const subtree = await requestJson<RawGitHubTreeResponse>(
        `${prefix}/git/trees/${encodeURIComponent(currentTreeSha)}?recursive=1`,
      );
      if (subtree.truncated) {
        throw new GitHubApiError(
          'Repository tree is too large and was truncated by GitHub. Narrow your Base Path and try again.',
          { status: 200, code: 'truncated_tree' },
        );
      }
      return {
        entries: subtree.tree.map(mapTreeEntry),
        basePathExists: true,
        truncated: false,
      };
    },

    async getFileBytes(input: {
      owner: string;
      repo: string;
      commitSha: string;
      repoPath: string;
      blobSha: string;
    }): Promise<Uint8Array> {
      if (!token) {
        const rawUrl = `${GITHUB_RAW_BASE_URL}/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/${encodeURIComponent(input.commitSha)}/${encodeRepoPath(input.repoPath)}`;
        const response = await safeFetch(rawUrl, { method: 'GET' });
        if (!response.ok) {
          throw await classifyResponseError(
            response,
            `Failed to download file from GitHub (${response.status}).`,
          );
        }
        return new Uint8Array(await response.arrayBuffer());
      }

      const blob = await requestJson<{ encoding: string; content: string }>(
        `${repoPathPrefix(input.owner, input.repo)}/git/blobs/${encodeURIComponent(input.blobSha)}`,
      );
      if (blob.encoding !== 'base64') {
        throw new GitHubApiError(`Unsupported GitHub blob encoding: ${blob.encoding}.`, {
          status: 500,
          code: 'unknown',
        });
      }
      return base64ToBytes(blob.content);
    },

    async createBlob(owner: string, repo: string, content: string | Uint8Array): Promise<string> {
      const body =
        typeof content === 'string'
          ? { content, encoding: 'utf-8' }
          : { content: bytesToBase64(content), encoding: 'base64' };
      const data = await requestJson<{ sha: string }>(`${repoPathPrefix(owner, repo)}/git/blobs`, {
        method: 'POST',
        body,
      });
      return data.sha;
    },

    async createTree(
      owner: string,
      repo: string,
      baseTreeSha: string,
      entries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }>,
    ): Promise<string> {
      const data = await requestJson<{ sha: string }>(`${repoPathPrefix(owner, repo)}/git/trees`, {
        method: 'POST',
        body: {
          base_tree: baseTreeSha,
          tree: entries,
        },
      });
      return data.sha;
    },

    async createCommit(
      owner: string,
      repo: string,
      message: string,
      treeSha: string,
      parentSha: string,
    ): Promise<string> {
      const data = await requestJson<{ sha: string }>(
        `${repoPathPrefix(owner, repo)}/git/commits`,
        {
          method: 'POST',
          body: {
            message,
            tree: treeSha,
            parents: [parentSha],
          },
        },
      );
      return data.sha;
    },

    async putContentsFile(
      owner: string,
      repo: string,
      branch: string,
      repoPath: string,
      content: string | Uint8Array,
      message: string,
    ): Promise<{ commitSha: string }> {
      const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
      const data = await requestJson<{ commit: { sha: string } }>(
        `${repoPathPrefix(owner, repo)}/contents/${encodeRepoPath(repoPath)}`,
        {
          method: 'PUT',
          body: {
            message,
            content: bytesToBase64(bytes),
            branch,
          },
        },
      );
      return { commitSha: data.commit.sha };
    },
  };
}
