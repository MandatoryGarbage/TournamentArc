import type { DefineStagesInput } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import {
  ForbiddenError,
  InvalidInputError,
  StagesBlockedError,
  StageWarningsNotAcceptedError,
} from "./errors";
import { defineStages } from "./stages";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setTournamentStatus, setUpTournament } from "./testing/fixtures";

type Stages = DefineStagesInput["stages"];

/** 32 Participants in Double Elimination: 4 Pools of 8, each sending 2 + 2 on to Top 16. */
const poolsThenTop16: Stages = [
  { name: "Pools", cut: 16, poolCount: 4, defaultFirstTo: 2 },
  {
    name: "Top 16",
    cut: null,
    poolCount: 1,
    defaultFirstTo: 2,
    firstToOverrides: [
      { top: 3, firstTo: 3 },
      { top: 8, firstTo: 3 },
    ],
  },
];

async function readStages(tournamentId: string) {
  return db.stage.findMany({
    where: { tournamentId },
    orderBy: { position: "asc" },
    include: { firstToOverrides: { orderBy: { top: "asc" } }, pools: { orderBy: { number: "asc" } } },
  });
}

describe("defineStages", () => {
  it("saves the Stages in play order with their Pools and First To overrides", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 32);

    const { stages, stageCheck } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: poolsThenTop16,
    });

    expect(stageCheck).toEqual({ blocked: [], warnings: [] });
    expect(stages).toEqual(await readStages(tournament.id));
    expect(stages.map((s) => [s.position, s.name, s.cut, s.poolCount, s.defaultFirstTo, s.status])).toEqual([
      [1, "Pools", 16, 4, 2, "DRAFT"],
      [2, "Top 16", null, 1, 2, "DRAFT"],
    ]);
    expect(stages.map((s) => s.pools.map((p) => p.number))).toEqual([[1, 2, 3, 4], [1]]);
    expect(stages[1]!.firstToOverrides.map(({ top, firstTo }) => ({ top, firstTo }))).toEqual([
      { top: 3, firstTo: 3 },
      { top: 8, firstTo: 3 },
    ]);
  });

  it("replaces the Stages already defined", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 32);
    await defineStages(db, admin.id, { tournamentId: tournament.id, stages: poolsThenTop16 });

    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });

    expect(await readStages(tournament.id)).toEqual(stages);
    expect(stages.map((s) => s.name)).toEqual(["Bracket"]);
    expect(await db.pool.count({ where: { stage: { tournamentId: tournament.id } } })).toBe(1);
  });

  it("rejects invalid Stages with the engine's reasons, saving nothing", async () => {
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    await enterParticipants(tournament.id, 32);
    await defineStages(db, admin.id, { tournamentId: tournament.id, stages: poolsThenTop16 });
    const before = await readStages(tournament.id);

    const error = await rejectionOf(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [
          { name: "Pools", cut: 24, poolCount: 3, defaultFirstTo: 2 },
          { name: "Top 8", cut: 8, poolCount: 1, defaultFirstTo: 0 },
        ],
      }),
    );

    expect(error).toBeInstanceOf(StagesBlockedError);
    const { rule, problems } = error as StagesBlockedError;
    expect(rule).toBe("STAGES_BLOCKED");
    expect(problems.map((p) => [p.code, p.stage])).toEqual([
      ["cutNotInBracket", 1],
      ["poolsNotPowerOfTwo", 1],
      ["lastStageHasCut", 2],
      ["invalidFirstTo", 2],
    ]);
    expect(problems.every((p) => p.message.length > 0)).toBe(true);
    expect(await readStages(tournament.id)).toEqual(before);
  });

  it("checks against the Tournament's Format", async () => {
    // Top 48 is 16 + 32: a Cut in Double Elimination, but not in Single Elimination.
    const stages: Stages = [
      { name: "Pools", cut: 48, poolCount: 16, defaultFirstTo: 2 },
      { name: "Top 48", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ];
    const [de, se] = await Promise.all([
      setUpTournament({ format: "DOUBLE_ELIMINATION" }),
      setUpTournament({ format: "SINGLE_ELIMINATION" }),
    ]);
    await Promise.all([enterParticipants(de.tournament.id, 128), enterParticipants(se.tournament.id, 128)]);

    await expect(
      defineStages(db, de.admin.id, { tournamentId: de.tournament.id, stages }),
    ).resolves.toBeDefined();
    const error = await rejectionOf(
      defineStages(db, se.admin.id, { tournamentId: se.tournament.id, stages }),
    );
    expect((error as StagesBlockedError).problems).toEqual([
      expect.objectContaining({ code: "cutNotInBracket", stage: 1 }),
    ]);
  });

  it("rejects an empty list of Stages", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 4);

    const error = await rejectionOf(defineStages(db, admin.id, { tournamentId: tournament.id, stages: [] }));

    expect((error as StagesBlockedError).problems).toEqual([expect.objectContaining({ code: "noStages" })]);
  });

  it("needs the Participants entered first, since the checks count them", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 1);

    const error = await rejectionOf(
      defineStages(db, admin.id, { tournamentId: tournament.id, stages: poolsThenTop16 }),
    );

    expect((error as StagesBlockedError).problems).toEqual([
      expect.objectContaining({ code: "tooFewParticipants" }),
    ]);
  });

  describe("warnings", () => {
    // 12 Participants for a Top 8 (4 + 4) in 1 Pool: fewer than twice as many as Qualifiers.
    const top8Of12: Stages = [
      { name: "Bracket", cut: 8, poolCount: 1, defaultFirstTo: 2 },
      { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ];

    it("rejects Stages with warnings the Admin hasn't accepted, kept apart from blocked problems", async () => {
      const { tournament, admin } = await setUpTournament();
      await enterParticipants(tournament.id, 12);

      const error = await rejectionOf(
        defineStages(db, admin.id, { tournamentId: tournament.id, stages: top8Of12 }),
      );

      expect(error).toBeInstanceOf(StageWarningsNotAcceptedError);
      expect(error).not.toBeInstanceOf(StagesBlockedError);
      const { rule, warnings } = error as StageWarningsNotAcceptedError;
      expect(rule).toBe("STAGE_WARNINGS_NOT_ACCEPTED");
      expect(warnings).toEqual([
        expect.objectContaining({ code: "poolUnderTwiceQualifiers", stage: 1, pool: 1 }),
      ]);
      expect(await db.stage.count({ where: { tournamentId: tournament.id } })).toBe(0);
    });

    it("saves the Stages once the Admin accepts the warnings, and returns them", async () => {
      const { tournament, admin } = await setUpTournament();
      await enterParticipants(tournament.id, 12);

      const { stages, stageCheck } = await defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: top8Of12,
        acceptWarnings: true,
      });

      expect(stages).toHaveLength(2);
      expect(stageCheck.blocked).toEqual([]);
      expect(stageCheck.warnings).toEqual([expect.objectContaining({ code: "poolUnderTwiceQualifiers" })]);
    });

    it("reports warnings alongside blocked problems", async () => {
      const { tournament, admin } = await setUpTournament();
      await enterParticipants(tournament.id, 12);

      const error = await rejectionOf(
        defineStages(db, admin.id, {
          tournamentId: tournament.id,
          stages: [top8Of12[0]!, { ...top8Of12[1]!, cut: 4 }],
        }),
      );

      expect(error).toBeInstanceOf(StagesBlockedError);
      const { problems, warnings } = error as StagesBlockedError;
      expect(problems).toEqual([expect.objectContaining({ code: "lastStageHasCut", stage: 2 })]);
      expect(warnings).toEqual([expect.objectContaining({ code: "poolUnderTwiceQualifiers", stage: 1 })]);
    });

    it("can't accept blocked problems", async () => {
      const { tournament, admin } = await setUpTournament();
      await enterParticipants(tournament.id, 8);

      await expectRuleViolation(
        defineStages(db, admin.id, { tournamentId: tournament.id, stages: top8Of12, acceptWarnings: true }),
        "STAGES_BLOCKED",
      );
    });
  });

  it("rejects input of the wrong shape before checking anything", async () => {
    const { tournament, admin } = await setUpTournament();

    await expect(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [{ name: " ", cut: null, poolCount: 1.5, defaultFirstTo: 2 }],
      }),
    ).rejects.toThrow(InvalidInputError);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    await enterParticipants(tournament.id, 32);

    for (const actor of [organizer, outsider]) {
      await expect(
        defineStages(db, actor.id, { tournamentId: tournament.id, stages: poolsThenTop16 }),
      ).rejects.toThrow(ForbiddenError);
    }
  });

  it("is rejected once the Tournament has started", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 32);
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(
      defineStages(db, admin.id, { tournamentId: tournament.id, stages: poolsThenTop16 }),
      "TOURNAMENT_NOT_DRAFT",
    );
    expect(await db.stage.count({ where: { tournamentId: tournament.id } })).toBe(0);
  });
});
