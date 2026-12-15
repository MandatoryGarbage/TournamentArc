"use client";

import { projectBracket, projectRemaining } from "@tournamentarc/bracket-engine";
import { ListIcon } from "lucide-react";
import { BracketIcon } from "@/components/icons/bracket-icon";
import { useId, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { BracketTree } from "./bracket-tree";
import { CanSelectContext } from "./match-box";
import { RoundByRound } from "./round-by-round";
import type { BracketProps } from "./types";
import { setBracketViewChoice, useBracketViewChoice, type BracketViewChoice } from "./view-choice";
import { bracketView } from "./view";

/**
 * Draws a whole Bracket, or one Pool's section of it (spec §7.2, §7.3). It's the one component pages
 * render: it lays out the section once and draws it as the tree (the default on every device) or
 * Round-by-Round, with a toggle between them. The choice is remembered on the device and shared by
 * every Bracket. Presentational only: it takes the engine layout plus Match state (see `BracketData`)
 * and fetches nothing.
 */
export function Bracket({
  section = { kind: "bracket" },
  onMatchSelect,
  canSelect,
  label = "Bracket",
  className,
  ...data
}: BracketProps) {
  const sectionKey = section.kind === "bracket" ? "bracket" : `${section.stage}:${section.pool}`;
  const { layout, matches, participants, reset, stageNames, nameRoundsFrom, roundNames, provisional } = data;
  // Off on every load, and never remembered (issue #132).
  const [showProjected, setShowProjected] = useState(false);
  const projection = useMemo(() => {
    if (!showProjected) return undefined;
    // The order of DQs only matters when both Participants of a Match were DQ'd; Seed order stands in.
    const dqFromTournament = [
      // A vacant Entry Seed plays as a Participant DQ'd from the Tournament, who loses at once.
      ...(data.vacant ?? []),
      ...participants
        .filter((p) => p.dqFromTournament)
        .map((p) => p.seed)
        .sort((a, b) => a - b),
    ];
    const running = { layout, reset, dqFromTournament };
    // A Bracket that hands over at its Cut has no winner of its own: only its Matches are projected.
    if (layout.stages.at(-1)?.qualifiers) {
      return { matches: projectBracket(running, matches).matches, winner: 0, winnerProjected: true };
    }
    return projectRemaining(running, matches);
  }, [showProjected, layout, reset, matches, participants, data.vacant]);
  const view = useMemo(
    () =>
      bracketView(
        {
          layout,
          matches,
          participants,
          vacant: data.vacant,
          reset,
          stageNames,
          nameRoundsFrom,
          roundNames,
          provisional,
          handOverCut: data.handOverCut,
        },
        section,
        projection,
      ),
    // `section` is an object literal at most call sites, so depend on what it says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      layout,
      matches,
      participants,
      data.vacant,
      reset,
      stageNames,
      nameRoundsFrom,
      roundNames,
      provisional,
      data.handOverCut,
      sectionKey,
      projection,
    ],
  );
  const choice = useBracketViewChoice();
  const id = useId();
  const toggle = (
    <>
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
    </>
  );

  return (
    <section aria-label={label} className={cn("flex flex-col gap-2", className)}>
      <CanSelectContext value={canSelect}>
        {choice === "rounds" ? (
          <RoundByRound view={view} onMatchSelect={onMatchSelect} controls={toggle} />
        ) : (
          <BracketTree view={view} onMatchSelect={onMatchSelect} controls={toggle} />
        )}
      </CanSelectContext>
    </section>
  );
}

const choices: { value: BracketViewChoice; label: string; Icon: typeof ListIcon | typeof BracketIcon }[] = [
  { value: "tree", label: "Bracket", Icon: BracketIcon },
  { value: "rounds", label: "Round by Round", Icon: ListIcon },
];

/** Explains projected slots: a dashed box with an italic, muted Entry Name, as `match-box` draws them. */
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

function ViewToggle({ choice }: { choice: BracketViewChoice }) {
  return (
    <div role="group" aria-label="Bracket view" className="inline-flex rounded-md shadow-xs">
      {choices.map(({ value, label, Icon }, i) => (
        <Button
          key={value}
          variant={choice === value ? "secondary" : "outline"}
          size="sm"
          aria-pressed={choice === value}
          className={cn("shadow-none", i === 0 ? "rounded-r-none" : "-ml-px rounded-l-none")}
          onClick={() => setBracketViewChoice(value)}
        >
          <Icon aria-hidden />
          {label}
        </Button>
      ))}
    </div>
  );
}
