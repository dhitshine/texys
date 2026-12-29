import { ArrowClockwise, Check, CloudArrowUp, WarningCircle, X } from '@phosphor-icons/react';
import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { validateSyncConfig } from '../services/sync-config';
import type { SyncSnapshot, WebDavConfig } from '../services/sync-types';

export interface SyncDialogProps {
  open: boolean;
  config: WebDavConfig | null;
  snapshot: SyncSnapshot;
  onClose: () => void;
  onSave: (config: WebDavConfig) => Promise<void> | void;
  onTestConnection: (config: WebDavConfig) => Promise<void> | void;
  onSyncNow: () => Promise<void> | void;
  onDisconnect: () => Promise<void> | void;
}

type PendingAction = 'test' | 'save' | 'sync' | 'disconnect' | null;

const EMPTY_DRAFT: WebDavConfig = {
  url: '',
  username: '',
  password: '',
  autoSync: false,
};

const focusRingClass =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-card';

const fieldClass = `h-8 w-full rounded-md border border-border-subtle bg-background px-2.5 text-xs text-foreground ${focusRingClass}`;

const secondaryButtonClass = `inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-foreground transition-colors duration-150 hover:border-border hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`;

export function SyncDialog({
  open,
  config,
  snapshot,
  onClose,
  onSave,
  onTestConnection,
  onSyncNow,
  onDisconnect,
}: SyncDialogProps): ReactElement | null {
  const [draft, setDraft] = useState<WebDavConfig>(() => config ?? EMPTY_DRAFT);
  const [alert, setAlert] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);

  const urlInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);

  const titleId = useId();
  const urlId = useId();
  const usernameId = useId();
  const passwordId = useId();
  const autoSyncId = useId();

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(config ? { ...config } : EMPTY_DRAFT);
      setAlert(null);
      setStatus(null);
    }
    wasOpenRef.current = open;
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    urlInputRef.current?.focus();
    return () => {
      previous?.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open, onClose]);

  if (!open) return null;

  function validateDraft(): WebDavConfig | null {
    const { config: validated, error } = validateSyncConfig(draft);
    if (!validated) {
      setAlert(error);
      return null;
    }
    return validated;
  }

  async function runAction(action: Exclude<PendingAction, null>, task: () => Promise<void> | void) {
    if (pending) return;
    setPending(action);
    setAlert(null);
    setStatus(null);
    try {
      await task();
    } catch (error) {
      setAlert(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(null);
    }
  }

  function handleTestConnection() {
    const validated = validateDraft();
    if (!validated) return;
    void runAction('test', async () => {
      await onTestConnection(validated);
      setStatus('Connection OK');
    });
  }

  function handleSave() {
    const validated = validateDraft();
    if (!validated) return;
    void runAction('save', async () => {
      await onSave(validated);
      setStatus('Saved');
    });
  }

  function handleSyncNow() {
    void runAction('sync', () => onSyncNow());
  }

  function handleDisconnect() {
    void runAction('disconnect', () => onDisconnect());
  }

  const busy = pending !== null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        tabIndex={-1}
        onClick={onClose}
        className="fixed inset-0 bg-background/70"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative z-10 max-h-full w-full max-w-md overflow-y-auto rounded-lg border border-border-subtle bg-card p-5 text-foreground shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <CloudArrowUp
              size={20}
              className="shrink-0 text-accent-foreground"
              aria-hidden="true"
            />
            <h2 id={titleId} className="text-sm font-semibold text-foreground">
              WebDAV sync
            </h2>
          </div>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-md border border-warning-foreground/30 bg-primary p-2.5 text-xs leading-relaxed text-warning-foreground">
          <WarningCircle size={14} weight="fill" className="mt-0.5 shrink-0" aria-hidden="true" />
          <p>Use a Nextcloud/WebDAV app password, not your main password.</p>
        </div>

        <div className="mt-4 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <label htmlFor={urlId} className="text-xs font-medium text-foreground">
              WebDAV URL
            </label>
            <input
              ref={urlInputRef}
              id={urlId}
              type="url"
              value={draft.url}
              onChange={(event) => setDraft({ ...draft, url: event.target.value })}
              disabled={busy}
              className={fieldClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={usernameId} className="text-xs font-medium text-foreground">
              Username
            </label>
            <input
              id={usernameId}
              type="text"
              autoComplete="username"
              value={draft.username}
              onChange={(event) => setDraft({ ...draft, username: event.target.value })}
              disabled={busy}
              className={fieldClass}
            />
          </div>

          <div className="flex flex-col gap-1">
            <label htmlFor={passwordId} className="text-xs font-medium text-foreground">
              App password
            </label>
            <input
              id={passwordId}
              type="password"
              autoComplete="current-password"
              value={draft.password}
              onChange={(event) => setDraft({ ...draft, password: event.target.value })}
              disabled={busy}
              className={fieldClass}
            />
          </div>

          <label
            htmlFor={autoSyncId}
            className="flex cursor-pointer items-center gap-2 text-xs text-foreground"
          >
            <input
              id={autoSyncId}
              type="checkbox"
              checked={draft.autoSync}
              onChange={(event) => setDraft({ ...draft, autoSync: event.target.checked })}
              disabled={busy}
              className={`h-3.5 w-3.5 cursor-pointer accent-accent ${focusRingClass}`}
            />
            <span>Sync automatically after edits</span>
          </label>
        </div>

        {alert && (
          <p role="alert" className="mt-3 text-xs text-destructive-foreground">
            {alert}
          </p>
        )}

        <div className="mt-3 space-y-0.5 text-xs text-muted-foreground">
          <p>
            Status: <span className="font-medium text-foreground">{snapshot.state}</span>
          </p>
          {snapshot.message && <p>{snapshot.message}</p>}
          {status && (
            <p role="status" className="font-medium text-foreground">
              {status}
            </p>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTestConnection}
            disabled={busy}
            className={secondaryButtonClass}
          >
            Test connection
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`}
          >
            <Check size={14} weight="bold" aria-hidden="true" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={handleSyncNow}
            disabled={busy}
            className={secondaryButtonClass}
          >
            <ArrowClockwise size={14} aria-hidden="true" />
            <span>Sync now</span>
          </button>
          <button
            type="button"
            onClick={handleDisconnect}
            disabled={busy}
            className={`inline-flex h-8 shrink-0 cursor-pointer items-center rounded-md border border-border-subtle bg-primary px-3 text-xs font-medium text-destructive-foreground transition-colors duration-150 hover:bg-destructive/10 disabled:cursor-not-allowed disabled:opacity-50 ${focusRingClass}`}
          >
            Disconnect
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={`${secondaryButtonClass} ml-auto`}
          >
            <X size={14} aria-hidden="true" />
            <span>Close</span>
          </button>
        </div>
      </div>
    </div>
  );
}
