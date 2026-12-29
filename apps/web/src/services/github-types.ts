import type { ProjectMeta } from '../store/project-db.js';

export interface GitHubConnectionConfig {
  token: string;
  username: string;
  avatarUrl?: string;
  validatedAt: number;
}

export interface GitHubRepositoryBinding {
  projectId: string;
  owner: string;
  repo: string;
  branch: string;
  basePath: string;
  lastCommitSha: string | null;
  syncedHashes: Record<string, string>;
  lastSyncedAt: number | null;
  lastRefEtag?: string;
  lastCheckedRemoteSha?: string | null;
  preservedRemotePaths?: string[];
}

export interface ParsedGitHubTarget {
  owner: string;
  repo: string;
  branch?: string;
  basePath?: string;
  rawTreeTail?: string;
}

export interface GitHubRepoSummary {
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  private: boolean;
  htmlUrl: string;
  description?: string | null;
  updatedAt?: string;
  canPush?: boolean;
}

export interface GitHubBranchSummary {
  name: string;
  sha: string;
  protected: boolean;
}

export interface GitHubTreeEntry {
  path: string;
  mode: string;
  type: string;
  sha: string;
  size?: number;
}

export interface GitHubLocalDiff {
  added: string[];
  modified: string[];
  deleted: string[];
  conflictFiles: string[];
  skippedLocalFiles: GitHubSkippedFile[];
  isDirty: boolean;
  dirtyCount: number;
  suggestedCommitMessage: string;
}

export interface GitHubRemoteStatus {
  remoteHeadSha: string | null;
  remoteAhead: boolean;
  notModified: boolean;
  etag?: string;
  checkedAt: number;
}

export type GitHubSkipReason = 'lfs' | 'too-large' | 'ignored';

export interface GitHubSkippedFile {
  path: string;
  reason: GitHubSkipReason;
  size?: number;
}

export interface GitHubPullResult {
  binding: GitHubRepositoryBinding;
  upToDate: boolean;
  downloaded: string[];
  deletedLocal: string[];
  conflictCopies: Array<{ fromPath: string; toPath: string }>;
  skippedFiles: GitHubSkippedFile[];
  reDetectedMainFile?: string;
  abortedEmptyDeletion?: boolean;
  warning?: string;
}

export interface GitHubPushResult {
  binding: GitHubRepositoryBinding;
  commitSha: string;
  added: string[];
  modified: string[];
  deleted: string[];
}

export interface GitHubImportResult {
  meta: ProjectMeta;
  binding: GitHubRepositoryBinding;
  importedFiles: string[];
  skippedFiles: GitHubSkippedFile[];
}

export interface GitHubLinkResult {
  binding: GitHubRepositoryBinding;
  mode: 'empty' | 'new-base-path' | 'reconciled';
  pullResult?: GitHubPullResult;
}

export type GitHubApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'not_found'
  | 'empty_repo'
  | 'non_fast_forward'
  | 'protected_branch'
  | 'validation_failed'
  | 'conflict'
  | 'truncated_tree'
  | 'network_error'
  | 'unknown';

export class GitHubApiError extends Error {
  readonly status: number;
  readonly code: GitHubApiErrorCode;
  readonly rateLimitResetAt?: number;

  constructor(
    message: string,
    options: {
      status: number;
      code: GitHubApiErrorCode;
      rateLimitResetAt?: number;
      cause?: unknown;
    },
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'GitHubApiError';
    this.status = options.status;
    this.code = options.code;
    this.rateLimitResetAt = options.rateLimitResetAt;
  }
}
