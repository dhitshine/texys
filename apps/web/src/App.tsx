import { ArrowLeft, SpinnerGap } from '@phosphor-icons/react';
import { domMax, LazyMotion, MotionConfig } from 'motion/react';
import {
  Component,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { BrandWordmark } from '@/components/BrandWordmark';
import { RouteTransition } from '@/components/RouteTransition';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { LandingPage } from './pages/LandingPage';
import { type AppRoutePath, navigate, useRoute } from './router';
import { warmEditorServiceWorkerAssets } from './services/service-worker';

export type AppThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'texys-theme';
const THEME_VERSION_KEY = 'texys-theme-v';
const CURRENT_THEME_VERSION = '3';

const ROUTE_TITLES: Record<AppRoutePath, string> = {
  '/': 'TeXys — Fast Browser LaTeX Editor',
  '/projects': 'Projects — TeXys',
  '/docs': 'Documentation — TeXys',
  '/editor': 'Editor — TeXys',
};

function suppressTransitionsForThemeChange(): void {
  if (typeof document === 'undefined' || !document.head) return;
  const style = document.createElement('style');
  style.setAttribute('data-texys-theme-transition-guard', 'true');
  style.textContent = '*, *::before, *::after { transition: none !important; }';
  document.head.appendChild(style);
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    void window.getComputedStyle(document.documentElement).opacity;
  }

  const cleanup = () => {
    style.remove();
  };
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(cleanup);
    });
  } else {
    cleanup();
  }
}

const loadEditorPage = () => import('./pages/EditorPage.js');
const EditorPage = lazy(loadEditorPage);

const loadProjectsPage = () => import('./pages/ProjectsPage.js');
const ProjectsPage = lazy(loadProjectsPage);

const loadDocsPage = () => import('./pages/DocsPage.js');
const DocsPage = lazy(loadDocsPage);

function readInitialTheme(): AppThemeMode {
  if (typeof window === 'undefined') return 'dark';
  try {
    if (window.localStorage.getItem(THEME_VERSION_KEY) !== CURRENT_THEME_VERSION) {
      window.localStorage.setItem(THEME_VERSION_KEY, CURRENT_THEME_VERSION);
      window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
      return 'dark';
    }
    return window.localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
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
        <div className="flex items-center gap-2.5">
          <BrandWordmark variant="navbar" className="text-base" />
          <Skeleton className="h-6 w-28 rounded-md" />
          <Skeleton className="h-6 w-20 rounded-md" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-7 w-32 rounded-md" />
          <Skeleton className="h-7 w-20 rounded-md" />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="hidden w-56 shrink-0 flex-col gap-2.5 border-r border-border-subtle bg-card p-3 lg:flex">
          <Skeleton className="h-4 w-24 rounded-sm" />
          <Skeleton className="h-4 w-36 rounded-sm" />
          <Skeleton className="h-4 w-32 rounded-sm" />
          <Skeleton className="h-4 w-40 rounded-sm" />
          <Skeleton className="h-4 w-28 rounded-sm" />
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-3 bg-background p-4">
          <Skeleton className="h-5 w-48 rounded-sm" />
          <Skeleton className="h-4 w-full max-w-xl rounded-sm" />
          <Skeleton className="h-4 w-full max-w-lg rounded-sm" />
          <Skeleton className="h-4 w-full max-w-md rounded-sm" />
          <p className="mt-4 inline-flex items-center gap-2 font-mono text-xs text-muted-foreground">
            <SpinnerGap className="size-3.5 animate-spin" aria-hidden="true" />
            <span>Loading editor workspace…</span>
          </p>
        </div>

        <div className="hidden w-[440px] shrink-0 items-center justify-center border-l border-border-subtle bg-pdf-backdrop p-6 lg:flex">
          <Skeleton className="h-80 w-60 rounded-sm border border-border-subtle bg-card" />
        </div>
      </div>
    </div>
  );
}

function ProjectsLoadingSkeleton({
  routeLabel = 'Loading TeXys projects',
}: {
  routeLabel?: string;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={routeLabel}
      className="flex min-h-dvh flex-col bg-background text-foreground"
    >
      <div className="flex h-16 items-center justify-between border-b border-border-subtle bg-card px-6">
        <div className="flex items-center gap-3">
          <BrandWordmark variant="navbar" className="text-lg" />
          <Skeleton className="h-5 w-20 rounded-md" />
        </div>
        <Skeleton className="h-8 w-28 rounded-full" />
      </div>
      <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-4 p-6 md:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-40 rounded-2xl border border-border-subtle bg-card" />
        <Skeleton className="h-40 rounded-2xl border border-border-subtle bg-card" />
        <Skeleton className="h-40 rounded-2xl border border-border-subtle bg-card" />
      </div>
    </div>
  );
}

interface RouteErrorBoundaryProps {
  routeName: 'Editor' | 'Projects' | 'Docs';
  children: ReactNode;
  onNavigateHome: () => void;
}

interface RouteErrorBoundaryState {
  failed: boolean;
}

class RouteErrorBoundary extends Component<RouteErrorBoundaryProps, RouteErrorBoundaryState> {
  state: RouteErrorBoundaryState = { failed: false };

