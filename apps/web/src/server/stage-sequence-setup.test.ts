import type { DefineStagesInput } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { StagesBlockedError } from "./errors";
import { previewBracket } from "./preview";
import { setSeeds } from "./seeds";
import { setupPage } from "./setup-page";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { homeList } from "./tournament-lists";
import { tournamentPage } from "./tournament-page";
import { editTournamentSettings, publishTournament } from "./tournaments";

// Setting up any sequence of Stages (docs/specs/stage-sequences.md §4, #300): the server saves and checks
// whatever sequence it's given, and refuses to start the ones it can't run yet.

type Stages = DefineStagesInput["stages"];

const roundRobin = (name: string, over: Partial<Stages[number]> = {}): Stages[number] => ({
  name,
  format: "ROUND_ROBIN",
  cut: null,
  poolCount: 1,
  defaultFirstTo: 2,
  qualifiersPerPool: null,
  ...over,
});
const elimination = (
  name: string,
  format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION",
  over: Partial<Stages[number]> = {},
): Stages[number] => ({ name, format, cut: null, poolCount: 1, defaultFirstTo: 2, ...over });

const stagesOf = (tournamentId: string) =>
  db.stage.findMany({ where: { tournamentId }, orderBy: { position: "asc" } });

/** A Draft round robin-only Tournament with `count` Participants, seeded in the order entered. */
async function seeded(count: number, format: "ROUND_ROBIN" | "SINGLE_ELIMINATION" = "ROUND_ROBIN") {
  const setup = await setUpTournament({ format });
  const participants = await enterParticipants(setup.tournament.id, count);
  await setSeeds(db, setup.admin.id, {
    tournamentId: setup.tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  return setup;
}

describe("defineStages with any sequence", () => {
  it.each([12, 13, 14, 15])(
    "adds a Double Elimination Stage to a round robin Tournament with %i Participants, and the checks pass",
    async (count) => {
      const { tournament, admin } = await seeded(count);

      const { stages, stageCheck } = await defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [
          roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
          elimination("Bracket", "DOUBLE_ELIMINATION"),
        ],
      });

      expect(stages.map((s) => [s.format, s.cut, s.qualifiersPerPool, s.poolCount])).toEqual([
        ["ROUND_ROBIN", 6, 2, 3],
        ["DOUBLE_ELIMINATION", null, null, 1],
      ]);
      expect(stageCheck.blocked).toEqual([]);
      const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
      expect(page.formatChain).toEqual(["ROUND_ROBIN", "DOUBLE_ELIMINATION"]);
      expect(page.preset).toBe("ROUND_ROBIN_DOUBLE_ELIMINATION");
      expect(page.checklist).toMatchObject({ stagesValid: true, blocked: [] });
    },
  );

  it("saves round robin → round robin → Double Elimination, with the Cuts worked out", async () => {
    const { tournament, admin } = await seeded(13);

    const { stages, stageCheck } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
        roundRobin("Semis", { poolCount: 2, qualifiersPerPool: 2 }),
        elimination("Finals", "DOUBLE_ELIMINATION"),
      ],
    });

    expect(stages.map((s) => [s.format, s.cut, s.qualifiersPerPool])).toEqual([
      ["ROUND_ROBIN", 6, 2],
      ["ROUND_ROBIN", 4, 2],
      ["DOUBLE_ELIMINATION", null, null],
    ]);
    expect(stageCheck.blocked).toEqual([]);
    // Tournament.format is written as the first Bracket's Format (spec §9).
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).format).toBe(
      "DOUBLE_ELIMINATION",
    );
    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(page.formatChain).toEqual(["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"]);
    expect(page.preset).toBeNull();
    expect(page.bracketFormat).toBe("DOUBLE_ELIMINATION");
  });

  it("saves Single Elimination → round robin, and writes Single Elimination as the stored Format", async () => {
    const { tournament, admin } = await seeded(13, "SINGLE_ELIMINATION");

    const { stages, stageCheck } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [elimination("Bracket", "SINGLE_ELIMINATION", { cut: 8 }), roundRobin("Finals")],
    });

    expect(stages.map((s) => [s.format, s.cut])).toEqual([
      ["SINGLE_ELIMINATION", 8],
      ["ROUND_ROBIN", null],
    ]);
    expect(stageCheck.blocked).toEqual([]);
    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).formatChain).toEqual([
      "SINGLE_ELIMINATION",
      "ROUND_ROBIN",
    ]);
  });

  it("writes Single Elimination as the stored Format when there is no Bracket", async () => {
    const { tournament, admin } = await seeded(8);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [roundRobin("Pools", { poolCount: 2, qualifiersPerPool: 2 }), roundRobin("Final")],
    });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).format).toBe(
      "SINGLE_ELIMINATION",
    );
  });

  it("joins elimination Stages of one Format into one Bracket and starts a new one for the other Format", async () => {
    const { tournament, admin } = await seeded(32, "SINGLE_ELIMINATION");

    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        elimination("Top 32", "SINGLE_ELIMINATION", { cut: 16 }),
        elimination("Top 16", "SINGLE_ELIMINATION", { cut: 8 }),
        elimination("Finals", "DOUBLE_ELIMINATION"),
      ],
    });

    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).formatChain).toEqual([
      "SINGLE_ELIMINATION",
      "DOUBLE_ELIMINATION",
    ]);
  });

  it("refuses a last Stage with a Cut or more than one Pool, and a Stage with no Cut before the last", async () => {
    const { tournament, admin } = await seeded(13);
    const blockedBy = async (stages: Stages) => {
      const error = await rejectionOf(defineStages(db, admin.id, { tournamentId: tournament.id, stages }));
      expect(error).toBeInstanceOf(StagesBlockedError);
      return (error as StagesBlockedError).problems.map((p) => p.code);
    };

    expect(
      await blockedBy([
        roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
        elimination("Bracket", "DOUBLE_ELIMINATION", { cut: 4 }),
      ]),
    ).toContain("lastStageHasCut");
    expect(
      await blockedBy([
        roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
        roundRobin("Final", { poolCount: 2 }),
      ]),
    ).toContain("lastStagePools");
    expect(
      await blockedBy([roundRobin("Pools", { poolCount: 3 }), elimination("Bracket", "DOUBLE_ELIMINATION")]),
    ).toContain("invalidQualifiersPerPool");
    // Nothing was saved by any of them.
    expect((await stagesOf(tournament.id)).map((s) => s.format)).toEqual(["ROUND_ROBIN"]);
  });

  it("keeps the custom Round names with the Bracket's first Stage", async () => {
    const { tournament, admin } = await seeded(16, "SINGLE_ELIMINATION");
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      roundNames: { "winners:1": "Pools Finals" },
    });

    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        elimination("Top 16", "SINGLE_ELIMINATION", { cut: 8 }),
        elimination("Top 8", "SINGLE_ELIMINATION"),
      ],
    });

    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(page.roundNames).toEqual({ "winners:1": "Pools Finals" });
  });
});

