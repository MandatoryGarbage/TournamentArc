"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { scoreProblem, tapGames, type EnteredGames } from "@/lib/matches/score";
import { cn } from "@/lib/utils";

export interface ScoreInputProps {
  /** Entry Names, Participant A first. */
  names: readonly [string, string];
  firstTo: number;
  /** Called with the Games each side won when the Organizer submits a valid Score. */
  onSubmit: (score: { scoreA: number; scoreB: number }) => void;
  /** Disables the controls while a save is in flight. The entered Score stays either way. */
  saving?: boolean;
  /** Pre-selects it, for example to correct a result. */
  initial?: { scoreA: number; scoreB: number };
  submitLabel?: string;
  className?: string;
}

/**
 * The Score input (ui-core spec §6.3): under each Entry Name, a row of Game buttons from 0 to First
 * To. The winner is whichever side has First To Games, and tapping First To fills an empty other side
 * with 0, so a sweep is one tap and anything else two. Nothing submits until Submit is tapped, and a
 * Score that isn't valid (the winner has exactly First To Games, the loser fewer) can't be submitted.
 * It owns what was entered, so a failed save never loses it: pair it with useOperation and a
 * SaveStatus beside it. The same input reports and corrects.
 */
export function ScoreInput({
  names,
  firstTo,
  onSubmit,
  saving = false,
  initial,
  submitLabel = "Submit Score",
  className,
}: ScoreInputProps) {
  const [games, setGames] = useState<EnteredGames>({
    A: initial?.scoreA ?? null,
    B: initial?.scoreB ?? null,
  });
  const problem = scoreProblem(games.A, games.B, firstTo);
  const choices = Array.from({ length: firstTo + 1 }, (_, n) => n);

  return (
    <form
      className={cn("space-y-3", className)}
      onSubmit={(e) => {
        e.preventDefault();
        if (problem === null && games.A !== null && games.B !== null)
          onSubmit({ scoreA: games.A, scoreB: games.B });
      }}
    >
      <p className="text-sm text-muted-foreground">First To {firstTo}</p>
      {(["A", "B"] as const).map((side, i) => (
        <div key={side} className="space-y-2">
          <p className="font-medium break-words">{names[i]}</p>
          <div role="group" aria-label={`Games won by ${names[i]}`} className="flex flex-wrap gap-2">
            {choices.map((n) => {
              const selected = games[side] === n;
              return (
                <Button
                  key={n}
                  type="button"
                  variant={selected ? "default" : "outline"}
                  aria-pressed={selected}
                  disabled={saving}
                  onClick={() => setGames((g) => tapGames(g, side, n, firstTo))}
                  className="h-12 min-w-12 text-xl font-semibold tabular-nums"
                >
                  {n}
                </Button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={saving || problem !== null}>
          {submitLabel}
        </Button>
        {problem !== null && <p className="text-sm text-muted-foreground">{problem}</p>}
      </div>
    </form>
  );
}
