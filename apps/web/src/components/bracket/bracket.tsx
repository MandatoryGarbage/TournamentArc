"use client";

import { ListIcon } from "lucide-react";
import { BracketIcon } from "@/components/icons/bracket-icon";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BracketTree } from "./bracket-tree";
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
  label = "Bracket",
  className,
  ...data
}: BracketProps) {
  const sectionKey = section.kind === "bracket" ? "bracket" : `${section.stage}:${section.pool}`;
  const { layout, matches, participants, reset, stageNames, nameRoundsFrom, roundNames } = data;
  const view = useMemo(
    () =>
      bracketView({ layout, matches, participants, reset, stageNames, nameRoundsFrom, roundNames }, section),
    // `section` is an object literal at most call sites, so depend on what it says.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [layout, matches, participants, reset, stageNames, nameRoundsFrom, roundNames, sectionKey],
  );
  const choice = useBracketViewChoice();
  const toggle = <ViewToggle choice={choice} />;

  return (
    <section aria-label={label} className={cn("flex flex-col gap-2", className)}>
      {choice === "rounds" ? (
        <RoundByRound view={view} onMatchSelect={onMatchSelect} controls={toggle} />
      ) : (
        <BracketTree view={view} onMatchSelect={onMatchSelect} controls={toggle} />
      )}
    </section>
  );
}

const choices: { value: BracketViewChoice; label: string; Icon: typeof ListIcon | typeof BracketIcon }[] = [
  { value: "tree", label: "Bracket", Icon: BracketIcon },
  { value: "rounds", label: "Round by Round", Icon: ListIcon },
];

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
