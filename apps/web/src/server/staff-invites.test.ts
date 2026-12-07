import { describe, expect, it } from "vitest";
import {
  ForbiddenError,
  NotFoundError,
  StaffInviteUnusableError,
  type StaffInviteUnusableReason,
} from "./errors";
import { changeStaffRole } from "./staff";
import {
  acceptStaffInvite,
  createStaffInvite,
  listPendingStaffInvites,
  revokeStaffInvite,
  STAFF_INVITE_LIFETIME_MS,
} from "./staff-invites";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpTournament } from "./testing/fixtures";

async function roleOf(tournamentId: string, userId: string) {
  const staff = await db.tournamentRole.findUnique({
    where: { tournamentId_userId: { tournamentId, userId } },
  });
  return staff?.role ?? null;
}

async function expectUnusable(operation: Promise<unknown>, reason: StaffInviteUnusableReason) {
  const error = await rejectionOf(operation);
  expect(error).toBeInstanceOf(StaffInviteUnusableError);
  expect((error as StaffInviteUnusableError).reason).toBe(reason);
}

describe("createStaffInvite", () => {
  it("gives an Admin an unguessable token for an invite that expires in 7 days", async () => {
    const { tournament, admin } = await setUpTournament();
    const before = Date.now();

    const { invite, token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(invite).toMatchObject({ role: "ORGANIZER", createdBy: { id: admin.id, name: admin.name } });
    expect(invite.expiresAt.getTime() - invite.createdAt.getTime()).toBe(STAFF_INVITE_LIFETIME_MS);
    expect(invite.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);

    // Each invite gets its own token, and the token itself isn't stored.
    const second = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });
    expect(second.token).not.toBe(token);
    const stored = await db.staffInvite.findUniqueOrThrow({ where: { id: invite.id } });
    expect(Object.values(stored)).not.toContain(token);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();

    for (const actor of [organizer, outsider]) {
      await expect(
        createStaffInvite(db, actor.id, { tournamentId: tournament.id, role: "ORGANIZER" }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect(await db.staffInvite.count({ where: { tournamentId: tournament.id } })).toBe(0);
  });

  it("is allowed while the Tournament runs", async () => {
    const { tournament, admin } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");

    await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ORGANIZER" });

    expect(await db.staffInvite.count({ where: { tournamentId: tournament.id } })).toBe(1);
  });
});

describe("acceptStaffInvite", () => {
  it("gives the User the invite's role and marks it used by them", async () => {
    const { tournament, admin } = await setUpTournament();
    const [newAdmin, newOrganizer] = await Promise.all([createUser(), createUser()]);
    const adminInvite = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });
    const organizerInvite = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    const accepted = await acceptStaffInvite(db, newAdmin.id, { token: adminInvite.token });
    await acceptStaffInvite(db, newOrganizer.id, { token: organizerInvite.token });

    expect(accepted).toEqual({
      tournament: { id: tournament.id, slug: tournament.slug, name: tournament.name, eventSlug: null },
      role: "ADMIN",
      alreadyStaff: false,
    });
    expect(await roleOf(tournament.id, newAdmin.id)).toBe("ADMIN");
    expect(await roleOf(tournament.id, newOrganizer.id)).toBe("ORGANIZER");
    const stored = await db.staffInvite.findUniqueOrThrow({ where: { id: adminInvite.invite.id } });
    expect(stored.usedById).toBe(newAdmin.id);
    expect(stored.usedAt).toBeInstanceOf(Date);
  });

  it("works once: a second User accepting it is refused", async () => {
    const { tournament, admin } = await setUpTournament();
    const [first, second] = await Promise.all([createUser(), createUser()]);
    const { token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    await acceptStaffInvite(db, first.id, { token });
    await expectUnusable(acceptStaffInvite(db, second.id, { token }), "USED");

    expect(await roleOf(tournament.id, second.id)).toBeNull();
  });

  it("lets only one of two Users accepting at the same time have it", async () => {
    const { tournament, admin } = await setUpTournament();
    const [first, second] = await Promise.all([createUser(), createUser()]);
    const { token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    const results = await Promise.allSettled([
      acceptStaffInvite(db, first.id, { token }),
      acceptStaffInvite(db, second.id, { token }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected");
    expect((rejected as PromiseRejectedResult).reason).toMatchObject({ reason: "USED" });
    const roles = await db.tournamentRole.count({
      where: { tournamentId: tournament.id, userId: { in: [first.id, second.id] } },
    });
    expect(roles).toBe(1);
  });

  it("refuses an expired invite with the reason", async () => {
    const { tournament, admin } = await setUpTournament();
    const user = await createUser();
    const { invite, token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await db.staffInvite.update({ where: { id: invite.id }, data: { expiresAt: new Date(Date.now() - 1) } });

    await expectUnusable(acceptStaffInvite(db, user.id, { token }), "EXPIRED");

    expect(await roleOf(tournament.id, user.id)).toBeNull();
  });

  it("refuses a revoked invite with the reason", async () => {
    const { tournament, admin } = await setUpTournament();
    const user = await createUser();
    const { invite, token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ADMIN",
    });
    await revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId: invite.id });

    await expectUnusable(acceptStaffInvite(db, user.id, { token }), "REVOKED");

    expect(await roleOf(tournament.id, user.id)).toBeNull();
  });

  it("refuses a token no invite has", async () => {
    const user = await createUser();
    await expectUnusable(acceptStaffInvite(db, user.id, { token: "not-a-real-token" }), "NOT_FOUND");
  });

  it("leaves a User who's already staff with their role, and the invite pending", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const adminInvite = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });
    const organizerInvite = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    // An Organizer opening an Admin invite isn't promoted by it…
    expect(await acceptStaffInvite(db, organizer.id, { token: adminInvite.token })).toMatchObject({
      role: "ORGANIZER",
      alreadyStaff: true,
    });
    // …and an Admin opening an Organizer invite (to check the link, say) isn't demoted.
    expect(await acceptStaffInvite(db, admin.id, { token: organizerInvite.token })).toMatchObject({
      role: "ADMIN",
      alreadyStaff: true,
    });

    expect(await roleOf(tournament.id, organizer.id)).toBe("ORGANIZER");
    expect(await roleOf(tournament.id, admin.id)).toBe("ADMIN");
    // Both invites still work for the people they were meant for.
    const pending = await listPendingStaffInvites(db, admin.id, { tournamentId: tournament.id });
    expect(pending.map((i) => i.id).sort()).toEqual(
      [adminInvite.invite.id, organizerInvite.invite.id].sort(),
    );
    const newcomer = await createUser();
    await acceptStaffInvite(db, newcomer.id, { token: adminInvite.token });
    expect(await roleOf(tournament.id, newcomer.id)).toBe("ADMIN");
  });

  it("still says why an invite can't be used to a User who's already staff", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const { invite, token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId: invite.id });

    await expectUnusable(acceptStaffInvite(db, organizer.id, { token }), "REVOKED");
  });

  it("gives a removed staff member their role back through a new invite", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await db.tournamentRole.delete({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: organizer.id } },
    });
    const { token } = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });

    await acceptStaffInvite(db, organizer.id, { token });

    expect(await roleOf(tournament.id, organizer.id)).toBe("ADMIN");
  });

  it("is allowed while the Tournament runs", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await setTournamentStatus(tournament.id, "STARTED");
    const user = await createUser();

    await acceptStaffInvite(db, user.id, { token });

    expect(await roleOf(tournament.id, user.id)).toBe("ORGANIZER");
  });
});

