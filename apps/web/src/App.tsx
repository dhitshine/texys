import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Lightning } from '@phosphor-icons/react';
import { LandingPage } from './pages/LandingPage';
import { navigate, useRoute } from './router';

export type AppThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'texys-theme';
const THEME_VERSION_KEY = 'texys-theme-v';
const CURRENT_THEME_VERSION = '2';

const loadEditorPage = () => import('./pages/EditorPage.js');
const EditorPage = lazy(loadEditorPage);

function readInitialTheme(): AppThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    if (window.localStorage.getItem(THEME_VERSION_KEY) !== CURRENT_THEME_VERSION) {
      window.localStorage.setItem(THEME_VERSION_KEY, CURRENT_THEME_VERSION);
      window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
      return 'light';
    }
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

function EditorLoadingSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading TeXys editor"
      className="flex min-h-dvh flex-col bg-background text-foreground"
    >
      <div className="flex h-12 items-center justify-between border-b border-border-subtle bg-card px-3">
        <div className="flex items-center gap-2">
          <Lightning size={16} weight="fill" className="text-accent-foreground" aria-hidden="true" />
          <span className="font-mono text-sm font-semibold tracking-tight">TeXys</span>
          <span className="ml-2 h-6 w-28 animate-pulse rounded-md bg-muted" />
          <span className="h-6 w-20 animate-pulse rounded-md bg-muted" />
        </div>
        <div className="flex items-center gap-2">
          <span className="h-7 w-32 animate-pulse rounded-md bg-muted" />
          <span className="h-7 w-20 animate-pulse rounded-md bg-muted" />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden w-56 shrink-0 flex-col gap-2 border-r border-border-subtle bg-card p-3 lg:flex">
          <div className="h-4 w-24 animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-36 animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-32 animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-40 animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-28 animate-pulse rounded-sm bg-muted" />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3 bg-background p-4">
          <div className="h-5 w-48 animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-full max-w-xl animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-full max-w-lg animate-pulse rounded-sm bg-muted" />
          <div className="h-4 w-full max-w-md animate-pulse rounded-sm bg-muted" />
          <p className="mt-4 font-mono text-xs text-muted-foreground">
            Loading editor workspace...
          </p>
        </div>

        <div className="hidden w-[440px] shrink-0 items-center justify-center border-l border-border-subtle bg-pdf-backdrop p-6 lg:flex">
          <div className="h-80 w-60 animate-pulse rounded-sm border border-border-subtle bg-card" />
        </div>
      </div>
    </div>
  );
}

export function App() {
  const route = useRoute();
  const [theme, setTheme] = useState<AppThemeMode>(readInitialTheme);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Storage may be disabled in private/sandboxed browsing modes.
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handlePrefetchEditor = useCallback(() => {
    void loadEditorPage().catch(() => {
      // Prefetch is opportunistic; route load will retry if needed.
    });
  }, []);

  const handleNavigateHome = useCallback(() => {
    navigate('/');
  }, []);

  if (route.path === '/editor') {
    return (
      <Suspense fallback={<EditorLoadingSkeleton />}>
        <EditorPage
          theme={theme}
          onToggleTheme={handleToggleTheme}
          initialProjectId={route.state.projectId}
          onNavigateHome={handleNavigateHome}
        />
      </Suspense>
    );
  }

  return (
    <LandingPage
      theme={theme}
      onToggleTheme={handleToggleTheme}
      onPrefetchEditor={handlePrefetchEditor}
    />
  );
}
