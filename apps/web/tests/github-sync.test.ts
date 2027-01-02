import 'fake-indexeddb/auto';
import { sha256Hex } from '@texys/compiler-core';
import { describe, expect, it } from 'vitest';
import { createGitHubBindingStore } from '../src/services/github-binding-store';
import type { GitHubClient, GitHubRefResponse } from '../src/services/github-client';
import { MAX_GITHUB_FILE_BYTES } from '../src/services/github-config';
import { computeLocalGitHubDiff, createGitHubSyncService } from '../src/services/github-sync';
import {
  GitHubApiError,
  type GitHubBranchSummary,
  type GitHubRepoSummary,
  type GitHubRepositoryBinding,
  type GitHubTreeEntry,
} from '../src/services/github-types';
import { createProjectStore, type ProjectData } from '../src/store/project-db';

const NOW = Date.UTC(2026, 11, 29, 12, 34, 56); // 20261229123456
const textEncoder = new TextEncoder();

let dbSeq = 0;
const nextDbName = (prefix: string) => `${prefix}-${Date.now()}-${++dbSeq}`;

interface FakeTreeItem {
  content?: Uint8Array;
  mode?: string;
  type?: string;
  size?: number;
  sha?: string;
}

interface FakeCommit {
  sha: string;
  parentSha: string | null;
  message: string;
  files: Map<string, FakeTreeItem>;
}

interface RecordedTreeCall {
  owner: string;
  repo: string;
  baseTreeSha: string;
  entries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }>;
}

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? textEncoder.encode(content) : new Uint8Array(content);
}

function fakeFile(
  content: string | Uint8Array,
  overrides: Omit<FakeTreeItem, 'content'> = {},
): FakeTreeItem {
  const bytes = toBytes(content);
  return {
    content: bytes,
    mode: overrides.mode ?? '100644',
    type: overrides.type ?? 'blob',
    size: overrides.size ?? bytes.byteLength,
    ...(overrides.sha ? { sha: overrides.sha } : {}),
  };
}

class FakeGitHubClient implements GitHubClient {
  tokenPresent = true;
  emptyRepo = false;
  truncatedTree = false;
  branches = new Map<string, { commitSha: string; etag?: string }>();
  commits = new Map<string, FakeCommit>();
  blobs = new Map<string, Uint8Array>();
  seq = 0;

  receivedRefEtags: Array<string | undefined> = [];
  createTreeCalls: RecordedTreeCall[] = [];
  putContentsCalls: Array<{
    owner: string;
    repo: string;
    branch: string;
    repoPath: string;
    message: string;
  }> = [];
  createCommitCalls: Array<{ message: string; treeSha: string; parentSha: string }> = [];
  createBranchCalls: Array<{ newBranch: string; fromSha: string }> = [];
  updateBranchRefCalls: Array<{ branch: string; commitSha: string }> = [];
  getFileBytesCalls: string[] = [];
  createBlobCount = 0;

  activeBlobDownloads = 0;
  maxActiveBlobDownloads = 0;
  activeBlobUploads = 0;
  maxActiveBlobUploads = 0;
  blobDelayMs = 0;

  updateBranchRefError: Error | null = null;
  getBranchRefError: Error | null = null;

