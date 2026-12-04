import { readMatchInput, type LiveMatch, type ReadMatchInput } from "@tournamentarc/shared";
import { ForbiddenError } from "./errors";
import { toLiveMatch } from "./live-updates";
import { parseInput, type Db } from "./operation";

// Offline reporting's read of one Match (UI spec §6.9 "Sending"): replay uses it to tell whether a
// report whose response was lost had in fact been saved.

/**
 * Organizer (or Admin), read-only. The current server copy of the Match with `matchId`, or `null`
 * if there is none in this Tournament (a Match of another Tournament counts as none). Someone who
 * isn't Staff of the Tournament, or the Tournament not existing, is ForbiddenError: the read says
 * nothing about Tournaments the User has no part in.
 */
export async function readMatch(
  db: Db,
  actingUserId: string,
  input: ReadMatchInput,
): Promise<LiveMatch | null> {
  const { tournamentId, matchId } = parseInput(readMatchInput, input);
  const staff = await db.tournamentRole.findUnique({
    where: { tournamentId_userId: { tournamentId, userId: actingUserId } },
  });
  if (!staff) throw new ForbiddenError("ORGANIZER");
  const match = await db.match.findFirst({ where: { id: matchId, tournamentId } });
  return match && toLiveMatch(match);
}
