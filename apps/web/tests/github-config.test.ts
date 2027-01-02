import { describe, expect, it } from 'vitest';
import {
  bindingsOverlap,
  classifyGitHubTreeEntry,
  clearGitHubConfig,
  formatGitHubErrorMessage,
  GITHUB_CONFIG_STORAGE_KEY,
  isIgnoredGitHubPath,
  isLfsPointerBytes,
  loadGitHubConfig,
  MAX_GITHUB_FILE_BYTES,
  MAX_GITHUB_FILE_COUNT,
  MAX_GITHUB_TOTAL_BYTES,
  normalizeBasePath,
  parseGitHubTargetUrl,
  resolveTreeTailAgainstBranches,
  saveGitHubConfig,
  scopeRepoPath,
  unscopeRepoPath,
} from '../src/services/github-config';
import { GitHubApiError } from '../src/services/github-types';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

describe('github-config', () => {
  it('exports expected storage key and guardrail constants', () => {
    expect(GITHUB_CONFIG_STORAGE_KEY).toBe('texys-github-config-v1');
    expect(MAX_GITHUB_FILE_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_GITHUB_TOTAL_BYTES).toBe(100 * 1024 * 1024);
    expect(MAX_GITHUB_FILE_COUNT).toBe(500);
  });

  it('saves, loads, and clears GitHub connection config while ignoring corrupt data', () => {
    const storage = memoryStorage();
    const config = {
      token: 'github_pat_example_123',
      username: 'ada',
      avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
      validatedAt: 1_700_000_000_000,
    };

    saveGitHubConfig(config, storage);
    expect(storage.getItem(GITHUB_CONFIG_STORAGE_KEY)).toBeTruthy();
    expect(loadGitHubConfig(storage)).toEqual(config);

    storage.setItem(GITHUB_CONFIG_STORAGE_KEY, '{corrupt json');
    expect(loadGitHubConfig(storage)).toBeNull();

    storage.setItem(
      GITHUB_CONFIG_STORAGE_KEY,
      JSON.stringify({ token: '  ', username: 'ada', validatedAt: 123 }),
    );
    expect(loadGitHubConfig(storage)).toBeNull();

    storage.setItem(
      GITHUB_CONFIG_STORAGE_KEY,
      JSON.stringify({ token: 'tok', username: 'ada', validatedAt: 'not-a-number' }),
    );
    expect(loadGitHubConfig(storage)).toBeNull();

    saveGitHubConfig({ token: 'tok', username: 'ada', validatedAt: 123 }, storage);
    clearGitHubConfig(storage);
    expect(loadGitHubConfig(storage)).toBeNull();
  });

  it('normalizes valid base paths and rejects unsafe segments', () => {
    expect(normalizeBasePath('')).toEqual({ basePath: '', error: null });
    expect(normalizeBasePath('   ')).toEqual({ basePath: '', error: null });
    expect(normalizeBasePath('/')).toEqual({ basePath: '', error: null });
    expect(normalizeBasePath('/paper/ch1/')).toEqual({ basePath: 'paper/ch1', error: null });
    expect(normalizeBasePath('paper\\ch1')).toEqual({ basePath: 'paper/ch1', error: null });
    expect(normalizeBasePath('paper//ch1')).toEqual({ basePath: 'paper/ch1', error: null });

    expect(normalizeBasePath('../secret').basePath).toBeNull();
    expect(normalizeBasePath('a/../b').basePath).toBeNull();
    expect(normalizeBasePath('.').basePath).toBeNull();
    expect(normalizeBasePath('a/./b').basePath).toBeNull();
    expect(normalizeBasePath('\0').basePath).toBeNull();
    expect(normalizeBasePath('paper\0ch1').basePath).toBeNull();
    expect(normalizeBasePath('C:/foo').basePath).toBeNull();
    expect(normalizeBasePath('d:\\foo').basePath).toBeNull();
    expect(normalizeBasePath('\\\\server\\share').basePath).toBeNull();
    expect(normalizeBasePath('//server/share').basePath).toBeNull();
    expect(normalizeBasePath('  //server/share').basePath).toBeNull();
  });

  it('parses GitHub repository URLs, shorthands, and slash-containing branch tails', () => {
    expect(parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026')).toEqual({
      target: { owner: 'lab-ai', repo: 'icml-2026' },
      error: null,
    });
    expect(parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026.git')).toEqual({
      target: { owner: 'lab-ai', repo: 'icml-2026' },
      error: null,
    });
    expect(parseGitHubTargetUrl('lab-ai/icml-2026')).toEqual({
      target: { owner: 'lab-ai', repo: 'icml-2026' },
      error: null,
    });
    expect(parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026/tree/main')).toEqual({
      target: {
        owner: 'lab-ai',
        repo: 'icml-2026',
        branch: 'main',
        rawTreeTail: 'main',
      },
      error: null,
    });
    expect(parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026/tree/main/paper')).toEqual({
      target: {
        owner: 'lab-ai',
        repo: 'icml-2026',
        branch: 'main',
        basePath: 'paper',
        rawTreeTail: 'main/paper',
      },
      error: null,
    });

    const slashBranchParsed = parseGitHubTargetUrl(
      'https://github.com/lab-ai/icml-2026/tree/feat/intro/paper',
    );
    expect(slashBranchParsed).toEqual({
      target: {
        owner: 'lab-ai',
        repo: 'icml-2026',
        branch: 'feat',
        basePath: 'intro/paper',
        rawTreeTail: 'feat/intro/paper',
      },
      error: null,
    });
    expect(
      resolveTreeTailAgainstBranches(slashBranchParsed.target!.rawTreeTail!, [
        'main',
        'feat',
        'feat/intro',
      ]),
    ).toEqual({ branch: 'feat/intro', basePath: 'paper' });
    expect(resolveTreeTailAgainstBranches('feat/intro', ['main', 'feat/intro'])).toEqual({
      branch: 'feat/intro',
      basePath: '',
    });
    expect(resolveTreeTailAgainstBranches('other/paper', ['main', 'feat/intro'])).toBeNull();
  });

  it('rejects non-GitHub hosts, javascript URLs, missing repos, and traversal segments', () => {
    expect(parseGitHubTargetUrl('').target).toBeNull();
    expect(parseGitHubTargetUrl('https://gitlab.com/lab-ai/icml-2026').target).toBeNull();
    expect(parseGitHubTargetUrl('javascript:alert(1)').target).toBeNull();
    expect(parseGitHubTargetUrl('javascript:lab-ai/icml-2026').target).toBeNull();
    expect(parseGitHubTargetUrl('https://github.com/lab-ai').target).toBeNull();
    expect(parseGitHubTargetUrl('lab-ai').target).toBeNull();
    expect(parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026/issues').target).toBeNull();
    expect(
      parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026/tree/main/../../secret').target,
    ).toBeNull();
    expect(
      parseGitHubTargetUrl('https://github.com/lab-ai/icml-2026/tree/main/%2e%2e/secret').target,
    ).toBeNull();
    expect(parseGitHubTargetUrl('lab-ai/..').target).toBeNull();
  });

  it('detects exact duplicate and parent/child overlapping bindings', () => {
    expect(
      bindingsOverlap(
        { owner: 'Lab-AI', repo: 'ICML-2026', branch: 'main', basePath: 'paper' },
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper' },
      ),
    ).toBe('exact');

    expect(
      bindingsOverlap(
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: '' },
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper' },
      ),
    ).toBe('overlap');

    expect(
      bindingsOverlap(
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper' },
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper/appendix' },
      ),
    ).toBe('overlap');

    expect(
      bindingsOverlap(
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'cv' },
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'cover-letter' },
      ),
    ).toBe('none');

    expect(
      bindingsOverlap(
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper' },
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper-2' },
      ),
    ).toBe('none');

    expect(
      bindingsOverlap(
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'main', basePath: 'paper' },
        { owner: 'lab-ai', repo: 'icml-2026', branch: 'rebuttal', basePath: 'paper' },
      ),
    ).toBe('none');
  });

  it('applies Ignore-and-Preserve filtering to paths and git tree entries', () => {
    for (const ignored of [
      '.gitignore',
      '.github/workflows/ci.yml',
      'sub/.vscode/settings.json',
      '.DS_Store',
      'main.aux',
      'main.log',
      'main.out',
      'main.fls',
      'main.fdb_latexmk',
      'main.synctex.gz',
      'main.toc',
      'main.nav',
      'main.snm',
    ]) {
      expect(isIgnoredGitHubPath(ignored)).toBe(true);
    }

    for (const kept of [
      'figures/arch.pdf',
      'main.bbl',
      'refs.bib',
      'main.tex',
      'README.md',
      'fonts/Inter.ttf',
    ]) {
      expect(isIgnoredGitHubPath(kept)).toBe(false);
    }

    expect(classifyGitHubTreeEntry({ path: 'submod', mode: '160000', type: 'commit' })).toBe(
      'ignored',
    );
    expect(classifyGitHubTreeEntry({ path: 'link.tex', mode: '120000', type: 'blob' })).toBe(
      'ignored',
    );
    expect(classifyGitHubTreeEntry({ path: 'chapters', mode: '040000', type: 'tree' })).toBe(
      'ignored',
    );
    expect(
      classifyGitHubTreeEntry({
        path: 'main.synctex.gz',
        mode: '100644',
        type: 'blob',
        size: MAX_GITHUB_FILE_BYTES + 1,
      }),
    ).toBe('ignored');
    expect(
      classifyGitHubTreeEntry({
        path: 'figures/raw-data.pdf',
        mode: '100644',
        type: 'blob',
        size: MAX_GITHUB_FILE_BYTES + 1,
      }),
    ).toBe('too-large');
    expect(
      classifyGitHubTreeEntry({
        path: 'figures/arch.pdf',
        mode: '100644',
        type: 'blob',
        size: 1024,
      }),
    ).toBe('sync');
  });

  it('detects Git LFS pointer payloads and scopes/unscopes repo paths', () => {
    const lfsPayload = new TextEncoder().encode(
      'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 12345\n',
    );
    const texPayload = new TextEncoder().encode('\\documentclass{article}\n');
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    expect(isLfsPointerBytes(lfsPayload)).toBe(true);
    expect(isLfsPointerBytes(texPayload)).toBe(false);
    expect(isLfsPointerBytes(pngBytes)).toBe(false);

    expect(scopeRepoPath('', 'main.tex')).toBe('main.tex');
    expect(scopeRepoPath('paper/ch1', 'figures/arch.pdf')).toBe('paper/ch1/figures/arch.pdf');
    expect(unscopeRepoPath('', 'main.tex')).toBe('main.tex');
    expect(unscopeRepoPath('paper', 'paper/main.tex')).toBe('main.tex');
    expect(unscopeRepoPath('paper', 'paper-2/main.tex')).toBeNull();
    expect(unscopeRepoPath('paper', 'other/main.tex')).toBeNull();
  });

  it('formats actionable error messages for all GitHub API error codes', () => {
    expect(
      formatGitHubErrorMessage(
        new GitHubApiError('Bad credentials', { status: 401, code: 'unauthorized' }),
      ),
    ).toMatch(/rejected your token.*GitHub account/i);

    const resetAt = Date.UTC(2026, 11, 29, 15, 30, 0);
    const rateLimitedWithReset = formatGitHubErrorMessage(
      new GitHubApiError('API rate limit exceeded', {
        status: 429,
        code: 'rate_limited',
        rateLimitResetAt: resetAt,
      }),
    );
    expect(rateLimitedWithReset).toMatch(/rate limit/i);
    expect(rateLimitedWithReset).toMatch(/try again after/i);
    const expectedMinute = String(new Date(resetAt).getMinutes()).padStart(2, '0');
    expect(rateLimitedWithReset).toContain(expectedMinute);

    expect(
      formatGitHubErrorMessage(
        new GitHubApiError('API rate limit exceeded', { status: 403, code: 'rate_limited' }),
      ),
    ).toMatch(/rate limit.*wait/i);

    expect(
      formatGitHubErrorMessage(new GitHubApiError('Not Found', { status: 404, code: 'not_found' })),
    ).toMatch(/repository, branch, or Base Path.*not found.*PAT/i);

    expect(
      formatGitHubErrorMessage(
        new GitHubApiError('Update is not a fast forward', {
          status: 422,
          code: 'non_fast_forward',
        }),
      ),
    ).toMatch(/Pull before you push/i);

    expect(
      formatGitHubErrorMessage(
        new GitHubApiError('Protected branch', { status: 403, code: 'protected_branch' }),
      ),
    ).toMatch(/Create a new branch.*Pull Request/i);

    expect(
      formatGitHubErrorMessage(new GitHubApiError('Forbidden', { status: 403, code: 'forbidden' })),
    ).toBe(
      'GitHub denied access to this resource. Verify your GitHub PAT permissions or repository access.',
    );

    expect(
      formatGitHubErrorMessage(
        new GitHubApiError('Forbidden', { status: 403, code: 'forbidden' }),
        { action: 'push' },
      ),
    ).toBe(
      'Push was rejected by GitHub. Create a new branch or verify your PAT has Contents: Read and write permission.',
    );

    expect(
      formatGitHubErrorMessage(
        new GitHubApiError('Network failure', { status: 0, code: 'network_error' }),
      ),
    ).toBe('Network failure');
    expect(formatGitHubErrorMessage(new Error('Boom'))).toBe('Boom');
    expect(formatGitHubErrorMessage('plain string')).toBe('plain string');
  });
});
