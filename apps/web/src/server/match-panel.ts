import { matchPanelInput, type MatchPanelInput, type MatchPanelMatch } from "@tournamentarc/shared";
import type { Match, Participant } from "@tournamentarc/db";
import { NotFoundError } from "./errors";
import { effectiveRoleOf } from "./effective-role";
import { parseInput, requireStaffRole, type Db } from "./operation";
import { roundNamer, roundNaming, type RoundNamer } from "./round-names";
import { bracketSide } from "./tournament-format";

// The Match panel's read (UI spec §6.4): one Match of a Tournament, in any status.

const snapshot = { isolationLevel: "RepeatableRead" } as const;

/**
 * Organizer (or Admin), read-only. The Match with `matchId` as the Match panel shows it. It works
 * for a Match in any status, so a panel left open on a Match that has since been reported (or
 * cleared) still has something to show. A Match of another Tournament is NotFoundError.
 * A missing Tournament is ForbiddenError, like a User who isn't Staff of it.
 */
export async function matchPanel(
  db: Db,
  actingUserId: string,
  input: MatchPanelInput,
): Promise<MatchPanelMatch> {
  const { tournamentId, matchId } = parseInput(matchPanelInput, input);
  return db.$transaction(async (tx) => {
    requireStaffRole(await effectiveRoleOf(tx, tournamentId, actingUserId), "ORGANIZER");

    const match = await tx.match.findFirst({
      where: { id: matchId, tournamentId },
      // "join": one query, because sibling relations are otherwise loaded at once, which a transaction's one connection can't take.
      relationLoadStrategy: "join",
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
    side: bracketSide(match.side),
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
