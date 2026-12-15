import type { TieBreaker as EngineTieBreaker } from "@tournamentarc/bracket-engine";
import type { BracketSide, Format, TieBreaker } from "@tournamentarc/db";
import { formatOfStages, type TournamentFormat } from "@tournamentarc/shared";

// The Format belongs to each Stage (docs/specs/round-robin.md §2.1), so a Tournament's Format is worked
// out from its Stages. `Tournament.format` is only written, in step with them, until the contract
// migration drops it: nothing reads it.

/** The two Formats a Bracket can have. */
export type EliminationFormat = Exclude<Format, "ROUND_ROBIN">;

/** A Bracket Match's side: every side except round robin's, which isn't part of the Bracket. */
export type BracketMatchSide = Exclude<BracketSide, "ROUND_ROBIN">;

interface StageFormat {
  format: Format;
}

/**
 * The Format a Tournament is shown with (spec §2.1): one of the five, worked out from its Stages in
 * play order.
 */
export function tournamentFormat(stages: readonly StageFormat[]): TournamentFormat {
  return formatOfStages(stages);
}

/** The Format of the Bracket (the elimination Stages), or `null` when there is none: round robin only. */
export function bracketFormat(stages: readonly StageFormat[]): EliminationFormat | null {
  const last = stages.at(-1);
  return last && last.format !== "ROUND_ROBIN" ? last.format : null;
}

/**
 * How many Participants the Bracket holds: the round robin Stage's Cut when Pools come before it (the
 * Qualifiers, round-robin spec §2.2), else everyone in the Tournament. The Bracket's size and its Round
 * names follow from it. `cut` is the first Stage's stored Cut.
 */
export function bracketParticipantCount(
  stages: readonly (StageFormat & { cut: number | null })[],
  participants: number,
): number {
  const first = stages[0];
  return first?.format === "ROUND_ROBIN" && first.cut !== null && stages.length > 1
    ? first.cut
    : participants;
}

/**
 * The Stage that starts the Tournament's Bracket: its first elimination Stage. A Bracket is identified by
 * it (`Match.bracketId`, `Stage.roundNames`, docs/specs/stage-sequences.md §9). Today a Tournament has at
 * most one Bracket; several come with Stages in any order. `undefined` when it has none.
 */
export function firstBracketStage<T extends StageFormat>(stages: readonly T[]): T | undefined {
  return stages.find((s) => s.format !== "ROUND_ROBIN");
}

/**
 * What `Tournament.format` is written as, until the contract migration drops it (spec §9): the first
 * Bracket's Format, or Single Elimination when there is none (round robin only), which the release
 * before the round robin one can read.
 */
export function storedTournamentFormat(stages: readonly StageFormat[]): EliminationFormat {
  const first = firstBracketStage(stages);
  return first ? (first.format as EliminationFormat) : "SINGLE_ELIMINATION";
}

/** The custom Round names stored for the Tournament's Bracket (the raw JSON: see activeRoundNames). */
export function bracketRoundNames(stages: readonly (StageFormat & { roundNames: unknown })[]): unknown {
  return firstBracketStage(stages)?.roundNames ?? null;
}

/** Narrows a stored side to a Bracket side. Round robin Matches aren't Bracket Matches. */
export function bracketSide(side: BracketSide): BracketMatchSide {
  if (side === "ROUND_ROBIN") throw new Error("A round robin Match isn't in the Bracket");
  return side;
}

const engineTieBreakers: Record<TieBreaker, Exclude<EngineTieBreaker, "seed">> = {
  HEAD_TO_HEAD: "headToHead",
  GAME_DIFFERENCE: "gameDifference",
  GAMES_WON: "gamesWon",
};
const storedTieBreakers: Record<Exclude<EngineTieBreaker, "seed">, TieBreaker> = {
  headToHead: "HEAD_TO_HEAD",
  gameDifference: "GAME_DIFFERENCE",
  gamesWon: "GAMES_WON",
};

/** A Stage's stored Tie-breakers as the engine takes them: the same order, with Seed always last. */
export function toEngineTieBreakers(stored: readonly TieBreaker[]): EngineTieBreaker[] {
  return [...stored.map((t) => engineTieBreakers[t]), "seed"];
}

/** The engine's Tie-breakers as stored: Seed is implied, so it isn't. */
export function toStoredTieBreakers(engine: readonly EngineTieBreaker[]): TieBreaker[] {
  return engine.flatMap((t) => (t === "seed" ? [] : [storedTieBreakers[t]]));
}