  private nextSha(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${String(this.seq).padStart(4, '0')}`;
  }

  seedBranch(
    branch: string,
    files: Record<string, string | Uint8Array | FakeTreeItem>,
    options: {
      etag?: string;
      commitSha?: string;
      message?: string;
      parentSha?: string | null;
    } = {},
  ): string {
    const commitSha = options.commitSha ?? this.nextSha('commit');
    const fileMap = new Map<string, FakeTreeItem>();
    for (const [repoPath, value] of Object.entries(files)) {
      const item: FakeTreeItem =
        typeof value === 'string' || value instanceof Uint8Array ? fakeFile(value) : value;
      const blobSha = item.sha ?? this.nextSha('blob');
      fileMap.set(repoPath, {
        mode: item.mode ?? '100644',
        type: item.type ?? 'blob',
        size: item.size ?? item.content?.byteLength ?? 0,
        sha: blobSha,
        ...(item.content ? { content: new Uint8Array(item.content) } : {}),
      });
      if (item.content) {
        this.blobs.set(blobSha, new Uint8Array(item.content));
      }
    }
    this.commits.set(commitSha, {
      sha: commitSha,
      parentSha: options.parentSha ?? null,
      message: options.message ?? 'seed commit',
      files: fileMap,
    });
    this.branches.set(branch, {
      commitSha,
      etag: options.etag ?? `"etag-${commitSha}"`,
    });
    return commitSha;
  }

  hasToken(): boolean {
    return this.tokenPresent;
  }

  async validateToken(): Promise<{ username: string; avatarUrl?: string }> {
    if (!this.tokenPresent) {
      throw new GitHubApiError('Unauthorized', { status: 401, code: 'unauthorized' });
    }
    return { username: 'octocat' };
  }

  async listUserRepos(): Promise<GitHubRepoSummary[]> {
    return [];
  }

  async getRepo(owner: string, repo: string): Promise<GitHubRepoSummary> {
    return {
      owner,
      name: repo,
      fullName: `${owner}/${repo}`,
      defaultBranch: 'main',
      private: false,
      htmlUrl: `https://github.com/${owner}/${repo}`,
    };
  }

  async listBranches(): Promise<GitHubBranchSummary[]> {
    return [...this.branches.entries()].map(([name, info]) => ({
      name,
      sha: info.commitSha,
      protected: false,
    }));
  }

  async getBranchRef(
    _owner: string,
    _repo: string,
    branch: string,
    etag?: string,
  ): Promise<GitHubRefResponse> {
    this.receivedRefEtags.push(etag);
    if (this.getBranchRefError) {
      throw this.getBranchRefError;
    }
    if (this.emptyRepo) {
      throw new GitHubApiError('Git Repository is empty.', {
        status: 409,
        code: 'empty_repo',
      });
    }
    const info = this.branches.get(branch);
    if (!info) {
      throw new GitHubApiError(`Branch "${branch}" not found`, {
        status: 404,
        code: 'not_found',
      });
    }
    if (etag && info.etag && etag === info.etag) {
      return { sha: '', etag: info.etag, notModified: true };
    }
    return { sha: info.commitSha, ...(info.etag ? { etag: info.etag } : {}) };
  }

  async createBranchRef(
    _owner: string,
    _repo: string,
    newBranch: string,
    fromSha: string,
  ): Promise<void> {
    this.createBranchCalls.push({ newBranch, fromSha });
    if (this.branches.has(newBranch)) {
      throw new GitHubApiError('Reference already exists', {
        status: 422,
        code: 'validation_failed',
      });
    }
    this.branches.set(newBranch, { commitSha: fromSha, etag: `"etag-${fromSha}"` });
  }

  async updateBranchRef(
    _owner: string,
    _repo: string,
    branch: string,
    commitSha: string,
  ): Promise<void> {
    this.updateBranchRefCalls.push({ branch, commitSha });
    if (this.updateBranchRefError) {
      throw this.updateBranchRefError;
    }
    if (!this.branches.has(branch)) {
      throw new GitHubApiError(`Branch "${branch}" not found`, {
        status: 404,
        code: 'not_found',
      });
    }
    this.branches.set(branch, { commitSha, etag: `"etag-${commitSha}"` });
  }

  async resolveScopedTree(
    _owner: string,
    _repo: string,
    commitSha: string,
    basePath: string,
  ): Promise<{ entries: GitHubTreeEntry[]; basePathExists: boolean; truncated: boolean }> {
    if (this.truncatedTree) {
      return { entries: [], basePathExists: true, truncated: true };
    }
    const commit = this.commits.get(commitSha);
    if (!commit) {
      throw new GitHubApiError(`Commit "${commitSha}" not found`, {
        status: 404,
        code: 'not_found',
      });
    }
    const cleanBase = basePath.replace(/^\/+|\/+$/g, '');
    if (!cleanBase) {
      const entries: GitHubTreeEntry[] = [];
      for (const [repoPath, item] of commit.files.entries()) {
        entries.push({
          path: repoPath,
          mode: item.mode ?? '100644',
          type: item.type ?? 'blob',
          sha: item.sha ?? 'missing',
          ...(item.size !== undefined ? { size: item.size } : {}),
        });
      }
      return { entries, basePathExists: true, truncated: false };
    }

    const prefix = `${cleanBase}/`;
    const entries: GitHubTreeEntry[] = [];
    for (const [repoPath, item] of commit.files.entries()) {
      if (!repoPath.startsWith(prefix)) continue;
      entries.push({
        path: repoPath.slice(prefix.length),
        mode: item.mode ?? '100644',
        type: item.type ?? 'blob',
        sha: item.sha ?? 'missing',
        ...(item.size !== undefined ? { size: item.size } : {}),
      });
    }
    return { entries, basePathExists: entries.length > 0, truncated: false };
  }

  async getFileBytes(input: {
    owner: string;
    repo: string;
    commitSha: string;
    repoPath: string;
    blobSha: string;
  }): Promise<Uint8Array> {
    this.getFileBytesCalls.push(input.repoPath);
    this.activeBlobDownloads += 1;
    this.maxActiveBlobDownloads = Math.max(this.maxActiveBlobDownloads, this.activeBlobDownloads);
    try {
      if (this.blobDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.blobDelayMs));
      }
      const bytes = this.blobs.get(input.blobSha);
      if (!bytes) {
        throw new GitHubApiError(`Blob not found: ${input.repoPath}`, {
          status: 404,
          code: 'not_found',
        });
      }
      return new Uint8Array(bytes);
    } finally {
      this.activeBlobDownloads -= 1;
    }
  }

  async createBlob(_owner: string, _repo: string, content: string | Uint8Array): Promise<string> {
    this.createBlobCount += 1;
    this.activeBlobUploads += 1;
    this.maxActiveBlobUploads = Math.max(this.maxActiveBlobUploads, this.activeBlobUploads);
    try {
      if (this.blobDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.blobDelayMs));
      }
      const sha = this.nextSha('blob');
      this.blobs.set(sha, toBytes(content));
      return sha;
    } finally {
      this.activeBlobUploads -= 1;
    }
  }

  private pendingTrees = new Map<string, Map<string, FakeTreeItem>>();

  async createTree(
    owner: string,
    repo: string,
    baseTreeSha: string,
    entries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }>,
  ): Promise<string> {
    this.createTreeCalls.push({
      owner,
      repo,
      baseTreeSha,
      entries: entries.map((entry) => ({ ...entry })),
    });
    const baseCommit = this.commits.get(baseTreeSha);
    const nextFiles = new Map<string, FakeTreeItem>();
    if (baseCommit) {
      for (const [k, v] of baseCommit.files.entries()) {
        nextFiles.set(k, { ...v, ...(v.content ? { content: new Uint8Array(v.content) } : {}) });
      }
    }
    for (const entry of entries) {
      if (entry.sha === null) {
        nextFiles.delete(entry.path);
      } else {
        const content = this.blobs.get(entry.sha);
        nextFiles.set(entry.path, {
          mode: entry.mode,
          type: entry.type,
          sha: entry.sha,
          size: content?.byteLength ?? 0,
          ...(content ? { content: new Uint8Array(content) } : {}),
        });
      }
    }
    const treeSha = this.nextSha('tree');
    this.pendingTrees.set(treeSha, nextFiles);
    return treeSha;
  }

  async createCommit(
    _owner: string,
    _repo: string,
    message: string,
    treeSha: string,
    parentSha: string,
  ): Promise<string> {
    this.createCommitCalls.push({ message, treeSha, parentSha });
    const files = this.pendingTrees.get(treeSha) ?? new Map<string, FakeTreeItem>();
    const sha = this.nextSha('commit');
    this.commits.set(sha, { sha, parentSha, message, files });
    return sha;
  }

  async putContentsFile(
    owner: string,
    repo: string,
    branch: string,
    repoPath: string,
    content: string | Uint8Array,
    message: string,
  ): Promise<{ commitSha: string }> {
    this.putContentsCalls.push({ owner, repo, branch, repoPath, message });
    const bytes = toBytes(content);
    const blobSha = this.nextSha('blob');
    this.blobs.set(blobSha, bytes);
    const commitSha = this.nextSha('commit');
    const files = new Map<string, FakeTreeItem>([
      [
        repoPath,
        {
          mode: '100644',
          type: 'blob',
          sha: blobSha,
          size: bytes.byteLength,
          content: bytes,
        },
      ],
    ]);
    this.commits.set(commitSha, { sha: commitSha, parentSha: null, message, files });
    this.branches.set(branch, { commitSha, etag: `"etag-${commitSha}"` });
    this.emptyRepo = false;
    return { commitSha };
  }

  getBranchFiles(branch: string): Record<string, string> {
    const info = this.branches.get(branch);
    if (!info) return {};
    const commit = this.commits.get(info.commitSha);
    if (!commit) return {};
    const out: Record<string, string> = {};
    const decoder = new TextDecoder();
    for (const [k, v] of commit.files.entries()) {
      out[k] = v.content ? decoder.decode(v.content) : '';
    }
    return out;
  }
}

async function makeProject(
  id: string,
  files: Record<string, string | Uint8Array>,
  metaOverrides: Partial<ProjectData['meta']> = {},
): Promise<ProjectData> {
  const entries: ProjectData['files'] = {};
  for (const [path, content] of Object.entries(files)) {
    const isBinary = content instanceof Uint8Array;
    entries[path] = {
      content: isBinary ? new Uint8Array(content) : content,
      hash: await sha256Hex(content),
      isBinary,
    };
  }
  return {
    meta: {
      id,
      name: 'Paper',
      engine: 'pdflatex',
      mainFile: 'main.tex',
      autoCompile: true,
      createdAt: NOW - 1000,
      updatedAt: NOW - 1000,
      ...metaOverrides,
    },
    files: entries,
  };
}

function setup() {
  const store = createProjectStore(nextDbName('texys-gh-sync-projects'));
  const bindingStore = createGitHubBindingStore(nextDbName('texys-gh-sync-bindings'));
  const client = new FakeGitHubClient();
  let clock = NOW;
  const service = createGitHubSyncService({
    store,
    bindingStore,
    client,
    now: () => clock,
  });
  return {
    store,
    bindingStore,
    client,
    service,
    setNow: (value: number) => {
      clock = value;
    },
  };
}

