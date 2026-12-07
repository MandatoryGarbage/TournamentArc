import type { TournamentRole } from "@tournamentarc/db";
import {
  addStaffInput,
  changeStaffRoleInput,
  removeStaffInput,
  type AddStaffInput,
  type ChangeStaffRoleInput,
  type RemoveStaffInput,
} from "@tournamentarc/shared";
import { NotFoundError, RuleViolationError } from "./errors";
import { lockTournament, parseInput, type Db, type Tx } from "./operation";

// Staff can change at any time, including while the Tournament runs. These are the Tournament roles
// only: Event roles are changed from the Event (event-staff.ts), and a User's effective role is the
// higher of the two (effective-role.ts).

/**
 * Whether the Tournament is in an Event. Its Event Admins count as its Admins (events spec §3.3), so
 * it needs no Admin of its own and its last Tournament Admin can step down or be removed.
 */
async function isInEvent(tx: Tx, tournamentId: string): Promise<boolean> {
  const tournament = await tx.tournament.findUnique({
    where: { id: tournamentId },
    select: { event: { select: { deletedAt: true } } },
  });
  return tournament?.event != null && tournament.event.deletedAt === null;
}

/** Admin only. Gives a User who isn't yet staff the Admin or Organizer role. */
export async function addStaff(db: Db, actingUserId: string, input: AddStaffInput): Promise<TournamentRole> {
  const { tournamentId, userId, role } = parseInput(addStaffInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundError("User", userId);

    const existing = await tx.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId, userId } },
    });
    if (existing) {
      const current = existing.role === "ADMIN" ? "an Admin" : "an Organizer";
      throw new RuleViolationError("ALREADY_STAFF", `This User is already ${current} of this Tournament`);
    }

    return tx.tournamentRole.create({ data: { tournamentId, userId, role } });
  });
}

/**
 * Admin only. Makes a staff member an Admin or an Organizer. An Admin can change their own role, but
 * the last Admin can't become an Organizer. Giving someone the role they already have changes nothing.
 */
export async function changeStaffRole(
  db: Db,
  actingUserId: string,
  input: ChangeStaffRoleInput,
): Promise<TournamentRole> {
  const { tournamentId, userId, role } = parseInput(changeStaffRoleInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const staff = await tx.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId, userId } },
    });
    if (!staff) throw new NotFoundError("Staff role", userId);
    if (staff.role === role) return staff;

    if (staff.role === "ADMIN") {
      const admins = await tx.tournamentRole.count({ where: { tournamentId, role: "ADMIN" } });
      if (admins === 1 && !(await isInEvent(tx, tournamentId))) {
        throw new RuleViolationError("LAST_ADMIN", "A Tournament always needs at least one Admin");
      }
    }

    return tx.tournamentRole.update({
      where: { tournamentId_userId: { tournamentId, userId } },
      data: { role },
    });
  });
}

/** Admin only. An Admin can remove themselves, but the last Admin can't be removed. */
export async function removeStaff(db: Db, actingUserId: string, input: RemoveStaffInput): Promise<void> {
  const { tournamentId, userId } = parseInput(removeStaffInput, input);

  await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const staff = await tx.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId, userId } },
    });
    if (!staff) throw new NotFoundError("Staff role", userId);

    if (staff.role === "ADMIN") {
      const admins = await tx.tournamentRole.count({ where: { tournamentId, role: "ADMIN" } });
      if (admins === 1 && !(await isInEvent(tx, tournamentId))) {
        throw new RuleViolationError("LAST_ADMIN", "A Tournament always needs at least one Admin");
      }
    }

    await tx.tournamentRole.delete({ where: { tournamentId_userId: { tournamentId, userId } } });
  });
}
