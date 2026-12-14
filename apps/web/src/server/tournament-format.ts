import type { BracketSide, Format } from "@tournamentarc/db";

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
 * The Format a Tournament is shown with: its last Stage's. That's its elimination Format when it has a
 * Bracket (every Stage after a round robin one is elimination, all the same) and ROUND_ROBIN for a
 * round robin-only Tournament. Stages in play order.
 */
export function tournamentFormat(stages: readonly StageFormat[]): Format {
  const last = stages.at(-1);
  if (!last) throw new Error("A Tournament always has at least one Stage");
  return last.format;
}

/** The Format of the Bracket (the elimination Stages), or `null` when there is none: round robin only. */
export function bracketFormat(stages: readonly StageFormat[]): EliminationFormat | null {
  const last = stages.at(-1);
  return last && last.format !== "ROUND_ROBIN" ? last.format : null;
}

/** Narrows a stored side to a Bracket side. Round robin Matches aren't Bracket Matches. */
export function bracketSide(side: BracketSide): BracketMatchSide {
  if (side === "ROUND_ROBIN") throw new Error("A round robin Match isn't in the Bracket");
  return side;
}
