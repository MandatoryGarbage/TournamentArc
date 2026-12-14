/**
 * Standings of a round robin Pool (spec §2.4), worked out from confirmed results only.
 */

/**
 * A rule that orders Participants level on Matches won. `seed` is always last, so every tie is
 * decided.
 */
export type TieBreaker = "headToHead" | "gameDifference" | "gamesWon" | "seed";

/** A new round robin Stage's Tie-breakers: Head-to-head, Game difference, Games won, Seed. */
export const DEFAULT_TIE_BREAKERS: readonly TieBreaker[] = [
  "headToHead",
  "gameDifference",
  "gamesWon",
  "seed",
];

/** The Tie-breakers the Admin chooses and orders; Seed is implied last. */
export type ChosenTieBreaker = Exclude<TieBreaker, "seed">;

/**
 * The Match data Standings need: any Match state, or a projected one. Only Completed Matches count.
 * A result without Scores (a DQ, or a projected win) adds no Games.
 */
export interface StandingsMatch {
  participantA: number | null;
  participantB: number | null;
  status: string;
  result: { winner: number; scoreA?: number; scoreB?: number } | null;
}

/** One Participant's line in a Pool's Standings. Participants are stored Seeds. */
export interface StandingsRow {
  seed: number;
  /** From 1: the Participant's place in the Standings, which is their Finish once the Pool is complete. */
  position: number;
  matchesWon: number;
  matchesLost: number;
  gamesWon: number;
  gamesLost: number;
  /** Games won minus Games lost. */
  gameDifference: number;
  /** Whether the Participant is DQ'd from the Tournament, which ranks them below everyone who isn't. */
  dqFromTournament: boolean;
  /** Whether someone else in the Pool is level with them on Matches won (and DQ status). */
  tied: boolean;
  /**
   * When `tied`: the Tie-breaker that placed them, which is the one that last separated them from
   * the Participants they were level with (after any restarts). `null` when they aren't tied.
   */
  decidedBy: TieBreaker | null;
}

interface Stats {
  seed: number;
  matchesWon: number;
  matchesLost: number;
  gamesWon: number;
  gamesLost: number;
}

/** Whether `list` is a valid Tie-breaker list: Head-to-head, Game difference and Games won at most once each, then Seed. */
export function validTieBreakers(list: readonly string[]): list is readonly TieBreaker[] {
  const last = list.length - 1;
  if (last < 0 || list[last] !== "seed") return false;
  const chosen = list.slice(0, last);
  return (
    chosen.every((t) => t === "headToHead" || t === "gameDifference" || t === "gamesWon") &&
    new Set(chosen).size === chosen.length
  );
}

/**
 * The Standings of a Pool: its Participants in order, with each one's Matches and Games.
 *
 * Only Completed Matches between two of `participants` count, so Queued (provisional) reports never
 * do: pass the confirmed Match states only. A DQ counts as a Match won and lost with no Games.
 *
 * Order: Participants in `dqFromTournament` go below everyone who isn't, and the two groups are each
 * ordered by the rules below. More Matches won ranks higher. Participants level on Matches won are
 * ordered by `tieBreakers` in turn: Head-to-head (Matches won in Matches between the tied
 * Participants only), Game difference and Games won (over all their Pool Matches), Seed (the higher
 * Seed first). A Tie-breaker that splits a tied group sends each smaller group that's still tied
 * back to the first Tie-breaker with only its own members; one that splits nothing passes the group
 * on. A list that doesn't end in Seed is treated as if it did.
 *
 * Works on an unfinished Pool: the order is then "so far". It's the Finish order once every Match is
 * Completed.
 */
export function poolStandings(
  participants: readonly number[],
  matches: readonly StandingsMatch[],
  tieBreakers: readonly TieBreaker[] = DEFAULT_TIE_BREAKERS,
  dqFromTournament: readonly number[] = [],
): StandingsRow[] {
  const members = new Set(participants);
  const stats = new Map<number, Stats>(
    participants.map((seed) => [seed, { seed, matchesWon: 0, matchesLost: 0, gamesWon: 0, gamesLost: 0 }]),
  );
  const counted: { a: number; b: number; winner: number }[] = [];
  for (const m of matches) {
    const { participantA: a, participantB: b, result } = m;
    if (m.status !== "completed" || !result || a === null || b === null) continue;
    if (!members.has(a) || !members.has(b)) continue;
    const loser = result.winner === a ? b : a;
    stats.get(result.winner)!.matchesWon++;
    stats.get(loser)!.matchesLost++;
    const gamesA = result.scoreA ?? 0;
    const gamesB = result.scoreB ?? 0;
    stats.get(a)!.gamesWon += gamesA;
    stats.get(a)!.gamesLost += gamesB;
    stats.get(b)!.gamesWon += gamesB;
    stats.get(b)!.gamesLost += gamesA;
    counted.push({ a, b, winner: result.winner });
  }

  const order = tieBreakers.includes("seed") ? tieBreakers : [...tieBreakers, "seed" as const];
  const stat = (seed: number) => stats.get(seed)!;

  /** The value a Tie-breaker ranks `seed` by within `group`: higher is better. */
  const value = (tieBreaker: TieBreaker, seed: number, group: readonly number[]): number => {
    switch (tieBreaker) {
      case "headToHead":
        return counted.filter((m) => m.winner === seed && group.includes(m.a) && group.includes(m.b)).length;
      case "gameDifference":
        return stat(seed).gamesWon - stat(seed).gamesLost;
      case "gamesWon":
        return stat(seed).gamesWon;
      case "seed":
        return -seed;
    }
  };

  /** Splits `values` into groups from best to worst. */
  const split = (group: readonly number[], by: (seed: number) => number) => {
    const values = [...new Set(group.map(by))].sort((x, y) => y - x);
    return values.map((v) => group.filter((seed) => by(seed) === v));
  };

  /** Orders a group of Participants level so far; `reason` is what split them from the rest. */
  const resolve = (
    group: readonly number[],
    reason: TieBreaker | null,
  ): { seed: number; reason: TieBreaker | null }[] => {
    if (group.length === 1) return [{ seed: group[0]!, reason }];
    for (const tieBreaker of order) {
      const parts = split(group, (seed) => value(tieBreaker, seed, group));
      if (parts.length > 1) return parts.flatMap((part) => resolve(part, tieBreaker));
    }
    // Unreachable: Seed always splits a group of two or more.
    return group.map((seed) => ({ seed, reason }));
  };

  const dq = new Set(dqFromTournament);
  const rows: StandingsRow[] = [];
  for (const dqGroup of [false, true]) {
    const inGroup = participants.filter((seed) => dq.has(seed) === dqGroup);
    for (const level of split(inGroup, (seed) => stat(seed).matchesWon)) {
      for (const { seed, reason } of level.length === 1
        ? [{ seed: level[0]!, reason: null }]
        : resolve(level, null)) {
        const s = stat(seed);
        rows.push({
          seed,
          position: rows.length + 1,
          matchesWon: s.matchesWon,
          matchesLost: s.matchesLost,
          gamesWon: s.gamesWon,
          gamesLost: s.gamesLost,
          gameDifference: s.gamesWon - s.gamesLost,
          dqFromTournament: dqGroup,
          tied: level.length > 1,
          decidedBy: reason,
        });
      }
    }
  }
  return rows;
}
