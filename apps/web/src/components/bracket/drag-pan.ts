"use client";

import { useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";

/** How far (px) the mouse has to move with the button held before it's a drag and not a click. */
export const DRAG_THRESHOLD = 5;

const canScroll = (el: HTMLElement) => el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight;

/** Whether the press is on the element's own scrollbar, which the mouse already drags. */
const onScrollbar = (e: ReactPointerEvent<HTMLElement>) =>
  e.target === e.currentTarget &&
  (e.nativeEvent.offsetX >= e.currentTarget.clientWidth ||
    e.nativeEvent.offsetY >= e.currentTarget.clientHeight);

/**
 * Click and drag with a mouse pans a scroll area in both directions. Touch and pen scroll natively.
 * A click that ends a drag is swallowed, so dragging across a Match doesn't open it. For the cursor,
 * the element has `data-pannable` while the mouse is over it and there's something to scroll, and
 * `data-panning` while it's being dragged.
 */
export function useDragPan() {
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const dragged = useRef(false);
  const end = (e: ReactPointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    e.currentTarget.removeAttribute("data-panning");
  };
  return {
    onPointerEnter: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.pointerType !== "mouse") return;
      e.currentTarget.toggleAttribute("data-pannable", canScroll(e.currentTarget));
    },
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      dragged.current = false;
      const el = e.currentTarget;
      if (e.pointerType !== "mouse" || e.button !== 0 || !canScroll(el) || onScrollbar(e)) return;
      drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const from = drag.current;
      if (!from || from.id !== e.pointerId) return;
      // The button came up somewhere we didn't hear about it.
      if (!(e.buttons & 1)) return end(e);
      const el = e.currentTarget;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!dragged.current) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        dragged.current = true;
        // From here the release reaches us even outside the drawing or the window.
        el.setPointerCapture(e.pointerId);
        el.setAttribute("data-panning", "");
      }
      el.scrollLeft = from.left - dx;
      el.scrollTop = from.top - dy;
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    onClickCapture: (e: ReactMouseEvent) => {
      // A click from the keyboard (detail 0) is never the end of a drag.
      if (!dragged.current || e.detail === 0) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
