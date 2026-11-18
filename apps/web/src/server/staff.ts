import type { TournamentRole } from "@tournamentarc/db";
import {
  addStaffInput,
  removeStaffInput,
  type AddStaffInput,
  type RemoveStaffInput,
} from "@tournamentarc/shared";
import { NotFoundError, RuleViolationError } from "./errors";
import { lockTournament, parseInput, type Db } from "./operation";

// Staff can change at any time, including while the Tournament runs.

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
      if (admins === 1) {
        throw new RuleViolationError("LAST_ADMIN", "A Tournament always needs at least one Admin");
      }
    }

    await tx.tournamentRole.delete({ where: { tournamentId_userId: { tournamentId, userId } } });
  });
}