describe('computeLocalGitHubDiff', () => {
  it('computes added, modified, deleted, conflictFiles, and suggestedCommitMessage with zero network calls', async () => {
    const project = await makeProject('p1', {
      'main.tex': 'modified main',
      'new.tex': 'new file',
      'unchanged.tex': 'same',
      'main.conflict-20261229123456.tex': 'conflicted copy',
      '.gitignore': '*.aux\n',
      'build.aux': 'aux',
    });
    const binding: GitHubRepositoryBinding = {
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: 'commit-1',
      syncedHashes: {
        'main.tex': await sha256Hex('original main'),
        'unchanged.tex': await sha256Hex('same'),
        'deleted.tex': await sha256Hex('old deleted'),
        '.gitignore': await sha256Hex('old gitignore'),
      },
      lastSyncedAt: NOW - 500,
    };

    const multiDiff = computeLocalGitHubDiff(project, binding);
    expect(multiDiff).toEqual({
      added: ['new.tex'],
      modified: ['main.tex'],
      deleted: ['deleted.tex'],
      conflictFiles: ['main.conflict-20261229123456.tex'],
      skippedLocalFiles: [],
      isDirty: true,
      dirtyCount: 3,
      suggestedCommitMessage: 'Update 3 files',
    });

    const singleProject = await makeProject('p1', {
      'main.tex': 'edited',
    });
    const singleBinding: GitHubRepositoryBinding = {
      ...binding,
      syncedHashes: { 'main.tex': await sha256Hex('orig') },
    };
    const singleDiff = computeLocalGitHubDiff(singleProject, singleBinding);
    expect(singleDiff.suggestedCommitMessage).toBe('Update main.tex');
    expect(singleDiff.dirtyCount).toBe(1);
    expect(singleDiff.isDirty).toBe(true);

    const cleanDiff = computeLocalGitHubDiff(singleProject, {
      ...binding,
      syncedHashes: { 'main.tex': await sha256Hex('edited') },
    });
    expect(cleanDiff.isDirty).toBe(false);
    expect(cleanDiff.dirtyCount).toBe(0);
    expect(cleanDiff.suggestedCommitMessage).toBe('');
  });
});

describe('github-sync importRepository', () => {
  it('imports scoped basePath files, ignores non-syncable entries, warns on LFS & oversized files, honors magic comments, and bounds concurrency to 6', async () => {
    const { store, bindingStore, client, service } = setup();
    client.blobDelayMs = 10;
    const lfsPointer =
      'version https://git-lfs.github.com/spec/v1\noid sha256:0123456789abcdef\nsize 99999999\n';
    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2]);

    const files: Record<string, string | Uint8Array | FakeTreeItem> = {
      'README.md': 'outside basePath',
      'paper/root.tex':
        '% !TEX program = xelatex\n\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n',
      'paper/chapters/intro.tex': '% !TEX root = ../root.tex\nIntro\n',
      'paper/figures/plot.png': pngBytes,
      'paper/.github/workflows/ci.yml': 'name: CI',
      'paper/.gitignore': '*.aux',
      'paper/main.aux': 'aux data',
      'paper/submod': { mode: '160000', type: 'commit', sha: 'sub-1', size: 0 },
      'paper/link.tex': { mode: '120000', type: 'blob', sha: 'sym-1', size: 12 },
      'paper/figures/huge.pdf': {
        mode: '100644',
        type: 'blob',
        sha: 'huge-1',
        size: MAX_GITHUB_FILE_BYTES + 1,
      },
      'paper/data/large.bin': lfsPointer,
      'paper/extra-1.tex': '1',
      'paper/extra-2.tex': '2',
      'paper/extra-3.tex': '3',
      'paper/extra-4.tex': '4',
      'paper/extra-5.tex': '5',
      'paper/extra-6.tex': '6',
    };
    const commitSha = client.seedBranch('main', files);

    const result = await service.importRepository({
      owner: 'octocat',
      repo: 'monorepo',
      branch: 'main',
      basePath: '/paper/',
    });

    expect(client.maxActiveBlobDownloads).toBeLessThanOrEqual(6);
    expect(result.meta.name).toBe('paper');
    expect(result.meta.mainFile).toBe('root.tex');
    expect(result.meta.engine).toBe('xelatex');
    expect(result.importedFiles).toEqual([
      'chapters/intro.tex',
      'extra-1.tex',
      'extra-2.tex',
      'extra-3.tex',
      'extra-4.tex',
      'extra-5.tex',
      'extra-6.tex',
      'figures/plot.png',
      'root.tex',
    ]);
    expect(result.skippedFiles).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'data/large.bin', reason: 'lfs' }),
        expect.objectContaining({ path: 'figures/huge.pdf', reason: 'too-large' }),
      ]),
    );

    const savedProject = await store.getProject(result.meta.id);
    expect(savedProject).not.toBeNull();
    expect(savedProject?.files['figures/plot.png'].isBinary).toBe(true);
    expect(Array.from(savedProject?.files['figures/plot.png'].content as Uint8Array)).toEqual(
      Array.from(pngBytes),
    );
    expect(savedProject?.files['.gitignore']).toBeUndefined();
    expect(savedProject?.files['main.aux']).toBeUndefined();
    expect(savedProject?.files['README.md']).toBeUndefined();

    const savedBinding = await bindingStore.get(result.meta.id);
    expect(savedBinding).toMatchObject({
      projectId: result.meta.id,
      owner: 'octocat',
      repo: 'monorepo',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: commitSha,
      lastSyncedAt: NOW,
      lastCheckedRemoteSha: commitSha,
    });
    expect(Object.keys(savedBinding?.syncedHashes ?? {}).sort()).toEqual(result.importedFiles);
  });

  it('rejects duplicate/overlapping Base Paths, missing Base Path, >500 files, >100 MB total, and truncated trees', async () => {
    const { bindingStore, client, service } = setup();
    client.seedBranch('main', {
      'paper/main.tex': '\\documentclass{article}\\begin{document}Hi\\end{document}',
      'paper/sub/a.tex': 'sub',
    });

    await bindingStore.put({
      projectId: 'existing-proj',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: 'commit-0001',
      syncedHashes: {},
      lastSyncedAt: NOW,
    });

    await expect(
      service.importRepository({
        owner: 'OCTOCAT',
        repo: 'THESIS',
        branch: 'main',
        basePath: 'paper',
      }),
    ).rejects.toThrow(/already/i);

    await expect(
      service.importRepository({
        owner: 'octocat',
        repo: 'thesis',
        branch: 'main',
        basePath: 'paper/sub',
      }),
    ).rejects.toThrow(/overlap/i);

    await expect(
      service.importRepository({
        owner: 'octocat',
        repo: 'thesis',
        branch: 'main',
        basePath: 'missing-folder',
      }),
    ).rejects.toThrow(/not found/i);

    // > 500 files
    const manyFiles: Record<string, string> = {};
    for (let i = 0; i < 501; i += 1) {
      manyFiles[`f-${i}.tex`] = 'x';
    }
    client.seedBranch('many', manyFiles);
    await expect(
      service.importRepository({ owner: 'octocat', repo: 'other', branch: 'many' }),
    ).rejects.toThrow(/500/);

    // > 100 MB total
    const bigFiles: Record<string, FakeTreeItem> = {};
    for (let i = 0; i < 11; i += 1) {
      bigFiles[`part-${i}.pdf`] = {
        mode: '100644',
        type: 'blob',
        sha: `big-${i}`,
        size: 10 * 1024 * 1024,
      };
    }
    client.seedBranch('huge', bigFiles);
    await expect(
      service.importRepository({ owner: 'octocat', repo: 'other', branch: 'huge' }),
    ).rejects.toThrow(/100\s*MB/i);

    // truncated: true
    client.truncatedTree = true;
    await expect(
      service.importRepository({ owner: 'octocat', repo: 'other', branch: 'main' }),
    ).rejects.toMatchObject({ code: 'truncated_tree' });
  });

  it('resolves defaultBranch via getRepo when branch is empty', async () => {
    const { bindingStore, client, service } = setup();
    const origGetRepo = client.getRepo.bind(client);
    client.getRepo = async (owner, repo) => ({
      ...(await origGetRepo(owner, repo)),
      defaultBranch: 'trunk',
    });
    const trunkSha = client.seedBranch('trunk', {
      'main.tex': '\\documentclass{article}\\begin{document}Trunk\\end{document}',
    });

    const result = await service.importRepository({
      owner: 'octocat',
      repo: 'trunk-repo',
      branch: '   ',
    });

    expect(result.binding.branch).toBe('trunk');
    expect(result.binding.lastCommitSha).toBe(trunkSha);
    expect(result.importedFiles).toEqual(['main.tex']);
    expect((await bindingStore.get(result.meta.id))?.branch).toBe('trunk');
  });
});

