import { CheckCircle, Info, WarningCircle, X } from '@phosphor-icons/react';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Button } from '@/components/ui/button';

export type ToastVariant = 'info' | 'success' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastOptions {
  message: string;
  variant?: ToastVariant;
  durationMs?: number;
  action?: ToastAction;
}

export interface ToastContextValue {
  showToast: (options: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
  action?: ToastAction;
}

interface ToastTimerEntry {
  timer: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
  hovered: boolean;
  focused: boolean;
}

const DEFAULT_TOAST_DURATION_MS = 4000;

const ToastContext = createContext<ToastContextValue | null>(null);

function renderVariantIcon(variant: ToastVariant) {
  switch (variant) {
    case 'success':
      return (
        <CheckCircle size={16} weight="fill" className="shrink-0 text-success" aria-hidden="true" />
      );
    case 'warning':
      return (
        <WarningCircle
          size={16}
          weight="fill"
          className="shrink-0 text-warning-foreground"
          aria-hidden="true"
        />
      );
    case 'error':
      return (
        <WarningCircle
          size={16}
          weight="fill"
          className="shrink-0 text-destructive-foreground"
          aria-hidden="true"
        />
      );
    case 'info':
      return (
        <Info
          size={16}
          weight="fill"
          className="shrink-0 text-info-foreground"
          aria-hidden="true"
        />
      );
  }
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<string, ToastTimerEntry>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      if (existing.timer !== null) {
        clearTimeout(existing.timer);
      }
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const scheduleToastDismiss = useCallback((id: string, entry: ToastTimerEntry) => {
    entry.startedAt = Date.now();
    entry.timer = setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, entry.remainingMs);
  }, []);

  const pauseToast = useCallback((id: string, reason: 'hover' | 'focus') => {
    const entry = timersRef.current.get(id);
    if (!entry) return;
    if (reason === 'hover') {
      entry.hovered = true;
    } else {
      entry.focused = true;
    }
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
      const elapsed = Math.max(0, Date.now() - entry.startedAt);
      entry.remainingMs = Math.max(0, entry.remainingMs - elapsed);
    }
  }, []);

  const resumeToast = useCallback(
    (id: string, reason: 'hover' | 'focus') => {
      const entry = timersRef.current.get(id);
      if (!entry) return;
      if (reason === 'hover') {
        entry.hovered = false;
      } else {
        entry.focused = false;
      }
      if (!entry.hovered && !entry.focused && entry.timer === null) {
        if (entry.remainingMs <= 0) {
          dismissToast(id);
          return;
        }
        scheduleToastDismiss(id, entry);
      }
    },
    [dismissToast, scheduleToastDismiss],
  );

  const showToast = useCallback(
    ({
      message,
      variant = 'info',
      durationMs = DEFAULT_TOAST_DURATION_MS,
      action,
    }: ToastOptions) => {
      const id = `toast-${nextIdRef.current++}`;
      const nextToast: ToastItem = { id, message, variant, action };
      setToasts((prev) => [...prev, nextToast]);

      const shouldPersist = variant === 'error' || Boolean(action);
      const effectiveDurationMs = shouldPersist ? 0 : durationMs;

      if (effectiveDurationMs > 0) {
        const entry: ToastTimerEntry = {
          timer: null,
          remainingMs: effectiveDurationMs,
          startedAt: Date.now(),
          hovered: false,
          focused: false,
        };
        timersRef.current.set(id, entry);
        scheduleToastDismiss(id, entry);
      }

      return id;
    },
    [scheduleToastDismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const entry of timers.values()) {
        if (entry.timer !== null) {
          clearTimeout(entry.timer);
        }
      }
      timers.clear();
    };
  }, []);

  const contextValue = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={contextValue}>
      {children}
      <section
        aria-label="Notifications"
        aria-live="polite"
        aria-relevant="additions text"
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 mx-auto flex w-auto max-w-sm flex-col gap-2 sm:right-4 sm:left-auto sm:mx-0 sm:w-full"
      >
        {toasts.map((toast) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: hover/focus pause keeps notifications readable (WCAG 2.2.1)
          <div
            key={toast.id}
            data-slot="toast"
            onMouseEnter={() => pauseToast(toast.id, 'hover')}
            onMouseLeave={() => resumeToast(toast.id, 'hover')}
            onFocus={() => pauseToast(toast.id, 'focus')}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                resumeToast(toast.id, 'focus');
              }
            }}
            className="pointer-events-auto flex items-center gap-3 rounded-xl border border-border-subtle bg-card px-3.5 py-2.5 text-xs text-foreground shadow-[var(--shadow-lg)] animate-in fade-in-0 slide-in-from-bottom-2 animate-out fade-out-0 zoom-out-[var(--scale-medium, 0.97)] duration-[var(--duration-medium, 350ms)] data-closed:duration-[var(--duration-quick, 150ms)] ease-[var(--ease-smooth-out, cubic-bezier(0.22, 1, 0.36, 1))] data-closed:ease-[var(--ease-smooth-out, cubic-bezier(0.22, 1, 0.36, 1))]"
          >
            {renderVariantIcon(toast.variant)}
            <span className="min-w-0 flex-1 leading-snug">{toast.message}</span>
            {toast.action && (
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => {
                  toast.action?.onClick();
                  dismissToast(toast.id);
                }}
                className="shrink-0 rounded-md border-border-subtle bg-primary text-accent-foreground hover:bg-secondary hover:text-accent-foreground dark:bg-primary dark:hover:bg-secondary"
              >
                {toast.action.label}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="Dismiss message"
              onClick={() => dismissToast(toast.id)}
              className="shrink-0 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <X aria-hidden="true" />
            </Button>
          </div>
        ))}
      </section>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}
