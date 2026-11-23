import { searchPlayersInput, type PlayerSearchResult, type SearchPlayersInput } from "@tournamentarc/shared";
import { ForbiddenError, NotFoundError } from "./errors";
import { parseInput, type Db } from "./operation";

/**
 * Admin only, read-only. The type-ahead for Add Participant (docs/specs/ui-core.md §5.4): Players
 * whose name contains `query`, ignoring case. Names that start with it come first, then the rest,
 * each alphabetically, up to `limit`. Each says whether that Player is already a Participant here,
 * since Add Participant would refuse them.
 *
 * It runs on every keystroke, so unlike the operations it doesn't take the Tournament's lock: it
 * only reads, and a result a moment out of date is fine. Add Participant checks again.
 */
export async function searchPlayers(
  db: Db,
  actingUserId: string,
  input: SearchPlayersInput,
): Promise<PlayerSearchResult[]> {
  const { tournamentId, query, limit } = parseInput(searchPlayersInput, input);

  const tournament = await db.tournament.findUnique({
    where: { id: tournamentId },
    select: { roles: { where: { userId: actingUserId }, select: { role: true } } },
  });
  if (!tournament) throw new NotFoundError("Tournament", tournamentId);
  if (tournament.roles[0]?.role !== "ADMIN") throw new ForbiddenError("ADMIN");

  // Backslash is LIKE's escape character, so a typed \, % or _ only matches itself. (Prisma's
  // `contains` and `startsWith` pass % and _ through as wildcards.)
  const literal = query.replace(/[\\%_]/g, (c) => `\\${c}`);

  return db.$queryRaw<PlayerSearchResult[]>`
    SELECT p.id AS "playerId", p.name,
      EXISTS (
        SELECT 1 FROM "Participant" pa WHERE pa."playerId" = p.id AND pa."tournamentId" = ${tournamentId}
      ) AS "isParticipant"
    FROM "Player" p
    WHERE p.name ILIKE ${`%${literal}%`}
    ORDER BY p.name ILIKE ${`${literal}%`} DESC, lower(p.name), p.name, p.id
    LIMIT ${limit}`;
}
