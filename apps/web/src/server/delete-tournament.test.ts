import { describe, expect, it } from "vitest";
import { bracketSnapshot } from "./bracket-snapshot";
import { ForbiddenError, NotFoundError, SlugTakenError, StaffInviteUnusableError } from "./errors";
import { matchQueue } from "./match-queue";
import { lockTournament } from "./operation";
import { participantsList } from "./participant-panel";
import { searchPlayers } from "./players";
import { setupPage } from "./setup-page";
import { addStaff } from "./staff";
import { findStaffArea } from "./staff-area";
import { acceptStaffInvite, createStaffInvite, listPendingStaffInvites } from "./staff-invites";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { homeTournaments, myTournamentItems } from "./testing/lists";
import { createUser, setTournamentStatus, setUpSeeded, setUpTournament } from "./testing/fixtures";
import { startStage } from "./start-stage";
import { findStageBySlugs, findTournamentBySlug } from "./slugs";
import { homeList, myTournaments } from "./tournament-lists";
import { tournamentPage } from "./tournament-page";
import { createTournament, deleteTournament, editTournamentSettings, publishTournament } from "./tournaments";
import { canViewTournament, requireVisibleTournament, visibleTo } from "./visibility";

// ui-core spec §5.2: an Admin can delete a Tournament from any state, Published or not. A soft delete: the row
// and its slug stay, and everything else treats the Tournament as not existing, its staff included.

const deletedAtOf = async (tournamentId: string) =>
  (await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).deletedAt;

describe("deleteTournament", () => {
  it("lets an Admin delete an Unpublished Tournament, and keeps the row", async () => {
    const { tournament, admin } = await setUpTournament();

    await deleteTournament(db, admin.id, { tournamentId: tournament.id });

    expect(await deletedAtOf(tournament.id)).toBeInstanceOf(Date);
  });

  it.each(["DRAFT", "STARTED", "COMPLETED"] as const)(
    "doesn't care about status: an Unpublished %s Tournament can be deleted",
    async (status) => {
      const { tournament, admin } = await setUpTournament();
      await setTournamentStatus(tournament.id, status);

      await deleteTournament(db, admin.id, { tournamentId: tournament.id });

      expect(await deletedAtOf(tournament.id)).toBeInstanceOf(Date);
    },
  );

  it("refuses an Organizer, and leaves the Tournament alone", async () => {
    const { tournament, organizer } = await setUpTournament();

    const error = await rejectionOf(deleteTournament(db, organizer.id, { tournamentId: tournament.id }));

    expect(error).toBeInstanceOf(ForbiddenError);
    expect((error as ForbiddenError).required).toBe("ADMIN");
    expect(await deletedAtOf(tournament.id)).toBeNull();
  });

  it("refuses a User with no role, like a Tournament that doesn't exist", async () => {
    const { tournament, outsider } = await setUpTournament();
    const missing = "00000000-0000-4000-8000-000000000000";

    const notStaff = await rejectionOf(deleteTournament(db, outsider.id, { tournamentId: tournament.id }));
    const noSuch = await rejectionOf(deleteTournament(db, outsider.id, { tournamentId: missing }));

    expect(notStaff).toBeInstanceOf(ForbiddenError);
    expect(noSuch).toEqual(notStaff);
    expect(await deletedAtOf(tournament.id)).toBeNull();
  });

  it.each(["DRAFT", "STARTED", "COMPLETED"] as const)(
    "deletes a Published %s Tournament without unpublishing it first",
    async (status) => {
      const { tournament, admin } = await setUpTournament();
      await publishTournament(db, admin.id, { tournamentId: tournament.id });
      await setTournamentStatus(tournament.id, status);

      await deleteTournament(db, admin.id, { tournamentId: tournament.id });

      expect(await deletedAtOf(tournament.id)).toBeInstanceOf(Date);
      expect(await canViewTournament(db, tournament.id, null)).toBe(false);
      expect(await canViewTournament(db, tournament.id, admin.id)).toBe(false);
    },
  );

  it("keeps the Matches, Participants and slug of a deleted in-progress Tournament in the database", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });

    await deleteTournament(db, admin.id, { tournamentId: tournament.id });

    expect(await deletedAtOf(tournament.id)).toBeInstanceOf(Date);
    expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBeGreaterThan(0);
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(4);
    expect(
      await rejectionOf(
        createTournament(db, admin.id, {
          name: "Again",
          slug: tournament.slug,
          titleId: tournament.titleId,
          format: "SINGLE_ELIMINATION",
        }),
      ),
    ).toBeInstanceOf(SlugTakenError);
  });

  it("refuses a Tournament that's already deleted, like one that doesn't exist, and keeps the first time", async () => {
    const { tournament, admin } = await setUpTournament();
    await deleteTournament(db, admin.id, { tournamentId: tournament.id });
    const first = await deletedAtOf(tournament.id);

    const error = await rejectionOf(deleteTournament(db, admin.id, { tournamentId: tournament.id }));

    expect(error).toBeInstanceOf(ForbiddenError);
    expect(await deletedAtOf(tournament.id)).toEqual(first);
  });
});

