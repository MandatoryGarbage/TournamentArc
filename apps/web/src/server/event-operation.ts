import type { EventStaffRole } from "@tournamentarc/db";
import { EventForbiddenError } from "./errors";
import type { Tx } from "./operation";

// The pieces the Event operations are built from, next to operation.ts's for Tournaments. An Event
// operation takes the database, the acting User's id and its input, parses the input, and runs in
// one transaction that starts with lockEvent.

/**
 * The one place the Event staff-only rule lives (docs/specs/events.md §2.5, §3.1): `role` is the
 * acting User's role in the Event, or `undefined` if they have none or there's no such Event. Either
 * way it's EventForbiddenError, so a User can't tell which Event ids exist. An Event Organizer where
 * an Event Admin is required is EventForbiddenError too. An Event Admin also counts as an Organizer.
 */
export function requireEventRole(role: EventStaffRole | undefined, required: EventStaffRole): void {
  if (!role || (required === "EVENT_ADMIN" && role !== "EVENT_ADMIN"))
    throw new EventForbiddenError(required);
}

/** The acting User's role in the Event, or `undefined` if they have none or it doesn't exist. */
export async function eventRoleOf(
  db: Pick<Tx, "eventRole">,
  eventId: string,
  actingUserId: string,
): Promise<EventStaffRole | undefined> {
  // A deleted Event doesn't exist, so it has no staff either.
  const staff = await db.eventRole.findFirst({
    where: { eventId, userId: actingUserId, event: { deletedAt: null } },
    select: { role: true },
  });
  return staff?.role;
}

export interface LockedEvent {
  id: string;
  published: boolean;
}

/**
 * Locks the Event row for the rest of the transaction, then checks that the acting User holds
 * `required` (an Event Admin also counts as an Event Organizer). EventForbiddenError if not, or if
 * there's no such Event (see requireEventRole).
 *
 * The lock serialises every operation on one Event, so rules that read before they write ("still
 * Unpublished", "not the last Event Admin") can't race each other.
 */
export async function lockEvent(
  tx: Tx,
  eventId: string,
  actingUserId: string,
  required: EventStaffRole,
): Promise<LockedEvent> {
  const [event] = await tx.$queryRaw<LockedEvent[]>`
    SELECT id, published FROM "Event" WHERE id = ${eventId} AND "deletedAt" IS NULL FOR UPDATE`;
  // A missing or deleted Event is refused like a User who isn't staff of it.
  requireEventRole(event && (await eventRoleOf(tx, eventId, actingUserId)), required);

  return event!;
}

/**
 * `lockEvent` for an operation that also changes the Event's Tournaments (Publish, Unpublish and
 * Delete of an Event, docs/specs/events.md §2.3, §2.5): the Event Admin acts on all of them, whatever
 * their own roles. Operations that touch both lock the Tournament first, then the Event (see
 * publishEventOfTournament), so this locks the Event's Tournaments (in id order) before the Event
 * itself, after checking the role, so two of them can't wait on each other. A role check that fails
 * locks nothing.
 */
export async function lockEventWithTournaments(
  tx: Tx,
  eventId: string,
  actingUserId: string,
  required: EventStaffRole,
): Promise<LockedEvent> {
  requireEventRole(await eventRoleOf(tx, eventId, actingUserId), required);
  await tx.$queryRaw`
    SELECT id FROM "Tournament" WHERE "eventId" = ${eventId} AND "deletedAt" IS NULL ORDER BY id FOR UPDATE`;
  return lockEvent(tx, eventId, actingUserId, required);
}

/**
 * Publishes the Event the Tournament is in, if it's in one (docs/specs/events.md §2.3): starting a
 * Tournament's Stage 1 announces its Event too. (Publishing a Tournament doesn't: in an Unpublished
 * Event it's refused, and the Event is Published instead.) An Event that's already Published is left
 * as it is.
 *
 * Call it after `lockTournament`: operations that touch both lock the Tournament first, then the
 * Event, so two of them can't wait on each other. The Event lock also keeps Publish, Unpublish and
 * Delete of the Event from racing this.
 */
export async function publishEventOfTournament(tx: Tx, tournamentId: string): Promise<void> {
  const [event] = await tx.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM "Event" e JOIN "Tournament" t ON t."eventId" = e.id
    WHERE t.id = ${tournamentId} AND e."deletedAt" IS NULL FOR UPDATE OF e`;
  if (event) await tx.event.update({ where: { id: event.id }, data: { published: true } });
}
