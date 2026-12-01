"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { scoreProblem, type Side } from "@/lib/matches/score";
import { cn } from "@/lib/utils";

export interface ScoreInputProps {
  /** Entry Names, Participant A first. */
  names: readonly [string, string];
  firstTo: number;
  /** Called with the Games each side won when the Organizer submits a valid Score. */
  onSubmit: (score: { scoreA: number; scoreB: number }) => void;
  /** Disables the controls while a save is in flight. The entered Score stays either way. */
  saving?: boolean;
  /** Pre-fills it, for example to correct a result. */
  initial?: { scoreA: number; scoreB: number };
  submitLabel?: string;
  className?: string;
}

function parseGames(text: string): number | null {
  return /^\d+$/.test(text) ? Number(text) : null;
}

/**
 * The Score input (ui-core spec §6.3): tap the winner, then enter the Games for both sides. The
 * First To is shown, tapping the winner fills in their Games, and a Score that isn't valid (the
 * winner has exactly First To Games, the loser fewer) can't be submitted. It owns what was entered,
 * so a failed save never loses it: pair it with useOperation and a SaveStatus beside it.
 * The same input reports and corrects.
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
  const [winner, setWinner] = useState<Side | null>(
    initial ? (initial.scoreA > initial.scoreB ? "A" : "B") : null,
  );
  const [text, setText] = useState<Record<Side, string>>({
    A: initial ? String(initial.scoreA) : "",
    B: initial ? String(initial.scoreB) : "",
  });
  const a = parseGames(text.A);
  const b = parseGames(text.B);
  const problem = scoreProblem(winner, a, b, firstTo);

  function chooseWinner(side: Side) {
    setWinner(side);
    // Tapping the winner sets their Games; the other side's stay as entered.
    setText((t) => ({ ...t, [side]: String(firstTo) }));
  }

  return (
    <form
      className={cn("space-y-3", className)}
      onSubmit={(e) => {
        e.preventDefault();
        if (problem === null && a !== null && b !== null) onSubmit({ scoreA: a, scoreB: b });
      }}
    >
      <p className="text-sm text-muted-foreground">First To {firstTo}</p>
      <div className="grid grid-cols-2 gap-3">
        {(["A", "B"] as const).map((side, i) => {
          const isWinner = winner === side;
          return (
            <div key={side} className="space-y-2">
              <Button
                type="button"
                variant={isWinner ? "default" : "outline"}
                aria-pressed={isWinner}
                disabled={saving}
                onClick={() => chooseWinner(side)}
                className="h-12 w-full whitespace-normal"
              >
                {names[i]}
              </Button>
              <input
                aria-label={`Games won by ${names[i]}`}
                inputMode="numeric"
                pattern="[0-9]*"
                disabled={saving}
                value={text[side]}
                onChange={(e) => setText((t) => ({ ...t, [side]: e.target.value.trim() }))}
                className="h-12 w-full rounded-md border border-input bg-transparent text-center text-2xl font-semibold tabular-nums outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50 dark:bg-input/30"
              />
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={saving || problem !== null}>
          {submitLabel}
        </Button>
        {problem !== null && <p className="text-sm text-muted-foreground">{problem}</p>}
      </div>
    </form>
  );
}
