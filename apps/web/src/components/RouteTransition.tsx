import { m } from 'motion/react';
import type { ReactElement, ReactNode } from 'react';

export interface RouteTransitionProps {
  routeKey: string;
  children: ReactNode;
}

const ROUTE_EASE = [0.22, 1, 0.36, 1] as const;

export function RouteTransition({ routeKey, children }: RouteTransitionProps): ReactElement {
  return (
    <m.div
      key={routeKey}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: ROUTE_EASE }}
      className="min-w-0"
    >
      {children}
    </m.div>
  );
}
