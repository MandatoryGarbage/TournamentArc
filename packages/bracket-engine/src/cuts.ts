import { bracketSize } from "./seeding";
import { cutPoint, worstPlacement, type Format, type Qualifiers } from "./stages";

/** A Cut the Bracket passes through, split by side. `losers` is 0 in Single Elimination. */
export interface ValidCut extends Qualifiers {
  cut: number;
}

/**
 * The Cuts a Stage can have for `participants` Participants and a Format, largest first: the same
 * Cuts `checkStages` accepts (spec §4.1 rule 2). Pass `entering` for a later Stage, which has to cut
 * below the Participants entering it.
 */
export function validCuts(format: Format, participants: number, entering: number = participants): ValidCut[] {
  if (participants < 2) return [];
  const size = bracketSize(participants);
  const cuts: ValidCut[] = [];
  for (let cut = entering - 1; cut >= 2; cut--) {
    const point = cutPoint(format, size, cut);
    if (point) cuts.push({ cut, winners: point.winners, losers: point.losers });
  }
  return cuts;
}

/** The Bracket Rounds a First To override covers, across the whole Bracket. */
export interface OverrideCoverage {
  winnersRounds: number[];
  losersRounds: number[];
  /** Whether Grand Finals (and its Reset) are covered. */
  grandFinals: boolean;
}

/**
 * Every Round whose Matches are Top `top` Matches: all Participants in them are sure to finish in
 * the top `top` Placements. Intersect with a Stage's Rounds to see what an override covers there.
 */
export function overrideCoverage(format: Format, participants: number, top: number): OverrideCoverage {
  const size = bracketSize(Math.max(2, participants));
  const rounds = Math.log2(size);
  const covers = (side: "winners" | "losers", round: number) =>
    worstPlacement(format, size, { side, round, position: 1 }) <= top;
  const range = (to: number) => Array.from({ length: to }, (_, i) => i + 1);
  const losersCount = format === "doubleElimination" ? 2 * (rounds - 1) : 0;
  return {
    winnersRounds: range(rounds).filter((r) => covers("winners", r)),
    losersRounds: range(losersCount).filter((r) => covers("losers", r)),
    grandFinals: format === "doubleElimination" && top >= 2,
  };
}
