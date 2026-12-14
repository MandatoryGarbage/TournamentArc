import type { MatchPanelParticipant } from "@tournamentarc/shared";
import type { ReactNode } from "react";

/** A result as it reads with the winner first. */
export interface Outcome {
  winner: string;
  loser: string;
  /** The loser was DQ'd, so there's no Score. */
  dq: boolean;
  /** "3–1", winner's Games first; null for a DQ. */
  score: string | null;
}

export function outcomeOf(
  result: { winnerId: string | null; outcome: "PLAYED" | "DQ"; scoreA: number | null; scoreB: number | null },
  a: MatchPanelParticipant | null,
  b: MatchPanelParticipant | null,
): Outcome {
  const winnerIsA = result.winnerId === a?.participantId;
  const winner = (winnerIsA ? a : b)?.entryName ?? "the winner";
  const loser = (winnerIsA ? b : a)?.entryName ?? "the opponent";
  const dq = result.outcome === "DQ";
  const score = dq
    ? null
    : winnerIsA
      ? `${result.scoreA}–${result.scoreB}`
      : `${result.scoreB}–${result.scoreA}`;
  return { winner, loser, dq, score };
}

/**
 * The winner of a result, as the biggest thing around it (#256): a label saying which winner this is,
 * the Entry Name in large bold type, then the Score or who was DQ'd. The border and type size carry
 * it, not color, and a long Entry Name wraps.
 */
export function WinnerBlock({
  label,
  outcome,
  headlineId,
  detailId,
}: {
  label: ReactNode;
  outcome: Outcome;
  headlineId?: string;
  detailId?: string;
}) {
  return (
    <div className="rounded-md border-2 border-foreground bg-muted p-3 wrap-anywhere text-foreground">
      <p className="text-sm font-medium">{label}</p>
      <p id={headlineId} className="text-3xl leading-tight font-bold">
        {outcome.winner} wins
      </p>
      <p id={detailId} className="mt-1 text-base">
        {outcome.dq ? `${outcome.loser} is DQ'd` : `${outcome.score} over ${outcome.loser}`}
      </p>
    </div>
  );
}