describe('github-sync linkProject', () => {
  it('links to an empty repo with lastCommitSha null and preserves local files', async () => {
    const { store, bindingStore, client, service } = setup();
    client.emptyRepo = true;
    await store.saveProject(await makeProject('p1', { 'main.tex': 'local content' }));

    const result = await service.linkProject({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'empty-repo',
      branch: 'main',
    });

    expect(result.mode).toBe('empty');
    expect(result.binding.lastCommitSha).toBeNull();
    expect(result.binding.syncedHashes).toEqual({});
    expect(await bindingStore.get('p1')).toEqual(result.binding);
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('local content');
  });

  it('links to a non-empty repo with missing Base Path at remoteHeadSha and empty syncedHashes', async () => {
    const { store, bindingStore, client, service } = setup();
    const headSha = client.seedBranch('main', { 'other/file.tex': 'other' });
    await store.saveProject(await makeProject('p1', { 'main.tex': 'local paper' }));

    const result = await service.linkProject({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'monorepo',
      branch: 'main',
      basePath: 'paper',
    });

    expect(result.mode).toBe('new-base-path');
    expect(result.binding.lastCommitSha).toBe(headSha);
    expect(result.binding.syncedHashes).toEqual({});
    expect(await bindingStore.get('p1')).toEqual(result.binding);
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('local paper');
  });

  it('links to a non-empty repo with existing Base Path using safe 3-way Pull (baseHashes = {})', async () => {
    const { store, bindingStore, client, service } = setup();
    const headSha = client.seedBranch('main', {
      'paper/main.tex': 'remote main',
      'paper/remote-only.tex': 'from github',
      'paper/same.tex': 'identical',
    });
    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'local main',
        'local-only.tex': 'only local',
        'same.tex': 'identical',
      }),
    );

    const result = await service.linkProject({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'monorepo',
      branch: 'main',
      basePath: 'paper',
    });

    expect(result.mode).toBe('reconciled');
    expect(result.binding.lastCommitSha).toBe(headSha);

    const project = await store.getProject('p1');
    expect(project?.files['main.tex'].content).toBe('remote main');
    expect(project?.files['main.conflict-20261229123456.tex'].content).toBe('local main');
    expect(project?.files['remote-only.tex'].content).toBe('from github');
    expect(project?.files['local-only.tex'].content).toBe('only local');
    expect(project?.files['same.tex'].content).toBe('identical');

    const storedBinding = await bindingStore.get('p1');
    expect(storedBinding?.syncedHashes).toEqual({
      'main.tex': await sha256Hex('remote main'),
      'remote-only.tex': await sha256Hex('from github'),
      'same.tex': await sha256Hex('identical'),
    });
    expect(storedBinding?.syncedHashes['main.conflict-20261229123456.tex']).toBeUndefined();
    expect(storedBinding?.syncedHashes['local-only.tex']).toBeUndefined();
  });
});

