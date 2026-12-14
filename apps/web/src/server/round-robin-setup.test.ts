import { describe, expect, it } from "vitest";
import { FORMAT_NAMES, type TournamentFormat } from "@tournamentarc/shared";
import { StagesBlockedError, StageWarningsNotAcceptedError } from "./errors";
import { matchPanel } from "./match-panel";
import { matchQueue } from "./match-queue";
import { addParticipant, removeParticipant } from "./participants";
import { participantPanel, participantsList } from "./participant-panel";
import { previewBracket } from "./preview";
import { setSeeds } from "./seeds";
import { setupPage } from "./setup-page";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { homeList } from "./tournament-lists";
import { tournamentPage } from "./tournament-page";
import { createTournament, editTournamentSettings, publishTournament } from "./tournaments";

// Round robin Stage setup (docs/specs/round-robin.md §3, §4.1, #268): creating a round robin Tournament,
// the Stage and its Tie-breakers, Seeds, the checks, and Start.

const stagesOf = (tournamentId: string) =>
  db.stage.findMany({ where: { tournamentId }, orderBy: { position: "asc" } });

/** A round robin-only Draft Tournament with `count` Participants, seeded in the order entered. */
async function roundRobinOnly(count: number) {
  const setup = await setUpTournament({ format: "ROUND_ROBIN" });
  const participants = await enterParticipants(setup.tournament.id, count);
  await setSeeds(db, setup.admin.id, {
    tournamentId: setup.tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  const [stage] = await stagesOf(setup.tournament.id);
  return { ...setup, participants, stage: stage! };
}

const pools = (stage: { name: string; defaultFirstTo: number; poolCount: number }, extra = {}) => ({
  name: stage.name,
  cut: null,
  poolCount: stage.poolCount,
  defaultFirstTo: stage.defaultFirstTo,
  ...extra,
});

describe("creating a Tournament in a round robin Format", () => {
  it("starts with one Pools Stage: 1 Pool, the Title's First To, the default Tie-breakers", async () => {
    const { tournament, title } = await setUpTournament({ format: "ROUND_ROBIN" });

    expect(tournament.format).toBe("ROUND_ROBIN");
    expect(await stagesOf(tournament.id)).toEqual([
      expect.objectContaining({
        position: 1,
        name: "Pools",
        slug: "pools",
        format: "ROUND_ROBIN",
        cut: null,
        qualifiersPerPool: null,
        poolCount: 1,
        defaultFirstTo: title.defaultFirstTo,
        tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
      }),
    ]);
    expect(await db.pool.count({ where: { stage: { tournamentId: tournament.id } } })).toBe(1);
  });

  it.each(["ROUND_ROBIN_SINGLE_ELIMINATION", "ROUND_ROBIN_DOUBLE_ELIMINATION"] as const)(
    "%s also gets a Bracket Stage with no Cut",
    async (format) => {
      const { tournament, title } = await setUpTournament({ format });
      const elimination = format.endsWith("SINGLE_ELIMINATION") ? "SINGLE_ELIMINATION" : "DOUBLE_ELIMINATION";

      expect(tournament.format).toBe(elimination);
      expect(await stagesOf(tournament.id)).toEqual([
        expect.objectContaining({
          name: "Pools",
          format: "ROUND_ROBIN",
          poolCount: 1,
          qualifiersPerPool: 2,
          cut: 2,
          defaultFirstTo: title.defaultFirstTo,
        }),
        expect.objectContaining({
          name: "Bracket",
          slug: "bracket",
          format: elimination,
          cut: null,
          poolCount: 1,
          qualifiersPerPool: null,
          tieBreakers: [],
        }),
      ]);
    },
  );

  it("leaves elimination Tournaments with their one Bracket Stage", async () => {
    const { tournament } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });

    expect(await stagesOf(tournament.id)).toEqual([
      expect.objectContaining({ name: "Bracket", format: "DOUBLE_ELIMINATION", cut: null, tieBreakers: [] }),
    ]);
  });
});

