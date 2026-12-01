import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "./errors";
import { addStaff, changeStaffRole, removeStaff } from "./staff";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpTournament } from "./testing/fixtures";

async function rolesOf(tournamentId: string) {
  const roles = await db.tournamentRole.findMany({ where: { tournamentId } });
  return Object.fromEntries(roles.map((r) => [r.userId, r.role]));
}

describe("addStaff", () => {
  it("lets an Admin add an Admin or an Organizer", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const [secondAdmin, secondOrganizer] = await Promise.all([createUser(), createUser()]);

    await addStaff(db, admin.id, { tournamentId: tournament.id, userId: secondAdmin.id, role: "ADMIN" });
    await addStaff(db, admin.id, {
      tournamentId: tournament.id,
      userId: secondOrganizer.id,
      role: "ORGANIZER",
    });

    expect(await rolesOf(tournament.id)).toEqual({
      [admin.id]: "ADMIN",
      [organizer.id]: "ORGANIZER",
      [secondAdmin.id]: "ADMIN",
      [secondOrganizer.id]: "ORGANIZER",
    });
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    const user = await createUser();

    for (const actor of [organizer, outsider]) {
      await expect(
        addStaff(db, actor.id, { tournamentId: tournament.id, userId: user.id, role: "ORGANIZER" }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect(await rolesOf(tournament.id)).not.toHaveProperty(user.id);
  });

  it("rejects a User who is already staff", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await expectRuleViolation(
      addStaff(db, admin.id, { tournamentId: tournament.id, userId: organizer.id, role: "ADMIN" }),
      "ALREADY_STAFF",
    );
    expect((await rolesOf(tournament.id))[organizer.id]).toBe("ORGANIZER");
  });

  it("rejects an unknown User", async () => {
    const { tournament, admin } = await setUpTournament();
    await expect(
      addStaff(db, admin.id, { tournamentId: tournament.id, userId: "missing", role: "ORGANIZER" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("is allowed while the Tournament runs", async () => {
    const { tournament, admin } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");
    const user = await createUser();

    await addStaff(db, admin.id, { tournamentId: tournament.id, userId: user.id, role: "ORGANIZER" });

    expect((await rolesOf(tournament.id))[user.id]).toBe("ORGANIZER");
  });
});

describe("removeStaff", () => {
  it("lets an Admin remove an Organizer", async () => {
    const { tournament, admin, organizer } = await setUpTournament();

    await removeStaff(db, admin.id, { tournamentId: tournament.id, userId: organizer.id });

    expect(await rolesOf(tournament.id)).toEqual({ [admin.id]: "ADMIN" });
  });

  it("lets an Admin remove another Admin, or themselves, while another Admin remains", async () => {
    const { tournament, admin } = await setUpTournament();
    const [second, third] = await Promise.all([createUser(), createUser()]);
    await addStaff(db, admin.id, { tournamentId: tournament.id, userId: second.id, role: "ADMIN" });
    await addStaff(db, admin.id, { tournamentId: tournament.id, userId: third.id, role: "ADMIN" });

    await removeStaff(db, admin.id, { tournamentId: tournament.id, userId: second.id });
    await removeStaff(db, admin.id, { tournamentId: tournament.id, userId: admin.id });

    const roles = await rolesOf(tournament.id);
    expect(roles).not.toHaveProperty(admin.id);
    expect(roles).not.toHaveProperty(second.id);
    expect(roles[third.id]).toBe("ADMIN");
    // A removed Admin can no longer act as one.
    await expect(
      addStaff(db, admin.id, { tournamentId: tournament.id, userId: second.id, role: "ADMIN" }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("can't remove the last Admin", async () => {
    const { tournament, admin } = await setUpTournament();

    await expectRuleViolation(
      removeStaff(db, admin.id, { tournamentId: tournament.id, userId: admin.id }),
      "LAST_ADMIN",
    );
    expect((await rolesOf(tournament.id))[admin.id]).toBe("ADMIN");
  });

  it("leaves one Admin when two Admins remove each other at the same time", async () => {
    const { tournament, admin } = await setUpTournament();
    const second = await createUser();
    await addStaff(db, admin.id, { tournamentId: tournament.id, userId: second.id, role: "ADMIN" });

    const results = await Promise.allSettled([
      removeStaff(db, admin.id, { tournamentId: tournament.id, userId: second.id }),
      removeStaff(db, second.id, { tournamentId: tournament.id, userId: admin.id }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const admins = await db.tournamentRole.count({ where: { tournamentId: tournament.id, role: "ADMIN" } });
    expect(admins).toBe(1);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();

    for (const actor of [organizer, outsider]) {
      await expect(
        removeStaff(db, actor.id, { tournamentId: tournament.id, userId: admin.id }),
      ).rejects.toThrow(ForbiddenError);
    }
    await expect(
      removeStaff(db, organizer.id, { tournamentId: tournament.id, userId: organizer.id }),
    ).rejects.toThrow(ForbiddenError);
    expect(await rolesOf(tournament.id)).toEqual({ [admin.id]: "ADMIN", [organizer.id]: "ORGANIZER" });
  });

  it("rejects a User who isn't staff", async () => {
    const { tournament, admin, outsider } = await setUpTournament();
    await expect(
      removeStaff(db, admin.id, { tournamentId: tournament.id, userId: outsider.id }),
    ).rejects.toThrow(NotFoundError);
  });

  it("is allowed while the Tournament runs", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");

    await removeStaff(db, admin.id, { tournamentId: tournament.id, userId: organizer.id });

    expect(await rolesOf(tournament.id)).toEqual({ [admin.id]: "ADMIN" });
  });
});

describe("changeStaffRole", () => {
  it("lets an Admin make an Organizer an Admin, and an Admin an Organizer", async () => {
    const { tournament, admin, organizer } = await setUpTournament();

    const promoted = await changeStaffRole(db, admin.id, {
      tournamentId: tournament.id,
      userId: organizer.id,
      role: "ADMIN",
    });
    expect(promoted.role).toBe("ADMIN");
    // Now there are two Admins, so the first can step down, even themselves.
    await changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: admin.id, role: "ORGANIZER" });

    expect(await rolesOf(tournament.id)).toEqual({ [admin.id]: "ORGANIZER", [organizer.id]: "ADMIN" });
  });

  it("changes nothing when the staff member already has the role", async () => {
    const { tournament, admin, organizer } = await setUpTournament();

    await changeStaffRole(db, admin.id, {
      tournamentId: tournament.id,
      userId: organizer.id,
      role: "ORGANIZER",
    });
    await changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: admin.id, role: "ADMIN" });

    expect(await rolesOf(tournament.id)).toEqual({ [admin.id]: "ADMIN", [organizer.id]: "ORGANIZER" });
  });

  it("rejects changing the last Admin to Organizer", async () => {
    const { tournament, admin } = await setUpTournament();

    await expectRuleViolation(
      changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: admin.id, role: "ORGANIZER" }),
      "LAST_ADMIN",
    );
    expect((await rolesOf(tournament.id))[admin.id]).toBe("ADMIN");
  });

  it("leaves one Admin when two Admins make each other Organizers at the same time", async () => {
    const { tournament, admin } = await setUpTournament();
    const second = await createUser();
    await addStaff(db, admin.id, { tournamentId: tournament.id, userId: second.id, role: "ADMIN" });

    const results = await Promise.allSettled([
      changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: second.id, role: "ORGANIZER" }),
      changeStaffRole(db, second.id, { tournamentId: tournament.id, userId: admin.id, role: "ORGANIZER" }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const admins = await db.tournamentRole.count({ where: { tournamentId: tournament.id, role: "ADMIN" } });
    expect(admins).toBe(1);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();

    for (const actor of [organizer, outsider]) {
      await expect(
        changeStaffRole(db, actor.id, { tournamentId: tournament.id, userId: organizer.id, role: "ADMIN" }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect(await rolesOf(tournament.id)).toEqual({ [admin.id]: "ADMIN", [organizer.id]: "ORGANIZER" });
  });

  it("rejects a User who isn't staff", async () => {
    const { tournament, admin, outsider } = await setUpTournament();
    await expect(
      changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: outsider.id, role: "ADMIN" }),
    ).rejects.toThrow(NotFoundError);
    expect(await rolesOf(tournament.id)).not.toHaveProperty(outsider.id);
  });

  it("is allowed while the Tournament runs", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");

    await changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: organizer.id, role: "ADMIN" });

    expect((await rolesOf(tournament.id))[organizer.id]).toBe("ADMIN");
  });
});
