"use client";

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { scoreProblem, tapGames, type EnteredGames, type Side } from "@/lib/matches/score";
import { cn } from "@/lib/utils";

export interface ScoreInputProps {
  /** Entry Names, Participant A first. */
  names: readonly [string, string];
  firstTo: number;
  /** Called with the Games each side won when the Organizer submits a valid Score. */
  /** `keyboard` is true when Enter submitted it, so a correction can always show its preview first. */
  onSubmit: (score: { scoreA: number; scoreB: number }, via: { keyboard: boolean }) => void;
  /** Disables the controls while a save is in flight. The entered Score stays either way. */
  saving?: boolean;
  /** Pre-selects it, for example to correct a result. */
  initial?: { scoreA: number; scoreB: number };
  submitLabel?: string;
  /**
   * Turns on keyboard entry (ui-core spec §6.3): type the Score in order, Backspace steps back, Enter
   * submits. Focus starts in the input, and keys only count while focus is inside it. Off where the
   * input isn't the Match panel's or an expanded Match queue row's.
   */
  keyboard?: boolean;
  /** What Enter does, for the hint under the input: "report" by default, "review" for a correction. */
  enterLabel?: string;
  className?: string;
}

/** What was typed or tapped, newest last, so Backspace can step back. */
interface Entry {
  side: Side;
  /** The other side was empty and got 0 from First To: Backspace clears it too. */
  filled: boolean;
}

const otherSide = (side: Side): Side => (side === "A" ? "B" : "A");

function isTextField(target: EventTarget): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/**
 * The Score input (ui-core spec §6.3): under each Entry Name, a row of Game buttons from 0 to First
 * To. The winner is whichever side has First To Games, and tapping First To fills an empty other side
 * with 0, so a sweep is one tap and anything else two. Nothing submits until Submit is tapped, and a
 * Score that isn't valid (the winner has exactly First To Games, the loser fewer) can't be submitted.
 * It owns what was entered, so a failed save never loses it: pair it with useOperation and a
 * SaveStatus beside it. The same input reports and corrects.
 *
 * With `keyboard`, digits fill the sides in order (top, bottom, top again) with the same rules as
 * tapping, Backspace clears the side last entered, and Enter submits when valid, exactly like Submit.
 */
export function ScoreInput({
  names,
  firstTo,
  onSubmit,
  saving = false,
  initial,
  submitLabel = "Submit Score",
  keyboard = false,
  enterLabel = "report",
  className,
}: ScoreInputProps) {
  const [games, setGames] = useState<EnteredGames>({
    A: initial?.scoreA ?? null,
    B: initial?.scoreB ?? null,
  });
  const [next, setNext] = useState<Side>("A");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [focused, setFocused] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const problem = scoreProblem(games.A, games.B, firstTo);
  const choices = Array.from({ length: firstTo + 1 }, (_, n) => n);
  const nameOf = (side: Side) => names[side === "A" ? 0 : 1];

  // Focus starts in the input, so no click is needed before typing.
  useEffect(() => {
    if (keyboard) formRef.current?.focus({ preventScroll: true });
  }, [keyboard]);

  function enter(side: Side, n: number) {
    const filled = n === firstTo && games[otherSide(side)] === null;
    setGames(tapGames(games, side, n, firstTo));
    setEntries([...entries, { side, filled }]);
    setNext(otherSide(side));
    setAnnouncement(`${nameOf(side)} ${n}. Next: ${nameOf(otherSide(side))}.`);
  }

  function stepBack() {
    const last = entries.at(-1);
    if (!last) return;
    setGames({
      ...games,
      [last.side]: null,
      ...(last.filled ? { [otherSide(last.side)]: null } : {}),
    });
    setEntries(entries.slice(0, -1));
    setNext(last.side);
    setAnnouncement(`${nameOf(last.side)} cleared. Next: ${nameOf(last.side)}.`);
  }

  function submit(keyboard: boolean) {
    if (problem === null && games.A !== null && games.B !== null)
      onSubmit({ scoreA: games.A, scoreB: games.B }, { keyboard });
  }

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (!keyboard || saving || e.defaultPrevented) return;
    if (e.ctrlKey || e.altKey || e.metaKey || isTextField(e.target)) return;
    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      const n = Number(e.key);
      if (n <= firstTo) enter(next, n);
    } else if (e.key === "Backspace") {
      e.preventDefault();
      stepBack();
    } else if (e.key === "Enter") {
      // On the Submit button itself the browser's own click does this.
      if (e.target instanceof HTMLElement && e.target.getAttribute("type") === "submit") return;
      e.preventDefault();
      if (!e.repeat) submit(true);
    }
  }

  return (
    <form
      ref={formRef}
      tabIndex={keyboard ? -1 : undefined}
      className={cn("space-y-3 outline-none", className)}
      onKeyDown={onKeyDown}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        submit(false);
      }}
    >
      <p className="text-sm text-muted-foreground">First To {firstTo}</p>
      {(["A", "B"] as const).map((side, i) => {
        const isNext = keyboard && focused && next === side;
        return (
          <div
            key={side}
            className={cn(
              "space-y-2",
              isNext && "-mx-2 rounded-md border-l-4 border-primary bg-muted px-2 py-1",
            )}
          >
            <p className="font-medium break-words">
              {names[i]}
              {isNext && (
                <span className="ml-2 text-sm font-normal text-muted-foreground" aria-hidden="true">
                  ← next
                </span>
              )}
            </p>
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
                    onClick={() =>
                      keyboard ? enter(side, n) : setGames((g) => tapGames(g, side, n, firstTo))
                    }
                    className="h-12 min-w-12 text-xl font-semibold tabular-nums"
                  >
                    {n}
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={saving || problem !== null}>
          {submitLabel}
        </Button>
        {problem !== null && <p className="text-sm text-muted-foreground">{problem}</p>}
      </div>
      {keyboard && (
        <>
          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
          <p className="hidden text-sm text-muted-foreground md:block">
            Type the Score: 3 then 1, Enter to {enterLabel}
          </p>
        </>
      )}
    </form>
  );
}