describe("a sequence beyond the earlier shapes", () => {
  it.each([
    ["round robin → round robin → Double Elimination", "ROUND_ROBIN"],
    ["Single Elimination → round robin", "SINGLE_ELIMINATION"],
  ] as const)("%s is ready and starts", async (name, start) => {
    const { tournament, admin } = await seeded(13, start);
    const stages: Stages =
      start === "ROUND_ROBIN"
        ? [
            roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
            roundRobin("Semis", { poolCount: 2, qualifiersPerPool: 2 }),
            elimination("Finals", "DOUBLE_ELIMINATION"),
          ]
        : [elimination("Bracket", "SINGLE_ELIMINATION", { cut: 8 }), roundRobin("Finals")];
    const { stageCheck } = await defineStages(db, admin.id, { tournamentId: tournament.id, stages });
    expect(stageCheck.blocked, name).toEqual([]);

    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(page.checklist.stagesValid).toBe(true);
    expect(page.checklist.ready).toBe(true);

    const [first] = await stagesOf(tournament.id);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: first!.id, acceptWarnings: true });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe("STARTED");
  });

  it("reads on every page while in Draft, with the later Stages projected", async () => {
    const { tournament, admin } = await seeded(13);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
        roundRobin("Semis", { poolCount: 2, qualifiersPerPool: 2 }),
        elimination("Finals", "DOUBLE_ELIMINATION"),
      ],
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    expect(await previewBracket(db, admin.id, { tournamentId: tournament.id })).toMatchObject({
      status: "sequence",
      segments: [{ kind: "roundRobin" }, { kind: "roundRobin" }, { kind: "bracket" }],
    });
    const page = await tournamentPage(db, admin.id, { slug: tournament.slug });
    expect(page.formatChain).toEqual(["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"]);
    expect(page.segments.map((s) => [s.kind, s.projected])).toEqual([
      ["roundRobin", false],
      ["roundRobin", true],
      ["bracket", true],
    ]);
    expect(
      (await homeList(db)).find((e) => e.kind === "tournament" && e.tournamentId === tournament.id),
    ).toMatchObject({ formatChain: ["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"] });

    const second = await seeded(13, "SINGLE_ELIMINATION");
    await defineStages(db, second.admin.id, {
      tournamentId: second.tournament.id,
      stages: [elimination("Bracket", "SINGLE_ELIMINATION", { cut: 8 }), roundRobin("Finals")],
    });
    expect(await previewBracket(db, second.admin.id, { tournamentId: second.tournament.id })).toMatchObject({
      status: "sequence",
      segments: [{ kind: "bracket" }, { kind: "roundRobin" }],
    });
  });
});

describe("choosing a Format preset when the Stages are custom", () => {
  it("replaces them with the preset's Stages", async () => {
    const { tournament, admin } = await seeded(13);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        roundRobin("Pools", { poolCount: 3, qualifiersPerPool: 2 }),
        roundRobin("Semis", { poolCount: 2, qualifiersPerPool: 2 }),
        elimination("Finals", "DOUBLE_ELIMINATION"),
      ],
    });

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      format: "ROUND_ROBIN_SINGLE_ELIMINATION",
    });

    expect((await stagesOf(tournament.id)).map((s) => [s.name, s.format])).toEqual([
      ["Pools", "ROUND_ROBIN"],
      ["Bracket", "SINGLE_ELIMINATION"],
    ]);
    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).preset).toBe(
      "ROUND_ROBIN_SINGLE_ELIMINATION",
    );
  });
});
