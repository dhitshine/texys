import { type AnchorHTMLAttributes, type MouseEvent, useEffect, useState } from 'react';

export type AppRoutePath = '/' | '/projects' | '/editor' | '/docs';

export interface RouteState {
  projectId?: string;
}

export interface RouteSnapshot {
  path: AppRoutePath;
  state: RouteState;
}

export interface NavigateOptions {
  replace?: boolean;
}

type RouteListener = () => void;

const listeners = new Set<RouteListener>();
let popstateBound = false;

function isLegacyGuidePath(pathname: string): boolean {
  return pathname === '/guide' || pathname === '/guide/';
}

function normalizePath(pathname: string): AppRoutePath {
  if (pathname === '/editor' || pathname === '/editor/') {
    return '/editor';
  }
  if (pathname === '/projects' || pathname === '/projects/') {
    return '/projects';
  }
  if (pathname === '/docs' || pathname === '/docs/' || isLegacyGuidePath(pathname)) {
    return '/docs';
  }
  return '/';
}

function readRouteState(raw: unknown): RouteState {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const candidate = (raw as { projectId?: unknown }).projectId;
  if (typeof candidate === 'string' && candidate.length > 0) {
    return { projectId: candidate };
  }
  return {};
}

function readCurrentRoute(): RouteSnapshot {
  if (typeof window === 'undefined') {
    return { path: '/', state: {} };
  }
  if (isLegacyGuidePath(window.location.pathname)) {
    window.history.replaceState(
      window.history.state,
      '',
      `/docs${window.location.search}${window.location.hash}`,
    );
  }
  return {
    path: normalizePath(window.location.pathname),
    state: readRouteState(window.history.state),
  };
}

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function ensurePopstateListener(): void {
  if (popstateBound || typeof window === 'undefined') return;
  popstateBound = true;
  window.addEventListener('popstate', notifyListeners);
}

export function navigate(path: AppRoutePath, state?: RouteState, options?: NavigateOptions): void {
  if (typeof window === 'undefined') return;
  const currentPath = normalizePath(window.location.pathname);
  const targetPath = normalizePath(path);
  const nextState: RouteState = state?.projectId ? { projectId: state.projectId } : {};

  if (options?.replace || isLegacyGuidePath(path)) {
    window.history.replaceState(nextState, '', targetPath);
  } else {
    window.history.pushState(nextState, '', targetPath);
  }

  if (targetPath !== currentPath) {
    const previousScrollBehavior = document.documentElement.style.scrollBehavior;
    document.documentElement.style.scrollBehavior = 'auto';
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    document.documentElement.style.scrollBehavior = previousScrollBehavior;
  }

  notifyListeners();
}

export function useRoute(): RouteSnapshot {
  const [route, setRoute] = useState<RouteSnapshot>(() => readCurrentRoute());

  useEffect(() => {
    ensurePopstateListener();
    const handleChange = () => {
      setRoute(readCurrentRoute());
    };
    listeners.add(handleChange);
    handleChange();
    return () => {
      listeners.delete(handleChange);
    };
  }, []);

  return route;
}

export interface LinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> {
  to: AppRoutePath;
  state?: RouteState;
  replace?: boolean;
}

export function Link({ to, state, replace, onClick, target, ...rest }: LinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (target && target !== '_self')
    ) {
      return;
    }
    event.preventDefault();
    navigate(to, state, { replace });
  }

  return <a {...rest} href={to} target={target} onClick={handleClick} />;
}