describe('github-sync pullProject', () => {
  it('applies three-way reconciliation rules, creates Conflict Copy without tracking it, and preserves dirty state', async () => {
    const { store, bindingStore, client, service } = setup();
    const baseMain = 'base main';
    const baseRemoteEdit = 'base remote edit';
    const baseLocalEdit = 'base local edit';
    const baseRemoteDelete = 'base remote delete';
    const baseLocalDelete = 'base local delete';
    const baseRemoteDeleteLocalEdit = 'base rdle';
    const baseLocalDeleteRemoteEdit = 'base ldre';

    const commit1 = client.seedBranch('main', {
      'main.tex': baseMain,
      'remote-edit.tex': baseRemoteEdit,
      'local-edit.tex': baseLocalEdit,
      'remote-delete.tex': baseRemoteDelete,
      'local-delete.tex': baseLocalDelete,
      'rd-le.tex': baseRemoteDeleteLocalEdit,
      'ld-re.tex': baseLocalDeleteRemoteEdit,
    });

    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'local main',
        'remote-edit.tex': baseRemoteEdit,
        'local-edit.tex': 'edited locally',
        'remote-delete.tex': baseRemoteDelete,
        'rd-le.tex': 'edited while remote deleted',
        'local-only.tex': 'brand new local',
      }),
    );

    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: {
        'main.tex': await sha256Hex(baseMain),
        'remote-edit.tex': await sha256Hex(baseRemoteEdit),
        'local-edit.tex': await sha256Hex(baseLocalEdit),
        'remote-delete.tex': await sha256Hex(baseRemoteDelete),
        'local-delete.tex': await sha256Hex(baseLocalDelete),
        'rd-le.tex': await sha256Hex(baseRemoteDeleteLocalEdit),
        'ld-re.tex': await sha256Hex(baseLocalDeleteRemoteEdit),
      },
      lastSyncedAt: NOW - 1000,
    });

    const commit2 = client.seedBranch('main', {
      'main.tex': 'remote main',
      'remote-edit.tex': 'edited remotely',
      'local-edit.tex': baseLocalEdit,
      'local-delete.tex': baseLocalDelete,
      'ld-re.tex': 'edited remotely after local delete',
      'remote-new.tex': 'new from remote',
    });

    const result = await service.pullProject('p1');
    expect(result.upToDate).toBe(false);
    expect(result.binding.lastCommitSha).toBe(commit2);
    expect(result.conflictCopies).toEqual([
      { fromPath: 'main.tex', toPath: 'main.conflict-20261229123456.tex' },
    ]);
    expect(result.deletedLocal).toEqual(['remote-delete.tex']);
    expect(result.downloaded).toEqual([
      'ld-re.tex',
      'main.tex',
      'remote-edit.tex',
      'remote-new.tex',
    ]);

    const project = await store.getProject('p1');
    expect(project?.files['main.tex'].content).toBe('remote main');
    expect(project?.files['main.conflict-20261229123456.tex'].content).toBe('local main');
    expect(project?.files['remote-edit.tex'].content).toBe('edited remotely');
    expect(project?.files['local-edit.tex'].content).toBe('edited locally');
    expect(project?.files['remote-delete.tex']).toBeUndefined();
    expect(project?.files['local-delete.tex']).toBeUndefined();
    expect(project?.files['rd-le.tex'].content).toBe('edited while remote deleted');
    expect(project?.files['ld-re.tex'].content).toBe('edited remotely after local delete');
    expect(project?.files['local-only.tex'].content).toBe('brand new local');
    expect(project?.files['remote-new.tex'].content).toBe('new from remote');

    // Local-only edit / deletion / new file must remain dirty for the next Push
    const diff = computeLocalGitHubDiff(project as ProjectData, result.binding);
    expect(diff.added).toEqual(['local-only.tex', 'rd-le.tex']);
    expect(diff.modified).toEqual(['local-edit.tex']);
    expect(diff.deleted).toEqual(['local-delete.tex']);
    expect(diff.conflictFiles).toEqual(['main.conflict-20261229123456.tex']);
    expect(result.binding.syncedHashes['main.conflict-20261229123456.tex']).toBeUndefined();
  });

  it('re-detects mainFile when remote deletes active mainFile and aborts when deletions would leave 0 local files', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', {
      'old-main.tex': '\\documentclass{article}\\begin{document}Old\\end{document}',
      'paper.tex': '\\documentclass{article}\\begin{document}New\\end{document}',
    });
    await store.saveProject(
      await makeProject(
        'p1',
        {
          'old-main.tex': '\\documentclass{article}\\begin{document}Old\\end{document}',
          'paper.tex': '\\documentclass{article}\\begin{document}New\\end{document}',
        },
        { mainFile: 'old-main.tex' },
      ),
    );
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: {
        'old-main.tex': await sha256Hex(
          '\\documentclass{article}\\begin{document}Old\\end{document}',
        ),
        'paper.tex': await sha256Hex('\\documentclass{article}\\begin{document}New\\end{document}'),
      },
      lastSyncedAt: NOW - 1000,
    });

    const commit2 = client.seedBranch('main', {
      'paper.tex': '\\documentclass{article}\\begin{document}New\\end{document}',
    });

    const pull1 = await service.pullProject('p1');
    expect(pull1.reDetectedMainFile).toBe('paper.tex');
    expect((await store.getProject('p1'))?.meta.mainFile).toBe('paper.tex');

    // Now delete the last remaining file remotely -> abort with warning
    client.seedBranch('main', {});
    const pull2 = await service.pullProject('p1');
    expect(pull2.abortedEmptyDeletion).toBe(true);
    expect(pull2.warning).toMatch(/empty/i);
    expect((await store.getProject('p1'))?.files['paper.tex']).toBeDefined();
    expect((await bindingStore.get('p1'))?.lastCommitSha).toBe(commit2);
  });

  it('preserves local file and warns when remote replaces a tracked file with an LFS pointer', async () => {
    const { store, bindingStore, client, service } = setup();
    const origPdf = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 0, 1]);
    const commit1 = client.seedBranch('main', {
      'main.tex': 'doc',
      'fig.pdf': origPdf,
    });
    await store.saveProject(await makeProject('p1', { 'main.tex': 'doc', 'fig.pdf': origPdf }));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: {
        'main.tex': await sha256Hex('doc'),
        'fig.pdf': await sha256Hex(origPdf),
      },
      lastSyncedAt: NOW - 1000,
    });

    client.seedBranch('main', {
      'main.tex': 'doc updated',
      'fig.pdf':
        'version https://git-lfs.github.com/spec/v1\noid sha256:abcdef0123456789\nsize 5000000\n',
    });

    const result = await service.pullProject('p1');
    expect(result.warning).toMatch(/fig\.pdf/);
    expect(
      Array.from((await store.getProject('p1'))?.files['fig.pdf'].content as Uint8Array),
    ).toEqual(Array.from(origPdf));
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('doc updated');
  });

  it('preserves remote LFS and > 10 MB replacements against sha: null deletion on subsequent Push and clears when restored', async () => {
    const { store, bindingStore, client, service } = setup();
    const origPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const origData = 'small initial data';
    const lfsPointer =
      'version https://git-lfs.github.com/spec/v1\noid sha256:abcdef0123456789\nsize 5000000\n';

    const commit1 = client.seedBranch('main', {
      'main.tex': 'doc v1',
      'fig.png': origPng,
      'data.bin': origData,
    });
    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'doc v1',
        'fig.png': origPng,
        'data.bin': origData,
      }),
    );
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: {
        'main.tex': await sha256Hex('doc v1'),
        'fig.png': await sha256Hex(origPng),
        'data.bin': await sha256Hex(origData),
      },
      lastSyncedAt: NOW - 1000,
    });

    // Remote replaces fig.png with an LFS pointer and data.bin with a > 10 MB entry
    client.seedBranch('main', {
      'main.tex': 'doc v1',
      'fig.png': lfsPointer,
      'data.bin': {
        mode: '100644',
        type: 'blob',
        sha: 'huge-data-blob',
        size: MAX_GITHUB_FILE_BYTES + 1,
      },
    });

    const pull1 = await service.pullProject('p1');
    expect(pull1.binding.preservedRemotePaths).toEqual(['data.bin', 'fig.png']);
    expect(pull1.binding.syncedHashes['fig.png']).toBeUndefined();
    expect(pull1.binding.syncedHashes['data.bin']).toBeUndefined();

    // Delete local fig.png, modify local data.bin, and edit main.tex
    await store.deleteFile('p1', 'fig.png');
    await store.upsertFile('p1', 'data.bin', 'local replacement', false);
    await store.upsertFile('p1', 'main.tex', 'doc v2', false);

    const projectBeforePush = (await store.getProject('p1')) as ProjectData;
    const diff = computeLocalGitHubDiff(projectBeforePush, pull1.binding);
    expect(diff).toEqual({
      added: [],
      modified: ['main.tex'],
      deleted: [],
      conflictFiles: [],
      skippedLocalFiles: [],
      isDirty: true,
      dirtyCount: 1,
      suggestedCommitMessage: 'Update main.tex',
    });

    const pushed = await service.pushProject('p1', 'Edit main.tex');
    expect(client.createTreeCalls).toHaveLength(1);
    expect(client.createTreeCalls[0].entries.map((e) => [e.path, e.sha === null])).toEqual([
      ['main.tex', false],
    ]);
    expect(client.getBranchFiles('main')['fig.png']).toContain('git-lfs');
    expect(client.getBranchFiles('main')['main.tex']).toBe('doc v2');
    expect(pushed.binding.preservedRemotePaths).toEqual(['data.bin', 'fig.png']);

    // Remote later replaces both back with normal syncable blobs -> preservedRemotePaths cleared
    client.seedBranch('main', {
      'main.tex': 'doc v2',
      'fig.png': origPng,
      'data.bin': 'restored small data',
    });
    const pull2 = await service.pullProject('p1');
    expect(pull2.binding.preservedRemotePaths).toBeUndefined();
    expect((await bindingStore.get('p1'))?.preservedRemotePaths).toBeUndefined();
    expect(pull2.binding.syncedHashes['fig.png']).toBe(await sha256Hex(origPng));
    expect(pull2.binding.syncedHashes['data.bin']).toBe(await sha256Hex('restored small data'));
  });

  it('returns upToDate without downloading blobs when remoteHeadSha matches lastCommitSha', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' });
    await store.saveProject(await makeProject('p1', { 'main.tex': 'v1' }));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': await sha256Hex('v1') },
      lastSyncedAt: NOW - 1000,
    });

    const result = await service.pullProject('p1');
    expect(result.upToDate).toBe(true);
    expect(result.downloaded).toEqual([]);
    expect(client.getFileBytesCalls).toHaveLength(0);
  });
});

