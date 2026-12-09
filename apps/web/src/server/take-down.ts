import {
  takeDownEventInput,
  takeDownTournamentInput,
  type TakeDownEventInput,
  type TakeDownTournamentInput,
} from "@tournamentarc/shared";
import { syncRegistrationsOfTournament } from "./event-registrations";
import { NotFoundError, RuleViolationError } from "./errors";
import { parseInput, type Db } from "./operation";
import { isSiteAdmin, siteAdminDiscordIds } from "./titles";

// Moderation (ADR-0005): a site admin can Take down any Tournament or Event, in any state. It's the
// soft delete an Admin's delete of a Tournament already is (`deletedAt`): every read and
// operation already treats a row with `deletedAt` as not existing, its staff included, and its slug
// stays reserved. A Take down also records who did it (`takenDownById`), which is how one is told from
// an Admin's delete when it's undone by hand. There's no undo in the app, and nobody is told.

async function requireSiteAdmin(db: Db, actingUserId: string, adminDiscordIds: readonly string[]) {
  if (!(await isSiteAdmin(db, actingUserId, adminDiscordIds))) {
    throw new RuleViolationError(
      "NOT_SITE_ADMIN",
      "Only a site admin can take down a Tournament or an Event",
    );
  }
}

/**
 * A site admin takes down any Tournament, Published or not, whatever its status, in an Event or not.
 * Anyone else gets a RuleViolationError (NOT_SITE_ADMIN), before the input is looked at. A Tournament
 * that doesn't exist, or is already taken down or deleted, is NotFoundError. Like deleting one, it
 * leaves its Event's Registrations (one left empty is removed).
 */
export async function takeDownTournament(
  db: Db,
  actingUserId: string,
  input: TakeDownTournamentInput,
  adminDiscordIds: readonly string[] = siteAdminDiscordIds(),
): Promise<void> {
  await requireSiteAdmin(db, actingUserId, adminDiscordIds);
  const { tournamentId } = parseInput(takeDownTournamentInput, input);

  await db.$transaction(async (tx) => {
    // The same row lock as every operation on the Tournament, so it can't race one.
    const [row] = await tx.$queryRaw<{ eventId: string | null }[]>`
      SELECT "eventId" FROM "Tournament" WHERE id = ${tournamentId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!row) throw new NotFoundError("Tournament", tournamentId);
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { deletedAt: new Date(), takenDownById: actingUserId },
    });
    if (row.eventId !== null) await syncRegistrationsOfTournament(tx, row.eventId, tournamentId);
  });
}

/**
 * A site admin takes down any Event, and with it every Tournament in it that's still there (one an
 * Admin already deleted keeps its own `deletedAt`). Anyone else gets a RuleViolationError
 * (NOT_SITE_ADMIN). An Event that doesn't exist, or is already taken down or deleted, is NotFoundError.
 */
export async function takeDownEvent(
  db: Db,
  actingUserId: string,
  input: TakeDownEventInput,
  adminDiscordIds: readonly string[] = siteAdminDiscordIds(),
): Promise<void> {
  await requireSiteAdmin(db, actingUserId, adminDiscordIds);
  const { eventId } = parseInput(takeDownEventInput, input);

  await db.$transaction(async (tx) => {
    // Its Tournaments first (in id order), then the Event: the order every operation that touches
    // both uses (event-operation.ts), so this can't deadlock with one of them.
    await tx.$queryRaw`
      SELECT id FROM "Tournament" WHERE "eventId" = ${eventId} AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`;
    const [row] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "Event" WHERE id = ${eventId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!row) throw new NotFoundError("Event", eventId);
    const data = { deletedAt: new Date(), takenDownById: actingUserId };
    await tx.event.update({ where: { id: eventId }, data });
    await tx.tournament.updateMany({ where: { eventId, deletedAt: null }, data });
  });
}
