import { deleteUser, planUserDeletion, SoleAdminError } from "@tournamentarc/db/delete-user";
import { describe, expect, it } from "vitest";
import { db } from "./testing/db";
import {
  createUser,
  giveEventRole,
  playStage,
  setUpEvent,
  setUpStartedStage,
  setUpTournament,
} from "./testing/fixtures";

// Deleting a User's account on request (ADR-0005, runbook in docs/deployment.md): the User, their
// Sessions, Accounts and roles go; their Player stays, unlinked; what they did stays, anonymous.

const oneStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

/** A Completed Tournament: the Organizer (who reports every Match) is linked to Player "Player 1". */
async function completedTournamentWithLinkedPlayer() {
  const setup = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: oneStage });
  await playStage(setup.tournament.id, 1, setup.organizer.id);
  const player = await db.player.findFirstOrThrow({
    where: { participants: { some: { id: setup.participants[0]!.id } } },
  });
  await db.player.update({ where: { id: player.id }, data: { userId: setup.organizer.id } });
  await db.session.create({
    data: {
      token: `t-${setup.organizer.id}`,
      expiresAt: new Date(Date.now() + 1e6),
      userId: setup.organizer.id,
    },
  });
  await db.account.create({
    data: { accountId: `d-${setup.organizer.id}`, providerId: "discord", userId: setup.organizer.id },
  });
  return { ...setup, player };
}

describe("deleteUser", () => {
  it("marks the User's avatar removed, so /img stops serving it, and leaves other people's", async () => {
    const user = await createUser();
    const other = await createUser();
    const avatar = await db.image.create({ data: { kind: "AVATAR", uploadedById: user.id, variants: {} } });
    const othersAvatar = await db.image.create({
      data: { kind: "AVATAR", uploadedById: other.id, variants: {} },
    });
    await db.user.update({ where: { id: user.id }, data: { avatarImageId: avatar.id } });

    expect((await planUserDeletion(db, user.id))!.avatarImages).toBe(1);
    await deleteUser(db, user.id);

    const removed = await db.image.findUniqueOrThrow({ where: { id: avatar.id } });
    expect(removed.removedAt).not.toBeNull();
    expect(removed.uploadedById).toBeNull();
    expect((await db.image.findUniqueOrThrow({ where: { id: othersAvatar.id } })).removedAt).toBeNull();
  });

  it("deletes the User, Sessions, Accounts and roles, and unlinks the Player", async () => {
    const { tournament, organizer, player } = await completedTournamentWithLinkedPlayer();
    const matchesBefore = await db.match.count({ where: { tournamentId: tournament.id } });

    await deleteUser(db, organizer.id);

    expect(await db.user.findUnique({ where: { id: organizer.id } })).toBeNull();
    expect(await db.session.count({ where: { userId: organizer.id } })).toBe(0);
    expect(await db.account.count({ where: { userId: organizer.id } })).toBe(0);
    expect(await db.tournamentRole.count({ where: { userId: organizer.id } })).toBe(0);

    // The Player stays, in the Tournament and its Matches, but is no longer anyone's.
    const kept = await db.player.findUniqueOrThrow({
      where: { id: player.id },
      include: { participants: true },
    });
    expect(kept.userId).toBeNull();
    expect(kept.participants).toHaveLength(1);
    expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(matchesBefore);
    expect(await db.match.count({ where: { tournamentId: tournament.id, status: "COMPLETED" } })).toBe(
      matchesBefore,
    );
    expect(
      await db.match.count({ where: { tournamentId: tournament.id, reportedById: { not: null } } }),
    ).toBe(0);
  });

  it("counts the check-ins they made, and keeps them with the User cleared", async () => {
    const { organizer, participants } = await completedTournamentWithLinkedPlayer();
    const checkedIn = participants[1]!.id;
    await db.participant.update({
      where: { id: checkedIn },
      data: { checkedInAt: new Date(), checkedInById: organizer.id },
    });

    expect((await planUserDeletion(db, organizer.id))!.kept.checkIns).toBe(1);
    await deleteUser(db, organizer.id);

    expect(await db.participant.findUniqueOrThrow({ where: { id: checkedIn } })).toMatchObject({
      checkedInById: null,
      checkedInAt: expect.any(Date),
    });
  });

  it("a dry run (planUserDeletion) says what would happen and changes nothing", async () => {
    const { organizer, player } = await completedTournamentWithLinkedPlayer();

    const plan = await planUserDeletion(db, organizer.id);

    expect(plan).toMatchObject({
      sessions: 1,
      accounts: 1,
      players: [{ id: player.id, participations: 1 }],
      tournamentRoles: [{ role: "ORGANIZER" }],
      soleAdminOf: [],
    });
    expect(plan!.kept.reportedMatches).toBeGreaterThan(0);
    expect(await db.user.findUnique({ where: { id: organizer.id } })).not.toBeNull();
    expect((await db.player.findUniqueOrThrow({ where: { id: player.id } })).userId).toBe(organizer.id);
  });

  it("returns null for a User that doesn't exist", async () => {
    expect(await deleteUser(db, "nobody")).toBeNull();
  });

  it("refuses, changing nothing, when the User is the only Admin of a Tournament", async () => {
    const { tournament, admin } = await setUpTournament();

    await expect(deleteUser(db, admin.id)).rejects.toBeInstanceOf(SoleAdminError);

    expect(await db.user.findUnique({ where: { id: admin.id } })).not.toBeNull();
    expect(await db.tournamentRole.count({ where: { tournamentId: tournament.id } })).toBe(2);
  });

  it("allows it once another Admin exists, or when told to leave the Tournament without one", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await db.tournamentRole.update({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: organizer.id } },
      data: { role: "ADMIN" },
    });
    await deleteUser(db, admin.id);
    expect(await db.user.findUnique({ where: { id: admin.id } })).toBeNull();

    const alone = await setUpTournament();
    await deleteUser(db, alone.admin.id, { leaveWithoutAdmin: true });
    expect(await db.user.findUnique({ where: { id: alone.admin.id } })).toBeNull();
    expect(
      await db.tournamentRole.count({ where: { tournamentId: alone.tournament.id, role: "ADMIN" } }),
    ).toBe(0);
  });

  it("counts an Event Admin as an Admin of the Event's Tournaments, and refuses for the Event's only one", async () => {
    const { event, admin: eventAdmin } = await setUpEvent();
    const { tournament, admin } = await setUpTournament({ eventId: event.id });

    // The Tournament's own Admin may go: the Event Admin covers it.
    expect(await planUserDeletion(db, admin.id)).toMatchObject({ soleAdminOf: [] });

    // The Event Admin may not: the Event would have none.
    const plan = await planUserDeletion(db, eventAdmin.id);
    expect(plan!.soleAdminOf).toEqual([{ kind: "Event", id: event.id, name: event.name }]);
    await expect(deleteUser(db, eventAdmin.id)).rejects.toBeInstanceOf(SoleAdminError);

    const second = await createUser("Second Event Admin");
    await giveEventRole(event.id, second.id, "EVENT_ADMIN");
    await deleteUser(db, eventAdmin.id);
    expect(await db.eventRole.count({ where: { eventId: event.id } })).toBe(1);
    expect(await db.tournament.findUnique({ where: { id: tournament.id } })).not.toBeNull();
  });

  it("ignores Tournaments that are already deleted", async () => {
    const { tournament, admin } = await setUpTournament();
    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });

    expect((await planUserDeletion(db, admin.id))!.soleAdminOf).toEqual([]);
  });
});
