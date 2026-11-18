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
 *
 * The Losers Bracket is numbered the same way. Its Rounds come in pairs: Round
 * `2k - 1` pairs up Participants already in the Losers Bracket, and Round `2k`
 * is where the losers of Winners Bracket Round `k + 1` drop in. Both Rounds of a
 * pair have one position per Winners Bracket Round `k + 1` position, so Losers
 * Bracket Round `2k - 1` or `2k` position p covers Bracket slots
 * `(p - 1) * 2^(k + 1)` up to `p * 2^(k + 1)`. Positions left empty by a Bye
 * count too.
 *
 * Grand Finals is Round 1 position 1 of `grandFinals`; Grand Finals Reset is Round 2.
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
  | { kind: "winner"; of: MatchPosition }
  /** The loser of an earlier Match: a Winners Bracket drop, or the Grand Finals loser in the Reset. */
  | { kind: "loser"; of: MatchPosition };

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
  /**
   * Double Elimination Winners Bracket Matches only: the Match the loser drops into
   * (a Losers Bracket Match, or Grand Finals with 2 Participants). Absent wherever a
   * loss knocks the Participant out.
   */
  loserTo?: MatchDestination;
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

export interface DoubleEliminationLayout {
  format: "doubleElimination";
  participantCount: number;
  /** Number of Bracket slots: `bracketSize(participantCount)`. */
  size: number;
  /** Number of Winners Bracket Rounds: `log2(size)`. */
  rounds: number;
  /** Number of Losers Bracket Rounds: `2 * (rounds - 1)`. */
  losersRounds: number;
  /** The number of Pools in force at each Winners Bracket Round, Round 1 first. */
  poolsPerRound: number[];
  /** The Seed in each Bracket slot, in slot order. `null` is a Bye. */
  slots: (number | null)[];
  /**
   * Every Match that is always created: the Winners Bracket, then the Losers Bracket,
   * then Grand Finals, each ordered by Round, then position. No Match is created
   * against a Bye or against the empty Losers Bracket slot a Bye leaves behind.
   */
  matches: LayoutMatch[];
  /**
   * Where Grand Finals Reset sits. It's only created when the Losers Bracket's
   * Participant (Grand Finals Participant B) wins Grand Finals and Reset is on, so
   * it isn't in `matches`. Its Participant A is the Grand Finals loser, who came
   * from the Winners Bracket.
   */
  grandFinalsReset: LayoutMatch;
}

export type BracketLayout = SingleEliminationLayout | DoubleEliminationLayout;