describe("the Format names (spec §2.1)", () => {
  it.each(Object.entries(FORMAT_NAMES) as [TournamentFormat, string][])(
    "shows %s as %s on the Tournament page, the setup read and Home",
    async (format, name) => {
      const { tournament, admin } = await setUpTournament({ format });
      await publishTournament(db, admin.id, { tournamentId: tournament.id });

      expect(FORMAT_NAMES[format]).toBe(name);
      expect((await tournamentPage(db, admin.id, { slug: tournament.slug })).format).toBe(format);
      expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).format).toBe(format);
      expect(
        (await homeList(db)).find((e) => e.kind === "tournament" && e.tournamentId === tournament.id),
      ).toMatchObject({ format });
    },
  );

  it("are the five from the spec", () => {
    expect(Object.values(FORMAT_NAMES)).toEqual([
      "Single Elimination",
      "Double Elimination",
      "Round robin",
      "Round robin → Single Elimination",
      "Round robin → Double Elimination",
    ]);
  });
});

describe("changing the Format in Draft", () => {
  const change = (tournamentId: string, adminId: string, format: TournamentFormat) =>
    editTournamentSettings(db, adminId, { tournamentId, format });

  it("rebuilds the Stages as round robin's defaults when changing to round robin", async () => {
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    const { tournament: edited, stageCheck } = await change(tournament.id, admin.id, "ROUND_ROBIN");

    expect(edited.format).toBe("ROUND_ROBIN");
    expect(stageCheck).not.toBeNull();
    expect(await stagesOf(tournament.id)).toEqual([
      expect.objectContaining({ name: "Pools", format: "ROUND_ROBIN", poolCount: 1, cut: null }),
    ]);
  });

  it("rebuilds the Stages as a Bracket Stage when changing back to elimination", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN" });

    const { tournament: edited } = await change(tournament.id, admin.id, "DOUBLE_ELIMINATION");

    expect(edited.format).toBe("DOUBLE_ELIMINATION");
    expect(await stagesOf(tournament.id)).toEqual([
      expect.objectContaining({ name: "Bracket", format: "DOUBLE_ELIMINATION", tieBreakers: [] }),
    ]);
  });

  it("rebuilds when a Bracket is added to or removed from the round robin Stage", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN" });

    await change(tournament.id, admin.id, "ROUND_ROBIN_SINGLE_ELIMINATION");
    expect((await stagesOf(tournament.id)).map((s) => s.format)).toEqual([
      "ROUND_ROBIN",
      "SINGLE_ELIMINATION",
    ]);

    await change(tournament.id, admin.id, "ROUND_ROBIN");
    expect((await stagesOf(tournament.id)).map((s) => s.format)).toEqual(["ROUND_ROBIN"]);
  });

  it("keeps the Stages when only the Bracket's Format changes", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN_SINGLE_ELIMINATION" });
    const [pools] = await stagesOf(tournament.id);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        {
          name: "Groups",
          cut: null,
          poolCount: 2,
          qualifiersPerPool: 2,
          defaultFirstTo: 4,
          tieBreakers: ["GAMES_WON"],
        },
        { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    await change(tournament.id, admin.id, "ROUND_ROBIN_DOUBLE_ELIMINATION");

    expect(await stagesOf(tournament.id)).toEqual([
      expect.objectContaining({
        id: expect.not.stringMatching(pools!.id),
        name: "Groups",
        format: "ROUND_ROBIN",
        poolCount: 2,
        defaultFirstTo: 4,
        tieBreakers: ["GAMES_WON"],
      }),
      expect.objectContaining({ name: "Bracket", format: "DOUBLE_ELIMINATION" }),
    ]);
  });

  it("is refused once the Tournament has started", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(4);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stage.id });

    await expectRuleViolation(change(tournament.id, admin.id, "SINGLE_ELIMINATION"), "TOURNAMENT_NOT_DRAFT");
  });
});

