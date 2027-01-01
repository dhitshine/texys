import type { GitHubSkippedFile } from '../services/github-types';

export const BRANCH_FETCH_DEBOUNCE_MS = 300;

export function extractConflictProjectId(error: unknown): string | null {
  if (error && typeof error === 'object') {
    const record = error as { existingProjectId?: unknown; conflictProjectId?: unknown };
    if (typeof record.existingProjectId === 'string' && record.existingProjectId.trim()) {
      return record.existingProjectId.trim();
    }
    if (typeof record.conflictProjectId === 'string' && record.conflictProjectId.trim()) {
      return record.conflictProjectId.trim();
    }
  }
  if (error instanceof Error) {
    const exactMatch = /already bound to local project "([^"]+)"/i.exec(error.message);
    if (exactMatch) return exactMatch[1];
    const overlapMatch = /overlaps existing binding .* on project "([^"]+)"/i.exec(error.message);
    if (overlapMatch) return overlapMatch[1];
  }
  return null;
}

export function getWarnedSkippedFiles(skipped: readonly GitHubSkippedFile[]): GitHubSkippedFile[] {
  return skipped.filter((entry) => entry.reason === 'lfs' || entry.reason === 'too-large');
}

export function formatSkipReason(reason: GitHubSkippedFile['reason']): string {
  return reason === 'lfs' ? 'LFS pointer' : '> 10 MB';
}
