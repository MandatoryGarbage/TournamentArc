import type { EventStaffRole, Prisma, Role } from "@tournamentarc/db";
import type { Tx } from "./operation";

// A User's effective role in a Tournament (docs/specs/events.md §3.2): the higher of their Tournament
// role and, if the Tournament is in an Event, their Event role. An Event Admin counts as an Admin of
// every Tournament in the Event, an Event Organizer as an Organizer. Both roles are stored; only this
// module combines them, and every staff check goes through it so removing an Event role takes effect
// in every Tournament at once.

const RANK: Record<Role, number> = { ORGANIZER: 1, ADMIN: 2 };

/** The Tournament role an Event role counts as in each of the Event's Tournaments. */
export function eventRoleAsTournamentRole(eventRole: EventStaffRole): Role {
  return eventRole === "EVENT_ADMIN" ? "ADMIN" : "ORGANIZER";
}

/** The higher of the two roles, or `undefined` if the User has neither. */
export function effectiveRole(
  tournamentRole: Role | null | undefined,
  eventRole: EventStaffRole | null | undefined,
): Role | undefined {
  const fromEvent = eventRole ? eventRoleAsTournamentRole(eventRole) : undefined;
  if (!tournamentRole) return fromEvent;
  if (!fromEvent) return tournamentRole;
  return RANK[fromEvent] > RANK[tournamentRole] ? fromEvent : tournamentRole;
}

/** What to select on a Tournament to work out `userId`'s effective role in it with `effectiveRoleOfRow`. */
export function effectiveRoleSelect(userId: string) {
  return {
    roles: { where: { userId }, select: { role: true } },
    event: { select: { deletedAt: true, roles: { where: { userId }, select: { role: true } } } },
  } satisfies Prisma.TournamentSelect;
}

/** The shape `effectiveRoleSelect` selects. */
export interface EffectiveRoleRow {
  roles: { role: Role }[];
  event: { deletedAt: Date | null; roles: { role: EventStaffRole }[] } | null;
}

/** The effective role from a Tournament row selected with `effectiveRoleSelect`. */
export function effectiveRoleOfRow(row: EffectiveRoleRow | null | undefined): Role | undefined {
  if (!row) return undefined;
  // A deleted Event doesn't exist, so it has no staff either.
  const eventRole = row.event && !row.event.deletedAt ? row.event.roles[0]?.role : undefined;
  return effectiveRole(row.roles[0]?.role, eventRole);
}

/**
 * The User's effective role in the Tournament, or `undefined` if they have none or the Tournament
 * doesn't exist (a deleted Tournament has no staff, ui-core spec §5.2).
 */
export async function effectiveRoleOf(
  db: Pick<Tx, "tournament">,
  tournamentId: string,
  userId: string,
): Promise<Role | undefined> {
  const row = await db.tournament.findFirst({
    where: { id: tournamentId, deletedAt: null },
    select: effectiveRoleSelect(userId),
  });
  return effectiveRoleOfRow(row);
}

/**
 * A Prisma `where` filter matching the Tournaments `userId` is staff of, by a Tournament role or by a
 * role in the Tournament's Event.
 */
export function staffedBy(userId: string): Prisma.TournamentWhereInput {
  return {
    OR: [{ roles: { some: { userId } } }, { event: { deletedAt: null, roles: { some: { userId } } } }],
  };
}
