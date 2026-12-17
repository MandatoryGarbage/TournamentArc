import { searchPlayersInput, type PlayerSearchResult, type SearchPlayersInput } from "@tournamentarc/shared";
import { effectiveRoleOf } from "./effective-role";
import { parseInput, requireStaffRole, type Db } from "./operation";

/**
 * Admin only, read-only. The type-ahead for Add Participant (docs/specs/ui-core.md §5.4): Players
 * whose name contains `query`, ignoring case. Names that start with it come first, then the rest,
 * each alphabetically, up to `limit`. Each says whether that Player is already a Participant here,
 * since Add Participant would refuse them.
 *
 * Players linked to a User are left out: a User's Player is named after their Discord name, which
 * they may not want listed to every Admin; a User enters a Tournament by registering themselves.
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

  requireStaffRole(await effectiveRoleOf(db, tournamentId, actingUserId), "ADMIN");

  // Backslash is LIKE's escape character, so a typed \, % or _ only matches itself. (Prisma's
  // `contains` and `startsWith` pass % and _ through as wildcards.)
  const literal = query.replace(/[\\%_]/g, (c) => `\\${c}`);

  // For a Tournament in an Event: how many of the Event's Tournaments each Player is already in, and the
  // Event's maximum, for Add Participant's warning (registration spec §3.3). Staff can go over it.
  return db.$queryRaw<PlayerSearchResult[]>`
    SELECT p.id AS "playerId", p.name,
      EXISTS (
        SELECT 1 FROM "Participant" pa WHERE pa."playerId" = p.id AND pa."tournamentId" = ${tournamentId}
      ) AS "isParticipant",
      CASE WHEN e.id IS NULL THEN NULL ELSE (
        SELECT count(*)::int FROM "Participant" pe
        JOIN "Tournament" te ON te.id = pe."tournamentId"
        WHERE pe."playerId" = p.id AND te."eventId" = e.id AND te."deletedAt" IS NULL
      ) END AS "eventEntryCount",
      e."maxTournamentsPerPlayer" AS "eventLimit"
    FROM "Player" p
    LEFT JOIN "Tournament" t ON t.id = ${tournamentId}
    LEFT JOIN "Event" e ON e.id = t."eventId"
    WHERE p."userId" IS NULL AND p.name ILIKE ${`%${literal}%`}
    ORDER BY p.name ILIKE ${`${literal}%`} DESC, lower(p.name), p.name, p.id
    LIMIT ${limit}`;
}