describe('github-sync pushProject', () => {
  it('blocks push when Conflict Copy exists, no local changes, no token, or remote is ahead', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' });
    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'v1',
        'main.conflict-20261229123456.tex': 'conflict',
      }),
    );
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': await sha256Hex('v1') },
      lastSyncedAt: NOW - 1000,
    });

    await expect(service.pushProject('p1', 'msg')).rejects.toThrow(/conflict/i);

    await store.deleteFile('p1', 'main.conflict-20261229123456.tex');
    await expect(service.pushProject('p1', 'msg')).rejects.toThrow(/no local changes/i);

    await store.upsertFile('p1', 'main.tex', 'v2', false);
    client.tokenPresent = false;
    await expect(service.pushProject('p1', 'msg')).rejects.toThrow(/PAT|token/i);

    client.tokenPresent = true;
    client.seedBranch('main', { 'main.tex': 'remote v2' });
    await expect(service.pushProject('p1', 'msg')).rejects.toThrow(/pull before you push/i);
  });

  it('handles non_fast_forward and protected_branch from updateBranchRef without mutating local files or lastCommitSha', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' });
    const origHash = await sha256Hex('v1');
    await store.saveProject(await makeProject('p1', { 'main.tex': 'v2' }));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': origHash },
      lastSyncedAt: NOW - 1000,
    });

    client.updateBranchRefError = new GitHubApiError('Update is not a fast forward', {
      status: 422,
      code: 'non_fast_forward',
    });
    await expect(service.pushProject('p1', 'update')).rejects.toThrow(/pull before you push/i);
    expect((await bindingStore.get('p1'))?.lastCommitSha).toBe(commit1);
    expect((await bindingStore.get('p1'))?.syncedHashes).toEqual({ 'main.tex': origHash });
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('v2');

    client.updateBranchRefError = new GitHubApiError('Protected branch update failed', {
      status: 403,
      code: 'protected_branch',
    });
    await expect(service.pushProject('p1', 'update')).rejects.toThrow(/new branch/i);
    expect((await bindingStore.get('p1'))?.lastCommitSha).toBe(commit1);
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('v2');
  });

  it('strictly preserves ignored files, LFS pointers, >10 MB files, and files outside Base Path on Push', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', {
      'README.md': 'outside',
      'paper/main.tex': 'v1',
      'paper/old.tex': 'to delete',
      'paper/.github/workflows/ci.yml': 'ci',
      'paper/.gitignore': '*.aux',
      'paper/data/lfs.bin':
        'version https://git-lfs.github.com/spec/v1\noid sha256:000\nsize 100\n',
      'paper/figures/huge.pdf': {
        mode: '100644',
        type: 'blob',
        sha: 'huge-blob',
        size: MAX_GITHUB_FILE_BYTES + 100,
      },
    });
    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'v2',
        'added.tex': 'added',
        '.gitignore': 'should not push',
      }),
    );
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'monorepo',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: commit1,
      syncedHashes: {
        'main.tex': await sha256Hex('v1'),
        'old.tex': await sha256Hex('to delete'),
      },
      lastSyncedAt: NOW - 1000,
    });

    const result = await service.pushProject('p1', 'Update paper');
    expect(client.createTreeCalls).toHaveLength(1);
    expect(client.createTreeCalls[0].baseTreeSha).toBe(commit1);
    expect(client.createTreeCalls[0].entries.map((e) => [e.path, e.sha === null])).toEqual([
      ['paper/added.tex', false],
      ['paper/main.tex', false],
      ['paper/old.tex', true],
    ]);

    const remoteFiles = client.getBranchFiles('main');
    expect(remoteFiles['README.md']).toBe('outside');
    expect(remoteFiles['paper/.github/workflows/ci.yml']).toBe('ci');
    expect(remoteFiles['paper/.gitignore']).toBe('*.aux');
    expect(remoteFiles['paper/data/lfs.bin']).toContain('git-lfs');
    expect(remoteFiles['paper/old.tex']).toBeUndefined();
    expect(remoteFiles['paper/main.tex']).toBe('v2');
    expect(remoteFiles['paper/added.tex']).toBe('added');

    expect(result.added).toEqual(['added.tex']);
    expect(result.modified).toEqual(['main.tex']);
    expect(result.deleted).toEqual(['old.tex']);
    expect(result.binding.lastCommitSha).toBe(result.commitSha);
  });

  it('never uploads locally-sourced >10 MB or LFS-pointer files in standard Push or empty-repo bootstrap and leaves project clean', async () => {
    const lfsPointer =
      'version https://git-lfs.github.com/spec/v1\noid sha256:1234567890abcdef\nsize 5000000\n';
    const oversizedBytes = new Uint8Array(MAX_GITHUB_FILE_BYTES + 1);

    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', {
      'main.tex': 'v1',
      'fig.pdf': 'small synced pdf',
    });
    const syncedFigHash = await sha256Hex('small synced pdf');
    await store.saveProject(
      await makeProject('p1', {
        'main.tex': 'v2',
        'fig.pdf': lfsPointer,
        'local-big.bin': oversizedBytes,
        'local-lfs.bin': lfsPointer,
      }),
    );
    const binding: GitHubRepositoryBinding = {
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: {
        'main.tex': await sha256Hex('v1'),
        'fig.pdf': syncedFigHash,
      },
      lastSyncedAt: NOW - 1000,
    };
    await bindingStore.put(binding);

    const projectBefore = await store.getProject('p1');
    const diffBefore = computeLocalGitHubDiff(projectBefore as ProjectData, binding);
    expect(diffBefore).toEqual({
      added: [],
      modified: ['main.tex'],
      deleted: [],
      conflictFiles: [],
      skippedLocalFiles: [
        { path: 'fig.pdf', reason: 'lfs' },
        { path: 'local-big.bin', reason: 'too-large' },
        { path: 'local-lfs.bin', reason: 'lfs' },
      ],
      isDirty: true,
      dirtyCount: 1,
      suggestedCommitMessage: 'Update main.tex',
    });

    const pushed = await service.pushProject('p1', 'Update main.tex');
    expect(client.createBlobCount).toBe(1);
    expect(client.createTreeCalls[0].entries.map((e) => [e.path, e.sha === null])).toEqual([
      ['main.tex', false],
    ]);
    expect(client.getBranchFiles('main')['fig.pdf']).toBe('small synced pdf');
    expect(client.getBranchFiles('main')['local-big.bin']).toBeUndefined();
    expect(client.getBranchFiles('main')['local-lfs.bin']).toBeUndefined();

    const projectAfter = await store.getProject('p1');
    const diffAfter = computeLocalGitHubDiff(projectAfter as ProjectData, pushed.binding);
    expect(diffAfter.isDirty).toBe(false);
    expect(diffAfter.dirtyCount).toBe(0);

    // Calling pushProject when only oversized/LFS local files exist throws with skipped paths
    await expect(service.pushProject('p1', 'Retry')).rejects.toThrow(
      /local-big\.bin.*local-lfs\.bin/,
    );

    // Empty-repo bootstrap must also skip oversized/LFS files even if they sort before main.tex
    const boot = setup();
    boot.client.emptyRepo = true;
    await boot.store.saveProject(
      await makeProject('p2', {
        'a-big.bin': oversizedBytes,
        'b-lfs.bin': lfsPointer,
        'main.tex': 'hello',
      }),
    );
    await boot.bindingStore.put({
      projectId: 'p2',
      owner: 'octocat',
      repo: 'fresh',
      branch: 'main',
      basePath: '',
      lastCommitSha: null,
      syncedHashes: {},
      lastSyncedAt: null,
    });

    const bootResult = await boot.service.pushProject('p2', 'Init');
    expect(boot.client.putContentsCalls.map((c) => c.repoPath)).toEqual(['main.tex']);
    expect(boot.client.createBlobCount).toBe(0);
    expect(boot.client.createCommitCalls).toHaveLength(0);
    expect(bootResult.added).toEqual(['main.tex']);
    expect(boot.client.getBranchFiles('main')['a-big.bin']).toBeUndefined();
    expect(boot.client.getBranchFiles('main')['b-lfs.bin']).toBeUndefined();
  });

  it('bootstraps empty repo with putContentsFile for first file and 1 atomic commit for remaining files', async () => {
    const { store, bindingStore, client, service } = setup();
    client.emptyRepo = true;
    await store.saveProject(
      await makeProject('p1', {
        'a.tex': 'A',
        'b.tex': 'B',
        'c.tex': 'C',
      }),
    );
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'new-repo',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: null,
      syncedHashes: {},
      lastSyncedAt: null,
    });

    const multi = await service.pushProject('p1', 'Initial import');
    expect(client.putContentsCalls).toHaveLength(1);
    expect(client.putContentsCalls[0].repoPath).toBe('paper/a.tex');
    expect(client.createCommitCalls).toHaveLength(1);
    expect(client.createTreeCalls[0].entries.map((e) => e.path)).toEqual([
      'paper/b.tex',
      'paper/c.tex',
    ]);
    expect(multi.binding.lastCommitSha).toBe(multi.commitSha);
    expect(Object.keys(multi.binding.syncedHashes).sort()).toEqual(['a.tex', 'b.tex', 'c.tex']);

    // Single-file empty repo bootstrap stops after 1 commit
    const second = setup();
    second.client.emptyRepo = true;
    await second.store.saveProject(await makeProject('p2', { 'main.tex': 'only one' }));
    await second.bindingStore.put({
      projectId: 'p2',
      owner: 'octocat',
      repo: 'single',
      branch: 'main',
      basePath: '',
      lastCommitSha: null,
      syncedHashes: {},
      lastSyncedAt: null,
    });
    const single = await second.service.pushProject('p2', 'Init single');
    expect(second.client.putContentsCalls).toHaveLength(1);
    expect(second.client.createCommitCalls).toHaveLength(0);
    expect(single.binding.lastCommitSha).toBe(single.commitSha);
  });

  it('bounds concurrent blob uploads to 6 and rejects blank commit messages', async () => {
    const { store, bindingStore, client, service } = setup();
    client.blobDelayMs = 10;
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' });
    const files: Record<string, string> = { 'main.tex': 'v1' };
    for (let i = 0; i < 10; i += 1) {
      files[`sec-${i}.tex`] = `section ${i}`;
    }
    await store.saveProject(await makeProject('p1', files));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': await sha256Hex('v1') },
      lastSyncedAt: NOW - 1000,
    });

    await expect(service.pushProject('p1', '   ')).rejects.toThrow(/commit message/i);

    const pushed = await service.pushProject('p1', 'Add 10 sections');
    expect(pushed.added).toHaveLength(10);
    expect(client.maxActiveBlobUploads).toBeLessThanOrEqual(6);
    expect(client.maxActiveBlobUploads).toBeGreaterThan(1);
  });
});

