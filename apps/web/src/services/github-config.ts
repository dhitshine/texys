import {
  GitHubApiError,
  type GitHubConnectionConfig,
  type GitHubRepositoryBinding,
  type ParsedGitHubTarget,
} from './github-types.js';

export const GITHUB_CONFIG_STORAGE_KEY = 'texys-github-config-v1';
export const MAX_GITHUB_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_GITHUB_TOTAL_BYTES = 100 * 1024 * 1024;
export const MAX_GITHUB_FILE_COUNT = 500;

const IGNORED_LATEX_EXTENSIONS = [
  '.aux',
  '.log',
  '.out',
  '.fls',
  '.fdb_latexmk',
  '.synctex.gz',
  '.toc',
  '.nav',
  '.snm',
] as const;

const LFS_POINTER_PREFIX = 'version https://git-lfs.github.com/spec/v1';
const MAX_LFS_POINTER_BYTES = 1024;
const GITHUB_OWNER_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/;
const GITHUB_REPO_PATTERN = /^[a-zA-Z0-9._-]+$/;

function defaultStorage<T>(pick: (storage: Storage) => T): T | null {
  try {
    return typeof window !== 'undefined' ? pick(window.localStorage) : null;
  } catch {
    return null;
  }
}

export function loadGitHubConfig(
  storage?: Pick<Storage, 'getItem'> | null,
): GitHubConnectionConfig | null {
  const store = storage === undefined ? defaultStorage((s) => s) : storage;
  if (!store) return null;
  try {
    const raw = store.getItem(GITHUB_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const record = data as Record<string, unknown>;
    if (
      typeof record.token !== 'string' ||
      typeof record.username !== 'string' ||
      typeof record.validatedAt !== 'number' ||
      !Number.isFinite(record.validatedAt)
    ) {
      return null;
    }
    const token = record.token.trim();
    const username = record.username.trim();
    if (!token || !username) return null;
    if (record.avatarUrl !== undefined && typeof record.avatarUrl !== 'string') {
      return null;
    }
    const avatarUrl =
      typeof record.avatarUrl === 'string' && record.avatarUrl.trim()
        ? record.avatarUrl.trim()
        : undefined;
    return {
      token,
      username,
      ...(avatarUrl !== undefined ? { avatarUrl } : {}),
      validatedAt: record.validatedAt,
    };
  } catch {
    return null;
  }
}

export function saveGitHubConfig(
  config: GitHubConnectionConfig,
  storage?: Pick<Storage, 'setItem'> | null,
): void {
  const store = storage === undefined ? defaultStorage((s) => s) : storage;
  if (!store) return;
  try {
    store.setItem(GITHUB_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore quota/security errors
  }
}

export function clearGitHubConfig(storage?: Pick<Storage, 'removeItem'> | null): void {
  const store = storage === undefined ? defaultStorage((s) => s) : storage;
  if (!store) return;
  try {
    store.removeItem(GITHUB_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

function formatRateLimitResetTime(resetAtMs: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(resetAtMs));
  } catch {
    return new Date(resetAtMs).toISOString();
  }
}

/**
 * Formats GitHub API and sync errors into actionable user-facing messages.
 */
export function formatGitHubErrorMessage(
  error: unknown,
  options?: { action?: 'push' | 'general' },
): string {
  if (!(error instanceof GitHubApiError)) {
    return error instanceof Error ? error.message : String(error);
  }
  switch (error.code) {
    case 'unauthorized':
      return 'GitHub authentication failed (401). Update or reconnect your GitHub PAT in GitHub Connection.';
    case 'rate_limited': {
      if (error.rateLimitResetAt !== undefined && Number.isFinite(error.rateLimitResetAt)) {
        return `GitHub API rate limit exceeded. Try again after ${formatRateLimitResetTime(error.rateLimitResetAt)}.`;
      }
      return 'GitHub API rate limit exceeded. Wait a few minutes and try again.';
    }
    case 'not_found':
      return 'Repository, branch, or Base Path was not found, or is inaccessible with your current PAT.';
    case 'non_fast_forward':
      return 'Remote branch has new commits — Pull first before pushing.';
    case 'protected_branch':
      return 'This branch is protected. Create a new branch to keep your changes and open a Pull Request.';
    case 'forbidden':
      if (options?.action === 'push') {
        return 'Push was rejected by GitHub. Create a new branch or verify your PAT has Contents: Read and write permission.';
      }
      return 'GitHub denied access to this resource. Verify your GitHub PAT permissions or repository access.';
    default:
      return error.message || 'GitHub request failed.';
  }
}

/**
 * Normalizes a repository subfolder Base Path to a clean slash-separated relative path
 * (or `""` for repository root), rejecting traversal, NUL bytes, and drive prefixes.
 */
export function normalizeBasePath(raw: string): { basePath: string | null; error: string | null } {
  if (raw.includes('\0')) {
    return { basePath: null, error: 'Base Path cannot contain NUL characters.' };
  }
  const trimmed = raw.trim();
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    return { basePath: null, error: 'Base Path must be relative, not a UNC path.' };
  }
  const normalized = trimmed.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(normalized)) {
    return { basePath: null, error: 'Base Path must be relative, not a drive path.' };
  }
  const cleanSegments: string[] = [];
  for (const seg of normalized.split('/')) {
    if (!seg) continue;
    if (seg === '.' || seg === '..') {
      return { basePath: null, error: 'Base Path cannot contain "." or ".." segments.' };
    }
    cleanSegments.push(seg);
  }
  return { basePath: cleanSegments.join('/'), error: null };
}

function extractRawUrlSegments(urlString: string): string[] | null {
  const schemeSep = urlString.indexOf('://');
  if (schemeSep === -1) return null;
  const afterScheme = urlString.slice(schemeSep + 3);
  const pathStart = afterScheme.indexOf('/');
  if (pathStart === -1) return [];
  const rawPathWithSuffix = afterScheme.slice(pathStart);
  const rawPath = rawPathWithSuffix.split(/[?#]/, 1)[0];
  const segments: string[] = [];
  for (const rawSeg of rawPath.split('/')) {
    if (!rawSeg) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSeg);
    } catch {
      return null;
    }
    if (decoded === '.' || decoded === '..' || decoded.includes('\0') || decoded.includes('\\')) {
      return null;
    }
    segments.push(decoded);
  }
  return segments;
}

function parseRepoSegments(segments: string[]): {
  target: ParsedGitHubTarget | null;
  error: string | null;
} {
  if (segments.length < 2) {
    return { target: null, error: 'GitHub target must include both owner and repository.' };
  }
  const owner = segments[0];
  const rawRepo = segments[1];
  const repo = rawRepo.endsWith('.git') ? rawRepo.slice(0, -4) : rawRepo;

  if (!GITHUB_OWNER_PATTERN.test(owner)) {
    return { target: null, error: 'Invalid GitHub owner name.' };
  }
  if (!repo || repo === '.' || repo === '..' || !GITHUB_REPO_PATTERN.test(repo)) {
    return { target: null, error: 'Invalid GitHub repository name.' };
  }

  if (segments.length === 2) {
    return { target: { owner, repo }, error: null };
  }

  if (segments[2] === 'tree' && segments.length >= 4) {
    const tailSegments = segments.slice(3);
    const rawTreeTail = tailSegments.join('/');
    const branch = tailSegments[0];
    if (tailSegments.length === 1) {
      return { target: { owner, repo, branch, rawTreeTail }, error: null };
    }
    const normalizedBase = normalizeBasePath(tailSegments.slice(1).join('/'));
    if (normalizedBase.basePath === null) {
      return { target: null, error: normalizedBase.error };
    }
    return {
      target: {
        owner,
        repo,
        branch,
        basePath: normalizedBase.basePath,
        rawTreeTail,
      },
      error: null,
    };
  }

  return {
    target: null,
    error: 'Unsupported GitHub URL path. Use a repository or /tree/<branch> URL.',
  };
}

/**
 * Parses a GitHub repository URL (`https://github.com/owner/repo[/tree/<branch>[/<basePath>]]`)
 * or `owner/repo` shorthand while preserving `rawTreeTail` for slash-containing branch resolution.
 */
export function parseGitHubTargetUrl(raw: string): {
  target: ParsedGitHubTarget | null;
  error: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { target: null, error: 'Enter a GitHub repository URL or owner/repo.' };
  }
  if (trimmed.includes('\0') || trimmed.includes('\\')) {
    return { target: null, error: 'Repository URL contains invalid characters.' };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch || /^(?:www\.)?github\.com\//i.test(trimmed)) {
    const candidateUrl = schemeMatch ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(candidateUrl);
    } catch {
      return { target: null, error: 'Enter a valid GitHub repository URL.' };
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { target: null, error: 'Only HTTP(S) GitHub URLs are supported.' };
    }
    if (parsed.username || parsed.password) {
      return { target: null, error: 'Repository URL cannot include credentials.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'github.com' && host !== 'www.github.com') {
      return { target: null, error: 'Enter a github.com repository URL.' };
    }
    const segments = extractRawUrlSegments(candidateUrl);
    if (!segments) {
      return { target: null, error: 'Repository URL contains invalid path segments.' };
    }
    return parseRepoSegments(segments);
  }

  const shorthand = trimmed.replace(/\/+$/, '');
  const segments = shorthand.split('/');
  if (segments.length !== 2 || segments.some((seg) => !seg || seg === '.' || seg === '..')) {
    return { target: null, error: 'Enter a GitHub URL or owner/repo.' };
  }
  return parseRepoSegments(segments);
}

