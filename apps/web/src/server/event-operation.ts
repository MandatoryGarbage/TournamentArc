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
 * Unpublished", "none of its Tournaments is Published") can't race each other.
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