describe("defining a round robin Stage", () => {
  it("saves the name, First To and the Tie-breakers in the Admin's order", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);

    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        {
          ...pools(stage),
          name: "Round robin",
          defaultFirstTo: 3,
          tieBreakers: ["GAMES_WON", "HEAD_TO_HEAD"],
        },
      ],
    });

    expect(stages).toEqual([
      expect.objectContaining({
        name: "Round robin",
        slug: "round-robin",
        defaultFirstTo: 3,
        tieBreakers: ["GAMES_WON", "HEAD_TO_HEAD"],
      }),
    ]);
    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(page.stages[0]).toMatchObject({
      format: "ROUND_ROBIN",
      tieBreakers: ["GAMES_WON", "HEAD_TO_HEAD"],
      qualifiersPerPool: null,
      cut: null,
    });
  });

  it("allows removing every Tie-breaker, leaving Seed alone", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);

    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ ...pools(stage), tieBreakers: [] }],
    });

    expect(stages[0]!.tieBreakers).toEqual([]);
  });

  it("keeps the Tie-breakers when none are given", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ ...pools(stage), tieBreakers: ["GAME_DIFFERENCE"] }],
    });

    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ ...pools(stage), name: "Renamed" }],
    });

    expect(stages[0]).toMatchObject({ name: "Renamed", tieBreakers: ["GAME_DIFFERENCE"] });
  });

  it("rejects a Tie-breaker listed twice, and saves nothing", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);

    const error = await rejectionOf(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [{ ...pools(stage), tieBreakers: ["GAMES_WON", "GAMES_WON"] }],
      }),
    );

    expect(error).toBeInstanceOf(StagesBlockedError);
    expect((error as StagesBlockedError).problems.map((p) => p.code)).toContain("invalidTieBreakers");
    expect((await stagesOf(tournament.id))[0]!.tieBreakers).toEqual([
      "HEAD_TO_HEAD",
      "GAME_DIFFERENCE",
      "GAMES_WON",
    ]);
  });

  it("rejects more than one Pool or Stage in a round robin-only Tournament", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);

    const manyPools = await rejectionOf(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [{ ...pools(stage), poolCount: 2 }],
      }),
    );
    expect((manyPools as StagesBlockedError).problems.map((p) => p.code)).toContain("roundRobinOnlyPools");

    await expectRuleViolation(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [pools(stage), { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
      }),
      "STAGES_BLOCKED",
    );
  });

  it("rejects an invalid First To", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);

    const error = await rejectionOf(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [{ ...pools(stage), defaultFirstTo: 0 }],
      }),
    );

    expect((error as StagesBlockedError).problems.map((p) => p.code)).toContain("invalidFirstTo");
  });

  it("ignores First To overrides: a round robin Stage has none", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(5);

    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ ...pools(stage), firstToOverrides: [{ top: 2, firstTo: 5 }] }],
    });

    expect(await db.firstToOverride.count({ where: { stage: { tournamentId: tournament.id } } })).toBe(0);
  });

  it("works out a Cut from Pools × Qualifiers per Pool when a Bracket follows", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN_SINGLE_ELIMINATION" });

    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 99, poolCount: 4, qualifiersPerPool: 2, defaultFirstTo: 2 },
        { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    expect(stages[0]).toMatchObject({ cut: 8, poolCount: 4, qualifiersPerPool: 2 });
    expect(stages[0]!.format).toBe("ROUND_ROBIN");
    expect(stages[1]!.format).toBe("SINGLE_ELIMINATION");
  });

  it("rejects a round robin Stage with a Bracket that has no Qualifiers per Pool", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN_SINGLE_ELIMINATION" });

    const error = await rejectionOf(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [
          { name: "Pools", cut: null, poolCount: 2, qualifiersPerPool: 0, defaultFirstTo: 2 },
          { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 },
        ],
      }),
    );

    expect((error as StagesBlockedError).problems.map((p) => p.code)).toContain("invalidQualifiersPerPool");
  });
});

