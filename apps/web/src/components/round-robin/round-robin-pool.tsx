"use client";

import { ListIcon, TableIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { ByRound } from "./by-round";
import { MatchGrid } from "./match-grid";
import { poolModels, type RoundRobinData, type RoundRobinMatch } from "./model";
import { Standings } from "./standings";
import { setRoundRobinViewChoice, useRoundRobinViewChoice, type RoundRobinViewChoice } from "./view-choice";

/**
 * One round robin Pool, drawn (round-robin spec §7.1): its Standings, then its Matches as a grid or
 * By Round (the choice is remembered on the device) with Show projected results beside them. It's the
 * one component the Pool page, a one-Pool Stage page, the Tournament page and the staff screen render.
 * Presentational: it takes `RoundRobinData` and fetches nothing. Before the Stage starts it draws the
 * Pool and its schedule.
 *
 * `display` and `provisional` are for staff screens with Queued reports: the Matches as the queue
 * would leave them, and which of them are Provisional. They are drawn, but never counted in the
 * Standings. `onMatchSelect` makes Matches open the Match panel.
 */
export function RoundRobinPool({
  data,
  pool: poolNumber,
  label,
  display,
  provisional,
  onMatchSelect,
  canSelect,
  className,
}: {
  data: RoundRobinData;
  /** Which Pool, from 1. */
  pool: number;
  /** The accessible name of the whole drawing, for example "Pool 2". */
  label: string;
  display?: readonly RoundRobinMatch[];
  provisional?: ReadonlySet<string>;
  onMatchSelect?: (match: RoundRobinMatch) => void;
  /** Which Matches are tappable. Left out, the stored ones are. */
  canSelect?: (match: RoundRobinMatch) => boolean;
  className?: string;
}) {
  // Off on every load, and never remembered, like the Bracket's (ui-core §7.3).
  const [showProjected, setShowProjected] = useState(false);
  const choice = useRoundRobinViewChoice();
  const id = useId();

  const pools = useMemo(() => poolModels(data, display), [data, display]);
  const pool = pools.find((p) => p.number === poolNumber);
  const participants = useMemo(() => new Map(data.participants.map((p) => [p.seed, p])), [data.participants]);
  if (!pool) return null;

  const started = data.matches.length > 0;
  const perPool = data.stage.qualifiersPerPool ?? null;
  const qualifiers = data.cut !== null && perPool !== null ? { perPool, cut: data.cut } : null;

  return (
    <section aria-label={label} className={cn("flex flex-col gap-4", className)}>
      <Standings
        rows={showProjected ? pool.projectedStandings : pool.standings}
        participants={participants}
        label={label}
        complete={pool.complete}
        started={started}
        anyPlayed={pool.anyPlayed}
        projected={showProjected}
        qualifiers={qualifiers}
      />
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h3 className="text-base font-semibold">Matches</h3>
          <ViewToggle choice={choice} />
          <div className="flex items-center gap-2">
            <input
              id={`${id}-projected`}
              type="checkbox"
              className="size-4 accent-primary"
              checked={showProjected}
              onChange={(e) => setShowProjected(e.target.checked)}
            />
            <Label htmlFor={`${id}-projected`} className="font-normal">
              Show projected results
            </Label>
          </div>
          {showProjected && <ProjectedLegend />}
        </div>
        {choice === "rounds" ? (
          <ByRound
            pool={pool}
            participants={participants}
            label={label}
            projected={showProjected}
            provisional={provisional}
            onMatchSelect={onMatchSelect}
            canSelect={canSelect}
          />
        ) : (
          <MatchGrid
            pool={pool}
            participants={participants}
            label={label}
            projected={showProjected}
            provisional={provisional}
            onMatchSelect={onMatchSelect}
            canSelect={canSelect}
          />
        )}
      </div>
    </section>
  );
}

/** Explains projected cells: a dashed box with an italic, muted "W" or "L". */
function ProjectedLegend() {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden
        className="inline-block h-3.5 w-5 rounded-sm border border-dashed border-muted-foreground"
      />
      <span>
        <span className="italic">Projected</span>: assumes the higher Seed wins every remaining Match
      </span>
    </p>
  );
}

const choices: { value: RoundRobinViewChoice; label: string; Icon: typeof ListIcon }[] = [
  { value: "grid", label: "Grid", Icon: TableIcon },
  { value: "rounds", label: "By Round", Icon: ListIcon },
];

function ViewToggle({ choice }: { choice: RoundRobinViewChoice }) {
  return (
    <div role="group" aria-label="Match view" className="inline-flex rounded-md shadow-xs">
      {choices.map(({ value, label, Icon }, i) => (
        <Button
          key={value}
          variant={choice === value ? "secondary" : "outline"}
          size="sm"
          aria-pressed={choice === value}
          className={cn("shadow-none", i === 0 ? "rounded-r-none" : "-ml-px rounded-l-none")}
          onClick={() => setRoundRobinViewChoice(value)}
        >
          <Icon aria-hidden />
          {label}
        </Button>
      ))}
    </div>
  );
}
