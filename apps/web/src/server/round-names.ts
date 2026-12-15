import { bracketSize, roundName, type BracketSide, type RoundNaming } from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import { activeRoundNames, roundNamingThreshold } from "@tournamentarc/shared";
import type { Db, Tx } from "./operation";
import {
  bracketFormat,
  bracketRoundNames,
  bracketParticipantCount,
  bracketSide,
  type BracketMatchSide,
} from "./tournament-format";

// Round names for the reads that list stored Matches (the Match queue, the panels, the correction
// preview). The name always comes from bracket-engine's `roundName`, so it matches the Bracket.

const engineSide: Record<BracketMatchSide, BracketSide> = {
  WINNERS: "winners",
  LOSERS: "losers",
  GRAND_FINALS: "grandFinals",
};

/** Names a stored Match's Round: "Winners Semis", "Losers Round 3", "Grand Finals". */
export type RoundNamer = (match: Pick<Match, "side" | "round">) => string;

/** How a Tournament names its Rounds, from its Format, Bracket size and "Name Rounds from" setting. */
export async function roundNaming(db: Db | Tx, tournamentId: string): Promise<RoundNaming> {
  const tournament = await db.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: {
      stages: { select: { format: true, cut: true, roundNames: true }, orderBy: { position: "asc" } },
      nameRoundsFrom: true,
      _count: { select: { participants: true } },
    },
  });
  const format =
    bracketFormat(tournament.stages) === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
  // With Pools before the Bracket, it holds the Qualifiers: the Cut.
  const size = bracketSize(
    Math.max(2, bracketParticipantCount(tournament.stages, tournament._count.participants)),
  );
  return {
    format,
    size,
    nameRoundsFrom: roundNamingThreshold(tournament.nameRoundsFrom),
    custom: activeRoundNames(bracketRoundNames(tournament.stages), format, size),
  };
}

export function roundNamer(naming: RoundNaming): RoundNamer {
  return (m) =>
    // A round robin Round is just numbered, within its Pool (round-robin spec §2.3).
    m.side === "ROUND_ROBIN"
      ? `Round ${m.round}`
      : roundName(naming, { side: engineSide[bracketSide(m.side)], round: m.round });
}