describe("the checks as Participants are entered (spec §3.3)", () => {
  const checkAfter = async (count: number) => {
    const { tournament, admin } = await roundRobinOnly(count);
    return (await setupPage(db, admin.id, { tournamentId: tournament.id })).checklist;
  };

  it.each([0, 1, 2])("blocks %s Participants: a Pool needs 3", async (count) => {
    const checklist = await checkAfter(count);
    expect(checklist.ready).toBe(false);
    if (count > 0) {
      expect(checklist.blocked.map((p) => p.code)).toEqual(["roundRobinPoolTooSmall"]);
    }
  });

  it.each([3, 4, 5, 6])("is ready with %s Participants and no warnings", async (count) => {
    const checklist = await checkAfter(count);
    expect(checklist).toMatchObject({ ready: true, blocked: [], warnings: [], startBlock: null });
  });

  it.each([7, 8])("is ready with %s Participants but warns that the Pool is long", async (count) => {
    const checklist = await checkAfter(count);
    expect(checklist.ready).toBe(true);
    expect(checklist.blocked).toEqual([]);
    expect(checklist.warnings.map((p) => p.code)).toEqual(["roundRobinPoolLong"]);
  });

  it("blocks 9 Participants: a Pool has at most 8", async () => {
    const checklist = await checkAfter(9);
    expect(checklist.ready).toBe(false);
    expect(checklist.blocked.map((p) => p.code)).toEqual(["roundRobinPoolTooLarge"]);
  });

  it("reruns as Participants are added and removed", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN" });
    const add = (n: number) =>
      addParticipant(db, admin.id, {
        tournamentId: tournament.id,
        player: { name: `Player ${n}` },
        entryName: `P${n}`,
      });

    for (let n = 1; n <= 8; n++) await add(n);
    const ninth = await add(9);
    expect(ninth.stageCheck?.blocked.map((p) => p.code)).toEqual(["roundRobinPoolTooLarge"]);

    const removed = await removeParticipant(db, admin.id, {
      tournamentId: tournament.id,
      participantId: ninth.participant.id,
    });
    expect(removed.stageCheck?.blocked).toEqual([]);
    expect(removed.stageCheck?.warnings.map((p) => p.code)).toEqual(["roundRobinPoolLong"]);
  });
});

describe("Seeds in a round robin Tournament", () => {
  it("are given as in any other, and nothing about them stops the checks", async () => {
    const { tournament, admin, participants } = await roundRobinOnly(5);
    const reversed = [...participants].reverse();

    await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: reversed.map((p) => p.id) });

    const page = await setupPage(db, admin.id, { tournamentId: tournament.id });
    expect(page.participants.map((p) => [p.participantId, p.seed])).toEqual(
      reversed.map((p, i) => [p.id, i + 1]),
    );
    expect(page.checklist.seedsComplete).toBe(true);
  });
});

describe("the projected Pools", () => {
  it("lists the Participants snaked into the Pool and its Rounds", async () => {
    const { tournament, admin } = await roundRobinOnly(4);

    const preview = await previewBracket(db, admin.id, { tournamentId: tournament.id });

    if (preview.status !== "roundRobin")
      throw new Error(`expected a round robin preview, got ${preview.status}`);
    expect(preview.pools).toHaveLength(1);
    expect(preview.pools[0]!.participants.map((p) => p.seed)).toEqual([1, 2, 3, 4]);
    expect(preview.pools[0]!.rounds).toHaveLength(3);
    expect(preview.pools[0]!.rounds.flatMap((r) => r.matches)).toHaveLength(6);
  });

  it("shows no Pools while the checks block them", async () => {
    const { tournament, admin } = await roundRobinOnly(9);

    const preview = await previewBracket(db, admin.id, { tournamentId: tournament.id });

    expect(preview).toMatchObject({ status: "roundRobin", pools: [] });
  });
});