describe("revokeStaffInvite", () => {
  it("lets an Admin revoke a pending invite", async () => {
    const { tournament, admin } = await setUpTournament();
    const { invite } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    await revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId: invite.id });

    const stored = await db.staffInvite.findUniqueOrThrow({ where: { id: invite.id } });
    expect(stored.revokedById).toBe(admin.id);
    expect(stored.revokedAt).toBeInstanceOf(Date);
    expect(await listPendingStaffInvites(db, admin.id, { tournamentId: tournament.id })).toEqual([]);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();
    const { invite, token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });

    for (const actor of [organizer, outsider]) {
      await expect(
        revokeStaffInvite(db, actor.id, { tournamentId: tournament.id, inviteId: invite.id }),
      ).rejects.toThrow(ForbiddenError);
    }
    // The invite still works.
    const user = await createUser();
    await acceptStaffInvite(db, user.id, { token });
    expect(await roleOf(tournament.id, user.id)).toBe("ORGANIZER");
  });

  it("says why an invite that isn't pending can't be revoked", async () => {
    const { tournament, admin } = await setUpTournament();
    const user = await createUser();
    const used = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ORGANIZER" });
    const revoked = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ORGANIZER" });
    const expired = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ORGANIZER" });
    await acceptStaffInvite(db, user.id, { token: used.token });
    await revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId: revoked.invite.id });
    await db.staffInvite.update({
      where: { id: expired.invite.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    const revoke = (inviteId: string) =>
      revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId });
    await expectUnusable(revoke(used.invite.id), "USED");
    await expectUnusable(revoke(revoked.invite.id), "REVOKED");
    await expectUnusable(revoke(expired.invite.id), "EXPIRED");
    expect(await roleOf(tournament.id, user.id)).toBe("ORGANIZER");
  });

  it("can't revoke another Tournament's invite", async () => {
    const first = await setUpTournament();
    const second = await setUpTournament();
    const { invite } = await createStaffInvite(db, second.admin.id, {
      tournamentId: second.tournament.id,
      role: "ORGANIZER",
    });

    await expect(
      revokeStaffInvite(db, first.admin.id, { tournamentId: first.tournament.id, inviteId: invite.id }),
    ).rejects.toThrow(NotFoundError);
    expect(
      await listPendingStaffInvites(db, second.admin.id, { tournamentId: second.tournament.id }),
    ).toHaveLength(1);
  });
});

