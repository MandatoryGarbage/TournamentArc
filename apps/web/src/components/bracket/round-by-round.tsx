"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BOX_HEIGHT, Node } from "./match-box";
import { roundPages, startingPage, type RoundPage } from "./rounds";
import type { BracketProps } from "./types";
import type { BracketView, SideView } from "./view";

/** How far (px) a finger has to travel sideways, more than up or down, to count as a swipe. */
export const SWIPE_DISTANCE = 48;

type Side = SideView["side"];

/**
 * The Round-by-Round view of a Bracket section (spec §7.3): one Round at a time as a list, swiped
 * left and right or moved with the buttons. Double Elimination has a tab for each side. Grand Finals
 * and Grand Finals Reset are the last pages of the Winners Bracket tab, where the tree draws them too.
 * Single Elimination has no tabs. Pages render `Bracket`, which switches between this and the tree.
 */
export function RoundByRound({
  view,
  onMatchSelect,
  controls,
}: {
  view: BracketView;
  onMatchSelect: BracketProps["onMatchSelect"];
  /** Shown at the start of the toolbar (the view toggle). */
  controls?: ReactNode;
}) {
  const sides = useMemo(() => view.sides.map((side) => ({ side, pages: roundPages(side) })), [view]);
  const [chosenSide, setChosenSide] = useState<Side | null>(null);
  const [chosenPage, setChosenPage] = useState<Partial<Record<Side, number>>>({});

  const current = sides.find((s) => s.side.side === chosenSide) ?? sides[0];
  const tabs = sides.length > 0 && sides.some((s) => s.side.title !== null);

  return (
    // A list stays at the column's width, also where the page is widened for the tree (issue #260).
    <div className="flex flex-col gap-2 lg:max-w-(--bracket-column)">
      {controls && <div className="flex flex-wrap items-center gap-2">{controls}</div>}
      {tabs && current && (
        <Tabs value={current.side.side} onValueChange={(value) => setChosenSide(value as Side)}>
          <TabsList className="w-full sm:w-fit">
            {sides.map(({ side }) => (
              <TabsTrigger key={side.side} value={side.side}>
                {side.title}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {current && (
        <RoundPager
          key={current.side.side}
          pages={current.pages}
          // Until someone moves, open on the Round being played, and follow it as results come in.
          page={chosenPage[current.side.side] ?? startingPage(current.pages)}
          onPageChange={(page) => setChosenPage((p) => ({ ...p, [current.side.side]: page }))}
          sideTitle={current.side.title}
          onMatchSelect={onMatchSelect}
        />
      )}
    </div>
  );
}

function RoundPager({
  pages,
  page: wanted,
  onPageChange,
  sideTitle,
  onMatchSelect,
}: {
  pages: RoundPage[];
  page: number;
  onPageChange: (page: number) => void;
  sideTitle: string | null;
  onMatchSelect: BracketProps["onMatchSelect"];
}) {
  // Live data can take pages away (a Reset that turns out not to be needed), so stay in range.
  const page = Math.min(Math.max(0, wanted), pages.length - 1);
  const shown = pages[page];
  const go = (to: number) => {
    if (to >= 0 && to < pages.length) onPageChange(to);
  };
  const swipe = useSwipe((direction) => go(direction === "left" ? page + 1 : page - 1));
  if (!shown) return null;
  const listName = sideTitle ? `${sideTitle} ${shown.heading}` : shown.heading;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label="Previous Round"
          disabled={page === 0}
          onClick={() => go(page - 1)}
        >
          <ChevronLeftIcon aria-hidden />
        </Button>
        <div className="flex min-w-0 flex-1 flex-col items-center" aria-live="polite">
          <h3 className="truncate text-sm font-semibold">{shown.heading}</h3>
          <span className="text-xs text-muted-foreground">
            {page + 1} of {pages.length}
          </span>
        </div>
        <Button
          variant="outline"
          size="icon"
          aria-label="Next Round"
          disabled={page === pages.length - 1}
          onClick={() => go(page + 1)}
        >
          <ChevronRightIcon aria-hidden />
        </Button>
      </div>
      <ol
        aria-label={listName}
        className="flex min-h-40 flex-col gap-3 rounded-lg border bg-muted/30 p-3 pt-4 [touch-action:pan-y] select-none"
        {...swipe}
      >
        {shown.nodes.map((node) => (
          <li key={node.key} style={{ height: BOX_HEIGHT }}>
            <Node node={node} onMatchSelect={onMatchSelect} />
          </li>
        ))}
      </ol>
    </div>
  );
}

/**
 * A one-finger (or mouse or pen) swipe sideways calls `onSwipe` with the way it went: "left" for the
 * next Round, "right" for the previous one. Up and down stay native scrolling (`touch-action: pan-y`
 * on the element). A click that ends a swipe is swallowed, so swiping across a Match doesn't open it.
 */
function useSwipe(onSwipe: (direction: "left" | "right") => void) {
  const start = useRef<{ id: number; x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const finish = (e: ReactPointerEvent) => {
    const from = start.current;
    if (!from || from.id !== e.pointerId) return;
    start.current = null;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy)) {
      swiped.current = true;
      onSwipe(dx < 0 ? "left" : "right");
    }
  };
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (!e.isPrimary) return;
      swiped.current = false;
      start.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    },
    onPointerUp: finish,
    onPointerCancel: () => {
      start.current = null;
    },
    onClickCapture: (e: ReactMouseEvent) => {
      if (!swiped.current) return;
      swiped.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
