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
import { normalizeWebDavUrl, validateSyncConfig } from '../services/sync-config';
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
type InvalidField = 'url' | 'username' | 'password' | null;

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
  const [invalidField, setInvalidField] = useState<InvalidField>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction>(null);
  const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);

  const urlInputRef = useRef<HTMLInputElement>(null);
  const usernameInputRef = useRef<HTMLInputElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const disconnectTriggerRef = useRef<HTMLButtonElement>(null);
  const cancelDisconnectRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  const urlId = useId();
  const usernameId = useId();
  const passwordId = useId();
  const autoSyncId = useId();
  const alertId = useId();

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setDraft(config ? { ...config } : EMPTY_DRAFT);
      setAlert(null);
      setInvalidField(null);
      setStatus(null);
      setConfirmDisconnectOpen(false);
    } else if (!open && wasOpenRef.current) {
      setConfirmDisconnectOpen(false);
    }
    wasOpenRef.current = open;
  }, [open, config]);

  function validateDraft(): WebDavConfig | null {
    const { config: validated, error } = validateSyncConfig(draft);
    if (!validated) {
      setAlert(error);
      if (!normalizeWebDavUrl(draft.url)) {
        setInvalidField('url');
        urlInputRef.current?.focus();
      } else if (!draft.username.trim()) {
        setInvalidField('username');
        usernameInputRef.current?.focus();
      } else {
        setInvalidField('password');
        passwordInputRef.current?.focus();
      }
      return null;
    }
    setInvalidField(null);
    return validated;
  }

  async function runAction(action: Exclude<PendingAction, null>, task: () => Promise<void> | void) {
    if (pending) return;
    setPending(action);
    setAlert(null);
    setInvalidField(null);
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
      setStatus('Connection works');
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

  function handleConfirmDisconnect() {
    setConfirmDisconnectOpen(false);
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
        className="max-h-[90dvh] gap-4 overflow-y-auto overscroll-contain sm:max-w-md"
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
            Use a WebDAV app password, not your main account password.
          </AlertDescription>
        </Alert>

        <FieldGroup className="gap-3">
          <Field className="gap-1.5" data-invalid={invalidField === 'url' ? 'true' : undefined}>
            <FieldLabel htmlFor={urlId} className="text-xs font-medium">
              WebDAV URL
            </FieldLabel>
            <Input
              ref={urlInputRef}
              id={urlId}
              type="url"
              value={draft.url}
              onChange={(event) => {
                setDraft({ ...draft, url: event.target.value });
                if (invalidField === 'url') setInvalidField(null);
              }}
              disabled={busy}
              aria-invalid={invalidField === 'url' ? true : undefined}
              aria-describedby={
                alert && (invalidField === 'url' || invalidField === null) ? alertId : undefined
              }
              className="h-8 text-base sm:text-xs"
            />
          </Field>

          <Field
            className="gap-1.5"
            data-invalid={invalidField === 'username' ? 'true' : undefined}
          >
            <FieldLabel htmlFor={usernameId} className="text-xs font-medium">
              Username
            </FieldLabel>
            <Input
              ref={usernameInputRef}
              id={usernameId}
              type="text"
              autoComplete="username"
              value={draft.username}
              onChange={(event) => {
                setDraft({ ...draft, username: event.target.value });
                if (invalidField === 'username') setInvalidField(null);
              }}
              disabled={busy}
              aria-invalid={invalidField === 'username' ? true : undefined}
              aria-describedby={
                alert && (invalidField === 'username' || invalidField === null)
                  ? alertId
                  : undefined
              }
              className="h-8 text-base sm:text-xs"
            />
          </Field>

          <Field
            className="gap-1.5"
            data-invalid={invalidField === 'password' ? 'true' : undefined}
          >
            <FieldLabel htmlFor={passwordId} className="text-xs font-medium">
              App password
            </FieldLabel>
            <Input
              ref={passwordInputRef}
              id={passwordId}
              type="password"
              autoComplete="current-password"
              value={draft.password}
              onChange={(event) => {
                setDraft({ ...draft, password: event.target.value });
                if (invalidField === 'password') setInvalidField(null);
              }}
              disabled={busy}
              aria-invalid={invalidField === 'password' ? true : undefined}
              aria-describedby={
                alert && (invalidField === 'password' || invalidField === null)
                  ? alertId
                  : undefined
              }
              className="h-8 text-base sm:text-xs"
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
          <Alert id={alertId} variant="destructive" className="py-2">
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
            {snapshot.state === 'syncing' && (
              <Spinner className="size-3.5 text-accent-foreground" />
            )}
          </div>
          {snapshot.message && <p>{snapshot.message}</p>}
          <p
            role="status"
            aria-live="polite"
            className={status ? 'font-medium text-foreground' : 'sr-only'}
          >
            {status ?? ''}
          </p>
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
            ref={disconnectTriggerRef}
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setConfirmDisconnectOpen(true)}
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

        <AlertDialog
          open={confirmDisconnectOpen}
          onOpenChange={(nextOpen) => setConfirmDisconnectOpen(nextOpen)}
        >
          <AlertDialogContent
            aria-modal="true"
            initialFocus={cancelDisconnectRef}
            finalFocus={disconnectTriggerRef}
            size="sm"
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Disconnect WebDAV?</AlertDialogTitle>
              <AlertDialogDescription>
                This removes your WebDAV URL and app password from this browser. Your projects stay
                safe.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                ref={cancelDisconnectRef}
                size="sm"
                className="bg-card dark:bg-card"
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                size="sm"
                onClick={handleConfirmDisconnect}
                className="bg-destructive text-on-destructive hover:bg-destructive/90"
              >
                Disconnect WebDAV
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
