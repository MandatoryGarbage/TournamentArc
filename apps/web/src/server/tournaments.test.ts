import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidInputError, NotFoundError } from "./errors";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createStages,
  createTitle,
  createUser,
  enterParticipants,
  setTournamentStatus,
  setUpTournament,
} from "./testing/fixtures";
import { createTournament, editTournamentSettings } from "./tournaments";

describe("createTournament", () => {
  it("lets any User create a Draft Tournament and makes them its Admin", async () => {
    const [user, title] = await Promise.all([createUser(), createTitle()]);

    const tournament = await createTournament(db, user.id, {
      name: "  Weekly #12  ",
      titleId: title.id,
      format: "DOUBLE_ELIMINATION",
    });

    expect(tournament).toMatchObject({
      name: "Weekly #12",
      titleId: title.id,
      format: "DOUBLE_ELIMINATION",
      grandFinalsReset: true,
      status: "DRAFT",
    });
    const roles = await db.tournamentRole.findMany({ where: { tournamentId: tournament.id } });
    expect(roles).toEqual([expect.objectContaining({ userId: user.id, role: "ADMIN" })]);
  });

  it("can turn Grand Finals Reset off", async () => {
    const [user, title] = await Promise.all([createUser(), createTitle()]);
    const tournament = await createTournament(db, user.id, {
      name: "No reset",
      titleId: title.id,
      format: "DOUBLE_ELIMINATION",
      grandFinalsReset: false,
    });
    expect(tournament.grandFinalsReset).toBe(false);
  });

  it("rejects an unknown Title or User", async () => {
    const [user, title] = await Promise.all([createUser(), createTitle()]);
    const input = { name: "Weekly", titleId: title.id, format: "SINGLE_ELIMINATION" } as const;

    await expect(createTournament(db, user.id, { ...input, titleId: "missing" })).rejects.toThrow(
      NotFoundError,
    );
    await expect(createTournament(db, "missing", input)).rejects.toThrow(NotFoundError);
  });

  it("rejects a blank name", async () => {
    const [user, title] = await Promise.all([createUser(), createTitle()]);
    await expect(
      createTournament(db, user.id, { name: "   ", titleId: title.id, format: "SINGLE_ELIMINATION" }),
    ).rejects.toThrow(InvalidInputError);
  });
});

describe("editTournamentSettings", () => {
  it("lets an Admin change the settings while the Tournament is in Draft", async () => {
    const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
    const otherTitle = await createTitle();

    const { tournament: edited } = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      name: "Renamed",
      titleId: otherTitle.id,
      format: "SINGLE_ELIMINATION",
      grandFinalsReset: false,
    });

    expect(edited).toMatchObject({
      name: "Renamed",
      titleId: otherTitle.id,
      format: "SINGLE_ELIMINATION",
      grandFinalsReset: false,
    });
  });

  it("leaves settings that aren't given unchanged", async () => {
    const { tournament, admin } = await setUpTournament();
    const { tournament: edited } = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      name: "Renamed",
    });
    expect(edited).toMatchObject({ name: "Renamed", titleId: tournament.titleId, format: tournament.format });
  });

  describe("Stage checks", () => {
    // Top 48 is 16 Winners-side + 32 Losers-side Qualifiers: a Cut in Double Elimination only.
    const top48 = [
      { name: "Pools", cut: 48, poolCount: 1, defaultFirstTo: 2 },
      { name: "Top 48", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ];

    it("reruns them when the Format changes, and still saves the edit", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      await enterParticipants(tournament.id, 64);
      await createStages(tournament.id, top48);

      const { tournament: edited, stageCheck } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        format: "SINGLE_ELIMINATION",
      });

      expect(edited.format).toBe("SINGLE_ELIMINATION");
      expect(stageCheck?.blocked).toEqual([expect.objectContaining({ code: "cutNotInBracket", stage: 1 })]);

      const back = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        format: "DOUBLE_ELIMINATION",
      });
      expect(back.stageCheck?.blocked).toEqual([]);
    });

    it("doesn't run them when the Format stays the same", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      await createStages(tournament.id, top48);

      for (const input of [{ name: "Renamed" }, { format: "DOUBLE_ELIMINATION" as const }]) {
        const { stageCheck } = await editTournamentSettings(db, admin.id, {
          tournamentId: tournament.id,
          ...input,
        });
        expect(stageCheck).toBeNull();
      }
    });

    it("doesn't run them before any Stages are defined", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      const { stageCheck } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        format: "SINGLE_ELIMINATION",
      });
      expect(stageCheck).toBeNull();
    });
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();

    for (const user of [organizer, outsider]) {
      await expect(
        editTournamentSettings(db, user.id, { tournamentId: tournament.id, name: "Hijacked" }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
      name: tournament.name,
    });
  });

  it("is rejected once the Tournament has started", async () => {
    const { tournament, admin } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, format: "SINGLE_ELIMINATION" }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });

  it("rejects an unknown Tournament or Title", async () => {
    const { tournament, admin } = await setUpTournament();
    await expect(
      editTournamentSettings(db, admin.id, { tournamentId: "missing", name: "X" }),
    ).rejects.toThrow(NotFoundError);
    await expect(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, titleId: "missing" }),
    ).rejects.toThrow(NotFoundError);
  });
});
