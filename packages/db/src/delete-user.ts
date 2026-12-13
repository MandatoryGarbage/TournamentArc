// Deleting a User's account on request (ADR-0005, "Accounts and data"; runbook in docs/deployment.md).
// `planUserDeletion` only reads. `deleteUser` does the deletion in one transaction.
//
// What happens to everything that points at a User:
//   deleted   the User, their Sessions and Accounts, and their Tournament and Event roles (all cascade);
//   removed   their uploaded avatar Images are marked removed: `/img` stops serving them at once, and the
//             purge job deletes the files and rows 7 days later (ADR-0006);
//   unlinked  their Player (its `userId` is cleared), because Brackets can't lose people;
//   kept      Staff Invites they created, used or revoked, Stages they started, Matches they reported
//             and Participants they DQ'd or checked in, with the User cleared, which the schema already allows.
// A Tournament or Event they are the only Admin of blocks the deletion unless `leaveWithoutAdmin` is set.
import type { Prisma, PrismaClient } from "./generated/prisma/client";
import { inSequence } from "./in-sequence";

type Db = PrismaClient | Prisma.TransactionClient;

export interface UserDeletionPlan {
  user: { id: string; name: string; email: string };
  /** Sessions and Accounts that will be deleted. */
  sessions: number;
  accounts: number;
  /** Avatar Images, not yet removed, that will be marked removed. */
  avatarImages: number;
  /** The Player that stays and is unlinked, with how many Tournaments and Registrations it has. */
  players: { id: string; name: string; participations: number; registrations: number }[];
  /** Roles that will be deleted. */
  tournamentRoles: { tournament: string; role: string }[];
  eventRoles: { event: string; role: string }[];
  /** Records that stay, with the User cleared from them. */
  kept: {
    staffInvites: number;
    eventStaffInvites: number;
    startedStages: number;
    reportedMatches: number;
    tournamentDqs: number;
    /** Participants they checked in (themselves, or others as an Organizer). */
    checkIns: number;
  };
  /** Tournaments and Events (not deleted) that would have no Admin left. */
  soleAdminOf: { kind: "Tournament" | "Event"; id: string; name: string }[];
}

export async function planUserDeletion(db: Db, userId: string): Promise<UserDeletionPlan | null> {
  const user = await db.user.findUnique({ where: { id: userId } });
  if (!user) return null;

  const [
    sessions,
    accounts,
    avatarImages,
    players,
    tournamentRoles,
    eventRoles,
    staffInvites,
    eventStaffInvites,
    startedStages,
    reportedMatches,
    tournamentDqs,
    checkIns,
  ] = await inSequence(
    () => db.session.count({ where: { userId } }),
    () => db.account.count({ where: { userId } }),
    () => db.image.count({ where: { uploadedById: userId, kind: "AVATAR", removedAt: null } }),
    () =>
      db.player.findMany({
        where: { userId },
        select: { id: true, name: true, _count: { select: { participants: true, registrations: true } } },
      }),
    () =>
      db.tournamentRole.findMany({
        where: { userId },
        select: {
          role: true,
          tournament: {
            select: {
              id: true,
              name: true,
              deletedAt: true,
              eventId: true,
              event: { select: { deletedAt: true } },
            },
          },
        },
      }),
    () =>
      db.eventRole.findMany({
        where: { userId },
        select: { role: true, event: { select: { id: true, name: true, deletedAt: true } } },
      }),
    () =>
      db.staffInvite.count({
        where: { OR: [{ createdById: userId }, { usedById: userId }, { revokedById: userId }] },
      }),
    () =>
      db.eventStaffInvite.count({
        where: { OR: [{ createdById: userId }, { usedById: userId }, { revokedById: userId }] },
      }),
    () => db.stage.count({ where: { startedById: userId } }),
    () => db.match.count({ where: { reportedById: userId } }),
    () => db.participant.count({ where: { tournamentDqById: userId } }),
    () => db.participant.count({ where: { checkedInById: userId } }),
  );

  const soleAdminOf: UserDeletionPlan["soleAdminOf"] = [];

  for (const { role, tournament } of tournamentRoles) {
    if (role !== "ADMIN" || tournament.deletedAt) continue;
    // Another Admin: of the Tournament, or an Event Admin of its (not deleted) Event.
    const otherAdmins = await db.tournamentRole.count({
      where: { tournamentId: tournament.id, role: "ADMIN", userId: { not: userId } },
    });
    const otherEventAdmins =
      tournament.eventId && !tournament.event?.deletedAt
        ? await db.eventRole.count({
            where: { eventId: tournament.eventId, role: "EVENT_ADMIN", userId: { not: userId } },
          })
        : 0;
    if (otherAdmins + otherEventAdmins === 0) {
      soleAdminOf.push({ kind: "Tournament", id: tournament.id, name: tournament.name });
    }
  }

  for (const { role, event } of eventRoles) {
    if (role !== "EVENT_ADMIN" || event.deletedAt) continue;
    const others = await db.eventRole.count({
      where: { eventId: event.id, role: "EVENT_ADMIN", userId: { not: userId } },
    });
    if (others === 0) soleAdminOf.push({ kind: "Event", id: event.id, name: event.name });
  }

  return {
    user: { id: user.id, name: user.name, email: user.email },
    sessions,
    accounts,
    avatarImages,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      participations: p._count.participants,
      registrations: p._count.registrations,
    })),
    tournamentRoles: tournamentRoles.map((r) => ({ tournament: r.tournament.name, role: r.role })),
    eventRoles: eventRoles.map((r) => ({ event: r.event.name, role: r.role })),
    kept: { staffInvites, eventStaffInvites, startedStages, reportedMatches, tournamentDqs, checkIns },
    soleAdminOf,
  };
}

