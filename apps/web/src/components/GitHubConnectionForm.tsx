import { Check, Key, WarningCircle } from '@phosphor-icons/react';
import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { formatGitHubErrorMessage } from '../services/github-config';
import type { GitHubConnectionConfig } from '../services/github-types';

export interface GitHubConnectionFormProps {
  config: GitHubConnectionConfig | null;
  onSave: (
    token: string,
  ) => Promise<GitHubConnectionConfig | undefined> | Promise<void> | GitHubConnectionConfig | void;
  onTestToken: (
    token: string,
  ) =>
    | Promise<{ username: string; avatarUrl?: string } | undefined>
    | Promise<void>
    | { username: string; avatarUrl?: string }
    | void;
  onDisconnect: () => Promise<void> | void;
}

type PendingAction = 'test' | 'save' | 'disconnect' | null;

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const fieldClass = `h-8 w-full rounded-md border border-border-subtle bg-background px-2.5 text-xs text-foreground ${focusRingClass}`;

const secondaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const primaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

const destructiveButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-destructive-foreground transition-colors duration-150 hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

export function GitHubConnectionForm({
  config,
  onSave,
  onTestToken,
  onDisconnect,
}: GitHubConnectionFormProps): ReactElement {
  const [tokenDraft, setTokenDraft] = useState<string>(() => config?.token ?? '');
  const [alert, setAlert] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);

  const prevConfigTokenRef = useRef<string | null>(config?.token ?? null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const tokenId = useId();

  useEffect(() => {
    const nextToken = config?.token ?? null;
    if (nextToken !== prevConfigTokenRef.current) {
      prevConfigTokenRef.current = nextToken;
      setTokenDraft(nextToken ?? '');
    }
  }, [config?.token]);

  function getValidatedToken(): string | null {
    const trimmed = tokenDraft.trim();
    if (!trimmed) {
      setAlert('Enter a GitHub Personal Access Token.');
      setStatus(null);
      return null;
    }
    return trimmed;
  }

  async function runAction(action: Exclude<PendingAction, null>, task: () => Promise<void> | void) {
    if (pending) return;
    setPending(action);
    setAlert(null);
    setStatus(null);
    try {
      await task();
    } catch (error) {
      setAlert(formatGitHubErrorMessage(error));
    } finally {
      setPending(null);
    }
  }

  function handleTestToken() {
    const token = getValidatedToken();
    if (!token) return;
    void runAction('test', async () => {
      const result = await onTestToken(token);
      setStatus(result?.username ? `Token valid for @${result.username}` : 'Token valid');
    });
  }

  function handleSave() {
    const token = getValidatedToken();
    if (!token) return;
    void runAction('save', async () => {
      const saved = await onSave(token);
      setStatus(saved?.username ? `Saved — connected as @${saved.username}` : 'Saved');
    });
  }

  function handleDisconnect() {
    void runAction('disconnect', async () => {
      await onDisconnect();
      setTokenDraft('');
      setStatus('Disconnected');
    });
  }

  const busy = pending !== null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2 rounded-md border border-warning-foreground/30 bg-primary p-2.5 text-xs leading-relaxed text-warning-foreground">
        <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
        <p>
          TeXys stores your token in browser <span className="font-mono">localStorage</span>. Prefer
          a <strong className="font-semibold">Fine-grained PAT</strong> with{' '}
          <span className="font-mono">Contents: Read and write</span> scoped to selected
          repositories. Note that a Fine-grained PAT covers a single resource owner (your personal
          account or one organization), whereas a{' '}
          <strong className="font-semibold">Classic PAT</strong> with the{' '}
          <span className="font-mono">repo</span> scope spans personal and organization
          repositories.
        </p>
      </div>

      {config && (
        <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-primary px-2.5 py-2 text-xs text-foreground">
          <Key size={14} className="shrink-0 text-accent-foreground" aria-hidden="true" />
          <span>
            Connected as <span className="font-mono font-medium">@{config.username}</span>
          </span>
        </div>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={tokenId} className="text-xs font-medium text-foreground">
          Personal access token
        </label>
        <input
          ref={tokenInputRef}
          id={tokenId}
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="github_pat_... or ghp_..."
          value={tokenDraft}
          onChange={(event) => setTokenDraft(event.target.value)}
          disabled={busy}
          className={`${fieldClass} font-mono`}
        />
      </div>

      {alert && (
        <p role="alert" className="text-xs text-destructive-foreground">
          {alert}
        </p>
      )}

      {status && (
        <p role="status" className="text-xs font-medium text-foreground">
          {status}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={handleTestToken}
          disabled={busy}
          className={secondaryButtonClass}
        >
          Test token
        </button>
        <button type="button" onClick={handleSave} disabled={busy} className={primaryButtonClass}>
          <Check size={14} weight="bold" aria-hidden="true" />
          <span>Save</span>
        </button>
        <button
          type="button"
          onClick={handleDisconnect}
          disabled={busy || !config}
          className={destructiveButtonClass}
        >
          Disconnect
        </button>
      </div>
    </div>
  );
}
