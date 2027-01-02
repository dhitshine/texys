import {
  ArrowSquareOut,
  BookOpen,
  CaretDown,
  CaretRight,
  Check,
  Key,
  SpinnerGap,
  WarningCircle,
} from '@phosphor-icons/react';
import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import { CLASSIC_PAT_URL, FINE_GRAINED_PAT_URL } from '../config/links';
import { Link } from '../router';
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

const externalLinkClass =
  'inline-flex items-center gap-1 rounded-sm font-medium text-accent-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

export function GitHubConnectionForm({
  config,
  onSave,
  onTestToken,
  onDisconnect,
}: GitHubConnectionFormProps): ReactElement {
  const [tokenDraft, setTokenDraft] = useState<string>(() => config?.token ?? '');
  const [guideOpen, setGuideOpen] = useState<boolean>(() => config === null);
  const [alert, setAlert] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  const prevConfigTokenRef = useRef<string | null>(config?.token ?? null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const disconnectTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelDisconnectRef = useRef<HTMLButtonElement>(null);
  const tokenId = useId();
  const guidePanelId = useId();
  const alertId = useId();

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
      tokenInputRef.current?.focus();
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

  function handleConfirmDisconnect() {
    setConfirmDisconnectOpen(false);
    void runAction('disconnect', async () => {
      await onDisconnect();
      setTokenDraft('');
      setStatus('Disconnected');
    });
  }

  const busy = pending !== null;

  return (
    <div className="flex flex-col gap-3">
      <Alert
        role="note"
        className="border-warning-foreground/30 bg-primary text-warning-foreground"
      >
        <WarningCircle weight="fill" aria-hidden="true" />
        <AlertDescription className="text-xs leading-relaxed text-warning-foreground">
          <p>
            TeXys stores your token in browser <span className="font-mono">localStorage</span>.
            Prefer a <strong className="font-semibold">Fine-grained PAT</strong> with{' '}
            <span className="font-mono">Contents: Read and write</span> scoped to selected
            repositories. Note that a Fine-grained PAT covers a single resource owner (your personal
            account or one organization), whereas a{' '}
            <strong className="font-semibold">Classic PAT</strong> with the{' '}
            <span className="font-mono">repo</span> scope spans personal and organization
            repositories.
          </p>
        </AlertDescription>
      </Alert>

      {config && (
        <div className="flex items-center gap-2 rounded-xl border border-border-subtle bg-primary px-3 py-2 text-xs text-foreground">
          <Key className="size-3.5 shrink-0 text-accent-foreground" aria-hidden="true" />
          <span>
            Connected as <span className="font-mono font-medium">@{config.username}</span>
          </span>
        </div>
      )}

      <div className="rounded-xl border border-border-subtle bg-primary">
        <button
          type="button"
          aria-expanded={guideOpen}
          aria-controls={guidePanelId}
          onClick={() => setGuideOpen((open) => !open)}
          className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-foreground transition-colors duration-150 hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card"
        >
          <span>How to create and connect a PAT</span>
          {guideOpen ? (
            <CaretDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : (
            <CaretRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          )}
        </button>

        {guideOpen && (
          <div
            id={guidePanelId}
            className="flex flex-col gap-2.5 border-t border-border-subtle px-3 py-2.5 text-xs leading-relaxed text-muted-foreground"
          >
            <div>
              <p className="font-medium text-foreground">
                Option 1 — Fine-grained PAT (recommended)
              </p>
              <ol className="texys-ordered-list mt-1 flex flex-col gap-1">
                <li>
                  Open{' '}
                  <a
                    href={FINE_GRAINED_PAT_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={externalLinkClass}
                  >
                    <span>GitHub Fine-grained tokens</span>
                    <ArrowSquareOut className="size-3" aria-hidden="true" />
                  </a>
                  .
                </li>
                <li>
                  Choose your{' '}
                  <strong className="font-medium text-foreground">Resource owner</strong> (personal
                  account or one organization) and set{' '}
                  <strong className="font-medium text-foreground">Repository access</strong> to{' '}
                  <span className="font-mono text-foreground">Only select repositories</span>.
                </li>
                <li>
                  Under{' '}
                  <strong className="font-medium text-foreground">Repository permissions</strong>,
                  set <span className="font-mono text-foreground">Contents</span> to{' '}
                  <span className="font-mono text-foreground">Read and write</span> (Metadata stays
                  Read-only).
                </li>
                <li>
                  Click <strong className="font-medium text-foreground">Generate token</strong>,
                  paste the <span className="font-mono text-foreground">github_pat_...</span> token
                  below, then click <strong className="font-medium text-foreground">Save</strong>.
                </li>
              </ol>
            </div>

            <Separator />

            <div>
              <p className="font-medium text-foreground">
                Option 2 — Classic PAT (personal + multiple organizations)
              </p>
              <p className="mt-1">
                Open{' '}
                <a
                  href={CLASSIC_PAT_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={externalLinkClass}
                >
                  <span>GitHub Classic tokens</span>
                  <ArrowSquareOut className="size-3" aria-hidden="true" />
                </a>{' '}
                (pre-selects the <span className="font-mono text-foreground">repo</span> scope),
                generate the <span className="font-mono text-foreground">ghp_...</span> token, paste
                it below, and click <strong className="font-medium text-foreground">Save</strong>.
              </p>
            </div>

            <Separator />

            <div>
              <Link to="/docs" className={externalLinkClass}>
                <BookOpen className="size-3" aria-hidden="true" />
                <span>Read GitHub docs</span>
              </Link>
            </div>
          </div>
        )}
      </div>

      <FieldGroup className="gap-3">
        <Field className="gap-1.5" data-invalid={alert ? 'true' : undefined}>
          <FieldLabel htmlFor={tokenId} className="text-xs font-medium">
            Personal access token
          </FieldLabel>
          <Input
            ref={tokenInputRef}
            id={tokenId}
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder="github_pat_... or ghp_..."
            value={tokenDraft}
            onChange={(event) => setTokenDraft(event.target.value)}
            disabled={busy}
            aria-invalid={alert ? true : undefined}
            aria-describedby={alert ? alertId : undefined}
            className="h-8 font-mono text-base sm:text-xs"
          />
        </Field>
      </FieldGroup>

      {alert && (
        <Alert id={alertId} variant="destructive" className="py-2">
          <AlertDescription className="text-xs text-destructive-foreground">
            {alert}
          </AlertDescription>
        </Alert>
      )}

      <p
        role="status"
        aria-live="polite"
        className={status ? 'text-xs font-medium text-foreground' : 'sr-only'}
      >
        {status ?? ''}
      </p>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleTestToken}
          disabled={busy}
          className="bg-card dark:bg-card"
        >
          {pending === 'test' && (
            <SpinnerGap className="animate-spin" aria-hidden="true" data-icon="inline-start" />
          )}
          Test token
        </Button>
        <Button type="button" variant="default" size="sm" onClick={handleSave} disabled={busy}>
          {pending === 'save' ? (
            <SpinnerGap className="animate-spin" aria-hidden="true" data-icon="inline-start" />
          ) : (
            <Check weight="bold" aria-hidden="true" data-icon="inline-start" />
          )}
          Save
        </Button>
        <Button
          ref={disconnectTriggerRef}
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => setConfirmDisconnectOpen(true)}
          disabled={busy || !config}
        >
          {pending === 'disconnect' && (
            <SpinnerGap className="animate-spin" aria-hidden="true" data-icon="inline-start" />
          )}
          Disconnect
        </Button>
      </div>

      <AlertDialog open={confirmDisconnectOpen} onOpenChange={setConfirmDisconnectOpen}>
        <AlertDialogContent
          aria-modal="true"
          initialFocus={cancelDisconnectRef}
          finalFocus={disconnectTriggerRef}
          size="sm"
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Disconnect GitHub account?</AlertDialogTitle>
            <AlertDialogDescription>
              Your saved Personal Access Token will be removed from this browser and must be
              re-entered to access private repositories or push changes.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel ref={cancelDisconnectRef} size="sm" className="bg-card dark:bg-card">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              onClick={handleConfirmDisconnect}
              className="bg-destructive text-on-destructive hover:bg-destructive/90"
            >
              Disconnect GitHub
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
