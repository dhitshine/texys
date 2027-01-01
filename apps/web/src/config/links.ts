export const DEFAULT_REPO_URL = 'https://github.com/dhitshine/texys';
export const FINE_GRAINED_PAT_URL = 'https://github.com/settings/personal-access-tokens/new';
export const CLASSIC_PAT_URL =
  'https://github.com/settings/tokens/new?scopes=repo&description=TeXys';
export const MANAGE_PAT_REPOS_URL = 'https://github.com/settings/personal-access-tokens';

export interface TeXysLinks {
  repoUrl: string | null;
  selfHostGuideUrl: string | null;
}

function isExplicitlyDisabled(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === 'none' || normalized === 'false' || normalized === 'off';
}

function normalizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return trimmed.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function resolveTeXysLinks(env?: Record<string, unknown>): TeXysLinks {
  const procEnv = (globalThis as { process?: { env?: Record<string, unknown> } }).process?.env;
  const repoRaw =
    env !== undefined
      ? env.VITE_TEXYS_REPO_URL
      : (procEnv?.VITE_TEXYS_REPO_URL ?? import.meta.env.VITE_TEXYS_REPO_URL);
  const selfHostRaw =
    env !== undefined
      ? env.VITE_TEXYS_SELF_HOST_URL
      : (procEnv?.VITE_TEXYS_SELF_HOST_URL ?? import.meta.env.VITE_TEXYS_SELF_HOST_URL);

  let repoUrl: string | null;
  if (repoRaw === undefined || (typeof repoRaw === 'string' && repoRaw.trim() === '')) {
    repoUrl = DEFAULT_REPO_URL;
  } else if (isExplicitlyDisabled(repoRaw)) {
    repoUrl = null;
  } else {
    repoUrl = normalizeHttpUrl(repoRaw);
  }

  let selfHostGuideUrl: string | null;
  if (isExplicitlyDisabled(selfHostRaw)) {
    selfHostGuideUrl = null;
  } else if (
    selfHostRaw === undefined ||
    (typeof selfHostRaw === 'string' && selfHostRaw.trim() === '')
  ) {
    selfHostGuideUrl = repoUrl ? `${repoUrl}/blob/main/docs/self-hosting.md` : null;
  } else {
    selfHostGuideUrl = normalizeHttpUrl(selfHostRaw);
  }

  return { repoUrl, selfHostGuideUrl };
}