/**
 * Resolves a raw `/tree/<tail>` path against known repository branch names,
 * picking the longest matching branch prefix so slash-containing branches resolve accurately.
 */
export function resolveTreeTailAgainstBranches(
  rawTreeTail: string,
  branches: readonly string[],
): { branch: string; basePath: string } | null {
  const cleanTail = rawTreeTail.replace(/^\/+|\/+$/g, '');
  if (!cleanTail) return null;

  let best: { branch: string; basePath: string } | null = null;
  for (const branch of branches) {
    if (!branch) continue;
    if (cleanTail === branch) {
      if (!best || branch.length > best.branch.length) {
        best = { branch, basePath: '' };
      }
      continue;
    }
    if (cleanTail.startsWith(`${branch}/`)) {
      const normalized = normalizeBasePath(cleanTail.slice(branch.length + 1));
      if (normalized.basePath !== null && (!best || branch.length > best.branch.length)) {
        best = { branch, basePath: normalized.basePath };
      }
    }
  }
  return best;
}

/**
 * Checks whether two repository bindings target the same `(owner, repo, branch)` with
 * identical (`'exact'`) or parent/child overlapping (`'overlap'`) Base Paths.
 */
export function bindingsOverlap(
  a: Pick<GitHubRepositoryBinding, 'owner' | 'repo' | 'branch' | 'basePath'>,
  b: Pick<GitHubRepositoryBinding, 'owner' | 'repo' | 'branch' | 'basePath'>,
): 'exact' | 'overlap' | 'none' {
  if (
    a.owner.toLowerCase() !== b.owner.toLowerCase() ||
    a.repo.toLowerCase() !== b.repo.toLowerCase() ||
    a.branch !== b.branch
  ) {
    return 'none';
  }
  const baseA = normalizeBasePath(a.basePath).basePath ?? a.basePath;
  const baseB = normalizeBasePath(b.basePath).basePath ?? b.basePath;
  if (baseA === baseB) return 'exact';
  if (baseA === '' || baseB === '') return 'overlap';
  if (baseA.startsWith(`${baseB}/`) || baseB.startsWith(`${baseA}/`)) return 'overlap';
  return 'none';
}

