import { matchPanelInput, type MatchPanelInput, type MatchPanelMatch } from "@tournamentarc/shared";
import type { Match, Participant } from "@tournamentarc/db";
import { ForbiddenError, NotFoundError } from "./errors";
import { parseInput, type Db } from "./operation";
import { roundNamer, roundNaming, type RoundNamer } from "./round-names";

// The Match panel's read (UI spec §6.4): one Match of a Tournament, in any status.

const snapshot = { isolationLevel: "RepeatableRead" } as const;

/**
 * Organizer (or Admin), read-only. The Match with `matchId` as the Match panel shows it. It works
 * for a Match in any status, so a panel left open on a Match that has since been reported (or
 * cleared) still has something to show. A Match of another Tournament is NotFoundError.
 */
export async function matchPanel(
  db: Db,
  actingUserId: string,
  input: MatchPanelInput,
): Promise<MatchPanelMatch> {
  const { tournamentId, matchId } = parseInput(matchPanelInput, input);
  return db.$transaction(async (tx) => {
    const tournament = await tx.tournament.findUnique({
      where: { id: tournamentId },
      select: { roles: { where: { userId: actingUserId }, select: { role: true } } },
    });
    if (!tournament) throw new NotFoundError("Tournament", tournamentId);
    if (tournament.roles.length === 0) throw new ForbiddenError("ORGANIZER");

    const match = await tx.match.findFirst({
      where: { id: matchId, tournamentId },
      include: { participantA: true, participantB: true, pool: { include: { stage: true } } },
    });
    if (!match) throw new NotFoundError("Match", matchId);
    return toPanel(match, roundNamer(await roundNaming(tx, tournamentId)));
  }, snapshot);
}

function toPanel(
  match: Match & {
    participantA: Participant | null;
    participantB: Participant | null;
    pool: { number: number; label: string | null; stage: { name: string } };
  },
  roundName: RoundNamer,
): MatchPanelMatch {
  const side = (p: Participant | null) => p && { participantId: p.id, entryName: p.entryName, seed: p.seed };
  return {
    matchId: match.id,
    version: match.version,
    status: match.status,
    stageName: match.pool.stage.name,
    poolNumber: match.pool.number,
    poolLabel: match.pool.label,
    side: match.side,
    round: match.round,
    roundName: roundName(match),
    position: match.position,
    firstTo: match.firstTo,
    participantA: side(match.participantA),
    participantB: side(match.participantB),
    result:
      match.status === "COMPLETED" && match.winnerId && match.outcome
        ? {
            winnerId: match.winnerId,
            outcome: match.outcome,
            scoreA: match.scoreA,
            scoreB: match.scoreB,
            dqParticipantId: match.dqParticipantId,
          }
        : null,
  };
}
