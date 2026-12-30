import {
  ArrowClockwise,
  Check,
  CloudArrowUp,
  SpinnerGap,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { type ReactElement, useEffect, useId, useRef, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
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

export function SyncDialog({
  open,
  config,
  snapshot,
  onClose,
  onSave,
  onTestConnection,
  onSyncNow,
  onDisconnect,
}: SyncDialogProps): ReactElement {
  const [draft, setDraft] = useState<WebDavConfig>(() => config ?? EMPTY_DRAFT);
  const [alert, setAlert] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);

  const urlInputRef = useRef<HTMLInputElement>(null);
  const wasOpenRef = useRef(false);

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
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onClose();
        }
      }}
    >
      <DialogContent
        aria-modal="true"
        showCloseButton={false}
        initialFocus={urlInputRef}
        className="max-h-[90vh] gap-4 overflow-y-auto sm:max-w-md"
      >
        <DialogHeader>
          <div className="flex items-center gap-2">
            <CloudArrowUp className="size-5 shrink-0 text-accent-foreground" aria-hidden="true" />
            <DialogTitle>WebDAV sync</DialogTitle>
          </div>
          <DialogDescription className="sr-only">
            Configure your Nextcloud or WebDAV server credentials for cross-device sync.
          </DialogDescription>
        </DialogHeader>

        <Alert
          role="note"
          className="border-warning-foreground/30 bg-primary text-warning-foreground"
        >
          <WarningCircle weight="fill" aria-hidden="true" />
          <AlertDescription className="text-xs leading-relaxed text-warning-foreground">
            Use a Nextcloud/WebDAV app password, not your main password.
          </AlertDescription>
        </Alert>

        <FieldGroup className="gap-3">
          <Field className="gap-1.5">
            <FieldLabel htmlFor={urlId} className="text-xs font-medium">
              WebDAV URL
            </FieldLabel>
            <Input
              ref={urlInputRef}
              id={urlId}
              type="url"
              value={draft.url}
              onChange={(event) => setDraft({ ...draft, url: event.target.value })}
              disabled={busy}
              className="h-8 text-xs"
            />
          </Field>

          <Field className="gap-1.5">
            <FieldLabel htmlFor={usernameId} className="text-xs font-medium">
              Username
            </FieldLabel>
            <Input
              id={usernameId}
              type="text"
              autoComplete="username"
              value={draft.username}
              onChange={(event) => setDraft({ ...draft, username: event.target.value })}
              disabled={busy}
              className="h-8 text-xs"
            />
          </Field>

          <Field className="gap-1.5">
            <FieldLabel htmlFor={passwordId} className="text-xs font-medium">
              App password
            </FieldLabel>
            <Input
              id={passwordId}
              type="password"
              autoComplete="current-password"
              value={draft.password}
              onChange={(event) => setDraft({ ...draft, password: event.target.value })}
              disabled={busy}
              className="h-8 text-xs"
            />
          </Field>

          <Field orientation="horizontal" className="items-center gap-2.5 pt-0.5">
            <Switch
              id={autoSyncId}
              nativeButton
              render={<button type="button" />}
              checked={draft.autoSync}
              onCheckedChange={(checked) => setDraft({ ...draft, autoSync: checked })}
              disabled={busy}
              size="sm"
            />
            <FieldLabel htmlFor={autoSyncId} className="cursor-pointer text-xs font-normal">
              Sync automatically after edits
            </FieldLabel>
          </Field>
        </FieldGroup>

        {alert && (
          <Alert variant="destructive" className="py-2">
            <AlertDescription className="text-xs text-destructive-foreground">
              {alert}
            </AlertDescription>
          </Alert>
        )}

        <div className="flex flex-col gap-1 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <span>Status:</span>
            <Badge variant="secondary" className="font-mono font-medium">
              {snapshot.state}
            </Badge>
            {snapshot.state === 'syncing' && <Spinner className="size-3.5 text-ring" />}
          </div>
          {snapshot.message && <p>{snapshot.message}</p>}
          {status && (
            <p role="status" className="font-medium text-foreground">
              {status}
            </p>
          )}
        </div>

        <DialogFooter className="flex-row flex-wrap items-center gap-2 sm:justify-start">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleTestConnection}
            disabled={busy}
            className="bg-card dark:bg-card"
          >
            {pending === 'test' && (
              <SpinnerGap className="animate-spin" aria-hidden="true" data-icon="inline-start" />
            )}
            Test connection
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
            type="button"
            variant="outline"
            size="sm"
            onClick={handleSyncNow}
            disabled={busy}
            className="bg-card dark:bg-card"
          >
            {pending === 'sync' ? (
              <SpinnerGap className="animate-spin" aria-hidden="true" data-icon="inline-start" />
            ) : (
              <ArrowClockwise aria-hidden="true" data-icon="inline-start" />
            )}
            Sync now
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={handleDisconnect}
            disabled={busy}
          >
            {pending === 'disconnect' && (
              <SpinnerGap className="animate-spin" aria-hidden="true" data-icon="inline-start" />
            )}
            Disconnect
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onClose}
            disabled={busy}
            className="ml-auto bg-card dark:bg-card"
          >
            <X aria-hidden="true" data-icon="inline-start" />
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
