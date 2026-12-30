import { sha256Hex } from '@texys/compiler-core';
import type { ProjectData, ProjectFileEntry, ProjectStore } from '../store/project-db.js';
import type { GitHubBindingConflict, GitHubBindingStore } from './github-binding-store.js';
import type { GitHubClient, GitHubScopedTreeResult } from './github-client.js';
import {
  classifyGitHubTreeEntry,
  formatGitHubErrorMessage,
  isIgnoredGitHubPath,
  isLfsPointerBytes,
  MAX_GITHUB_FILE_BYTES,
  MAX_GITHUB_FILE_COUNT,
  MAX_GITHUB_TOTAL_BYTES,
  normalizeBasePath,
  scopeRepoPath,
} from './github-config.js';
import {
  GitHubApiError,
  type GitHubImportResult,
  type GitHubLinkResult,
  type GitHubLocalDiff,
  type GitHubPullResult,
  type GitHubPushResult,
  type GitHubRemoteStatus,
  type GitHubRepositoryBinding,
  type GitHubSkippedFile,
  type GitHubTreeEntry,
} from './github-types.js';
import { createBlankProject, createProjectId } from './project-actions.js';
import {
  decodeProjectFileBytes,
  detectProjectEngine,
  detectProjectMainFile,
} from './project-detect.js';
import { isConflictFilePath } from './project-sync-status.js';
import { makeConflictPath } from './sync-planner.js';