describe('github-sync branches, status, and unlink', () => {
  it('createBranch preserves uncommitted local edits and rejects empty repos', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' });
    await store.saveProject(await makeProject('p1', { 'main.tex': 'v2 local edit' }));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': await sha256Hex('v1') },
      lastSyncedAt: NOW - 1000,
    });

    const updated = await service.createBranch('p1', 'feat/intro');
    expect(client.createBranchCalls).toEqual([{ newBranch: 'feat/intro', fromSha: commit1 }]);
    expect(updated.branch).toBe('feat/intro');
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('v2 local edit');

    // User can push local edit immediately to the new branch
    const pushed = await service.pushProject('p1', 'Draft intro');
    expect(client.getBranchFiles('feat/intro')['main.tex']).toBe('v2 local edit');
    expect(client.getBranchFiles('main')['main.tex']).toBe('v1');
    expect(pushed.binding.branch).toBe('feat/intro');

    // Empty repo rejects createBranch
    await bindingStore.put({
      projectId: 'p-empty',
      owner: 'octocat',
      repo: 'empty',
      branch: 'main',
      basePath: '',
      lastCommitSha: null,
      syncedHashes: {},
      lastSyncedAt: null,
    });
    await expect(service.createBranch('p-empty', 'feat/x')).rejects.toThrow(/empty/i);
  });

  it('switchBranch guards dirty/conflict states unless discardLocalChanges is true', async () => {
    const { store, bindingStore, client, service } = setup();
    const mainSha = client.seedBranch('main', { 'main.tex': 'main doc' });
    const draftSha = client.seedBranch('draft', { 'draft.tex': 'draft doc' });

    await store.saveProject(await makeProject('p1', { 'main.tex': 'dirty edit' }));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: mainSha,
      syncedHashes: { 'main.tex': await sha256Hex('main doc') },
      lastSyncedAt: NOW - 1000,
    });

    await expect(service.switchBranch('p1', 'draft')).rejects.toThrow(/discard|push|new branch/i);

    await store.upsertFile('p1', 'main.conflict-20261229123456.tex', 'c', false);
    await expect(service.switchBranch('p1', 'draft')).rejects.toThrow(/conflict/i);

    const switched = await service.switchBranch('p1', 'draft', { discardLocalChanges: true });
    expect(switched.binding.branch).toBe('draft');
    expect(switched.binding.lastCommitSha).toBe(draftSha);
    expect(switched.reDetectedMainFile).toBe('draft.tex');
    expect(switched.downloaded).toEqual(['draft.tex']);
    expect(switched.deletedLocal).toEqual(['main.conflict-20261229123456.tex', 'main.tex']);

    const project = await store.getProject('p1');
    expect(Object.keys(project?.files ?? {})).toEqual(['draft.tex']);
    expect(project?.meta.mainFile).toBe('draft.tex');
  });

  it('checkRemoteStatus sends ETag, handles 304, detects remote-ahead, and unlinkProject keeps local files', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' }, { etag: '"etag-v1"' });
    await store.saveProject(await makeProject('p1', { 'main.tex': 'v1' }));
    await bindingStore.put({
      projectId: 'p1',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': await sha256Hex('v1') },
      lastSyncedAt: NOW - 1000,
      lastRefEtag: '"etag-v1"',
      lastCheckedRemoteSha: commit1,
    });

    const unchanged = await service.checkRemoteStatus('p1');
    expect(client.receivedRefEtags[0]).toBe('"etag-v1"');
    expect(unchanged).toEqual({
      remoteHeadSha: commit1,
      remoteAhead: false,
      notModified: true,
      etag: '"etag-v1"',
      checkedAt: NOW,
    });

    const commit2 = client.seedBranch('main', { 'main.tex': 'v2' }, { etag: '"etag-v2"' });
    const ahead = await service.checkRemoteStatus('p1');
    expect(ahead).toEqual({
      remoteHeadSha: commit2,
      remoteAhead: true,
      notModified: false,
      etag: '"etag-v2"',
      checkedAt: NOW,
    });
    expect((await bindingStore.get('p1'))?.lastCheckedRemoteSha).toBe(commit2);
    expect((await bindingStore.get('p1'))?.lastRefEtag).toBe('"etag-v2"');

    await service.unlinkProject('p1');
    expect(await bindingStore.get('p1')).toBeNull();
    expect((await store.getProject('p1'))?.files['main.tex'].content).toBe('v1');
  });

  it('rolls back local project files when bindingStore.put fails in linkProject, pullProject, and switchBranch', async () => {
    const { store, bindingStore, client, service } = setup();
    const origContent = '\\documentclass{article}\nLocal original\n';
    const origHash = await sha256Hex(origContent);
    const baseProject = await makeProject(
      'p-rollback',
      { 'main.tex': origContent, 'local.tex': 'keep me' },
      { mainFile: 'main.tex' },
    );

    const origPut = bindingStore.put.bind(bindingStore);

    // 1. linkProject rollback
    await store.saveProject(baseProject);
    client.seedBranch('main', {
      'main.tex': 'remote main content',
      'remote.tex': 'remote added file',
    });
    bindingStore.put = async () => {
      throw new Error('binding write failed on link');
    };
    await expect(
      service.linkProject({
        projectId: 'p-rollback',
        owner: 'octocat',
        repo: 'thesis',
        branch: 'main',
      }),
    ).rejects.toThrow('binding write failed on link');
    const afterFailedLink = await store.getProject('p-rollback');
    expect(afterFailedLink?.meta.mainFile).toBe('main.tex');
    expect(Object.keys(afterFailedLink?.files ?? {}).sort()).toEqual(['local.tex', 'main.tex']);
    expect(afterFailedLink?.files['main.tex'].content).toBe(origContent);
    expect(afterFailedLink?.files['main.tex'].hash).toBe(origHash);

    // 2. pullProject rollback
    bindingStore.put = origPut;
    const commit1 = client.seedBranch('main', {
      'main.tex': origContent,
      'local.tex': 'keep me',
    });
    await bindingStore.put({
      projectId: 'p-rollback',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': origHash, 'local.tex': await sha256Hex('keep me') },
      lastSyncedAt: NOW - 1000,
    });
    client.seedBranch('main', {
      'main.tex': 'remote updated',
      'brand-new.tex': 'new remote file',
    });
    bindingStore.put = async () => {
      throw new Error('binding write failed on pull');
    };
    await expect(service.pullProject('p-rollback')).rejects.toThrow('binding write failed on pull');
    const afterFailedPull = await store.getProject('p-rollback');
    expect(afterFailedPull?.meta.mainFile).toBe('main.tex');
    expect(Object.keys(afterFailedPull?.files ?? {}).sort()).toEqual(['local.tex', 'main.tex']);
    expect(afterFailedPull?.files['main.tex'].content).toBe(origContent);

    // 3. switchBranch rollback
    client.seedBranch('alt', { 'alt.tex': 'alternate branch doc' });
    await expect(service.switchBranch('p-rollback', 'alt')).rejects.toThrow(
      'binding write failed on pull',
    );
    const afterFailedSwitch = await store.getProject('p-rollback');
    expect(afterFailedSwitch?.meta.mainFile).toBe('main.tex');
    expect(Object.keys(afterFailedSwitch?.files ?? {}).sort()).toEqual(['local.tex', 'main.tex']);
    expect(afterFailedSwitch?.files['main.tex'].content).toBe(origContent);
    bindingStore.put = origPut;
  });

  it('formats 401, rate-limit, and 404 push errors with actionable messages while preserving rateLimitResetAt', async () => {
    const { store, bindingStore, client, service } = setup();
    const commit1 = client.seedBranch('main', { 'main.tex': 'v1' });
    await store.saveProject(await makeProject('p-err', { 'main.tex': 'v2' }));
    await bindingStore.put({
      projectId: 'p-err',
      owner: 'octocat',
      repo: 'thesis',
      branch: 'main',
      basePath: '',
      lastCommitSha: commit1,
      syncedHashes: { 'main.tex': await sha256Hex('v1') },
      lastSyncedAt: NOW - 1000,
    });

    client.updateBranchRefError = new GitHubApiError('Bad credentials', {
      status: 401,
      code: 'unauthorized',
    });
    await expect(service.pushProject('p-err', 'msg')).rejects.toMatchObject({
      code: 'unauthorized',
      message: expect.stringMatching(/GitHub account/i),
    });

    const resetAt = Date.UTC(2026, 11, 29, 16, 45, 0);
    client.updateBranchRefError = new GitHubApiError('rate limit exceeded', {
      status: 429,
      code: 'rate_limited',
      rateLimitResetAt: resetAt,
    });
    await expect(service.pushProject('p-err', 'msg')).rejects.toMatchObject({
      code: 'rate_limited',
      rateLimitResetAt: resetAt,
      message: expect.stringMatching(/rate limit.*try again after/i),
    });

    client.updateBranchRefError = new GitHubApiError('Not Found', {
      status: 404,
      code: 'not_found',
    });
    await expect(service.pushProject('p-err', 'msg')).rejects.toMatchObject({
      code: 'not_found',
      message: expect.stringMatching(/Base Path.*not found/i),
    });
  });

  it('imports an empty repository by seeding a starter project ready for first Push bootstrap', async () => {
    const { store, bindingStore, client, service } = setup();
    client.emptyRepo = true;

    const imported = await service.importRepository({
      owner: 'octocat',
      repo: 'brand-new-paper',
      branch: '',
      basePath: 'paper',
    });

    expect(imported.meta.name).toBe('paper');
    expect(imported.importedFiles).toEqual(['main.tex']);
    expect(imported.binding).toMatchObject({
      owner: 'octocat',
      repo: 'brand-new-paper',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: null,
      syncedHashes: {},
    });

    const saved = await store.getProject(imported.meta.id);
    expect(saved?.files['main.tex']).toBeDefined();
    expect(await bindingStore.get(imported.meta.id)).toEqual(imported.binding);

    const pushed = await service.pushProject(imported.meta.id, 'Initial paper commit');
    expect(pushed.commitSha).toBeTruthy();
    expect(client.putContentsCalls).toHaveLength(1);
    expect(client.putContentsCalls[0]?.repoPath).toBe('paper/main.tex');
  });

  it('creates a starter project for a missing Base Path when createIfMissingBasePath is true and pushes without touching other folders', async () => {
    const { store, bindingStore, client, service } = setup();
    const headSha = client.seedBranch('main', {
      'README.md': '# Personal LaTeX Vault',
      'cv/cv.tex': '\\documentclass{article}\\begin{document}CV\\end{document}',
    });

    await expect(
      service.importRepository({
        owner: 'octocat',
        repo: 'latex-vault',
        branch: 'main',
        basePath: 'paper',
      }),
    ).rejects.toThrow('Base Path "paper" was not found on branch "main".');

    const created = await service.importRepository({
      owner: 'octocat',
      repo: 'latex-vault',
      branch: 'main',
      basePath: 'paper',
      createIfMissingBasePath: true,
    });

    expect(created.meta.name).toBe('paper');
    expect(created.importedFiles).toEqual(['main.tex']);
    expect(created.binding).toMatchObject({
      owner: 'octocat',
      repo: 'latex-vault',
      branch: 'main',
      basePath: 'paper',
      lastCommitSha: headSha,
      syncedHashes: {},
      lastSyncedAt: null,
    });

    const saved = await store.getProject(created.meta.id);
    expect(saved?.files['main.tex']).toBeDefined();
    expect(await bindingStore.get(created.meta.id)).toEqual(created.binding);

    const pushed = await service.pushProject(created.meta.id, 'Add paper starter');
    expect(pushed.commitSha).not.toBe(headSha);
    const remoteFiles = client.getBranchFiles('main');
    expect(remoteFiles['README.md']).toBeDefined();
    expect(remoteFiles['cv/cv.tex']).toBeDefined();
    expect(remoteFiles['paper/main.tex']).toBeDefined();
  });
});
