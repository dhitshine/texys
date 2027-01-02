import { m } from 'motion/react';
import type { ReactElement, ReactNode } from 'react';
import { MOTION_EASE_OUT } from '@/lib/motion';

export interface RouteTransitionProps {
  routeKey: string;
  children: ReactNode;
}

export function RouteTransition({ routeKey, children }: RouteTransitionProps): ReactElement {
  if (routeKey === '/editor') {
    return <div className="min-w-0">{children}</div>;
  }

  return (
    <m.div
      key={routeKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.14, ease: MOTION_EASE_OUT }}
      className="min-w-0"
    >
      {children}
    </m.div>
  );
}
