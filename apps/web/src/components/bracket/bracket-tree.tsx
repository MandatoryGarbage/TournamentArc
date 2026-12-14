"use client";

import { MinusIcon, PlusIcon } from "lucide-react";
import { useId, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useDragPan } from "./drag-pan";
import { BOX_HEIGHT, Node } from "./match-box";
import type { BracketProps } from "./types";
import type { BracketView, NodeView, SideView } from "./view";

// Box and grid sizes in pixels, before zooming.
const BOX_WIDTH = 208;
const COLUMN_GAP = 40;
const ROW_GAP = 20;
const HEADER_HEIGHT = 28;
const COLUMN = BOX_WIDTH + COLUMN_GAP;
const ROW = BOX_HEIGHT + ROW_GAP;

const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1.5;
const ZOOM_STEP = 0.25;
const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

/**
 * The tree view of a Bracket section (spec §7.2, §7.3): the Winners Bracket ending in Grand Finals,
 * then the Losers Bracket. It scrolls in both directions, pans by dragging with a mouse, and zooms with
 * the buttons or a two-finger pinch. Pages render `Bracket`, which lays out the view and switches between
 * this and Round-by-Round.
 *
 * On a desktop the drawing grows past the page's column, up to the window's width (issue #260), and
 * stays at the column's width while it fits. A page whose column isn't centered in the window, or is
 * another width, says so with `--bracket-bleed`, `--bracket-justify` and `--bracket-column`.
 */
export function BracketTree({
  view,
  onMatchSelect,
  controls,
}: {
  view: BracketView;
  onMatchSelect: BracketProps["onMatchSelect"];
  /** Shown at the start of the toolbar (the view toggle). */
  controls?: ReactNode;
}) {
  const [zoom, setZoom] = useState(1);
  const pinch = usePinchZoom(zoom, setZoom);
  const pan = useDragPan();

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 lg:max-w-(--bracket-column)">
        {controls}
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="outline"
            size="icon"
            aria-label="Zoom out"
            disabled={zoom <= ZOOM_MIN}
            onClick={() => setZoom((z) => clampZoom(z - ZOOM_STEP))}
          >
            <MinusIcon aria-hidden />
          </Button>
          <Button variant="outline" size="sm" aria-label="Reset zoom" onClick={() => setZoom(1)}>
            {Math.round(zoom * 100)}%
          </Button>
          <Button
            variant="outline"
            size="icon"
            aria-label="Zoom in"
            disabled={zoom >= ZOOM_MAX}
            onClick={() => setZoom((z) => clampZoom(z + ZOOM_STEP))}
          >
            <PlusIcon aria-hidden />
          </Button>
        </div>
      </div>
      <div className="lg:flex lg:[justify-content:var(--bracket-justify,center)] lg:[margin-inline:var(--bracket-bleed,min(0px,calc(50%_-_50vw_+_1.5rem)))]">
        {/* No taller than the window on a desktop, so the sideways scrollbar stays in reach. */}
        <div
          role="group"
          aria-label="Drawing area"
          tabIndex={0}
          className="overflow-auto rounded-lg border bg-muted/30 p-4 outline-none [touch-action:pan-x_pan-y] focus-visible:ring-[3px] focus-visible:ring-ring/50 data-pannable:cursor-grab data-pannable:select-none data-panning:cursor-grabbing! data-panning:**:cursor-grabbing! lg:max-h-[calc(100dvh-5rem)] lg:w-max lg:max-w-full lg:min-w-[min(var(--bracket-column,62rem),100%)]"
          {...pan}
          onPointerDown={(e) => {
            pinch.onPointerDown(e);
            pan.onPointerDown(e);
          }}
          onPointerMove={(e) => {
            pinch.onPointerMove(e);
            pan.onPointerMove(e);
          }}
          onPointerUp={(e) => {
            pinch.onPointerUp(e);
            pan.onPointerUp(e);
          }}
          onPointerCancel={(e) => {
            pinch.onPointerCancel(e);
            pan.onPointerCancel(e);
          }}
        >
          <div className="flex w-max flex-col gap-8">
            {view.sides.map((side) => (
              <BracketSide key={side.side} side={side} zoom={zoom} onMatchSelect={onMatchSelect} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function BracketSide({
  side,
  zoom,
  onMatchSelect,
}: {
  side: SideView;
  zoom: number;
  onMatchSelect: BracketProps["onMatchSelect"];
}) {
  const titleId = useId();
  const width = side.columns.length * COLUMN - COLUMN_GAP;
  const height = HEADER_HEIGHT + side.rowCount * ROW - ROW_GAP;
  const byKey = new Map(side.nodes.map((n) => [n.key, n]));
  const top = (n: NodeView) => HEADER_HEIGHT + n.row * ROW;
  const left = (n: NodeView) => n.column * COLUMN;

  return (
    <section
      aria-labelledby={side.title ? titleId : undefined}
      aria-label={side.title ? undefined : "Rounds"}
    >
      {side.title && (
        <h3 id={titleId} className="mb-2 text-sm font-semibold">
          {side.title}
        </h3>
      )}
      {/* Sized to the zoomed drawing, so the scroll area matches what's shown. */}
      <div style={{ width: width * zoom, height: height * zoom }}>
        <div className="relative origin-top-left" style={{ width, height, transform: `scale(${zoom})` }}>
          {side.columns.map((heading, i) => (
            <div
              key={i}
              className="absolute top-0 truncate text-xs font-medium text-muted-foreground"
              style={{ left: i * COLUMN, width: BOX_WIDTH }}
            >
              {heading}
            </div>
          ))}
          <svg
            className="pointer-events-none absolute inset-0 overflow-visible"
            width={width}
            height={height}
            aria-hidden
          >
            {side.edges.map(({ from, to }) => {
              const a = byKey.get(from);
              const b = byKey.get(to);
              if (!a || !b) return null;
              const x1 = left(a) + BOX_WIDTH;
              const y1 = top(a) + BOX_HEIGHT / 2;
              const x2 = left(b);
              const y2 = top(b) + BOX_HEIGHT / 2;
              const xm = x2 - COLUMN_GAP / 2;
              return (
                <path
                  key={`${from}>${to}`}
                  d={`M ${x1} ${y1} H ${xm} V ${y2} H ${x2}`}
                  className="fill-none stroke-border"
                  strokeWidth={2}
                />
              );
            })}
          </svg>
          {side.nodes.map((node) => (
            <div
              key={node.key}
              className="absolute"
              style={{ left: left(node), top: top(node), width: BOX_WIDTH, height: BOX_HEIGHT }}
            >
              <Node node={node} onMatchSelect={onMatchSelect} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Two-finger pinch on touch screens changes `zoom`. One finger still scrolls natively. */
function usePinchZoom(zoom: number, setZoom: (z: number) => void) {
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ distance: number; zoom: number } | null>(null);
  const distance = () => {
    const [p, q] = [...pointers.current.values()];
    return p && q ? Math.hypot(p.x - q.x, p.y - q.y) : 0;
  };
  const end = (e: ReactPointerEvent) => {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) start.current = null;
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType !== "touch") return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.current.size === 2) start.current = { distance: distance(), zoom };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      if (!pointers.current.has(e.pointerId)) return;
      pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (start.current && start.current.distance > 0) {
        setZoom(clampZoom((start.current.zoom * distance()) / start.current.distance));
      }
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}
