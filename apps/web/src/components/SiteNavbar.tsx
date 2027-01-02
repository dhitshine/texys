import { ArrowRight, Menu, Moon, Sun } from 'lucide-react';
import { m } from 'motion/react';
import { type MouseEvent, type ReactElement, useState } from 'react';
import { BrandWordmark } from '@/components/BrandWordmark';
import { GitHubIcon } from '@/components/GitHubIcon';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { resolveTeXysLinks } from '@/config/links';
import { MOTION_EASE_OUT, MOTION_SPRING } from '@/lib/motion';
import { cn } from '@/lib/utils';
import { type AppRoutePath, Link } from '@/router';

export type SiteNavActive = 'overview' | 'speed' | 'compare' | 'docs';

export interface SiteNavbarProps {
  active: SiteNavActive;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onPrefetchProjects?: () => void;
  onPrefetchDocs?: () => void;
  onPrefetchGuide?: () => void;
}

interface NavItemConfig {
  id: SiteNavActive;
  label: string;
  to?: AppRoutePath;
  href?: string;
  prefetch?: () => void;
}

export function SiteNavbar({
  active,
  theme,
  onToggleTheme,
  onPrefetchProjects,
  onPrefetchDocs,
  onPrefetchGuide,
}: SiteNavbarProps): ReactElement {
  const [mobileOpen, setMobileOpen] = useState(false);
  const links = resolveTeXysLinks();
  const isLanding = active === 'overview' || active === 'speed' || active === 'compare';
  const themeLabel = theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';

  function handleBrandClick(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      !isLanding
    ) {
      return;
    }
    event.preventDefault();
    if (typeof window === 'undefined') return;
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', '/');
    }
    const prefersReduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: prefersReduced ? 'auto' : 'smooth' });
  }

  const navItems: NavItemConfig[] = [
    isLanding
      ? { id: 'overview', label: 'Overview', href: '#overview' }
      : { id: 'overview', label: 'Overview', to: '/' },
    { id: 'speed', label: 'Speed', href: isLanding ? '#speed' : '/#speed' },
    { id: 'compare', label: 'Compare', href: isLanding ? '#compare' : '/#compare' },
    { id: 'docs', label: 'Docs', to: '/docs', prefetch: onPrefetchDocs ?? onPrefetchGuide },
  ];

  const renderDesktopItem = (item: NavItemConfig) => {
    const isActive = item.id === active;
    const itemClass = cn(
      'relative inline-flex items-center rounded-full px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-[color,background-color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
      isActive ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
    );
    const inner = (
      <>
        {isActive && (
          <m.span
            layoutId="texys-nav-pill"
            aria-hidden="true"
            transition={MOTION_SPRING}
            className="absolute inset-0 rounded-full bg-secondary"
          />
        )}
        <span className="relative z-10">{item.label}</span>
      </>
    );

    if (item.to) {
      return (
        <Link
          key={item.id}
          to={item.to}
          aria-current={isActive ? 'page' : undefined}
          data-active={isActive ? 'true' : undefined}
          onPointerEnter={item.prefetch}
          onFocus={item.prefetch}
          className={itemClass}
        >
          {inner}
        </Link>
      );
    }

    return (
      <a
        key={item.id}
        href={item.href}
        aria-current={isActive ? 'page' : undefined}
        data-active={isActive ? 'true' : undefined}
        className={itemClass}
      >
        {inner}
      </a>
    );
  };

  const renderMobileItem = (item: NavItemConfig, index: number) => {
    const isActive = item.id === active;
    const itemClass = cn(
      'flex h-10 w-full items-center justify-between rounded-xl px-3.5 text-sm font-medium transition-[color,background-color] duration-150 ease-[var(--ease-out-expo)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
      isActive
        ? 'bg-secondary text-foreground'
        : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground',
    );

    const handleClose = () => setMobileOpen(false);

    return (
      <m.div
        key={item.id}
        initial={{ opacity: 0, x: 8 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.25, delay: index * 0.04, ease: MOTION_EASE_OUT }}
      >
        {item.to ? (
          <Link
            to={item.to}
            aria-current={isActive ? 'page' : undefined}
            data-active={isActive ? 'true' : undefined}
            onPointerEnter={item.prefetch}
            onFocus={item.prefetch}
            onClick={handleClose}
            className={itemClass}
          >
            <span>{item.label}</span>
          </Link>
        ) : (
          <a
            href={item.href}
            aria-current={isActive ? 'page' : undefined}
            data-active={isActive ? 'true' : undefined}
            onClick={handleClose}
            className={itemClass}
          >
            <span>{item.label}</span>
          </a>
        )}
      </m.div>
    );
  };

  return (
    <header className="sticky top-0 z-40 border-b border-border-subtle bg-background/85 backdrop-blur-md">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-accent focus:px-3 focus:py-2 focus:text-sm focus:font-semibold focus:text-on-accent focus:outline-none focus:ring-2 focus:ring-ring"
      >
        Skip to main content
      </a>
      <div className="mx-auto flex min-h-16 max-w-[1280px] flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-2 sm:px-6 lg:px-8">
        <Link
          to="/"
          aria-label="TeXys home"
          onClick={handleBrandClick}
          className="inline-flex shrink-0 items-center rounded-md px-1 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <BrandWordmark variant="navbar" />
        </Link>

        <nav
          aria-label="Primary"
          className="hidden max-w-full flex-wrap items-center justify-center gap-0.5 rounded-full border border-border-subtle bg-card/80 p-1 shadow-sm md:flex"
        >
          {navItems.map(renderDesktopItem)}
        </nav>

        <div className="flex shrink-0 flex-wrap items-center gap-1.5 sm:gap-2">
          {links.repoUrl && (
            <a
              href={links.repoUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="View TeXys on GitHub"
              title="View TeXys on GitHub"
              className={buttonVariants({ variant: 'ghost', size: 'icon-sm' })}
            >
              <GitHubIcon size={18} aria-hidden="true" />
            </a>
          )}

          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onToggleTheme}
            aria-label={themeLabel}
            title={themeLabel}
          >
            {theme === 'dark' ? (
              <Sun size={18} aria-hidden="true" />
            ) : (
              <Moon size={18} aria-hidden="true" />
            )}
          </Button>

          <Link
            to="/projects"
            onPointerEnter={onPrefetchProjects}
            onFocus={onPrefetchProjects}
            className={cn(buttonVariants({ size: 'sm' }), 'hidden sm:inline-flex')}
          >
            <span>Open projects</span>
            <ArrowRight data-icon="inline-end" aria-hidden="true" />
          </Link>

          <div className="md:hidden">
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger
                render={
                  <Button variant="outline" size="icon-sm" aria-label="Open navigation menu" />
                }
              >
                <Menu size={18} aria-hidden="true" />
              </SheetTrigger>
              <SheetContent
                side="right"
                className="w-[min(20rem,88vw)] border-border-subtle bg-card text-foreground"
              >
                <SheetHeader className="border-b border-border-subtle pb-4">
                  <SheetTitle className="font-display text-xl font-semibold text-foreground">
                    Navigation
                  </SheetTitle>
                  <SheetDescription className="sr-only">Browse TeXys pages</SheetDescription>
                </SheetHeader>

                <nav aria-label="Mobile" className="flex flex-col gap-1 p-4">
                  {navItems.map(renderMobileItem)}
                </nav>

                <div className="mt-auto flex flex-col gap-2 border-t border-border-subtle p-4">
                  <Link
                    to="/projects"
                    onPointerEnter={onPrefetchProjects}
                    onFocus={onPrefetchProjects}
                    onClick={() => setMobileOpen(false)}
                    className={cn(buttonVariants(), 'w-full')}
                  >
                    <span>Open projects</span>
                    <ArrowRight data-icon="inline-end" aria-hidden="true" />
                  </Link>
                  {links.repoUrl && (
                    <a
                      href={links.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => setMobileOpen(false)}
                      className={cn(buttonVariants({ variant: 'outline' }), 'w-full')}
                    >
                      <GitHubIcon data-icon="inline-start" aria-hidden="true" />
                      <span>GitHub</span>
                    </a>
                  )}
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  );
}
