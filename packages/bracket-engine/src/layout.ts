/**
 * Shared shapes for a Bracket layout. Single Elimination only uses the
 * Winners Bracket; Double Elimination adds the Losers Bracket and Grand Finals.
 */

export type BracketSide = "winners" | "losers" | "grandFinals";

/**
 * Where a Match sits in the Bracket. This is the Match's identity within the Tournament.
 *
 * `round` and `position` are 1-based. In the Winners Bracket, `position` counts
 * every pairing of the full `size`-slot Bracket, including pairings that never
 * become a Match because of a Bye, so Winners Bracket Round r position p always
 * covers Bracket slots `(p - 1) * 2^r` up to (but not including) `p * 2^r`.
 */
export interface MatchPosition {
  side: BracketSide;
  round: number;
  position: number;
}

/** One of a Match's two Participants. */
export type MatchParticipant = "A" | "B";

/** Where a Match's Participant comes from. */
export type MatchSource =
  /** Known from the start: the Participant with this Seed. */
  | { kind: "seed"; seed: number }
  /** The winner of an earlier Match. */
  | { kind: "winner"; of: MatchPosition };

/** The Match a Participant moves to, and whether they become its Participant A or B. */
export interface MatchDestination {
  match: MatchPosition;
  participant: MatchParticipant;
}

export interface LayoutMatch {
  position: MatchPosition;
  participantA: MatchSource;
  participantB: MatchSource;
  /** Where the winner moves to, or `null` for the Match that decides the Bracket. */
  winnerTo: MatchDestination | null;
}

export interface SingleEliminationLayout {
  format: "singleElimination";
  participantCount: number;
  /** Number of Bracket slots: `bracketSize(participantCount)`. */
  size: number;
  /** Number of Winners Bracket Rounds: `log2(size)`. */
  rounds: number;
  /** The Seed in each Bracket slot, in slot order. `null` is a Bye. */
  slots: (number | null)[];
  /** Every Match, ordered by Round, then position. No Match is created against a Bye. */
  matches: LayoutMatch[];
}
