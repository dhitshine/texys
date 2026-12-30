import { m } from 'motion/react';
import { type ReactElement, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

export interface BrandWordmarkProps {
  variant: 'hero' | 'navbar';
  className?: string;
}

const SWEEP_EASE = [0.22, 1, 0.36, 1] as const;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReduced(media.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setReduced(event.matches);
    };
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleChange);
      return () => media.removeEventListener('change', handleChange);
    }
    return undefined;
  }, []);

  return reduced;
}

export function BrandWordmark({ variant, className }: BrandWordmarkProps): ReactElement {
  const reducedMotion = usePrefersReducedMotion();
  const [replayCount, setReplayCount] = useState(0);

  if (variant === 'navbar') {
    return (
      <span
        data-wordmark-variant="navbar"
        className={cn(
          'inline-flex items-baseline font-display text-xl font-semibold tracking-tight text-foreground select-none',
          className,
        )}
      >
        <span className="rounded-[3px] bg-accent-select px-[0.06em] text-accent-foreground">
          TeX
        </span>
        <span>ys</span>
      </span>
    );
  }

  if (reducedMotion) {
    return (
      <span
        data-wordmark-variant="hero"
        data-wordmark-state="static"
        className={cn(
          'inline-flex items-baseline font-display leading-[inherit] tracking-[inherit] text-inherit',
          className,
        )}
      >
        <span className="rounded-[4px] bg-accent-select px-[0.05em] text-accent-foreground">
          TeX
        </span>
        <span>ys</span>
      </span>
    );
  }

  const handleReplay = () => {
    setReplayCount((count) => count + 1);
  };

  return (
    <button
      type="button"
      aria-label="TeXys"
      data-wordmark-variant="hero"
      data-wordmark-state="animated"
      data-replay-count={replayCount}
      onPointerEnter={handleReplay}
      onClick={handleReplay}
      className={cn(
        'relative inline-flex cursor-pointer appearance-none items-baseline border-0 bg-transparent p-0 font-display leading-[inherit] tracking-[inherit] text-inherit focus-visible:rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        className,
      )}
    >
      <span className="relative inline-block px-[0.04em]">
        <m.span
          key={`sweep-${replayCount}`}
          data-wordmark-sweep="true"
          aria-hidden="true"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.88, ease: SWEEP_EASE }}
          className="pointer-events-none absolute inset-x-0 top-[0.08em] bottom-[0.06em] origin-left rounded-[4px] bg-accent-select"
        />
        <m.span
          key={`caret-${replayCount}`}
          aria-hidden="true"
          initial={{ left: '0%', opacity: 1 }}
          animate={{
            left: '100%',
            opacity: [1, 1, 1, 0.3, 1, 0.3, 1],
          }}
          transition={{
            left: { duration: 0.88, ease: SWEEP_EASE },
            opacity: {
              delay: 0.88,
              duration: 2.4,
              repeat: Number.POSITIVE_INFINITY,
              ease: 'easeInOut',
            },
          }}
          className="pointer-events-none absolute top-[0.05em] bottom-[0.03em] z-10 w-[2px] -translate-x-1/2 rounded-full bg-accent"
        >
          <span className="absolute -top-[4px] left-1/2 size-[6px] -translate-x-1/2 rounded-full bg-accent" />
          <span className="absolute -bottom-[4px] left-1/2 size-[6px] -translate-x-1/2 rounded-full bg-accent" />
        </m.span>
        <span className="relative z-[1] text-accent-foreground">TeX</span>
      </span>
      <span>ys</span>
    </button>
  );
}
