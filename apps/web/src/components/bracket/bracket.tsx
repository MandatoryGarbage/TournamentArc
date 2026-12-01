"use client";

import { CheckIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { BracketParticipant, BracketProps } from "./types";
import { bracketView, type EntryView, type NodeView, type SideView } from "./view";

// Box and grid sizes in pixels, before zooming.
const BOX_WIDTH = 208;
const BOX_HEIGHT = 64;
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
 * Draws the tree of a whole Bracket, or of one Pool's section of it (spec §7.2, §7.3): the Winners
 * Bracket ending in Grand Finals, then the Losers Bracket. Presentational only: it takes the engine
 * layout plus Match state (see `BracketData`) and fetches nothing.
 *
 * It scrolls in both directions, and zooms with the buttons or a two-finger pinch.
 */
export function Bracket({
  section = { kind: "bracket" },
  onMatchSelect,
  label = "Bracket",
  className,
  ...data
}: BracketProps) {
  const sectionKey = section.kind === "bracket" ? "bracket" : `${section.stage}:${section.pool}`;
  const { layout, matches, participants, reset, stageNames } = data;
  const view = useMemo(
    () => bracketView({ layout, matches, participants, reset, stageNames }, section),
    // `section` is an object literal at most call sites, so depend on what it says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, matches, participants, reset, stageNames, sectionKey],
  );
  const [zoom, setZoom] = useState(1);
  const pinch = usePinchZoom(zoom, setZoom);

  return (
    <section aria-label={label} className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-center justify-end gap-1">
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
      <div className="overflow-auto rounded-lg border bg-muted/30 p-4 [touch-action:pan-x_pan-y]" {...pinch}>
        <div className="flex w-max flex-col gap-8">
          {view.sides.map((side) => (
            <BracketSide key={side.side} side={side} zoom={zoom} onMatchSelect={onMatchSelect} />
          ))}
        </div>
      </div>
    </section>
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

function Node({ node, onMatchSelect }: { node: NodeView; onMatchSelect: BracketProps["onMatchSelect"] }) {
  switch (node.kind) {
    case "match":
      return <MatchBox node={node} onMatchSelect={onMatchSelect} />;
    case "resetIfNeeded":
      return (
        <div
          role="note"
          aria-label="Grand Finals Reset"
          className="flex size-full items-center justify-center rounded-md border border-dashed bg-card text-sm text-muted-foreground opacity-60"
        >
          Reset (if needed)
        </div>
      );
    case "qualifier":
      return (
        <div
          role="group"
          aria-label={`Qualifier ${node.label}`}
          className="flex size-full flex-col justify-center gap-1 rounded-md border border-dashed bg-card px-2"
        >
          <span className="truncate text-xs text-muted-foreground">{node.label}</span>
          <span className="flex min-w-0 items-center gap-1.5 text-sm">
            <EntryLabel entry={node.entry} />
          </span>
        </div>
      );
  }
}

function MatchBox({
  node,
  onMatchSelect,
}: {
  node: Extract<NodeView, { kind: "match" }>;
  onMatchSelect: BracketProps["onMatchSelect"];
}) {
  const [a, b] = node.entries;
  const label = `${node.name}: ${entryText(a)} vs ${entryText(b)}`;
  const onNow = node.status === "inProgress";
  const content = (
    <>
      <EntryRow entry={a} />
      <span aria-hidden className="block h-px bg-border" />
      <EntryRow entry={b} />
      {onNow && (
        <span className="absolute -top-2.5 right-2 rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-primary-foreground uppercase">
          on now
        </span>
      )}
    </>
  );
  const boxClass = cn(
    "relative flex size-full flex-col justify-center rounded-md border bg-card text-left text-card-foreground shadow-xs",
    onNow && "border-primary ring-1 ring-primary",
  );
  if (onMatchSelect) {
    return (
      <button
        type="button"
        aria-label={label}
        className={cn(
          boxClass,
          "cursor-pointer outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
        )}
        onClick={() => onMatchSelect(node.position)}
      >
        {content}
      </button>
    );
  }
  return (
    <div role="group" aria-label={label} className={boxClass}>
      {content}
    </div>
  );
}

function EntryRow({ entry }: { entry: EntryView }) {
  return (
    <span
      data-slot="entry"
      data-winner={entry.winner || undefined}
      className={cn(
        "flex h-[30px] min-w-0 items-center gap-1.5 px-2 text-sm",
        entry.participant && !entry.winner && entry.score !== null && "text-muted-foreground",
        entry.winner && "font-semibold",
      )}
    >
      <EntryLabel entry={entry} />
      {entry.winner && (
        <>
          <CheckIcon aria-hidden className="size-3.5 shrink-0 text-success" />
          <span className="sr-only">winner</span>
        </>
      )}
      <span
        className={cn(
          "ml-auto w-6 shrink-0 text-right tabular-nums",
          entry.score === "DQ" && "text-xs font-semibold text-destructive",
        )}
      >
        {entry.score}
      </span>
    </span>
  );
}

/** The Seed and Entry Name (with a "DQ'd" tag), or the placeholder while the Participant isn't known. */
function EntryLabel({ entry }: { entry: EntryView }) {
  const p = entry.participant;
  if (!p) {
    return (
      <span className="truncate text-muted-foreground italic" title={entry.placeholder ?? undefined}>
        {entry.placeholder ?? (
          <>
            <span aria-hidden>—</span>
            <span className="sr-only">To be decided</span>
          </>
        )}
      </span>
    );
  }
  return (
    <>
      <span className="w-6 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{p.seed}</span>
      <span className="truncate">{p.entryName}</span>
      {p.dqFromTournament && <DqTag />}
    </>
  );
}

function DqTag() {
  return (
    <span className="shrink-0 rounded-sm border border-destructive/40 px-1 text-[10px] leading-4 font-semibold text-destructive">
      DQ&apos;d
    </span>
  );
}

const participantText = (p: BracketParticipant) => `${p.entryName}${p.dqFromTournament ? " (DQ'd)" : ""}`;
const entryText = (e: EntryView) =>
  e.participant ? participantText(e.participant) : (e.placeholder ?? "to be decided");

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
