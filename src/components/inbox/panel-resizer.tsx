"use client";

import { useRef } from "react";

/** Dragging stops here: below it the chat's top row and message box get cramped. */
const CHAT_MIN = 480;
const KEY_STEP = 16;

interface PanelResizerProps {
  label: string;
  hint: string;
  /** Which neighbour it sizes. The other neighbour is the chat. */
  panel: "before" | "after";
  min: number;
  max: number;
  /** The new width in pixels, or undefined for the standard one. */
  onResize: (width: number | undefined) => void;
}

/** The line between two inbox panels: drag it, or use the arrow keys. */
export function PanelResizer({ label, hint, panel, min, max, onResize }: PanelResizerProps) {
  const drag = useRef<{ x: number; from: ReturnType<typeof measure>; width?: number } | null>(null);
  const direction = panel === "before" ? 1 : -1;

  function measure(handle: HTMLElement) {
    const before = handle.previousElementSibling as HTMLElement;
    const after = handle.nextElementSibling as HTMLElement;
    const [target, chat] = panel === "before" ? [before, after] : [after, before];
    const width = target.offsetWidth;
    const room = Math.max(0, chat.offsetWidth - CHAT_MIN);
    return { target, width, limit: Math.min(max, width + room) };
  }

  const widthAfter = (from: ReturnType<typeof measure>, dx: number) =>
    Math.round(Math.max(min, Math.min(from.limit, from.width + dx * direction)));

  function finish() {
    const width = drag.current?.width;
    drag.current = null;
    if (width !== undefined) onResize(width);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      title={hint}
      tabIndex={0}
      // Lies over the panel on its right, so it never covers the scrollbar on its left.
      className="relative z-10 -mr-2 hidden w-2 shrink-0 cursor-col-resize touch-none outline-none before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:transition-colors hover:before:bg-primary/60 focus-visible:before:bg-primary active:before:bg-primary lg:block"
      onFocus={(e) => e.currentTarget.setAttribute("aria-valuenow", String(measure(e.currentTarget).width))}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, from: measure(e.currentTarget) };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || (d.width === undefined && e.clientX === d.x)) return;
        d.width = widthAfter(d.from, e.clientX - d.x);
        // Straight to the page: rendering the whole chat on every move would stutter.
        d.from.target.style.width = `${d.width}px`;
        e.currentTarget.setAttribute("aria-valuenow", String(d.width));
      }}
      onPointerUp={finish}
      onPointerCancel={finish}
      // Otherwise the drag selects text in the chat.
      onMouseDown={(e) => e.preventDefault()}
      onDoubleClick={() => onResize(undefined)}
      onKeyDown={(e) => {
        const dx = e.key === "ArrowRight" ? KEY_STEP : e.key === "ArrowLeft" ? -KEY_STEP : 0;
        if (!dx) return;
        e.preventDefault();
        const width = widthAfter(measure(e.currentTarget), dx);
        e.currentTarget.setAttribute("aria-valuenow", String(width));
        onResize(width);
      }}
    />
  );
}
