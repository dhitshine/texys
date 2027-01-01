import type { ReactElement } from 'react';
import { cn } from '@/lib/utils';

export interface BrandWordmarkProps {
  variant: 'hero' | 'navbar';
  className?: string;
}

export function BrandWordmark({ variant, className }: BrandWordmarkProps): ReactElement {
  if (variant === 'navbar') {
    return (
      <span
        data-wordmark-variant="navbar"
        data-wordmark-state="static"
        className={cn(
          'inline-flex items-baseline font-display text-xl font-semibold tracking-tight text-foreground select-none',
          className,
        )}
      >
        TeXys
      </span>
    );
  }

  return (
    <span
      data-wordmark-variant="hero"
      data-wordmark-state="static"
      className={cn(
        'inline-flex items-baseline font-display leading-[inherit] tracking-[inherit] text-inherit',
        className,
      )}
    >
      TeXys
    </span>
  );
}
