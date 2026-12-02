import { bracketSize, roundName, type BracketSide, type RoundNaming } from "@tournamentarc/bracket-engine";
import type { BracketSide as StoredSide, Match } from "@tournamentarc/db";
import { activeRoundNames, roundNamingThreshold } from "@tournamentarc/shared";
import type { Db, Tx } from "./operation";

// Round names for the reads that list stored Matches (the Match queue, the panels, the correction
// preview). The name always comes from bracket-engine's `roundName`, so it matches the Bracket.

const engineSide: Record<StoredSide, BracketSide> = {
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
      format: true,
      nameRoundsFrom: true,
      roundNames: true,
      _count: { select: { participants: true } },
    },
  });
  const format = tournament.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
  const size = bracketSize(Math.max(2, tournament._count.participants));
  return {
    format,
    size,
    nameRoundsFrom: roundNamingThreshold(tournament.nameRoundsFrom),
    custom: activeRoundNames(tournament.roundNames, format, size),
  };
}

export function roundNamer(naming: RoundNaming): RoundNamer {
  return (m) => roundName(naming, { side: engineSide[m.side], round: m.round });
}
