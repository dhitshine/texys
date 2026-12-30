import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from 'react';

export interface SplitWorkspaceProps {
  leftPane: ReactNode;
  centerPane: ReactNode;
  rightPane: ReactNode;
  defaultLeftWidth?: number;
  defaultRightWidth?: number;
  minLeftWidth?: number;
  maxLeftWidth?: number;
  minRightWidth?: number;
  maxRightWidth?: number;
  minCenterWidth?: number;
}

type HandleSide = 'left' | 'right';

interface ActiveDrag {
  side: HandleSide;
  startX: number;
  startWidth: number;
  pointerId: number;
}

const KEYBOARD_STEP_PX = 16;
const KEYBOARD_SHIFT_STEP_PX = 48;
const HANDLE_WIDTH_PX = 6;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function SplitWorkspace({
  leftPane,
  centerPane,
  rightPane,
  defaultLeftWidth = 228,
  defaultRightWidth = 460,
  minLeftWidth = 160,
  maxLeftWidth = 420,
  minRightWidth = 260,
  maxRightWidth = 760,
  minCenterWidth = 320,
}: SplitWorkspaceProps) {
  const [leftWidth, setLeftWidth] = useState(() =>
    clamp(defaultLeftWidth, minLeftWidth, maxLeftWidth),
  );
  const [rightWidth, setRightWidth] = useState(() =>
    clamp(defaultRightWidth, minRightWidth, maxRightWidth),
  );
  const [draggingSide, setDraggingSide] = useState<HandleSide | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<ActiveDrag | null>(null);

  function computeMaxForSide(side: HandleSide): number {
    const baseMax = side === 'left' ? maxLeftWidth : maxRightWidth;
    const containerWidth = containerRef.current?.clientWidth ?? 0;
    if (containerWidth <= 0) {
      return baseMax;
    }
    const oppositeWidth = side === 'left' ? rightWidth : leftWidth;
    const available = containerWidth - oppositeWidth - minCenterWidth - HANDLE_WIDTH_PX * 2;
    const minForSide = side === 'left' ? minLeftWidth : minRightWidth;
    return Math.max(minForSide, Math.min(baseMax, available));
  }

  function applyWidth(side: HandleSide, nextValue: number) {
    if (side === 'left') {
      setLeftWidth(clamp(Math.round(nextValue), minLeftWidth, computeMaxForSide('left')));
    } else {
      setRightWidth(clamp(Math.round(nextValue), minRightWidth, computeMaxForSide('right')));
    }
  }

  function handlePointerDown(side: HandleSide, event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    dragRef.current = {
      side,
      startX: event.clientX,
      startWidth: side === 'left' ? leftWidth : rightWidth,
      pointerId: event.pointerId,
    };
    setDraggingSide(side);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handlePointerMove(side: HandleSide, event: PointerEvent<HTMLDivElement>) {
    const active = dragRef.current;
    if (!active || active.side !== side || active.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - active.startX;
    const nextWidth = side === 'left' ? active.startWidth + deltaX : active.startWidth - deltaX;
    applyWidth(side, nextWidth);
  }

  function handlePointerEnd(side: HandleSide, event: PointerEvent<HTMLDivElement>) {
    const active = dragRef.current;
    if (!active || active.side !== side || active.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    dragRef.current = null;
    setDraggingSide(null);
  }

  function handleKeyDown(side: HandleSide, event: KeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? KEYBOARD_SHIFT_STEP_PX : KEYBOARD_STEP_PX;
    const current = side === 'left' ? leftWidth : rightWidth;
    const min = side === 'left' ? minLeftWidth : minRightWidth;
    const max = computeMaxForSide(side);

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      applyWidth(side, side === 'left' ? current - step : current + step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      applyWidth(side, side === 'left' ? current + step : current - step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      applyWidth(side, min);
    } else if (event.key === 'End') {
      event.preventDefault();
      applyWidth(side, max);
    }
  }

  const effectiveLeftMax = computeMaxForSide('left');
  const effectiveRightMax = computeMaxForSide('right');
  const paneTransitionClass =
    draggingSide === null
      ? 'transition-[width] duration-[180ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none'
      : '';

  return (
    <div
      ref={containerRef}
      className={`flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background ${
        draggingSide ? 'cursor-col-resize select-none' : ''
      }`}
    >
      <aside
        aria-label="Project files"
        style={{ width: `${leftWidth}px` }}
        className={`flex min-h-0 shrink-0 flex-col overflow-hidden bg-card ${paneTransitionClass}`}
      >
        {leftPane}
      </aside>

      {/* biome-ignore lint/a11y/useSemanticElements: interactive WAI-ARIA window splitter requires focusable container with drag handle */}
      <div
        role="separator"
        aria-label="Resize file tree pane"
        aria-orientation="vertical"
        aria-valuemin={minLeftWidth}
        aria-valuemax={Math.round(effectiveLeftMax)}
        aria-valuenow={Math.round(leftWidth)}
        tabIndex={0}
        onPointerDown={(event) => handlePointerDown('left', event)}
        onPointerMove={(event) => handlePointerMove('left', event)}
        onPointerUp={(event) => handlePointerEnd('left', event)}
        onPointerCancel={(event) => handlePointerEnd('left', event)}
        onKeyDown={(event) => handleKeyDown('left', event)}
        onDoubleClick={() => applyWidth('left', defaultLeftWidth)}
        className={`group relative flex w-1.5 shrink-0 cursor-col-resize touch-none items-center justify-center bg-background transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
          draggingSide === 'left' ? 'bg-accent-soft' : ''
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 w-px transition-colors duration-150 group-hover:bg-accent group-focus-visible:bg-accent ${
            draggingSide === 'left' ? 'bg-accent' : 'bg-border-subtle'
          }`}
        />
        <span
          aria-hidden="true"
          className={`relative z-10 w-0.5 rounded-full transition-[height,background-color] duration-150 ease-[var(--ease-out-expo)] motion-reduce:transition-none ${
            draggingSide === 'left'
              ? 'h-14 bg-accent'
              : 'h-8 bg-border group-hover:h-14 group-hover:bg-accent group-focus-visible:h-14 group-focus-visible:bg-accent'
          }`}
        />
      </div>

      <section
        aria-label="Editor workspace"
        className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
      >
        {centerPane}
      </section>

      {/* biome-ignore lint/a11y/useSemanticElements: interactive WAI-ARIA window splitter requires focusable container with drag handle */}
      <div
        role="separator"
        aria-label="Resize preview pane"
        aria-orientation="vertical"
        aria-valuemin={minRightWidth}
        aria-valuemax={Math.round(effectiveRightMax)}
        aria-valuenow={Math.round(rightWidth)}
        tabIndex={0}
        onPointerDown={(event) => handlePointerDown('right', event)}
        onPointerMove={(event) => handlePointerMove('right', event)}
        onPointerUp={(event) => handlePointerEnd('right', event)}
        onPointerCancel={(event) => handlePointerEnd('right', event)}
        onKeyDown={(event) => handleKeyDown('right', event)}
        onDoubleClick={() => applyWidth('right', defaultRightWidth)}
        className={`group relative flex w-1.5 shrink-0 cursor-col-resize touch-none items-center justify-center bg-background transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${
          draggingSide === 'right' ? 'bg-accent-soft' : ''
        }`}
      >
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 w-px transition-colors duration-150 group-hover:bg-accent group-focus-visible:bg-accent ${
            draggingSide === 'right' ? 'bg-accent' : 'bg-border-subtle'
          }`}
        />
        <span
          aria-hidden="true"
          className={`relative z-10 w-0.5 rounded-full transition-[height,background-color] duration-150 ease-[var(--ease-out-expo)] motion-reduce:transition-none ${
            draggingSide === 'right'
              ? 'h-14 bg-accent'
              : 'h-8 bg-border group-hover:h-14 group-hover:bg-accent group-focus-visible:h-14 group-focus-visible:bg-accent'
          }`}
        />
      </div>

      <section
        aria-label="PDF preview"
        style={{ width: `${rightWidth}px` }}
        className={`flex min-h-0 shrink-0 flex-col overflow-hidden bg-card ${paneTransitionClass}`}
      >
        {rightPane}
      </section>
    </div>
  );
}
