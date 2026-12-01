// Is a Score valid for a Match (ui-core spec §6.3, core §4.3): the winner has exactly First To Games
// and the loser fewer. Mirrors the server's INVALID_SCORE check so the Score input can refuse early.

export type Side = "A" | "B";

/** Why `scoreA`–`scoreB` can't be submitted for `winner`, or `null` when it can. */
export function scoreProblem(
  winner: Side | null,
  scoreA: number | null,
  scoreB: number | null,
  firstTo: number,
): string | null {
  if (winner === null) return "Tap the winner";
  if (scoreA === null || scoreB === null) return "Enter the Games for both sides";
  const [won, lost] = winner === "A" ? [scoreA, scoreB] : [scoreB, scoreA];
  if (won !== firstTo) return `The winner needs exactly ${firstTo} Games`;
  if (lost < 0 || lost >= firstTo) return `The loser needs fewer than ${firstTo} Games`;
  return null;
}

/** "5 min", "1 h 05 min": how long ago `since` was, at `now`. */
export function elapsedLabel(since: Date, now: number): string {
  const minutes = Math.max(0, Math.floor((now - since.getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
