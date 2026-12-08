import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidInputError, NotFoundError, StagesBlockedError } from "./errors";
import type { LiveUpdatePublisher } from "./live-updates";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createStages,
  createTitle,
  createUser,
  enterParticipants,
  removeStages,
  setTournamentStatus,
  setUpTournament,
} from "./testing/fixtures";
import {
  createTournament,
  editTournamentSettings,
  publishTournament,
  unpublishTournament,
} from "./tournaments";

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

  describe("default Stage", () => {
    async function stagesOf(tournamentId: string) {
      return db.stage.findMany({ where: { tournamentId }, include: { pools: true } });
    }

    it("starts a Tournament with one Draft Stage named Bracket, one Pool, no Cut, First To 2", async () => {
      const [user, title] = await Promise.all([createUser(), createTitle()]);
      const tournament = await createTournament(db, user.id, {
        name: "Weekly",
        titleId: title.id,
        format: "DOUBLE_ELIMINATION",
      });

      expect(await stagesOf(tournament.id)).toEqual([
        expect.objectContaining({
          position: 1,
          name: "Bracket",
          slug: "bracket",
          cut: null,
          poolCount: 1,
          defaultFirstTo: 2,
          status: "DRAFT",
          pools: [expect.objectContaining({ number: 1 })],
        }),
      ]);
    });

    it("takes First To from the Title's default", async () => {
      const [user, title] = await Promise.all([createUser(), createTitle()]);
      await db.title.update({ where: { id: title.id }, data: { defaultFirstTo: 3 } });
      const tournament = await createTournament(db, user.id, {
        name: "Weekly",
        titleId: title.id,
        format: "DOUBLE_ELIMINATION",
      });
      expect((await stagesOf(tournament.id))[0]).toMatchObject({ defaultFirstTo: 3 });
    });

    it("follows a Title change in Draft until the Admin changes First To by hand", async () => {
      const { tournament, admin } = await setUpTournament();
      const three = await createTitle();
      await db.title.update({ where: { id: three.id }, data: { defaultFirstTo: 3 } });

      await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, titleId: three.id });
      expect((await stagesOf(tournament.id))[0]).toMatchObject({ defaultFirstTo: 3 });

      await db.stage.updateMany({ where: { tournamentId: tournament.id }, data: { defaultFirstTo: 4 } });
      const two = await createTitle();
      await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, titleId: two.id });
      expect((await stagesOf(tournament.id))[0]).toMatchObject({ defaultFirstTo: 4 });
    });

    it("never changes once the Tournament has started", async () => {
      const { tournament, admin } = await setUpTournament();
      const three = await createTitle();
      await db.title.update({ where: { id: three.id }, data: { defaultFirstTo: 3 } });
      await setTournamentStatus(tournament.id, "STARTED");

      await expect(
        editTournamentSettings(db, admin.id, { tournamentId: tournament.id, titleId: three.id }),
      ).rejects.toThrow();
      expect((await stagesOf(tournament.id))[0]).toMatchObject({ defaultFirstTo: 2 });
    });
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

  describe("description", () => {
    it("is stored trimmed, and is null when it isn't given or is blank", async () => {
      const [user, title] = await Promise.all([createUser(), createTitle()]);
      const make = (extra: { description?: string }) =>
        createTournament(db, user.id, {
          name: "Weekly",
          titleId: title.id,
          format: "DOUBLE_ELIMINATION",
          ...extra,
        });

      expect((await make({ description: "  **Bring** a setup.  " })).description).toBe("**Bring** a setup.");
      expect((await make({})).description).toBeNull();
      expect((await make({ description: "   " })).description).toBeNull();
    });

    it("can be as long as an Event's, and no longer", async () => {
      const [user, title] = await Promise.all([createUser(), createTitle()]);
      const make = (description: string) =>
        createTournament(db, user.id, {
          name: "Weekly",
          titleId: title.id,
          format: "DOUBLE_ELIMINATION",
          description,
        });

      expect((await make("a".repeat(5000))).description).toHaveLength(5000);
      await expect(make("a".repeat(5001))).rejects.toThrow(InvalidInputError);
    });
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
    const top32 = [
      { name: "Pools", cut: 32, poolCount: 1, defaultFirstTo: 2 },
      { name: "Top 32", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ];

    it("rejects a Format change that would block the Stages, saving none of the edit", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      await enterParticipants(tournament.id, 64);
      await createStages(tournament.id, top48);

      const error = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        name: "Renamed",
        format: "SINGLE_ELIMINATION",
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(StagesBlockedError);
      expect((error as StagesBlockedError).rule).toBe("STAGES_BLOCKED");
      expect((error as StagesBlockedError).problems).toEqual([
        expect.objectContaining({ code: "cutNotInBracket", stage: 1 }),
      ]);
      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        name: tournament.name,
        format: "DOUBLE_ELIMINATION",
      });
    });

    it("allows a Format change the Stages still work under, and returns the check", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      await enterParticipants(tournament.id, 64);
      // Top 32 is 16 + 16 in Double Elimination, and a power of two in Single Elimination.
      await createStages(tournament.id, top32);

      const { tournament: edited, stageCheck } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        format: "SINGLE_ELIMINATION",
      });

      expect(edited.format).toBe("SINGLE_ELIMINATION");
      expect(stageCheck?.blocked).toEqual([]);
    });

    it("counts Participants without a Seed yet, without reporting the missing Seeds", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      await enterParticipants(tournament.id, 64);
      await createStages(tournament.id, top32);
      // Seed some of them, with gaps, and leave the rest unseeded.
      const some = await db.participant.findMany({ where: { tournamentId: tournament.id }, take: 10 });
      for (const [i, p] of some.entries()) {
        await db.participant.update({ where: { id: p.id }, data: { seed: i * 3 + 1 } });
      }

      const { stageCheck } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        format: "SINGLE_ELIMINATION",
      });

      expect(stageCheck?.blocked).toEqual([]);
    });

    it("doesn't let problems the Stages already had stop a Format change", async () => {
      const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
      await enterParticipants(tournament.id, 8);
      await createStages(tournament.id, top32);

      const { tournament: edited, stageCheck } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        format: "SINGLE_ELIMINATION",
      });

      expect(edited.format).toBe("SINGLE_ELIMINATION");
      expect(stageCheck?.blocked).toEqual([expect.objectContaining({ code: "cutTooLarge", stage: 1 })]);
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
      await removeStages(tournament.id);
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

  describe("description", () => {
    const edit = (userId: string, tournamentId: string, description: string | null) =>
      editTournamentSettings(db, userId, { tournamentId, description });

    it("is added, edited and cleared, trimmed, leaving the other settings alone", async () => {
      const { tournament, admin } = await setUpTournament();

      const added = await edit(admin.id, tournament.id, "  # Rules\n\nFirst to 2.  ");
      expect(added.tournament).toMatchObject({
        description: "# Rules\n\nFirst to 2.",
        name: tournament.name,
      });
      expect((await edit(admin.id, tournament.id, "Updated")).tournament.description).toBe("Updated");
      expect((await edit(admin.id, tournament.id, "")).tournament.description).toBeNull();

      await edit(admin.id, tournament.id, "Again");
      expect((await edit(admin.id, tournament.id, null)).tournament.description).toBeNull();
    });

    it("is left alone when not given", async () => {
      const { tournament, admin } = await setUpTournament();
      await edit(admin.id, tournament.id, "Keep me");
      const { tournament: edited } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        name: "Renamed",
      });
      expect(edited.description).toBe("Keep me");
    });

    it("can be changed once the Tournament has started and is Published, unlike the other settings", async () => {
      const { tournament, admin } = await setUpTournament();
      await publishTournament(db, admin.id, { tournamentId: tournament.id });
      await setTournamentStatus(tournament.id, "STARTED");

      expect((await edit(admin.id, tournament.id, "Stream: twitch.tv/x")).tournament.description).toBe(
        "Stream: twitch.tv/x",
      );
      await expectRuleViolation(
        editTournamentSettings(db, admin.id, { tournamentId: tournament.id, name: "Nope", description: "x" }),
        "TOURNAMENT_NOT_DRAFT",
      );
    });

    it("is for Admins only", async () => {
      const { tournament, organizer, outsider } = await setUpTournament();
      for (const user of [organizer, outsider]) {
        await expect(edit(user.id, tournament.id, "Hijacked")).rejects.toThrow(ForbiddenError);
      }
    });

    it("is refused past the maximum length", async () => {
      const { tournament, admin } = await setUpTournament();
      await expect(edit(admin.id, tournament.id, "a".repeat(5001))).rejects.toThrow(InvalidInputError);
    });
  });

  describe("custom Round names", () => {
    it("are stored with the Format and Bracket size, blanks dropped", async () => {
      const { tournament, admin } = await setUpTournament();
      const { tournament: edited } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        roundNames: { "winners:1": "  Pools Opener ", "winners:2": "   " },
      });
      expect(edited.roundNames).toEqual({
        format: tournament.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination",
        size: 2,
        names: { "winners:1": "Pools Opener" },
      });
    });

    it("are cleared by saving none", async () => {
      const { tournament, admin } = await setUpTournament();
      await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        roundNames: { "winners:1": "A" },
      });
      const { tournament: edited } = await editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        roundNames: {},
      });
      expect(edited.roundNames).toBeNull();
    });

    it("can be changed once the Tournament has started, and tells live pages", async () => {
      const { tournament, admin } = await setUpTournament();
      await setTournamentStatus(tournament.id, "STARTED");
      const published: LiveUpdateEvent[] = [];
      const publisher: LiveUpdatePublisher = {
        async publish(events) {
          published.push(...events);
        },
      };
      await editTournamentSettings(
        db,
        admin.id,
        { tournamentId: tournament.id, roundNames: { "winners:1": "Opener" } },
        publisher,
      );
      expect(published).toEqual([
        { type: "tournament.updated", tournamentId: tournament.id, nameRoundsFrom: "TOP_8" },
      ]);
    });

    it("are for Admins only", async () => {
      const { tournament, organizer } = await setUpTournament();
      await expect(
        editTournamentSettings(db, organizer.id, {
          tournamentId: tournament.id,
          roundNames: { "winners:1": "A" },
        }),
      ).rejects.toThrow(ForbiddenError);
    });

    it("refuse keys that are not a Round", async () => {
      const { tournament, admin } = await setUpTournament();
      await expect(
        editTournamentSettings(db, admin.id, { tournamentId: tournament.id, roundNames: { nonsense: "A" } }),
      ).rejects.toThrow();
    });
  });

  describe("Name Rounds from", () => {
    const recording = () => {
      const published: LiveUpdateEvent[] = [];
      const publisher: LiveUpdatePublisher = {
        async publish(events) {
          published.push(...events);
        },
      };
      return { published, publisher };
    };

    it("starts at Top 8", async () => {
      const { tournament } = await setUpTournament();
      expect(tournament.nameRoundsFrom).toBe("TOP_8");
    });

    it("can be changed in Draft, publishing nothing", async () => {
      const { tournament, admin } = await setUpTournament();
      const { published, publisher } = recording();
      const { tournament: edited } = await editTournamentSettings(
        db,
        admin.id,
        { tournamentId: tournament.id, nameRoundsFrom: "TOP_16" },
        publisher,
      );
      expect(edited.nameRoundsFrom).toBe("TOP_16");
      expect(published).toEqual([]);
    });

    it("can be changed once the Tournament has started, and tells live pages", async () => {
      const { tournament, admin } = await setUpTournament();
      await setTournamentStatus(tournament.id, "STARTED");
      const { published, publisher } = recording();

      const { tournament: edited } = await editTournamentSettings(
        db,
        admin.id,
        { tournamentId: tournament.id, nameRoundsFrom: "OFF" },
        publisher,
      );

      expect(edited.nameRoundsFrom).toBe("OFF");
      expect(published).toEqual([
        { type: "tournament.updated", tournamentId: tournament.id, nameRoundsFrom: "OFF" },
      ]);
    });

    it("doesn't unlock the other settings once the Tournament has started", async () => {
      const { tournament, admin } = await setUpTournament();
      await setTournamentStatus(tournament.id, "STARTED");
      const { published, publisher } = recording();

      await expectRuleViolation(
        editTournamentSettings(
          db,
          admin.id,
          { tournamentId: tournament.id, nameRoundsFrom: "TOP_32", name: "Renamed" },
          publisher,
        ),
        "TOURNAMENT_NOT_DRAFT",
      );
      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        name: tournament.name,
        nameRoundsFrom: "TOP_8",
      });
      expect(published).toEqual([]);
    });

    it("is for Admins only", async () => {
      const { tournament, organizer } = await setUpTournament();
      await expect(
        editTournamentSettings(db, organizer.id, { tournamentId: tournament.id, nameRoundsFrom: "OFF" }),
      ).rejects.toThrow(ForbiddenError);
    });

    it("rejects a value that isn't one of the choices", async () => {
      const { tournament, admin } = await setUpTournament();
      await expect(
        editTournamentSettings(db, admin.id, {
          tournamentId: tournament.id,
          nameRoundsFrom: "TOP_4" as "TOP_8",
        }),
      ).rejects.toThrow(InvalidInputError);
    });
  });

  it("rejects an unknown Tournament or Title", async () => {
    const { tournament, admin } = await setUpTournament();
    await expect(
      editTournamentSettings(db, admin.id, { tournamentId: "missing", name: "X" }),
    ).rejects.toThrow(ForbiddenError); // a missing Tournament is refused like a non-staff User
    await expect(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, titleId: "missing" }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("publishTournament and unpublishTournament", () => {
  const publishedOf = async (tournamentId: string) =>
    (await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).published;

  it("starts a new Tournament Unpublished", async () => {
    const { tournament } = await setUpTournament();
    expect(tournament.published).toBe(false);
  });

  it("lets an Admin publish a Draft Tournament and unpublish it again", async () => {
    const { tournament, admin } = await setUpTournament();

    const published = await publishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(published).toMatchObject({ published: true, status: "DRAFT" });
    expect(await publishedOf(tournament.id)).toBe(true);

    const unpublished = await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(unpublished.published).toBe(false);
    expect(await publishedOf(tournament.id)).toBe(false);
  });

  it("changes nothing when the Tournament is already in that state", async () => {
    const { tournament, admin } = await setUpTournament();

    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(await publishedOf(tournament.id)).toBe(false);

    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(await publishedOf(tournament.id)).toBe(true);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();

    for (const user of [organizer, outsider]) {
      await expect(publishTournament(db, user.id, { tournamentId: tournament.id })).rejects.toThrow(
        ForbiddenError,
      );
    }
    expect(await publishedOf(tournament.id)).toBe(false);

    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    for (const user of [organizer, outsider]) {
      await expect(unpublishTournament(db, user.id, { tournamentId: tournament.id })).rejects.toThrow(
        ForbiddenError,
      );
    }
    expect(await publishedOf(tournament.id)).toBe(true);
  });

  it.each(["DRAFT", "STARTED", "COMPLETED"] as const)(
    "unpublishes a %s Tournament, closes its registration, and Publishing again restores it",
    async (status) => {
      const { tournament, admin } = await setUpTournament();
      await publishTournament(db, admin.id, { tournamentId: tournament.id });
      await setTournamentStatus(tournament.id, status);
      await db.tournament.update({ where: { id: tournament.id }, data: { registrationOpen: true } });

      await unpublishTournament(db, admin.id, { tournamentId: tournament.id });

      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        published: false,
        registrationOpen: false,
        status,
      });

      await publishTournament(db, admin.id, { tournamentId: tournament.id });
      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        published: true,
        status,
      });
    },
  );

  it("still refuses an Organizer, whatever the status", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await setTournamentStatus(tournament.id, "STARTED");

    await expect(unpublishTournament(db, organizer.id, { tournamentId: tournament.id })).rejects.toThrow(
      ForbiddenError,
    );
    expect(await publishedOf(tournament.id)).toBe(true);
  });

  it("rejects an unknown Tournament like one the User isn't Admin of", async () => {
    const { admin } = await setUpTournament();
    await expect(publishTournament(db, admin.id, { tournamentId: "missing" })).rejects.toThrow(
      ForbiddenError,
    );
    await expect(unpublishTournament(db, admin.id, { tournamentId: "missing" })).rejects.toThrow(
      ForbiddenError,
    );
  });
});