describe("a deleted Tournament", () => {
  async function deletedTournament() {
    const setup = await setUpTournament();
    await deleteTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
    return setup;
  }

  it("is not visible to anyone, its staff included", async () => {
    const { tournament, admin, organizer, outsider } = await deletedTournament();

    for (const viewer of [null, admin.id, organizer.id, outsider.id]) {
      expect(await canViewTournament(db, tournament.id, viewer)).toBe(false);
      await expect(requireVisibleTournament(db, tournament.id, viewer)).rejects.toThrow(NotFoundError);
      expect(
        await db.tournament.findMany({ where: { AND: [{ id: tournament.id }, visibleTo(viewer)] } }),
      ).toEqual([]);
    }
  });

  it("is not visible even if it was Published when its row was marked deleted", async () => {
    const { tournament, admin } = await setUpTournament();
    await db.tournament.update({
      where: { id: tournament.id },
      data: { published: true, deletedAt: new Date() },
    });

    expect(await canViewTournament(db, tournament.id, null)).toBe(false);
    expect(await canViewTournament(db, tournament.id, admin.id)).toBe(false);
  });

  it("is a not-found page for everyone, and is off the lists", async () => {
    const { tournament, admin, organizer } = await deletedTournament();

    for (const viewer of [null, admin.id, organizer.id]) {
      await expect(tournamentPage(db, viewer, { slug: tournament.slug })).rejects.toThrow(NotFoundError);
    }
    for (const user of [admin, organizer]) {
      const mine = myTournamentItems(await myTournaments(db, user.id)).map((t) => t.tournamentId);
      expect(mine).not.toContain(tournament.id);
    }
    expect(homeTournaments(await homeList(db)).map((t) => t.tournamentId)).not.toContain(tournament.id);
    expect(await findTournamentBySlug(db, tournament.slug)).toBeNull();
    expect(await findStageBySlugs(db, tournament.slug, "pools")).toBeNull();
  });

  it("has no staff area, even for its Admin", async () => {
    const { tournament, admin, organizer } = await deletedTournament();

    expect(await findStaffArea(db, admin.id, tournament.slug)).toBeNull();
    expect(await findStaffArea(db, organizer.id, tournament.slug)).toBeNull();
  });

  it("refuses every staff-only read and operation like a Tournament that doesn't exist", async () => {
    const { tournament, admin, organizer } = await deletedTournament();
    const tournamentId = tournament.id;
    const extra = await createUser();
    const operations: Record<string, (userId: string) => Promise<unknown>> = {
      lockTournament: (userId) =>
        db.$transaction((tx) => lockTournament(tx, tournamentId, userId, "ORGANIZER")),
      setupPage: (userId) => setupPage(db, userId, { tournamentId }),
      bracketSnapshot: (userId) => bracketSnapshot(db, userId, { tournamentId }),
      matchQueue: (userId) => matchQueue(db, userId, { tournamentId }),
      participantsList: (userId) => participantsList(db, userId, { tournamentId }),
      searchPlayers: (userId) => searchPlayers(db, userId, { tournamentId, query: "a" }),
      listPendingStaffInvites: (userId) => listPendingStaffInvites(db, userId, { tournamentId }),
      createStaffInvite: (userId) => createStaffInvite(db, userId, { tournamentId, role: "ORGANIZER" }),
      addStaff: (userId) => addStaff(db, userId, { tournamentId, userId: extra.id, role: "ORGANIZER" }),
      publish: (userId) => publishTournament(db, userId, { tournamentId }),
      editSettings: (userId) => editTournamentSettings(db, userId, { tournamentId, name: "Renamed" }),
    };

    for (const [name, run] of Object.entries(operations)) {
      for (const user of [admin, organizer]) {
        const error = await rejectionOf(run(user.id));
        expect(error, `${name} as ${user.name}`).toBeInstanceOf(ForbiddenError);
      }
    }
    const row = await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
    expect(row).toMatchObject({ name: tournament.name, published: false });
  });

  it("stops its pending Staff Invites working", async () => {
    const { tournament, admin } = await setUpTournament();
    const { token } = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    const invitee = await createUser();
    await deleteTournament(db, admin.id, { tournamentId: tournament.id });

    const error = await rejectionOf(acceptStaffInvite(db, invitee.id, { token }));

    expect(error).toBeInstanceOf(StaffInviteUnusableError);
    expect((error as StaffInviteUnusableError).reason).toBe("NOT_FOUND");
    expect(
      await db.tournamentRole.count({ where: { tournamentId: tournament.id, userId: invitee.id } }),
    ).toBe(0);
  });

  it("keeps its slug reserved: it can't be taken by a new Tournament or another one's rename", async () => {
    const { tournament, admin, title } = await deletedTournament();
    const other = await setUpTournament();

    const create = await rejectionOf(
      createTournament(db, admin.id, {
        name: "New one",
        slug: tournament.slug,
        titleId: title.id,
        format: "SINGLE_ELIMINATION",
      }),
    );
    const rename = await rejectionOf(
      editTournamentSettings(db, other.admin.id, {
        tournamentId: other.tournament.id,
        slug: tournament.slug,
      }),
    );

    expect(create).toBeInstanceOf(SlugTakenError);
    expect(rename).toBeInstanceOf(SlugTakenError);
  });

  it("comes back, as it was, when deletedAt is cleared by hand", async () => {
    const { tournament, admin } = await deletedTournament();

    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: null } });

    expect(await canViewTournament(db, tournament.id, admin.id)).toBe(true);
    expect(myTournamentItems(await myTournaments(db, admin.id)).map((t) => t.tournamentId)).toContain(
      tournament.id,
    );
    expect(await findStaffArea(db, admin.id, tournament.slug)).toMatchObject({ role: "ADMIN" });
  });
});