  static getDerivedStateFromError(): RouteErrorBoundaryState {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const lowerName = this.props.routeName.toLowerCase();
    return (
      <main
        id="main-content"
        tabIndex={-1}
        className="flex min-h-dvh items-center justify-center bg-background px-6 text-foreground outline-none"
      >
        <Card className="w-full max-w-md rounded-3xl border border-border-subtle bg-card text-center shadow-sm ring-0">
          <CardContent className="flex flex-col items-center gap-4">
            <BrandWordmark variant="navbar" />
            <h1 className="font-display text-2xl font-normal tracking-[-0.02em] text-foreground">
              {this.props.routeName} unavailable offline
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              The {lowerName} bundle is not cached yet. Open TeXys online once, then try again
              offline.
            </p>
            <Button size="lg" onClick={this.props.onNavigateHome}>
              <ArrowLeft data-icon="inline-start" aria-hidden="true" />
              <span>Back to Home</span>
            </Button>
          </CardContent>
        </Card>
      </main>
    );
  }
}

export function App() {
  const route = useRoute();
  const [theme, setTheme] = useState<AppThemeMode>(readInitialTheme);
  const prevRoutePathRef = useRef<AppRoutePath>(route.path);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Storage may be disabled in private/sandboxed browsing modes.
    }
  }, [theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = ROUTE_TITLES[route.path];
    }
  }, [route.path]);

  useEffect(() => {
    if (prevRoutePathRef.current === route.path) {
      return;
    }
    prevRoutePathRef.current = route.path;
    if (typeof document === 'undefined') return;

    const focusMainTarget = (): boolean => {
      const target =
        document.getElementById('main-content') ??
        document.querySelector<HTMLElement>('main') ??
        document.querySelector<HTMLElement>('h1');
      if (!target) return false;
      if (!target.hasAttribute('tabindex')) {
        target.setAttribute('tabindex', '-1');
      }
      target.focus({ preventScroll: true });
      return true;
    };

    let observer: MutationObserver | null = null;
    let frameId: number | null = null;

    const tryFocusOrObserve = () => {
      if (focusMainTarget()) return;
      if (typeof MutationObserver === 'undefined') return;
      observer = new MutationObserver(() => {
        if (focusMainTarget()) {
          observer?.disconnect();
          observer = null;
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    };

    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      frameId = window.requestAnimationFrame(tryFocusOrObserve);
    } else {
      tryFocusOrObserve();
    }

    return () => {
      if (frameId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(frameId);
      }
      observer?.disconnect();
    };
  }, [route.path]);

  const handleToggleTheme = useCallback(() => {
    suppressTransitionsForThemeChange();
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const handlePrefetchEditor = useCallback(() => {
    void loadEditorPage().catch(() => {
      // Prefetch is opportunistic; route load will retry if needed.
    });
  }, []);

  const handlePrefetchProjects = useCallback(() => {
    void loadProjectsPage().catch(() => {
      // Prefetch is opportunistic; route load will retry if needed.
    });
  }, []);

  const handlePrefetchDocs = useCallback(() => {
    void loadDocsPage().catch(() => {
      // Prefetch is opportunistic; route load will retry if needed.
    });
  }, []);

  const handleNavigateHome = useCallback(() => {
    navigate('/');
  }, []);

  const handleOpenProjects = useCallback(() => {
    navigate('/projects');
  }, []);

  const handleOpenProject = useCallback((projectId: string) => {
    navigate('/editor', { projectId });
  }, []);

  useEffect(() => {
    if (route.path === '/editor' || route.path === '/projects') {
      warmEditorServiceWorkerAssets();
    }
  }, [route.path]);

  let content: ReactNode;

  if (route.path === '/projects') {
    content = (
      <RouteErrorBoundary key={route.path} routeName="Projects" onNavigateHome={handleNavigateHome}>
        <Suspense fallback={<ProjectsLoadingSkeleton />}>
          <ProjectsPage
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onOpenProject={handleOpenProject}
            onNavigateHome={handleNavigateHome}
          />
        </Suspense>
      </RouteErrorBoundary>
    );
  } else if (route.path === '/editor') {
    content = (
      <RouteErrorBoundary key={route.path} routeName="Editor" onNavigateHome={handleNavigateHome}>
        <Suspense fallback={<EditorLoadingSkeleton />}>
          <EditorPage
            theme={theme}
            onToggleTheme={handleToggleTheme}
            initialProjectId={route.state.projectId}
            onNavigateHome={handleNavigateHome}
            onOpenProjects={handleOpenProjects}
          />
        </Suspense>
      </RouteErrorBoundary>
    );
  } else if (route.path === '/docs') {
    content = (
      <RouteErrorBoundary key={route.path} routeName="Docs" onNavigateHome={handleNavigateHome}>
        <Suspense fallback={<ProjectsLoadingSkeleton routeLabel="Loading TeXys documentation" />}>
          <DocsPage
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onPrefetchEditor={handlePrefetchEditor}
            onPrefetchProjects={handlePrefetchProjects}
          />
        </Suspense>
      </RouteErrorBoundary>
    );
  } else {
    content = (
      <LandingPage
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onPrefetchEditor={handlePrefetchEditor}
        onPrefetchProjects={handlePrefetchProjects}
        onPrefetchDocs={handlePrefetchDocs}
      />
    );
  }

  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        <RouteTransition routeKey={route.path}>{content}</RouteTransition>
      </MotionConfig>
    </LazyMotion>
  );
}
