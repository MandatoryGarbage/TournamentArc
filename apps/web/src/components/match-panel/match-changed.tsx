"use client";

import type { MatchPanelMatch } from "@tournamentarc/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OperationFailure } from "@/lib/operations/result";
import { loadMatchPanelAction } from "./actions";
import { outcomeOf, WinnerBlock } from "./outcome";

/** True for a StaleMatchVersionError: someone else changed the Match since this screen read it. */
export function isStale(error: OperationFailure): boolean {
  return error.kind === "StaleMatchVersionError";
}

/** A refusal that may mean the Match was deleted under the panel: looking again says whether it was a reset. */
export function mayBeGone(error: OperationFailure): boolean {
  return (
    error.kind === "NotFoundError" ||
    (error.kind === "RuleViolationError" &&
      (error.rule === "TOURNAMENT_NOT_STARTED" || error.rule === "TOURNAMENT_RESET"))
  );
}

/** True when the Match is gone because the Tournament was reset. */
export function isReset(error: OperationFailure): boolean {
  return error.kind === "RuleViolationError" && error.rule === "TOURNAMENT_RESET";
}

/**
 * Looks up the Match as it is now when something says it may have changed under an Organizer who
 * is part-way through acting on it (ui-core spec §6.7): a live update, a Match that left the queue, or
 * a save the server rejected as stale. `trigger` is that signal. Each new, non-null value (and
 * `paused` going false) checks, so a screen passes the live version or a flag. `paused` holds the
 * check off while the Organizer's own save is in flight, since that changes the Match too.
 *
 * `fresh` is the Match as the server has it; the caller decides whether it differs from what it was
 * showing. `check` looks again on demand (after a rejected save), `clear` forgets it.
 */
export function useFreshMatch({
  tournamentId,
  matchId,
  trigger,
  paused = false,
  resetCount = 0,
}: {
  tournamentId: string;
  matchId: string;
  trigger: unknown;
  paused?: boolean;
  /** The reset count of the copy the screen holds. */
  resetCount?: number;
}) {
  const [fresh, setFresh] = useState<MatchPanelMatch | null>(null);
  const [reset, setReset] = useState(false);
  const latest = useRef(0);

  const check = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const result = await loadMatchPanelAction({ tournamentId, matchId, resetCount });
      if (mine !== latest.current) return;
      if (result.ok) setFresh(result.value);
      else if (isReset(result.error)) setReset(true);
    } catch {
      // Offline: the stale check on the next save is still the safety net.
    }
  }, [tournamentId, matchId, resetCount]);

  const clear = useCallback(() => {
    latest.current++;
    setFresh(null);
  }, []);

  useEffect(() => {
    // Fetching, then setting state when the answer arrives: the effect only starts the request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (trigger !== null && trigger !== undefined && trigger !== false && !paused) void check();
  }, [trigger, paused, check]);

  return { fresh, reset, check, clear };
}

/**
 * The notice for a Match that changed while it was open. A Match someone else reported shows who
 * won, as clearly as the correction preview does; any other change just says so, with the winner if
 * it has one. While the Organizer is `correcting` it, it shrinks to a line, so the new winner in the
 * correction preview is the only big one. Carries no action itself: the screen shows
 * "Correct instead?" and Cancel beside it.
 */
export function MatchChangedNotice({
  match,
  reported,
  correcting = false,
}: {
  match: MatchPanelMatch;
  reported: boolean;
  correcting?: boolean;
}) {
  const outcome = match.result && outcomeOf(match.result, match.participantA, match.participantB);
  const title = reported
    ? "This Match was just reported"
    : "This Match was just updated by another Organizer";
  return (
    <div role="status" className="space-y-2 rounded-md border border-primary/50 bg-primary/5 p-3 text-sm">
      {outcome && !correcting ? (
        <WinnerBlock label={title} outcome={outcome} />
      ) : (
        <p className="wrap-anywhere">
          <strong>{title}.</strong>
          {outcome && (
            <>
              {" "}
              Current result: {outcome.winner} won {outcome.dq ? `(${outcome.loser} DQ'd)` : outcome.score}.
            </>
          )}
        </p>
      )}
      {reported && (
        <p className="text-muted-foreground">
          What you entered is kept. Nothing is saved unless you correct it.
        </p>
      )}
    </div>
  );
}