/**
 * Returns `true` when a project-relative path should be ignored on Pull/Import
 * and preserved untouched on Push (dotfiles/dotdirs and LaTeX build artifacts).
 */
export function isIgnoredGitHubPath(relativePath: string): boolean {
  if (!relativePath || relativePath.includes('\0')) return true;
  const segments = relativePath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.')) {
      return true;
    }
  }
  const lowerBasename = segments[segments.length - 1].toLowerCase();
  return IGNORED_LATEX_EXTENSIONS.some((ext) => lowerBasename.endsWith(ext));
}

/**
 * Classifies a Git tree entry according to TeXys Ignore-and-Preserve and file size rules.
 */
export function classifyGitHubTreeEntry(entry: {
  path: string;
  mode: string;
  type: string;
  size?: number;
}): 'sync' | 'ignored' | 'too-large' {
  if (entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755')) {
    return 'ignored';
  }
  if (isIgnoredGitHubPath(entry.path)) {
    return 'ignored';
  }
  if (typeof entry.size === 'number' && entry.size > MAX_GITHUB_FILE_BYTES) {
    return 'too-large';
  }
  return 'sync';
}

/**
 * Returns `true` when raw blob bytes represent a Git LFS pointer file.
 */
export function isLfsPointerBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_LFS_POINTER_BYTES) {
    return false;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  return (
    text === LFS_POINTER_PREFIX ||
    text.startsWith(`${LFS_POINTER_PREFIX}\n`) ||
    text.startsWith(`${LFS_POINTER_PREFIX}\r\n`)
  );
}

/**
 * Prepends `basePath` to a project-relative path to form a repository-relative path.
 */
export function scopeRepoPath(basePath: string, projectPath: string): string {
  const cleanBase = normalizeBasePath(basePath).basePath ?? basePath.replace(/^\/+|\/+$/g, '');
  const cleanProject = projectPath.replace(/^\/+/, '');
  if (!cleanBase) return cleanProject;
  if (!cleanProject) return cleanBase;
  return `${cleanBase}/${cleanProject}`;
}

/**
 * Strips `basePath` from a repository-relative path, returning `null` if outside `basePath`.
 */
export function unscopeRepoPath(basePath: string, repoPath: string): string | null {
  const cleanBase = normalizeBasePath(basePath).basePath ?? basePath.replace(/^\/+|\/+$/g, '');
  const cleanRepo = repoPath.replace(/^\/+|\/+$/g, '');
  if (!cleanBase) return cleanRepo || null;
  const prefix = `${cleanBase}/`;
  if (!cleanRepo.startsWith(prefix)) return null;
  return cleanRepo.slice(prefix.length) || null;
}
