import type { TieBreaker as EngineTieBreaker } from "@tournamentarc/bracket-engine";
import type { BracketSide, Format, TieBreaker } from "@tournamentarc/db";
import {
  formatChainOf,
  formatOfStages,
  presetOfChain,
  type StageFormat as SharedStageFormat,
  type TournamentFormat,
} from "@tournamentarc/shared";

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
 * The preset a Tournament's Stages are, or for a custom sequence the nearest one the pages still read shape
 * from (use `tournamentFormatChain` to show the Format). One of the five, worked out from its Stages in play order.
 */
export function tournamentFormat(stages: readonly StageFormat[]): TournamentFormat {
  return presetOfChain(formatChainOf(stages)) ?? formatOfStages(stages);
}

/** The Tournament's Format chain (spec §2.1), which the header, Home and the Event page show. */
export function tournamentFormatChain(stages: readonly StageFormat[]): SharedStageFormat[] {
  return formatChainOf(stages);
}

/**
 * The Format of the Tournament's first Bracket, or `null` when it has none: round robin only. The Round
 * names and "Name Rounds from" belong to it (#299).
 */
export function bracketFormat(stages: readonly StageFormat[]): EliminationFormat | null {
  return (firstBracketStage(stages)?.format as EliminationFormat | undefined) ?? null;
}

/**
 * How many Participants enter the first Bracket: everyone when it starts the Tournament, otherwise the Cut of
 * the Stage before it (a round robin Stage's Cut is Pools × Qualifiers per Pool). The Bracket's size and its
 * Round names follow from it.
 */
export function bracketParticipantCount(
  stages: readonly (StageFormat & { cut: number | null })[],
  participants: number,
): number {
  const index = stages.findIndex((s) => s.format !== "ROUND_ROBIN");
  const before = index > 0 ? stages[index - 1]!.cut : null;
  return before ?? participants;
}

/**
 * Whether the app can run this sequence of Stages as it stands: an elimination Bracket on its own, round
 * robin on its own, or round robin Pools into one Bracket. Every other sequence can be set up (spec §4)
 * but not started until the hand-overs between its Stages can be run (#301).
 */
export function isRunnableSequence(stages: readonly StageFormat[]): boolean {
  if (stages.length === 0) return false;
  const [first, ...rest] = stages;
  if (first!.format === "ROUND_ROBIN") {
    return (
      rest.length === 0 ||
      (rest[0]!.format !== "ROUND_ROBIN" && rest.every((s) => s.format === rest[0]!.format))
    );
  }
  return stages.every((s) => s.format === first!.format);
}

/** Why a sequence can't be started yet (see isRunnableSequence). */
export const SEQUENCE_NOT_RUNNABLE_MESSAGE =
  "This sequence of Stages can't be started yet: the app can only run elimination on its own, round robin on its own, or round robin Pools into one Bracket.";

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
