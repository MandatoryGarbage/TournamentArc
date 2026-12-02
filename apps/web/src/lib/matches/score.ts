// Is a Score valid for a Match (ui-core spec §6.3, core §4.3): the winner has exactly First To Games
// and the loser fewer. Mirrors the server's INVALID_SCORE check so the Score input can refuse early.
// The winner is whichever side has First To Games.

export type Side = "A" | "B";

/** Games each side won; `null` until that side's Games are entered. */
export type EnteredGames = Record<Side, number | null>;

/** Why `scoreA`–`scoreB` can't be submitted, or `null` when it can. */
export function scoreProblem(scoreA: number | null, scoreB: number | null, firstTo: number): string | null {
  if (scoreA === firstTo && scoreB === firstTo) return "Only one side can win";
  if (scoreA !== firstTo && scoreB !== firstTo) return `The winner needs exactly ${firstTo} Games`;
  const lost = scoreA === firstTo ? scoreB : scoreA;
  if (lost === null) return "Enter the loser's Games";
  if (lost < 0 || lost >= firstTo) return `The loser needs fewer than ${firstTo} Games`;
  return null;
}

/**
 * The Games after tapping `games` for `side` (ui-core spec §6.3). Tapping First To makes that side
 * the winner and fills an empty other side with 0. A loser's count already entered stays; an other
 * side that also had First To falls back to 0, since only one side can win. A lower number just sets
 * that side.
 */
export function tapGames(current: EnteredGames, side: Side, games: number, firstTo: number): EnteredGames {
  const next = { ...current, [side]: games };
  if (games === firstTo) {
    const other: Side = side === "A" ? "B" : "A";
    const theirs = current[other];
    if (theirs === null || theirs >= firstTo) next[other] = 0;
  }
  return next;
}

/** "5 min", "1 h 05 min": how long ago `since` was, at `now`. */
export function elapsedLabel(since: Date, now: number): string {
  const minutes = Math.max(0, Math.floor((now - since.getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