describe("starting a round robin Stage (spec §4.1)", () => {
  const start = (tournamentId: string, adminId: string, stageId: string, acceptWarnings = false) =>
    startStage(db, adminId, { tournamentId, stageId, acceptWarnings });

  it.each([
    [3, 3],
    [4, 6],
    [5, 10],
    [6, 15],
    [8, 28],
  ])("creates N×(N−1)/2 Ready Matches: %s Participants, %s Matches", async (count, matches) => {
    const { tournament, admin, stage } = await roundRobinOnly(count);

    // 7 and 8 Participants warn that the Pool is long: the Admin accepts it.
    const result = await start(tournament.id, admin.id, stage.id, count > 6);

    expect(result.matches).toHaveLength(matches);
    const stored = await db.match.findMany({ where: { tournamentId: tournament.id } });
    expect(stored).toHaveLength(matches);
    expect(stored.every((m) => m.status === "READY" && m.side === "ROUND_ROBIN")).toBe(true);
    expect(stored.every((m) => m.participantAId && m.participantBId)).toBe(true);
    expect(await db.stage.findUniqueOrThrow({ where: { id: stage.id } })).toMatchObject({
      status: "STARTED",
    });
    expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
      status: "STARTED",
      published: true,
    });
  });

  it("makes every pairing once, with the higher Seed as Participant A and the Stage's First To", async () => {
    const { tournament, admin, stage, participants } = await roundRobinOnly(5);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ ...pools(stage), defaultFirstTo: 3 }],
    });

    const [current] = await stagesOf(tournament.id);
    await start(tournament.id, admin.id, current!.id);

    const matches = await db.match.findMany({ where: { tournamentId: tournament.id } });
    const seedOf = new Map(participants.map((p, i) => [p.id, i + 1]));
    const pairs = matches.map((m): [number, number] => [
      seedOf.get(m.participantAId!)!,
      seedOf.get(m.participantBId!)!,
    ]);
    expect(pairs.every(([a, b]) => a < b)).toBe(true);
    expect(new Set(pairs.map(([a, b]) => `${a}-${b}`)).size).toBe(10);
    expect(matches.every((m) => m.firstTo === 3)).toBe(true);
    // Each Round has everyone at most once, and an odd Pool has 5 Rounds.
    expect(new Set(matches.map((m) => m.round))).toEqual(new Set([1, 2, 3, 4, 5]));
  });

  it("is blocked with 9 Participants, and creates nothing", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(9);

    const error = await rejectionOf(start(tournament.id, admin.id, stage.id, true));

    expect(error).toBeInstanceOf(StagesBlockedError);
    expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(0);
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe("DRAFT");
  });

  it("is blocked with 2 Participants", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(2);

    expect(await rejectionOf(start(tournament.id, admin.id, stage.id))).toBeInstanceOf(StagesBlockedError);
  });

  it("needs the Admin to accept the long Pool warning with 7 Participants", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(7);

    expect(await rejectionOf(start(tournament.id, admin.id, stage.id))).toBeInstanceOf(
      StageWarningsNotAcceptedError,
    );
    const result = await start(tournament.id, admin.id, stage.id, true);

    expect(result.matches).toHaveLength(21);
    expect(result.acceptedWarnings.map((w) => w.code)).toEqual(["roundRobinPoolLong"]);
  });

  it("needs every Participant seeded", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(4);
    await db.participant.updateMany({ where: { tournamentId: tournament.id }, data: { seed: null } });

    await expectRuleViolation(start(tournament.id, admin.id, stage.id), "PARTICIPANTS_UNSEEDED");
  });

  it("can't start twice", async () => {
    const { tournament, admin, stage } = await roundRobinOnly(4);
    await start(tournament.id, admin.id, stage.id);

    await expectRuleViolation(start(tournament.id, admin.id, stage.id), "STAGE_NOT_DRAFT");
    expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(6);
  });

  it("locks the Participants, Seeds, Stages, Tie-breakers and Format", async () => {
    const { tournament, admin, stage, participants } = await roundRobinOnly(4);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ ...pools(stage), tieBreakers: ["GAMES_WON", "GAME_DIFFERENCE"] }],
    });
    // Saving the Stages makes new ones.
    const [saved] = await stagesOf(tournament.id);
    await start(tournament.id, admin.id, saved!.id);

    await expectRuleViolation(
      defineStages(db, admin.id, {
        tournamentId: tournament.id,
        stages: [{ ...pools(stage), tieBreakers: ["HEAD_TO_HEAD"] }],
      }),
      "TOURNAMENT_NOT_DRAFT",
    );
    await expectRuleViolation(
      setSeeds(db, admin.id, {
        tournamentId: tournament.id,
        participantIds: [...participants].reverse().map((p) => p.id),
      }),
      "TOURNAMENT_NOT_DRAFT",
    );
    await expectRuleViolation(
      addParticipant(db, admin.id, { tournamentId: tournament.id, player: { name: "Late" }, entryName: "L" }),
      "TOURNAMENT_NOT_DRAFT",
    );
    await expectRuleViolation(
      editTournamentSettings(db, admin.id, { tournamentId: tournament.id, format: "DOUBLE_ELIMINATION" }),
      "TOURNAMENT_NOT_DRAFT",
    );
    expect((await stagesOf(tournament.id))[0]!.tieBreakers).toEqual(["GAMES_WON", "GAME_DIFFERENCE"]);
  });

  it("snakes a larger Tournament into Pools: 8 Participants in 2 Pools of 4", async () => {
    const setup = await setUpTournament({ format: "ROUND_ROBIN_SINGLE_ELIMINATION" });
    const participants = await enterParticipants(setup.tournament.id, 8);
    await defineStages(db, setup.admin.id, {
      tournamentId: setup.tournament.id,
      stages: [
        { name: "Pools", cut: null, poolCount: 2, qualifiersPerPool: 2, defaultFirstTo: 2 },
        { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    await setSeeds(db, setup.admin.id, {
      tournamentId: setup.tournament.id,
      participantIds: participants.map((p) => p.id),
    });
    const [poolsStage] = await stagesOf(setup.tournament.id);

    const page = await setupPage(db, setup.admin.id, { tournamentId: setup.tournament.id });
    expect(page.checklist.blocked).toEqual([]);
    // The Bracket can't be built from Qualifiers yet (#272), so Start says so instead of half-building it.
    expect(page.checklist.ready).toBe(false);
    expect(page.checklist.startBlock).toMatch(/isn't available yet/);
    await expectRuleViolation(
      startStage(db, setup.admin.id, { tournamentId: setup.tournament.id, stageId: poolsStage!.id }),
      "BRACKET_AFTER_ROUND_ROBIN_NOT_BUILT",
    );
    expect(await db.match.count({ where: { tournamentId: setup.tournament.id } })).toBe(0);
  });
});

describe("after a round robin Tournament has started", () => {
  async function started(count: number) {
    const setup = await roundRobinOnly(count);
    await startStage(db, setup.admin.id, {
      tournamentId: setup.tournament.id,
      stageId: setup.stage.id,
      acceptWarnings: true,
    });
    return setup;
  }

  it("lists all 21 Ready Matches of 7 Participants in the Match queue, earliest Round first", async () => {
    const { tournament, organizer } = await started(7);

    const queue = await matchQueue(db, organizer.id, { tournamentId: tournament.id });

    expect(queue).toHaveLength(21);
    expect(queue.every((r) => r.status === "READY" && r.side === "ROUND_ROBIN")).toBe(true);
    expect(queue.map((r) => r.round)).toEqual([...queue.map((r) => r.round)].sort((a, b) => a - b));
    expect(queue[0]).toMatchObject({ roundName: "Round 1", stageName: "Pools", poolNumber: 1 });
    expect(new Set(queue.map((r) => r.roundName))).toEqual(
      new Set(["Round 1", "Round 2", "Round 3", "Round 4", "Round 5", "Round 6", "Round 7"]),
    );
  });

  it("opens a Match in the Match panel, naming its Round", async () => {
    const { tournament, organizer } = await started(4);
    const match = await db.match.findFirstOrThrow({ where: { tournamentId: tournament.id } });

    const panel = await matchPanel(db, organizer.id, { tournamentId: tournament.id, matchId: match.id });

    expect(panel).toMatchObject({ side: "ROUND_ROBIN", roundName: `Round ${match.round}`, status: "READY" });
  });

  it("still reads on every page and list", async () => {
    const { tournament, admin, organizer, participants } = await started(4);

    const page = await tournamentPage(db, admin.id, { slug: tournament.slug });
    expect(page).toMatchObject({ format: "ROUND_ROBIN", status: "STARTED", blocked: [] });
    expect(page.stages.map((s) => s.name)).toEqual(["Pools"]);
    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).stages[0]).toMatchObject({
      format: "ROUND_ROBIN",
    });
    expect(await participantsList(db, organizer.id, { tournamentId: tournament.id })).toBeDefined();
    expect(
      await participantPanel(db, organizer.id, {
        tournamentId: tournament.id,
        participantId: participants[0]!.id,
      }),
    ).toMatchObject({ tournamentStatus: "STARTED" });
    const listed = (await homeList(db)).find(
      (e) => e.kind === "tournament" && e.tournamentId === tournament.id,
    );
    expect(listed).toMatchObject({ format: "ROUND_ROBIN", status: "STARTED" });
  });
});