const BLOB_CONCURRENCY = 6;
const MAX_TOTAL_MB = Math.round(MAX_GITHUB_TOTAL_BYTES / (1024 * 1024));
const INVALID_BRANCH_CHAR_RE = /[\s~^:?*[\\\0]/;
const MAX_LFS_POINTER_CHARS = 1024;
const textEncoder = new TextEncoder();

export interface GitHubSyncService {
  checkRemoteStatus(projectId: string): Promise<GitHubRemoteStatus>;
  importRepository(input: {
    owner: string;
    repo: string;
    branch: string;
    basePath?: string;
    projectName?: string;
    createIfMissingBasePath?: boolean;
  }): Promise<GitHubImportResult>;
  linkProject(input: {
    projectId: string;
    owner: string;
    repo: string;
    branch: string;
    basePath?: string;
  }): Promise<GitHubLinkResult>;
  pullProject(projectId: string): Promise<GitHubPullResult>;
  pushProject(projectId: string, commitMessage: string): Promise<GitHubPushResult>;
  createBranch(projectId: string, newBranch: string): Promise<GitHubRepositoryBinding>;
  switchBranch(
    projectId: string,
    targetBranch: string,
    options?: { discardLocalChanges?: boolean },
  ): Promise<GitHubPullResult>;
  unlinkProject(projectId: string): Promise<void>;
}

export interface GitHubSyncServiceOptions {
  store: ProjectStore;
  bindingStore: GitHubBindingStore;
  client: GitHubClient;
  now?: () => number;
}

interface ScopedRemoteFiles {
  basePathExists: boolean;
  files: Record<string, ProjectFileEntry>;
  skippedFiles: GitHubSkippedFile[];
  skippedPaths: Set<string>;
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function cloneFileEntry(entry: ProjectFileEntry): ProjectFileEntry {
  return {
    content: entry.content instanceof Uint8Array ? new Uint8Array(entry.content) : entry.content,
    hash: entry.hash,
    isBinary: entry.isBinary,
  };
}

function cloneProjectData(project: ProjectData): ProjectData {
  const files: Record<string, ProjectFileEntry> = {};
  for (const [path, entry] of Object.entries(project.files)) {
    files[path] = cloneFileEntry(entry);
  }
  return {
    meta: { ...project.meta },
    files,
  };
}

function formatTargetLabel(owner: string, repo: string, branch: string, basePath: string): string {
  return basePath ? `${owner}/${repo}@${branch}:${basePath}` : `${owner}/${repo}@${branch}`;
}

function requireValidBasePath(raw: string | undefined): string {
  const normalized = normalizeBasePath(raw ?? '');
  if (normalized.basePath === null) {
    throw new Error(normalized.error ?? 'Invalid Base Path.');
  }
  return normalized.basePath;
}

function validateBranchName(raw: string): string {
  const branch = raw.trim();
  if (
    !branch ||
    branch.startsWith('/') ||
    branch.endsWith('/') ||
    branch.startsWith('.') ||
    branch.endsWith('.') ||
    branch.endsWith('.lock') ||
    branch.includes('//') ||
    branch.includes('..') ||
    branch.includes('@{') ||
    INVALID_BRANCH_CHAR_RE.test(branch)
  ) {
    throw new Error(`Invalid branch name "${raw}".`);
  }
  return branch;
}

function formatBindingConflictError(
  conflict: GitHubBindingConflict,
  owner: string,
  repo: string,
  branch: string,
  basePath: string,
): Error {
  const label = formatTargetLabel(owner, repo, branch, basePath);
  if (conflict.kind === 'exact') {
    return new Error(
      `"${label}" is already bound to local project "${conflict.existing.projectId}".`,
    );
  }
  const existingLabel = formatTargetLabel(
    conflict.existing.owner,
    conflict.existing.repo,
    conflict.existing.branch,
    conflict.existing.basePath,
  );
  return new Error(
    `Base Path for "${label}" overlaps existing binding "${existingLabel}" on project "${conflict.existing.projectId}".`,
  );
}

function formatSkippedFilesWarning(skippedFiles: readonly GitHubSkippedFile[]): string | undefined {
  const warned = skippedFiles.filter(
    (entry) => entry.reason === 'lfs' || entry.reason === 'too-large',
  );
  if (warned.length === 0) return undefined;
  const paths = warned.map((entry) => entry.path);
  return `Skipped ${paths.length} file${paths.length === 1 ? '' : 's'} (LFS pointer or > 10 MB): ${paths.join(', ')}.`;
}

function buildUpdatedBinding(
  base: GitHubRepositoryBinding,
  patch: {
    branch?: string;
    lastCommitSha: string | null;
    syncedHashes: Record<string, string>;
    lastSyncedAt: number | null;
    lastRefEtag?: string;
    lastCheckedRemoteSha: string | null;
    preservedRemotePaths?: readonly string[];
  },
): GitHubRepositoryBinding {
  const preservedRemotePaths =
    patch.preservedRemotePaths !== undefined
      ? patch.preservedRemotePaths
      : base.preservedRemotePaths;
  return {
    projectId: base.projectId,
    owner: base.owner,
    repo: base.repo,
    branch: patch.branch ?? base.branch,
    basePath: base.basePath,
    lastCommitSha: patch.lastCommitSha,
    syncedHashes: { ...patch.syncedHashes },
    lastSyncedAt: patch.lastSyncedAt,
    ...(patch.lastRefEtag ? { lastRefEtag: patch.lastRefEtag } : {}),
    lastCheckedRemoteSha: patch.lastCheckedRemoteSha,
    ...(preservedRemotePaths && preservedRemotePaths.length > 0
      ? { preservedRemotePaths: [...preservedRemotePaths] }
      : {}),
  };
}

function formatPushError(error: unknown): unknown {
  if (!(error instanceof GitHubApiError)) return error;
  if (
    error.code === 'non_fast_forward' ||
    error.code === 'protected_branch' ||
    error.code === 'forbidden' ||
    error.code === 'unauthorized' ||
    error.code === 'rate_limited' ||
    error.code === 'not_found'
  ) {
    const fallbackStatus =
      error.code === 'non_fast_forward'
        ? 422
        : error.code === 'unauthorized'
          ? 401
          : error.code === 'rate_limited'
            ? 429
            : error.code === 'not_found'
              ? 404
              : 403;
    return new GitHubApiError(formatGitHubErrorMessage(error, { action: 'push' }), {
      status: error.status || fallbackStatus,
      code: error.code,
      ...(error.rateLimitResetAt !== undefined ? { rateLimitResetAt: error.rateLimitResetAt } : {}),
      cause: error,
    });
  }
  return error;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let aborted = false;

  async function runWorker(): Promise<void> {
    while (!aborted) {
      const index = nextIndex;
      if (index >= items.length) return;
      nextIndex += 1;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        aborted = true;
        throw error;
      }
    }
  }

  const workerCount = Math.min(Math.max(1, limit), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

function isOversizedOrLfsEntry(entry: ProjectFileEntry): 'too-large' | 'lfs' | null {
  const { content } = entry;
  if (typeof content !== 'string') {
    if (content.byteLength > MAX_GITHUB_FILE_BYTES) return 'too-large';
    if (isLfsPointerBytes(content)) return 'lfs';
    return null;
  }
  if (content.length > MAX_GITHUB_FILE_BYTES) return 'too-large';
  if (content.length * 3 > MAX_GITHUB_FILE_BYTES) {
    if (textEncoder.encode(content).byteLength > MAX_GITHUB_FILE_BYTES) return 'too-large';
  }
  if (content.length > 0 && content.length <= MAX_LFS_POINTER_CHARS) {
    if (isLfsPointerBytes(textEncoder.encode(content))) return 'lfs';
  }
  return null;
}

function listPreservedLocalOversizedOrLfs(project: ProjectData): string[] {
  const skipped: string[] = [];
  for (const path of Object.keys(project.files)) {
    if (isConflictFilePath(path) || isIgnoredGitHubPath(path)) continue;
    if (isOversizedOrLfsEntry(project.files[path]) !== null) {
      skipped.push(path);
    }
  }
  return skipped.sort(compareStrings);
}

function buildSyncedHashes(files: Record<string, ProjectFileEntry>): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const path of Object.keys(files).sort(compareStrings)) {
    if (
      isConflictFilePath(path) ||
      isIgnoredGitHubPath(path) ||
      isOversizedOrLfsEntry(files[path]) !== null
    ) {
      continue;
    }
    hashes[path] = files[path].hash;
  }
  return hashes;
}

function assertTreeNotTruncated(tree: GitHubScopedTreeResult): void {
  if (tree.truncated) {
    throw new GitHubApiError(
      'Repository tree is too large and was truncated by GitHub. Narrow your Base Path and try again.',
      { status: 200, code: 'truncated_tree' },
    );
  }
}

async function loadScopedRemoteFiles(
  client: GitHubClient,
  owner: string,
  repo: string,
  commitSha: string,
  basePath: string,
  preResolvedTree?: GitHubScopedTreeResult,
): Promise<ScopedRemoteFiles> {
  const tree =
    preResolvedTree ?? (await client.resolveScopedTree(owner, repo, commitSha, basePath));
  assertTreeNotTruncated(tree);

  if (!tree.basePathExists) {
    return {
      basePathExists: false,
      files: {},
      skippedFiles: [],
      skippedPaths: new Set(),
    };
  }

  const syncCandidates: GitHubTreeEntry[] = [];
  const skippedFiles: GitHubSkippedFile[] = [];
  const skippedPaths = new Set<string>();
  let estimatedTotalBytes = 0;

  for (const entry of tree.entries) {
    const classification = classifyGitHubTreeEntry(entry);
    if (classification === 'ignored') {
      if (entry.type !== 'tree' && entry.mode !== '040000') {
        skippedFiles.push({ path: entry.path, reason: 'ignored' });
        skippedPaths.add(entry.path);
      }
      continue;
    }
    if (classification === 'too-large') {
      skippedFiles.push({
        path: entry.path,
        reason: 'too-large',
        ...(entry.size !== undefined ? { size: entry.size } : {}),
      });
      skippedPaths.add(entry.path);
      continue;
    }
    syncCandidates.push(entry);
    estimatedTotalBytes += entry.size ?? 0;
  }

  if (syncCandidates.length > MAX_GITHUB_FILE_COUNT) {
    throw new Error(
      `Repository folder contains ${syncCandidates.length} files, exceeding the ${MAX_GITHUB_FILE_COUNT}-file limit. Narrow your Base Path and try again.`,
    );
  }
  if (estimatedTotalBytes > MAX_GITHUB_TOTAL_BYTES) {
    throw new Error(
      `Repository folder exceeds the ${MAX_TOTAL_MB} MB total size limit. Narrow your Base Path and try again.`,
    );
  }

  const downloaded = await mapWithConcurrency(syncCandidates, BLOB_CONCURRENCY, async (entry) => {
    const bytes = await client.getFileBytes({
      owner,
      repo,
      commitSha,
      repoPath: scopeRepoPath(basePath, entry.path),
      blobSha: entry.sha,
    });
    return { entry, bytes };
  });

  const files: Record<string, ProjectFileEntry> = {};
  let actualTotalBytes = 0;

  for (const { entry, bytes } of downloaded) {
    if (bytes.byteLength > MAX_GITHUB_FILE_BYTES) {
      skippedFiles.push({ path: entry.path, reason: 'too-large', size: bytes.byteLength });
      skippedPaths.add(entry.path);
      continue;
    }
    if (isLfsPointerBytes(bytes)) {
      skippedFiles.push({ path: entry.path, reason: 'lfs', size: bytes.byteLength });
      skippedPaths.add(entry.path);
      continue;
    }
    actualTotalBytes += bytes.byteLength;
    if (actualTotalBytes > MAX_GITHUB_TOTAL_BYTES) {
      throw new Error(
        `Repository folder exceeds the ${MAX_TOTAL_MB} MB total size limit. Narrow your Base Path and try again.`,
      );
    }
    const decoded = decodeProjectFileBytes(entry.path, bytes);
    files[entry.path] = {
      content: decoded.content,
      hash: await sha256Hex(decoded.content),
      isBinary: decoded.isBinary,
    };
  }

  skippedFiles.sort((a, b) => compareStrings(a.path, b.path));
  return { basePathExists: true, files, skippedFiles, skippedPaths };
}

function reconcileRemoteIntoLocal(input: {
  localFiles: Record<string, ProjectFileEntry>;
  remoteFiles: Record<string, ProjectFileEntry>;
  skippedPaths: ReadonlySet<string>;
  baseHashes: Record<string, string>;
  now: number;
}): {
  nextFiles: Record<string, ProjectFileEntry>;
  nextSyncedHashes: Record<string, string>;
  preservedRemotePaths: string[];
  downloaded: string[];
  deletedLocal: string[];
  conflictCopies: Array<{ fromPath: string; toPath: string }>;
} {
  const { localFiles, remoteFiles, skippedPaths, baseHashes, now } = input;
  const nextFiles: Record<string, ProjectFileEntry> = {};
  for (const [path, entry] of Object.entries(localFiles)) {
    nextFiles[path] = cloneFileEntry(entry);
  }

  const nextSyncedHashes: Record<string, string> = {};
  const preservedRemotePaths = [...skippedPaths].sort(compareStrings);
  const downloaded: string[] = [];
  const deletedLocal: string[] = [];
  const conflictCopies: Array<{ fromPath: string; toPath: string }> = [];

  const existingPaths = new Set([...Object.keys(localFiles), ...Object.keys(remoteFiles)]);
  const allPaths = [...existingPaths].sort(compareStrings);

  for (const path of allPaths) {
    const local = localFiles[path];
    const remote = remoteFiles[path];
    const hasBase = Object.hasOwn(baseHashes, path);
    const base = hasBase ? baseHashes[path] : undefined;

    if (skippedPaths.has(path)) {
      continue;
    }

    if (isConflictFilePath(path) && local && !remote) {
      continue;
    }

    if (isIgnoredGitHubPath(path) && local && !remote) {
      continue;
    }

    if (local && remote) {
      if (local.hash === remote.hash) {
        if (!isConflictFilePath(path) && !isIgnoredGitHubPath(path)) {
          nextSyncedHashes[path] = local.hash;
        }
      } else if (base !== undefined && local.hash === base && remote.hash !== base) {
        nextFiles[path] = cloneFileEntry(remote);
        downloaded.push(path);
        if (!isConflictFilePath(path) && !isIgnoredGitHubPath(path)) {
          nextSyncedHashes[path] = remote.hash;
        }
      } else if (base !== undefined && remote.hash === base && local.hash !== base) {
        // Keep local edits dirty for the next Push by preserving base hash.
        if (!isConflictFilePath(path) && !isIgnoredGitHubPath(path)) {
          nextSyncedHashes[path] = base;
        }
      } else {
        const toPath = makeConflictPath(path, existingPaths, now);
        existingPaths.add(toPath);
        conflictCopies.push({ fromPath: path, toPath });
        nextFiles[toPath] = cloneFileEntry(local);
        nextFiles[path] = cloneFileEntry(remote);
        downloaded.push(path);
        if (!isConflictFilePath(path) && !isIgnoredGitHubPath(path)) {
          nextSyncedHashes[path] = remote.hash;
        }
      }
    } else if (local) {
      if (base !== undefined && local.hash === base) {
        delete nextFiles[path];
        deletedLocal.push(path);
      }
      // Otherwise keep local-only or locally modified file untracked so next Push uploads it.
    } else if (remote) {
      if (base !== undefined && remote.hash === base) {
        // Keep local deletion dirty for the next Push by preserving base hash.
        if (!isConflictFilePath(path) && !isIgnoredGitHubPath(path)) {
          nextSyncedHashes[path] = base;
        }
      } else {
        nextFiles[path] = cloneFileEntry(remote);
        downloaded.push(path);
        if (!isConflictFilePath(path) && !isIgnoredGitHubPath(path)) {
          nextSyncedHashes[path] = remote.hash;
        }
      }
    }
  }

  downloaded.sort(compareStrings);
  deletedLocal.sort(compareStrings);
  conflictCopies.sort((a, b) => compareStrings(a.fromPath, b.fromPath));

  return {
    nextFiles,
    nextSyncedHashes,
    preservedRemotePaths,
    downloaded,
    deletedLocal,
    conflictCopies,
  };
}

/**
 * Computes local changes relative to a Repository Binding's baseline with zero network calls.
 */
export function computeLocalGitHubDiff(
  project: ProjectData,
  binding: GitHubRepositoryBinding,
): GitHubLocalDiff {
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  const conflictFiles: string[] = [];
  const skippedLocalFiles: GitHubSkippedFile[] = [];
  const preservedRemoteSet = new Set(binding.preservedRemotePaths ?? []);

  for (const path of Object.keys(project.files)) {
    if (isConflictFilePath(path)) {
      conflictFiles.push(path);
      continue;
    }
    if (isIgnoredGitHubPath(path)) {
      continue;
    }
    const oversizedOrLfs = isOversizedOrLfsEntry(project.files[path]);
    if (oversizedOrLfs !== null) {
      skippedLocalFiles.push({ path, reason: oversizedOrLfs });
      continue;
    }
    if (preservedRemoteSet.has(path)) {
      continue;
    }
    if (!Object.hasOwn(binding.syncedHashes, path)) {
      added.push(path);
    } else if (project.files[path].hash !== binding.syncedHashes[path]) {
      modified.push(path);
    }
  }

  for (const path of Object.keys(binding.syncedHashes)) {
    if (isConflictFilePath(path) || isIgnoredGitHubPath(path) || preservedRemoteSet.has(path)) {
      continue;
    }
    if (!Object.hasOwn(project.files, path)) {
      deleted.push(path);
    }
  }

  added.sort(compareStrings);
  modified.sort(compareStrings);
  deleted.sort(compareStrings);
  conflictFiles.sort(compareStrings);
  skippedLocalFiles.sort((a, b) => compareStrings(a.path, b.path));

  const dirtyCount = added.length + modified.length + deleted.length;
  const isDirty = dirtyCount > 0;
  let suggestedCommitMessage = '';
  if (dirtyCount === 1) {
    const singlePath = added[0] ?? modified[0] ?? deleted[0];
    suggestedCommitMessage = `Update ${singlePath}`;
  } else if (dirtyCount > 1) {
    suggestedCommitMessage = `Update ${dirtyCount} files`;
  }

  return {
    added,
    modified,
    deleted,
    conflictFiles,
    skippedLocalFiles,
    isDirty,
    dirtyCount,
    suggestedCommitMessage,
  };
}

/**
 * Creates the GitHub synchronization service orchestrating ProjectStore, GitHubBindingStore, and GitHubClient.
 */
export function createGitHubSyncService(options: GitHubSyncServiceOptions): GitHubSyncService {
  const { store, bindingStore, client } = options;
  const getNow = options.now ?? (() => Date.now());

  async function requireBinding(projectId: string): Promise<GitHubRepositoryBinding> {
    const binding = await bindingStore.get(projectId);
    if (!binding) {
      throw new Error(`Project "${projectId}" is not linked to a GitHub repository.`);
    }
    return binding;
  }

  async function requireProject(projectId: string): Promise<ProjectData> {
    const project = await store.getProject(projectId);
    if (!project) {
      throw new Error(`Project not found: ${projectId}`);
    }
    return project;
  }

  async function checkRemoteStatus(projectId: string): Promise<GitHubRemoteStatus> {
    const binding = await requireBinding(projectId);
    const checkedAt = getNow();
    let ref: Awaited<ReturnType<GitHubClient['getBranchRef']>>;
    try {
      ref = await client.getBranchRef(
        binding.owner,
        binding.repo,
        binding.branch,
        binding.lastRefEtag,
      );
    } catch (error) {
      if (error instanceof GitHubApiError && error.code === 'empty_repo') {
        return { remoteHeadSha: null, remoteAhead: false, notModified: false, checkedAt };
      }
      throw error;
    }

    if (ref.notModified) {
      const remoteHeadSha = binding.lastCheckedRemoteSha ?? binding.lastCommitSha;
      const remoteAhead = remoteHeadSha !== null && remoteHeadSha !== binding.lastCommitSha;
      const resolvedEtag = ref.etag ?? binding.lastRefEtag;
      if (ref.etag && ref.etag !== binding.lastRefEtag) {
        await bindingStore.put({ ...binding, lastRefEtag: ref.etag });
      }
      return {
        remoteHeadSha,
        remoteAhead,
        notModified: true,
        ...(resolvedEtag ? { etag: resolvedEtag } : {}),
        checkedAt,
      };
    }

    const remoteAhead = ref.sha !== binding.lastCommitSha;
    const nextBinding = buildUpdatedBinding(binding, {
      lastCommitSha: binding.lastCommitSha,
      syncedHashes: binding.syncedHashes,
      lastSyncedAt: binding.lastSyncedAt,
      ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
      lastCheckedRemoteSha: ref.sha,
    });
    await bindingStore.put(nextBinding);

    return {
      remoteHeadSha: ref.sha,
      remoteAhead,
      notModified: false,
      ...(ref.etag ? { etag: ref.etag } : {}),
      checkedAt,
    };
  }

  async function importRepository(input: {
    owner: string;
    repo: string;
    branch: string;
    basePath?: string;
    projectName?: string;
    createIfMissingBasePath?: boolean;
  }): Promise<GitHubImportResult> {
    const basePath = requireValidBasePath(input.basePath);
    let branch = input.branch.trim();
    if (!branch) {
      const repoMeta = await client.getRepo(input.owner, input.repo);
      branch = repoMeta.defaultBranch.trim();
      if (!branch) {
        throw new Error(`Could not resolve default branch for "${input.owner}/${input.repo}".`);
      }
    }
    const conflict = await bindingStore.findConflict({
      owner: input.owner,
      repo: input.repo,
      branch,
      basePath,
    });
    if (conflict) {
      throw formatBindingConflictError(conflict, input.owner, input.repo, branch, basePath);
    }

    let ref: Awaited<ReturnType<GitHubClient['getBranchRef']>>;
    try {
      ref = await client.getBranchRef(input.owner, input.repo, branch);
    } catch (error) {
      if (error instanceof GitHubApiError && error.code === 'empty_repo') {
        const now = getNow();
        const defaultName = basePath ? (basePath.split('/').at(-1) ?? input.repo) : input.repo;
        const starter = await createBlankProject(1, {
          name: input.projectName?.trim() || defaultName,
        });
        const meta = {
          ...starter.meta,
          createdAt: now,
          updatedAt: now,
        };
        const binding: GitHubRepositoryBinding = {
          projectId: meta.id,
          owner: input.owner,
          repo: input.repo,
          branch,
          basePath,
          lastCommitSha: null,
          syncedHashes: {},
          lastSyncedAt: null,
          lastCheckedRemoteSha: null,
        };
        await store.saveProject({ meta, files: starter.files });
        try {
          await bindingStore.put(binding);
        } catch (putError) {
          await store.deleteProject(meta.id).catch(() => undefined);
          throw putError;
        }
        return {
          meta,
          binding,
          importedFiles: Object.keys(starter.files).sort(compareStrings),
          skippedFiles: [],
        };
      }
      throw error;
    }
    const remote = await loadScopedRemoteFiles(client, input.owner, input.repo, ref.sha, basePath);
    if (!remote.basePathExists) {
      if (input.createIfMissingBasePath && basePath) {
        const now = getNow();
        const defaultName = basePath.split('/').at(-1) ?? input.repo;
        const starter = await createBlankProject(1, {
          name: input.projectName?.trim() || defaultName,
        });
        const meta = {
          ...starter.meta,
          createdAt: now,
          updatedAt: now,
        };
        const binding: GitHubRepositoryBinding = {
          projectId: meta.id,
          owner: input.owner,
          repo: input.repo,
          branch,
          basePath,
          lastCommitSha: ref.sha,
          syncedHashes: {},
          lastSyncedAt: null,
          ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
          lastCheckedRemoteSha: ref.sha,
        };
        await store.saveProject({ meta, files: starter.files });
        try {
          await bindingStore.put(binding);
        } catch (putError) {
          await store.deleteProject(meta.id).catch(() => undefined);
          throw putError;
        }
        return {
          meta,
          binding,
          importedFiles: Object.keys(starter.files).sort(compareStrings),
          skippedFiles: [],
        };
      }
      throw new Error(`Base Path "${basePath}" was not found on branch "${branch}".`);
    }

    const importedFiles = Object.keys(remote.files).sort(compareStrings);
    if (importedFiles.length === 0) {
      const target = formatTargetLabel(input.owner, input.repo, branch, basePath);
      throw new Error(`No syncable files found in "${target}".`);
    }

    const now = getNow();
    const mainFile = detectProjectMainFile(remote.files);
    const engine = detectProjectEngine(remote.files, mainFile);
    const defaultName = basePath ? (basePath.split('/').at(-1) ?? input.repo) : input.repo;
    const meta = {
      id: createProjectId(),
      name: input.projectName?.trim() || defaultName,
      engine,
      mainFile,
      autoCompile: true,
      createdAt: now,
      updatedAt: now,
    };

    const binding: GitHubRepositoryBinding = {
      projectId: meta.id,
      owner: input.owner,
      repo: input.repo,
      branch,
      basePath,
      lastCommitSha: ref.sha,
      syncedHashes: buildSyncedHashes(remote.files),
      lastSyncedAt: now,
      ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
      lastCheckedRemoteSha: ref.sha,
    };

    await store.saveProject({ meta, files: remote.files });
    try {
      await bindingStore.put(binding);
    } catch (error) {
      await store.deleteProject(meta.id).catch(() => undefined);
      throw error;
    }

    return {
      meta,
      binding,
      importedFiles,
      skippedFiles: remote.skippedFiles,
    };
  }

  async function linkProject(input: {
    projectId: string;
    owner: string;
    repo: string;
    branch: string;
    basePath?: string;
  }): Promise<GitHubLinkResult> {
    const basePath = requireValidBasePath(input.basePath);
    const project = await requireProject(input.projectId);
    const conflict = await bindingStore.findConflict(
      {
        owner: input.owner,
        repo: input.repo,
        branch: input.branch,
        basePath,
      },
      input.projectId,
    );
    if (conflict) {
      throw formatBindingConflictError(conflict, input.owner, input.repo, input.branch, basePath);
    }

    let ref: Awaited<ReturnType<GitHubClient['getBranchRef']>>;
    try {
      ref = await client.getBranchRef(input.owner, input.repo, input.branch);
    } catch (error) {
      if (error instanceof GitHubApiError && error.code === 'empty_repo') {
        const emptyBinding: GitHubRepositoryBinding = {
          projectId: input.projectId,
          owner: input.owner,
          repo: input.repo,
          branch: input.branch,
          basePath,
          lastCommitSha: null,
          syncedHashes: {},
          lastSyncedAt: null,
          lastCheckedRemoteSha: null,
        };
        await bindingStore.put(emptyBinding);
        return { binding: emptyBinding, mode: 'empty' };
      }
      throw error;
    }

    const tree = await client.resolveScopedTree(input.owner, input.repo, ref.sha, basePath);
    assertTreeNotTruncated(tree);

    if (!tree.basePathExists) {
      const newPathBinding: GitHubRepositoryBinding = {
        projectId: input.projectId,
        owner: input.owner,
        repo: input.repo,
        branch: input.branch,
        basePath,
        lastCommitSha: ref.sha,
        syncedHashes: {},
        lastSyncedAt: null,
        ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
        lastCheckedRemoteSha: ref.sha,
      };
      await bindingStore.put(newPathBinding);
      return { binding: newPathBinding, mode: 'new-base-path' };
    }

    const now = getNow();
    const remote = await loadScopedRemoteFiles(
      client,
      input.owner,
      input.repo,
      ref.sha,
      basePath,
      tree,
    );
    const reconciled = reconcileRemoteIntoLocal({
      localFiles: project.files,
      remoteFiles: remote.files,
      skippedPaths: remote.skippedPaths,
      baseHashes: {},
      now,
    });

    let nextMainFile = project.meta.mainFile;
    let reDetectedMainFile: string | undefined;
    if (
      !Object.hasOwn(reconciled.nextFiles, nextMainFile) &&
      Object.keys(reconciled.nextFiles).length > 0
    ) {
      nextMainFile = detectProjectMainFile(reconciled.nextFiles);
      reDetectedMainFile = nextMainFile;
    }

    const binding: GitHubRepositoryBinding = {
      projectId: input.projectId,
      owner: input.owner,
      repo: input.repo,
      branch: input.branch,
      basePath,
      lastCommitSha: ref.sha,
      syncedHashes: reconciled.nextSyncedHashes,
      lastSyncedAt: now,
      ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
      lastCheckedRemoteSha: ref.sha,
      ...(reconciled.preservedRemotePaths.length > 0
        ? { preservedRemotePaths: reconciled.preservedRemotePaths }
        : {}),
    };

    const previousProject = cloneProjectData(project);
    await store.saveProject({
      meta: { ...project.meta, mainFile: nextMainFile, updatedAt: now },
      files: reconciled.nextFiles,
    });
    try {
      await bindingStore.put(binding);
    } catch (error) {
      await store.saveProject(previousProject).catch(() => undefined);
      throw error;
    }

    const warning = formatSkippedFilesWarning(remote.skippedFiles);
    const pullResult: GitHubPullResult = {
      binding,
      upToDate: false,
      downloaded: reconciled.downloaded,
      deletedLocal: reconciled.deletedLocal,
      conflictCopies: reconciled.conflictCopies,
      skippedFiles: remote.skippedFiles,
      ...(reDetectedMainFile ? { reDetectedMainFile } : {}),
      ...(warning ? { warning } : {}),
    };
    return { binding, mode: 'reconciled', pullResult };
  }

  async function pullProject(projectId: string): Promise<GitHubPullResult> {
    const binding = await requireBinding(projectId);
    const project = await requireProject(projectId);

    let ref: Awaited<ReturnType<GitHubClient['getBranchRef']>>;
    try {
      ref = await client.getBranchRef(binding.owner, binding.repo, binding.branch);
    } catch (error) {
      if (
        error instanceof GitHubApiError &&
        error.code === 'empty_repo' &&
        binding.lastCommitSha === null
      ) {
        return {
          binding,
          upToDate: true,
          downloaded: [],
          deletedLocal: [],
          conflictCopies: [],
          skippedFiles: [],
        };
      }
      throw error;
    }

    if (binding.lastCommitSha !== null && ref.sha === binding.lastCommitSha) {
      const updatedBinding = buildUpdatedBinding(binding, {
        lastCommitSha: binding.lastCommitSha,
        syncedHashes: binding.syncedHashes,
        lastSyncedAt: binding.lastSyncedAt,
        ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
        lastCheckedRemoteSha: ref.sha,
      });
      await bindingStore.put(updatedBinding);
      return {
        binding: updatedBinding,
        upToDate: true,
        downloaded: [],
        deletedLocal: [],
        conflictCopies: [],
        skippedFiles: [],
      };
    }

    const now = getNow();
    const remote = await loadScopedRemoteFiles(
      client,
      binding.owner,
      binding.repo,
      ref.sha,
      binding.basePath,
    );
    const reconciled = reconcileRemoteIntoLocal({
      localFiles: project.files,
      remoteFiles: remote.files,
      skippedPaths: remote.skippedPaths,
      baseHashes: binding.syncedHashes,
      now,
    });

    if (Object.keys(reconciled.nextFiles).length === 0 && Object.keys(project.files).length > 0) {
      return {
        binding,
        upToDate: false,
        downloaded: [],
        deletedLocal: [],
        conflictCopies: [],
        skippedFiles: remote.skippedFiles,
        abortedEmptyDeletion: true,
        warning: 'Pull aborted because applying remote deletions would leave the project empty.',
      };
    }

    let nextMainFile = project.meta.mainFile;
    let reDetectedMainFile: string | undefined;
    if (!Object.hasOwn(reconciled.nextFiles, nextMainFile)) {
      nextMainFile = detectProjectMainFile(reconciled.nextFiles);
      reDetectedMainFile = nextMainFile;
    }

    const nextBinding = buildUpdatedBinding(binding, {
      lastCommitSha: ref.sha,
      syncedHashes: reconciled.nextSyncedHashes,
      lastSyncedAt: now,
      ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
      lastCheckedRemoteSha: ref.sha,
      preservedRemotePaths: reconciled.preservedRemotePaths,
    });

    const previousProject = cloneProjectData(project);
    await store.saveProject({
      meta: { ...project.meta, mainFile: nextMainFile, updatedAt: now },
      files: reconciled.nextFiles,
    });
    try {
      await bindingStore.put(nextBinding);
    } catch (error) {
      await store.saveProject(previousProject).catch(() => undefined);
      throw error;
    }

    const warning = formatSkippedFilesWarning(remote.skippedFiles);
    return {
      binding: nextBinding,
      upToDate: false,
      downloaded: reconciled.downloaded,
      deletedLocal: reconciled.deletedLocal,
      conflictCopies: reconciled.conflictCopies,
      skippedFiles: remote.skippedFiles,
      ...(reDetectedMainFile ? { reDetectedMainFile } : {}),
      ...(warning ? { warning } : {}),
    };
  }

  async function pushProject(projectId: string, commitMessage: string): Promise<GitHubPushResult> {
    const message = commitMessage.trim();
    if (!message) {
      throw new Error('Commit message is required.');
    }
    if (!client.hasToken()) {
      throw new Error('Connect a GitHub PAT to push.');
    }

    const binding = await requireBinding(projectId);
    const project = await requireProject(projectId);
    const diff = computeLocalGitHubDiff(project, binding);

    if (diff.conflictFiles.length > 0) {
      throw new Error('Resolve and remove conflict copies before pushing.');
    }
    if (!diff.isDirty) {
      const skipped = listPreservedLocalOversizedOrLfs(project);
      if (skipped.length > 0) {
        throw new Error(
          `No local changes to push (skipped ${skipped.length} oversized or LFS pointer file${skipped.length === 1 ? '' : 's'}: ${skipped.join(', ')}).`,
        );
      }
      throw new Error('No local changes to push.');
    }

    const uploadPaths = [...diff.added, ...diff.modified].sort(compareStrings);
    const now = getNow();

    if (binding.lastCommitSha === null) {
      if (uploadPaths.length === 0) {
        throw new Error('No local changes to push.');
      }

      const firstPath = uploadPaths[0];
      const firstEntry = project.files[firstPath];
      let initialCommitSha: string;
      try {
        const initResult = await client.putContentsFile(
          binding.owner,
          binding.repo,
          binding.branch,
          scopeRepoPath(binding.basePath, firstPath),
          firstEntry.content,
          message,
        );
        initialCommitSha = initResult.commitSha;
      } catch (error) {
        throw formatPushError(error);
      }

      const nextSyncedHashes: Record<string, string> = {
        ...binding.syncedHashes,
        [firstPath]: firstEntry.hash,
      };
      let finalCommitSha = initialCommitSha;
      const remainingPaths = uploadPaths.slice(1);

      if (remainingPaths.length > 0) {
        // Persist bootstrap commit SHA so a retry won't call putContentsFile again on a non-empty repo.
        const checkpointBinding = buildUpdatedBinding(binding, {
          lastCommitSha: initialCommitSha,
          syncedHashes: nextSyncedHashes,
          lastSyncedAt: now,
          lastCheckedRemoteSha: initialCommitSha,
        });
        await bindingStore.put(checkpointBinding);

        try {
          const uploadedEntries = await mapWithConcurrency(
            remainingPaths,
            BLOB_CONCURRENCY,
            async (path) => {
              const sha = await client.createBlob(
                binding.owner,
                binding.repo,
                project.files[path].content,
              );
              return {
                path: scopeRepoPath(binding.basePath, path),
                mode: '100644' as const,
                type: 'blob' as const,
                sha,
              };
            },
          );
          const treeSha = await client.createTree(
            binding.owner,
            binding.repo,
            initialCommitSha,
            uploadedEntries,
          );
          finalCommitSha = await client.createCommit(
            binding.owner,
            binding.repo,
            message,
            treeSha,
            initialCommitSha,
          );
          await client.updateBranchRef(binding.owner, binding.repo, binding.branch, finalCommitSha);
        } catch (error) {
          throw formatPushError(error);
        }

        for (const path of remainingPaths) {
          nextSyncedHashes[path] = project.files[path].hash;
        }
      }

      const finalBinding = buildUpdatedBinding(binding, {
        lastCommitSha: finalCommitSha,
        syncedHashes: nextSyncedHashes,
        lastSyncedAt: now,
        lastCheckedRemoteSha: finalCommitSha,
      });
      await bindingStore.put(finalBinding);

      return {
        binding: finalBinding,
        commitSha: finalCommitSha,
        added: diff.added,
        modified: diff.modified,
        deleted: diff.deleted,
      };
    }

    const ref = await client.getBranchRef(binding.owner, binding.repo, binding.branch);
    if (ref.sha !== binding.lastCommitSha) {
      throw new GitHubApiError('Remote branch has new commits — Pull first before pushing.', {
        status: 409,
        code: 'non_fast_forward',
      });
    }

    let commitSha: string;
    try {
      const uploadedEntries = await mapWithConcurrency(
        uploadPaths,
        BLOB_CONCURRENCY,
        async (path) => {
          const sha = await client.createBlob(
            binding.owner,
            binding.repo,
            project.files[path].content,
          );
          return {
            path: scopeRepoPath(binding.basePath, path),
            mode: '100644' as const,
            type: 'blob' as const,
            sha,
          };
        },
      );
      const deletedEntries = diff.deleted.map((path) => ({
        path: scopeRepoPath(binding.basePath, path),
        mode: '100644' as const,
        type: 'blob' as const,
        sha: null,
      }));
      const treeEntries = [...uploadedEntries, ...deletedEntries];
      const treeSha = await client.createTree(binding.owner, binding.repo, ref.sha, treeEntries);
      commitSha = await client.createCommit(binding.owner, binding.repo, message, treeSha, ref.sha);
      await client.updateBranchRef(binding.owner, binding.repo, binding.branch, commitSha);
    } catch (error) {
      throw formatPushError(error);
    }

    const nextSyncedHashes: Record<string, string> = { ...binding.syncedHashes };
    for (const path of uploadPaths) {
      nextSyncedHashes[path] = project.files[path].hash;
    }
    for (const path of diff.deleted) {
      delete nextSyncedHashes[path];
    }

    const nextBinding = buildUpdatedBinding(binding, {
      lastCommitSha: commitSha,
      syncedHashes: nextSyncedHashes,
      lastSyncedAt: now,
      lastCheckedRemoteSha: commitSha,
    });
    await bindingStore.put(nextBinding);

    return {
      binding: nextBinding,
      commitSha,
      added: diff.added,
      modified: diff.modified,
      deleted: diff.deleted,
    };
  }

  async function createBranch(
    projectId: string,
    newBranch: string,
  ): Promise<GitHubRepositoryBinding> {
    const branch = validateBranchName(newBranch);
    if (!client.hasToken()) {
      throw new Error('Connect a GitHub PAT to create a branch.');
    }

    const binding = await requireBinding(projectId);
    if (binding.lastCommitSha === null) {
      throw new Error(
        'Cannot create a branch in an empty repository. Push an initial commit first.',
      );
    }

    const conflict = await bindingStore.findConflict(
      {
        owner: binding.owner,
        repo: binding.repo,
        branch,
        basePath: binding.basePath,
      },
      projectId,
    );
    if (conflict) {
      throw formatBindingConflictError(
        conflict,
        binding.owner,
        binding.repo,
        branch,
        binding.basePath,
      );
    }

    await client.createBranchRef(binding.owner, binding.repo, branch, binding.lastCommitSha);

    const nextBinding = buildUpdatedBinding(binding, {
      branch,
      lastCommitSha: binding.lastCommitSha,
      syncedHashes: binding.syncedHashes,
      lastSyncedAt: binding.lastSyncedAt,
      lastCheckedRemoteSha: binding.lastCommitSha,
    });
    await bindingStore.put(nextBinding);
    return nextBinding;
  }

  async function switchBranch(
    projectId: string,
    targetBranch: string,
    switchOptions?: { discardLocalChanges?: boolean },
  ): Promise<GitHubPullResult> {
    const branch = validateBranchName(targetBranch);
    const binding = await requireBinding(projectId);
    const project = await requireProject(projectId);

    const conflict = await bindingStore.findConflict(
      {
        owner: binding.owner,
        repo: binding.repo,
        branch,
        basePath: binding.basePath,
      },
      projectId,
    );
    if (conflict) {
      throw formatBindingConflictError(
        conflict,
        binding.owner,
        binding.repo,
        branch,
        binding.basePath,
      );
    }

    const diff = computeLocalGitHubDiff(project, binding);
    if (!switchOptions?.discardLocalChanges) {
      if (diff.conflictFiles.length > 0) {
        throw new Error(
          'Resolve conflict copies or discard local changes before switching branches.',
        );
      }
      if (diff.isDirty) {
        throw new Error(
          'Push first, create a new branch, or discard local changes before switching branches.',
        );
      }
    }

    const ref = await client.getBranchRef(binding.owner, binding.repo, branch);
    const remote = await loadScopedRemoteFiles(
      client,
      binding.owner,
      binding.repo,
      ref.sha,
      binding.basePath,
    );
    const downloaded = Object.keys(remote.files).sort(compareStrings);
    if (!remote.basePathExists || downloaded.length === 0) {
      const target = formatTargetLabel(binding.owner, binding.repo, branch, binding.basePath);
      throw new Error(`No syncable files found in "${target}".`);
    }

    const deletedLocal = Object.keys(project.files)
      .filter((path) => !Object.hasOwn(remote.files, path))
      .sort(compareStrings);

    let nextMainFile = project.meta.mainFile;
    let reDetectedMainFile: string | undefined;
    if (!Object.hasOwn(remote.files, nextMainFile)) {
      nextMainFile = detectProjectMainFile(remote.files);
      reDetectedMainFile = nextMainFile;
    }

    const now = getNow();
    const nextBinding = buildUpdatedBinding(binding, {
      branch,
      lastCommitSha: ref.sha,
      syncedHashes: buildSyncedHashes(remote.files),
      lastSyncedAt: now,
      ...(ref.etag ? { lastRefEtag: ref.etag } : {}),
      lastCheckedRemoteSha: ref.sha,
      preservedRemotePaths: [...remote.skippedPaths].sort(compareStrings),
    });

    const previousProject = cloneProjectData(project);
    await store.saveProject({
      meta: { ...project.meta, mainFile: nextMainFile, updatedAt: now },
      files: remote.files,
    });
    try {
      await bindingStore.put(nextBinding);
    } catch (error) {
      await store.saveProject(previousProject).catch(() => undefined);
      throw error;
    }

    const warning = formatSkippedFilesWarning(remote.skippedFiles);
    return {
      binding: nextBinding,
      upToDate: false,
      downloaded,
      deletedLocal,
      conflictCopies: [],
      skippedFiles: remote.skippedFiles,
      ...(reDetectedMainFile ? { reDetectedMainFile } : {}),
      ...(warning ? { warning } : {}),
    };
  }

  async function unlinkProject(projectId: string): Promise<void> {
    await bindingStore.delete(projectId);
  }

  return {
    checkRemoteStatus,
    importRepository,
    linkProject,
    pullProject,
    pushProject,
    createBranch,
    switchBranch,
    unlinkProject,
  };
}
