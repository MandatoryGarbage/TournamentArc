"use client";

import type { MatchPanelMatch } from "@tournamentarc/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OperationFailure } from "@/lib/operations/result";
import { loadMatchPanelAction } from "./actions";

/** True for a StaleMatchVersionError: someone else changed the Match since this screen read it. */
export function isStale(error: OperationFailure): boolean {
  return error.kind === "StaleMatchVersionError";
}

/** "2–0 to Alice", or "Bob DQ'd, Alice wins": a Completed Match's result in words, winner first. */
export function resultSummary(match: MatchPanelMatch): string {
  const { participantA: a, participantB: b, result } = match;
  if (!result) return "";
  const winnerIsA = result.winnerId === a?.participantId;
  const winner = (winnerIsA ? a : b)?.entryName ?? "the winner";
  if (result.outcome === "DQ") {
    const dqd = (result.dqParticipantId === a?.participantId ? a : b)?.entryName ?? "A Participant";
    return `${dqd} DQ'd, ${winner} wins`;
  }
  const [won, lost] = winnerIsA ? [result.scoreA, result.scoreB] : [result.scoreB, result.scoreA];
  return `${won}–${lost} to ${winner}`;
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
}: {
  tournamentId: string;
  matchId: string;
  trigger: unknown;
  paused?: boolean;
}) {
  const [fresh, setFresh] = useState<MatchPanelMatch | null>(null);
  const latest = useRef(0);

  const check = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const result = await loadMatchPanelAction({ tournamentId, matchId });
      if (mine === latest.current && result.ok) setFresh(result.value);
    } catch {
      // Offline: the stale check on the next save is still the safety net.
    }
  }, [tournamentId, matchId]);

  const clear = useCallback(() => {
    latest.current++;
    setFresh(null);
  }, []);

  useEffect(() => {
    // Fetching, then setting state when the answer arrives: the effect only starts the request.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (trigger !== null && trigger !== undefined && trigger !== false && !paused) void check();
  }, [trigger, paused, check]);

  return { fresh, check, clear };
}

/**
 * The notice for a Match that changed while it was open. A Match someone else reported says what
 * the result is; any other change just says so. Carries no action itself: the screen shows
 * "Correct instead?" and Cancel beside it.
 */
export function MatchChangedNotice({ match, reported }: { match: MatchPanelMatch; reported: boolean }) {
  return (
    <div role="status" className="space-y-1 rounded-md border border-primary/50 bg-primary/5 p-3 text-sm">
      {reported ? (
        <p>
          <strong>This Match was just reported:</strong> {resultSummary(match)}.
        </p>
      ) : (
        <p>
          <strong>This Match was just updated</strong> by another Organizer.
          {match.result && <> Now: {resultSummary(match)}.</>}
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
