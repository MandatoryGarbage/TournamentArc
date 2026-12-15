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

/** A Bracket of a Tournament as its Stages say (stage-sequences spec §2.1): a run of elimination Stages with one Format. */
export interface StoredBracket<T> {
  /** The Stage that starts it: its identity (`Match.bracketId`, `Stage.roundNames`, spec §9). */
  first: T;
  /** Its Stages, in play order. */
  stages: T[];
  format: EliminationFormat;
  /** How many Participants enter it: everyone when it starts the Tournament, else the Cut of the Stage before. */
  entering: number;
}

/** Every Bracket of the Tournament, in order, from its Stages in play order. */
export function bracketsOf<T extends StageFormat & { cut: number | null }>(
  stages: readonly T[],
  participants: number,
): StoredBracket<T>[] {
  const brackets: StoredBracket<T>[] = [];
  stages.forEach((stage, i) => {
    if (stage.format === "ROUND_ROBIN") return;
    const previous = stages[i - 1];
    const current = brackets[brackets.length - 1];
    if (previous && previous.format === stage.format && current) {
      current.stages.push(stage);
      return;
    }
    brackets.push({
      first: stage,
      stages: [stage],
      format: stage.format as EliminationFormat,
      entering: previous ? (previous.cut ?? participants) : participants,
    });
  });
  return brackets;
}

/**
 * The Stage that starts the Tournament's first Bracket: its first elimination Stage. A Bracket is identified by
 * it (`Match.bracketId`, `Stage.roundNames`, docs/specs/stage-sequences.md §9). `undefined` when it has none.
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