describe("listPendingStaffInvites", () => {
  it("lists only pending invites, the soonest to expire first", async () => {
    const { tournament, admin } = await setUpTournament();
    const user = await createUser();
    const create = (role: "ADMIN" | "ORGANIZER") =>
      createStaffInvite(db, admin.id, { tournamentId: tournament.id, role });
    const older = await create("ADMIN");
    const newer = await create("ORGANIZER");
    const used = await create("ORGANIZER");
    const revoked = await create("ORGANIZER");
    const expired = await create("ORGANIZER");
    await db.staffInvite.update({
      where: { id: older.invite.id },
      data: { expiresAt: new Date(Date.now() + 60_000) },
    });
    await acceptStaffInvite(db, user.id, { token: used.token });
    await revokeStaffInvite(db, admin.id, { tournamentId: tournament.id, inviteId: revoked.invite.id });
    await db.staffInvite.update({
      where: { id: expired.invite.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    const pending = await listPendingStaffInvites(db, admin.id, { tournamentId: tournament.id });

    expect(pending.map((i) => i.id)).toEqual([older.invite.id, newer.invite.id]);
    expect(pending[1]).toEqual(newer.invite);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    for (const actor of [organizer, outsider]) {
      await expect(listPendingStaffInvites(db, actor.id, { tournamentId: tournament.id })).rejects.toThrow(
        ForbiddenError,
      );
    }
  });

  it("only lists the Tournament's own invites", async () => {
    const first = await setUpTournament();
    const second = await setUpTournament();
    await createStaffInvite(db, second.admin.id, { tournamentId: second.tournament.id, role: "ORGANIZER" });

    expect(await listPendingStaffInvites(db, first.admin.id, { tournamentId: first.tournament.id })).toEqual(
      [],
    );
  });
});

describe("an Admin who joined through an invite", () => {
  it("can do what any Admin can", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const newcomer = await createUser();
    const { token } = await createStaffInvite(db, admin.id, { tournamentId: tournament.id, role: "ADMIN" });
    await acceptStaffInvite(db, newcomer.id, { token });

    await changeStaffRole(db, newcomer.id, {
      tournamentId: tournament.id,
      userId: organizer.id,
      role: "ADMIN",
    });

    expect(await roleOf(tournament.id, organizer.id)).toBe("ADMIN");
  });
});
