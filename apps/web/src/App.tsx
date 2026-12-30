import { ArrowLeft, Lightning } from '@phosphor-icons/react';
import { domAnimation, LazyMotion, MotionConfig } from 'motion/react';
import { Component, lazy, type ReactNode, Suspense, useCallback, useEffect, useState } from 'react';
import { LandingPage } from './pages/LandingPage';
import { navigate, useRoute } from './router';
import { warmEditorServiceWorkerAssets } from './services/service-worker';

export type AppThemeMode = 'dark' | 'light';

const THEME_STORAGE_KEY = 'texys-theme';
const THEME_VERSION_KEY = 'texys-theme-v';
const CURRENT_THEME_VERSION = '3';

const loadEditorPage = () => import('./pages/EditorPage.js');
const EditorPage = lazy(loadEditorPage);

const loadProjectsPage = () => import('./pages/ProjectsPage.js');
const ProjectsPage = lazy(loadProjectsPage);

const loadGuidePage = () => import('./pages/GuidePage.js');
const GuidePage = lazy(loadGuidePage);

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
        <div className="flex items-center gap-2">
          <Lightning
            size={16}
            weight="fill"
            className="text-accent-foreground"
            aria-hidden="true"
          />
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

function ProjectsLoadingSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading TeXys projects"
      className="flex min-h-dvh flex-col bg-background text-foreground"
    >
      <div className="flex h-14 items-center justify-between border-b border-border-subtle bg-card px-6">
        <div className="flex items-center gap-2">
          <Lightning
            size={16}
            weight="fill"
            className="text-accent-foreground"
            aria-hidden="true"
          />
          <span className="font-mono text-sm font-semibold tracking-tight">TeXys</span>
          <span className="ml-2 h-5 w-20 animate-pulse rounded-md bg-muted" />
        </div>
        <span className="h-8 w-28 animate-pulse rounded-md bg-muted" />
      </div>
      <div className="mx-auto grid w-full max-w-[1280px] grid-cols-1 gap-4 p-6 md:grid-cols-2 xl:grid-cols-3">
        <div className="h-40 animate-pulse rounded-xl border border-border-subtle bg-card" />
        <div className="h-40 animate-pulse rounded-xl border border-border-subtle bg-card" />
        <div className="h-40 animate-pulse rounded-xl border border-border-subtle bg-card" />
      </div>
    </div>
  );
}

interface RouteErrorBoundaryProps {
  routeName: 'Editor' | 'Projects' | 'Guide';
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
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
        <h1 className="font-mono text-xl font-bold">{this.props.routeName} unavailable offline</h1>
        <p className="max-w-md text-sm text-muted-foreground">
          The {lowerName} bundle is not cached yet. Open TeXys online once, then try again offline.
        </p>
        <button
          type="button"
          onClick={this.props.onNavigateHome}
          className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-lg bg-accent px-4 text-sm font-semibold text-on-accent transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Back to Home</span>
        </button>
      </main>
    );
  }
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

  const handlePrefetchProjects = useCallback(() => {
    void loadProjectsPage().catch(() => {
      // Prefetch is opportunistic; route load will retry if needed.
    });
  }, []);

  const handlePrefetchGuide = useCallback(() => {
    void loadGuidePage().catch(() => {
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
  } else if (route.path === '/guide') {
    content = (
      <RouteErrorBoundary key={route.path} routeName="Guide" onNavigateHome={handleNavigateHome}>
        <Suspense fallback={<ProjectsLoadingSkeleton />}>
          <GuidePage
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
        onPrefetchGuide={handlePrefetchGuide}
      />
    );
  }

  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">{content}</MotionConfig>
    </LazyMotion>
  );
}
