import { bracketSize, roundName, type BracketSide, type RoundNaming } from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import { activeRoundNames, roundNamingThreshold } from "@tournamentarc/shared";
import type { Db, Tx } from "./operation";
import { bracketsOf, bracketSide, type BracketMatchSide } from "./tournament-format";

// Round names for the reads that list stored Matches (the Match queue, the panels, the correction
// preview). The name always comes from bracket-engine's `roundName`, so it matches the Bracket. Each
// Bracket of a Tournament names its Rounds from its own Format and size (stage-sequences spec §9).

const engineSide: Record<BracketMatchSide, BracketSide> = {
  WINNERS: "winners",
  LOSERS: "losers",
  GRAND_FINALS: "grandFinals",
};

/** Names a stored Match's Round: "Winners Semis", "Losers Round 3", "Grand Finals". */
export type RoundNamer = (match: Pick<Match, "side" | "round" | "bracketId">) => string;

/** How each Bracket of a Tournament names its Rounds, by `Match.bracketId` (the Bracket's first Stage). */
export type RoundNamings = ReadonlyMap<string, RoundNaming>;

/** How a Tournament's Brackets name their Rounds, from each one's Format, size and "Name Rounds from" setting. */
export async function roundNaming(db: Db | Tx, tournamentId: string): Promise<RoundNamings> {
  const tournament = await db.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: {
      stages: {
        select: { id: true, format: true, cut: true, roundNames: true },
        orderBy: { position: "asc" },
      },
      nameRoundsFrom: true,
      _count: { select: { participants: true } },
    },
  });
  return new Map(
    bracketsOf(tournament.stages, tournament._count.participants).map((bracket) => {
      const format = bracket.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination";
      // A Bracket after a hand-over holds the Qualifiers: the Cut of the Stage before it.
      const size = bracketSize(Math.max(2, bracket.entering));
      return [
        bracket.first.id,
        {
          format,
          size,
          nameRoundsFrom: roundNamingThreshold(tournament.nameRoundsFrom),
          custom: activeRoundNames(bracket.first.roundNames, format, size),
        },
      ] as const;
    }),
  );
}

export function roundNamer(namings: RoundNamings): RoundNamer {
  return (m) => {
    // A round robin Round is just numbered, within its Pool (round-robin spec §2.3).
    if (m.side === "ROUND_ROBIN") return `Round ${m.round}`;
    const naming = (m.bracketId && namings.get(m.bracketId)) || [...namings.values()][0];
    if (!naming) return `Round ${m.round}`;
    return roundName(naming, { side: engineSide[bracketSide(m.side)], round: m.round });
  };
}