export class SoleAdminError extends Error {
  constructor(readonly soleAdminOf: UserDeletionPlan["soleAdminOf"]) {
    super(
      `The User is the only Admin of ${soleAdminOf.map((s) => `${s.kind} "${s.name}"`).join(", ")}. ` +
        `Ask them to hand over first, or pass leaveWithoutAdmin.`,
    );
  }
}

/**
 * Deletes the User and unlinks their Player, in one transaction. Returns what was done, or null if
 * there is no such User. Throws `SoleAdminError` (changing nothing) if they are the only Admin of
 * something, unless `leaveWithoutAdmin` is set.
 */
export async function deleteUser(
  db: PrismaClient,
  userId: string,
  options: { leaveWithoutAdmin?: boolean } = {},
): Promise<UserDeletionPlan | null> {
  return db.$transaction(async (tx) => {
    const plan = await planUserDeletion(tx, userId);
    if (!plan) return null;
    if (plan.soleAdminOf.length > 0 && !options.leaveWithoutAdmin) {
      throw new SoleAdminError(plan.soleAdminOf);
    }

    // Explicit, though the Player's foreign key would clear it too: the unlinking is the point.
    await tx.player.updateMany({ where: { userId }, data: { userId: null } });
    // Better Auth's short-lived values, in case any is keyed by the email.
    await tx.verification.deleteMany({ where: { identifier: plan.user.email } });
    // Sessions, Accounts, Tournament and Event roles cascade. The Staff Invites, Stages, Matches and
    // Participants (DQs, check-ins) that mention the User have them cleared (ON DELETE SET NULL).
    // Before the delete clears `uploadedById`, which is how an avatar Image is found.
    await tx.image.updateMany({
      where: { uploadedById: userId, kind: "AVATAR", removedAt: null },
      data: { removedAt: new Date() },
    });
    await tx.user.delete({ where: { id: userId } });
    return plan;
  });
}

export function describePlan(plan: UserDeletionPlan): string[] {
  const lines = [
    `User ${plan.user.name} <${plan.user.email}> (${plan.user.id})`,
    `  delete: the User, ${plan.sessions} session(s), ${plan.accounts} account(s)`,
    `  remove: ${plan.avatarImages} uploaded avatar(s), deleted from storage by the purge job after 7 days`,
    `  delete: ${plan.tournamentRoles.length} Tournament role(s), ${plan.eventRoles.length} Event role(s)`,
  ];
  for (const r of plan.tournamentRoles) lines.push(`    ${r.role} of Tournament "${r.tournament}"`);
  for (const r of plan.eventRoles) lines.push(`    ${r.role} of Event "${r.event}"`);
  if (plan.players.length === 0) lines.push("  unlink: no Player is linked to this User");
  for (const p of plan.players) {
    lines.push(
      `  unlink: Player "${p.name}" (${p.id}), stays in ${p.participations} Tournament(s) and ${p.registrations} Event Registration(s)`,
    );
  }
  const k = plan.kept;
  lines.push(
    `  keep, with the User cleared: ${k.staffInvites} Staff Invite(s), ${k.eventStaffInvites} Event Staff Invite(s), ` +
      `${k.startedStages} started Stage(s), ${k.reportedMatches} reported Match(es), ${k.tournamentDqs} DQ(s), ` +
      `${k.checkIns} check-in(s)`,
  );
  for (const s of plan.soleAdminOf)
    lines.push(`  BLOCKED: the only Admin of ${s.kind} "${s.name}" (${s.id})`);
  return lines;
}
