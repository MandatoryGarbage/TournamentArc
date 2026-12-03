import type { MatchPosition } from "./layout";
import type { Format } from "./stages";

// Round names (CONTEXT.md, Round). Every screen that names a Round gets the name from here, so the
// Bracket, the Match queue, the panels and the First To override text always agree.
//
// A late Round is named by how many Participants are still in the Tournament when it starts,
// counted on a full Bracket ("Winners Semis", "Losers Top 8"). Earlier Rounds are numbered.

/** What a Round's name depends on, besides the Round itself. */
export interface RoundNaming {
  format: Format;
  /** Bracket slots: `bracketSize(participantCount)`, Byes included. */
  size: number;
  /**
   * The Tournament's "Name Rounds from" setting: a Round is named when at most this many
   * Participants are left at its start (8, 16 or 32). 0 numbers every Round.
   */
  nameRoundsFrom: number;
  /**
   * Names an Admin gave Rounds by hand, keyed by `roundKey`. A custom name replaces the generated
   * one everywhere the Round is named, whatever "Name Rounds from" says.
   */
  custom?: Readonly<Record<string, string>>;
}

/** The key a Round's custom name is stored under: "winners:3", "losers:2", "grandFinals:1". */
export const roundKey = ({ side, round }: Pick<MatchPosition, "side" | "round">): string =>
  `${side}:${round}`;

/**
 * - `label`: on its own, as the Match queue and panels show it: "Losers Round 3".
 * - `heading`: a Bracket column heading, under its side's title: "Round 3".
 *
 * Named Rounds and Grand Finals read the same in both.
 */
export type RoundNameStyle = "label" | "heading";

type RoundRef = Pick<MatchPosition, "side" | "round">;

/**
 * How many Participants are left when a Round starts, counted on a full Bracket of `size` slots.
 * `null` for Grand Finals, which is never numbered.
 *
 * - Single Elimination: everyone in the Round.
 * - Winners Bracket: twice the Participants in the Round, since the Losers Bracket holds as many
 *   again by then. Round 1 is the exception (the Losers Bracket is still empty), so it comes out
 *   larger than the Bracket and only gets a name when that name is Winners Semis or Winners Finals.
 * - Losers Bracket Round 2k − 1 (Participants already there pair up): those in it plus the Winners
 *   Bracket, `size / 2^(k − 1)`. Round 2k (Winners Bracket losers drop in): `3 · size / 2^(k + 1)`.
 */
export function participantsLeft(format: Format, size: number, { side, round }: RoundRef): number | null {
  if (side === "grandFinals") return null;
  if (format === "singleElimination") return size / 2 ** (round - 1);
  if (side === "winners") return (4 * size) / 2 ** round;
  const k = Math.ceil(round / 2);
  return round % 2 === 1 ? size / 2 ** (k - 1) : (3 * size) / 2 ** (k + 1);
}

/**
 * The Round's name when it's a named Round ("Winners Semis", "Losers Top 12", "Quarters"), or
 * `null` when it's numbered. Grand Finals and its Reset are always named.
 */
export function namedRound(naming: RoundNaming, ref: RoundRef): string | null {
  const custom = naming.custom?.[roundKey(ref)];
  if (custom) return custom;
  if (ref.side === "grandFinals") return ref.round === 1 ? "Grand Finals" : "Grand Finals Reset";
  const left = participantsLeft(naming.format, naming.size, ref)!;
  if (left > naming.nameRoundsFrom) return null;

  if (naming.format === "singleElimination") {
    if (left === 2) return "Finals";
    if (left === 4) return "Semis";
    if (left === 8) return "Quarters";
    return `Top ${left}`;
  }
  if (ref.side === "winners") {
    if (left === 4) return "Winners Finals";
    if (left === 8) return "Winners Semis";
    // Winners Bracket Round 1, before anyone is in the Losers Bracket: "Top N" would overcount.
    return left > naming.size ? null : `Winners Top ${left}`;
  }
  if (left === 3) return "Losers Finals";
  if (left === 4) return "Losers Semis";
  if (left === 6) return "Losers Quarters";
  return `Losers Top ${left}`;
}

/**
 * A Round's name: its named form ("Winners Semis", "Grand Finals") when it has one, otherwise its
 * number ("Round 2", or "Losers Round 3" as a `label`).
 */
export function roundName(naming: RoundNaming, ref: RoundRef, style: RoundNameStyle = "label"): string {
  const named = namedRound(naming, ref);
  if (named !== null) return named;
  return style === "label" && ref.side === "losers" ? `Losers Round ${ref.round}` : `Round ${ref.round}`;
}
