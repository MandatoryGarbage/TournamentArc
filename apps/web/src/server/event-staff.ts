import { inSequence, type EventRole, type EventStaffRole, type Role } from "@tournamentarc/db";
import {
  changeEventStaffRoleInput,
  eventStaffListInput,
  removeEventStaffInput,
  type ChangeEventStaffRoleInput,
  type EventStaffListInput,
  type RemoveEventStaffInput,
} from "@tournamentarc/shared";
import { eventRoleOf, lockEvent, requireEventRole } from "./event-operation";
import { NotFoundError, RuleViolationError } from "./errors";
import { parseInput, type Db, type Tx } from "./operation";

// Event staff (docs/specs/events.md §3). Like Tournament staff, roles can change at any time, including
// while the Event's Tournaments run, and the change takes effect in every one of them at once because
// a User's role in a Tournament is worked out on each check (effective-role.ts). An Event always has at
// least one Event Admin. Removing an Event role leaves any Tournament role the User holds.
//
// Adding people is done by Event Staff Invites (event-staff-invites.ts).

/** Event Admin only. Makes an Event staff member an Event Admin or an Event Organizer. */
export async function changeEventStaffRole(
  db: Db,
  actingUserId: string,
  input: ChangeEventStaffRoleInput,
): Promise<EventRole> {
  const { eventId, userId, role } = parseInput(changeEventStaffRoleInput, input);

  return db.$transaction(async (tx) => {
    await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");

    const staff = await tx.eventRole.findUnique({ where: { eventId_userId: { eventId, userId } } });
    if (!staff) throw new NotFoundError("Staff role", userId);
    if (staff.role === role) return staff;

    if (staff.role === "EVENT_ADMIN") await requireAnotherEventAdmin(tx, eventId);

    return tx.eventRole.update({ where: { eventId_userId: { eventId, userId } }, data: { role } });
  });
}

/** Event Admin only. An Event Admin can remove themselves, but the last Event Admin can't be removed. */
export async function removeEventStaff(
  db: Db,
  actingUserId: string,
  input: RemoveEventStaffInput,
): Promise<void> {
  const { eventId, userId } = parseInput(removeEventStaffInput, input);

  await db.$transaction(async (tx) => {
    await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");

    const staff = await tx.eventRole.findUnique({ where: { eventId_userId: { eventId, userId } } });
    if (!staff) throw new NotFoundError("Staff role", userId);

    if (staff.role === "EVENT_ADMIN") await requireAnotherEventAdmin(tx, eventId);

    await tx.eventRole.delete({ where: { eventId_userId: { eventId, userId } } });
  });
}

async function requireAnotherEventAdmin(tx: Tx, eventId: string): Promise<void> {
  const admins = await tx.eventRole.count({ where: { eventId, role: "EVENT_ADMIN" } });
  if (admins === 1) {
    throw new RuleViolationError("LAST_EVENT_ADMIN", "An Event always needs at least one Event Admin");
  }
}

/** A Tournament role a User holds in one of the Event's Tournaments. */
export interface EventTournamentRole {
  tournamentId: string;
  name: string;
  slug: string;
  role: Role;
}

/**
 * One person on the Event's Staff list: their Event role, if any, and their roles in the Event's
 * Tournaments. Someone with only Tournament roles has `eventRole: null`.
 */
export interface EventStaffMember {
  userId: string;
  name: string;
  eventRole: EventStaffRole | null;
  tournamentRoles: EventTournamentRole[];
}

/**
 * Event staff only (Organizers too), read-only. Everyone with a role in the Event or in one of its
 * Tournaments, Event staff first, in the order they joined. Like the other reads it takes no lock.
 */
export async function eventStaffList(
  db: Db,
  actingUserId: string,
  input: EventStaffListInput,
): Promise<EventStaffMember[]> {
  const { eventId } = parseInput(eventStaffListInput, input);

  return db.$transaction(async (tx) => {
    requireEventRole(await eventRoleOf(tx, eventId, actingUserId), "EVENT_ORGANIZER");

    const [eventRoles, tournamentRoles] = await inSequence(
      () =>
        tx.eventRole.findMany({
          where: { eventId },
          select: { userId: true, role: true, user: { select: { name: true } } },
          orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
        }),
      () =>
        tx.tournamentRole.findMany({
          where: { tournament: { eventId, deletedAt: null } },
          select: {
            userId: true,
            role: true,
            user: { select: { name: true } },
            tournament: { select: { id: true, name: true, slug: true, createdAt: true } },
          },
          orderBy: [{ createdAt: "asc" }, { userId: "asc" }],
        }),
    );

    const members = new Map<string, EventStaffMember>();
    for (const r of eventRoles) {
      members.set(r.userId, { userId: r.userId, name: r.user.name, eventRole: r.role, tournamentRoles: [] });
    }
    for (const r of tournamentRoles) {
      const member = members.get(r.userId) ?? {
        userId: r.userId,
        name: r.user.name,
        eventRole: null,
        tournamentRoles: [],
      };
      member.tournamentRoles.push({
        tournamentId: r.tournament.id,
        name: r.tournament.name,
        slug: r.tournament.slug,
        role: r.role,
      });
      members.set(r.userId, member);
    }
    return [...members.values()];
  });
}
