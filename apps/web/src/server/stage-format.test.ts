import { DEFAULT_TIE_BREAKERS } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { reportResult } from "./matches";
import { setupPage } from "./setup-page";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { db } from "./testing/db";
import {
  createTitle,
  createUser,
  enterParticipants,
  playStage,
  setUpSeeded,
  setUpTournament,
} from "./testing/fixtures";
import { homeList } from "./tournament-lists";
import { tournamentPage } from "./tournament-page";
import { createTournament, editTournamentSettings, publishTournament } from "./tournaments";

// Round robin data model, expand half (docs/specs/round-robin.md §8, #267): the Format lives on each
// Stage and every read uses it, `Tournament.format` is only written, and round robin Matches have an
// identity of their own.

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4 = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];
const formats = ["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"] as const;

const stageFormats = async (tournamentId: string) =>
  (await db.stage.findMany({ where: { tournamentId }, orderBy: { position: "asc" } })).map((s) => s.format);

describe("a Stage's Format", () => {
  it.each(formats)("is the Tournament's for the default Stage of a new %s Tournament", async (format) => {
    const admin = await createUser("Admin");
    const title = await createTitle();

    const tournament = await createTournament(db, admin.id, {
      name: "Format test",
      titleId: title.id,
      format,
    });

    expect(tournament.format).toBe(format);
    expect(await stageFormats(tournament.id)).toEqual([format]);
  });

  it("keeps every Stage in the Format when the Stages are redefined", async () => {
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });

    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: poolsThenTop4,
    });

    expect(stages.map((s) => s.format)).toEqual(["SINGLE_ELIMINATION", "SINGLE_ELIMINATION"]);
    expect(stages.map((s) => [s.qualifiersPerPool, s.tieBreakers])).toEqual([
      [null, []],
      [null, []],
    ]);
  });

  it("changes on every Stage, and on the Tournament's own column, with the Tournament's Format", async () => {
    const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
    await defineStages(db, admin.id, { tournamentId: tournament.id, stages: poolsThenTop4 });

    const { tournament: edited } = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      format: "SINGLE_ELIMINATION",
    });

    expect(edited.format).toBe("SINGLE_ELIMINATION");
    expect(await stageFormats(tournament.id)).toEqual(["SINGLE_ELIMINATION", "SINGLE_ELIMINATION"]);
  });

  it("is read from the Stage, never from the Tournament's column", async () => {
    const { tournament, admin, organizer } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: singleStage,
    });
    // The two disagree: only the Stage may be believed.
    await db.tournament.update({ where: { id: tournament.id }, data: { format: "DOUBLE_ELIMINATION" } });

    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).preset).toBe(
      "SINGLE_ELIMINATION",
    );
    expect((await tournamentPage(db, admin.id, { slug: tournament.slug })).format).toBe("SINGLE_ELIMINATION");
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    const listed = (await homeList(db)).find(
      (e) => e.kind === "tournament" && e.tournamentId === tournament.id,
    );
    expect(listed).toMatchObject({ format: "SINGLE_ELIMINATION" });

    // Start and play it out as Single Elimination: no Losers Bracket and no Grand Finals.
    const [stage] = await db.stage.findMany({ where: { tournamentId: tournament.id } });
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stage!.id });
    await playStage(tournament.id, 1, organizer.id);
    const sides = new Set(
      (await db.match.findMany({ where: { tournamentId: tournament.id } })).map((m) => m.side),
    );
    expect([...sides]).toEqual(["WINNERS"]);
  });
});

describe.each(formats)("an existing %s Tournament", (format) => {
  it("still sets up, starts, reports and completes", async () => {
    const { tournament, admin, organizer, stageIds } = await setUpSeeded({
      format,
      count: 8,
      stages: singleStage,
    });

    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).checklist.ready).toBe(true);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
    expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
      status: "STARTED",
    });

    // Report one Match by hand, as the Match panel does, then play the rest out.
    const first = await db.match.findFirstOrThrow({
      where: { tournamentId: tournament.id, status: "READY" },
      orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
    });
    await reportResult(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: first.id,
      version: first.version,
      scoreA: 2,
      scoreB: 1,
    });
    await playStage(tournament.id, 1, organizer.id);

    expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
      status: "COMPLETED",
    });
    expect(await db.stage.findMany({ where: { tournamentId: tournament.id } })).toEqual([
      expect.objectContaining({ status: "COMPLETED", format }),
    ]);
    const placements = await db.placement.findMany({
      where: { participant: { tournamentId: tournament.id } },
    });
    expect(placements).toHaveLength(8);
    expect(placements.filter((p) => p.number === 1)).toHaveLength(1);
  });

  it("still plays through Pools into a Bracket", async () => {
    const { tournament, admin, organizer, stageIds } = await setUpSeeded({
      format,
      count: 8,
      stages: poolsThenTop4,
    });

    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
    await playStage(tournament.id, 1, organizer.id);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });
    await playStage(tournament.id, 2, organizer.id);

    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe(
      "COMPLETED",
    );
  });
});

describe("a Stage written without a Format, as the release before this one does", () => {
  it("takes its Tournament's", async () => {
    const { tournament } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });

    await db.$executeRaw`
      INSERT INTO "Stage" ("id", "tournamentId", "position", "name", "slug", "poolCount", "defaultFirstTo", "updatedAt")
      VALUES ('legacy-stage', ${tournament.id}, 2, 'Legacy', 'legacy', 1, 2, now())`;

    expect((await db.stage.findUniqueOrThrow({ where: { id: "legacy-stage" } })).format).toBe(
      "DOUBLE_ELIMINATION",
    );
  });
});

describe("a round robin Stage", () => {
  /** A Tournament whose only Stage is round robin: 2 Pools, 1 qualifier each. */
  async function roundRobinTournament(options: { pools?: number; qualifiersPerPool?: number | null } = {}) {
    const setup = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    const participants = await enterParticipants(setup.tournament.id, 4);
    await db.stage.deleteMany({ where: { tournamentId: setup.tournament.id } });
    const pools = options.pools ?? 2;
    const qualifiersPerPool = options.qualifiersPerPool === undefined ? 1 : options.qualifiersPerPool;
    const stage = await db.stage.create({
      data: {
        tournamentId: setup.tournament.id,
        position: 1,
        name: "Pools",
        slug: "pools",
        format: "ROUND_ROBIN",
        qualifiersPerPool,
        tieBreakers: [...DEFAULT_TIE_BREAKERS],
        cut: qualifiersPerPool === null ? null : pools * qualifiersPerPool,
        poolCount: pools,
        defaultFirstTo: 2,
        pools: { create: Array.from({ length: pools }, (_, i) => ({ number: i + 1 })) },
      },
      include: { pools: { orderBy: { number: "asc" } } },
    });
    return { ...setup, participants, stage, pools: stage.pools };
  }

  it("stores its Qualifiers per Pool and its Tie-breakers in order", async () => {
    const { stage } = await roundRobinTournament();

    expect(stage).toMatchObject({
      format: "ROUND_ROBIN",
      qualifiersPerPool: 1,
      tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
    });
    const reordered = await db.stage.update({
      where: { id: stage.id },
      data: { tieBreakers: ["GAMES_WON", "HEAD_TO_HEAD"] },
    });
    expect(reordered.tieBreakers).toEqual(["GAMES_WON", "HEAD_TO_HEAD"]);
  });

  it("can have a number of Pools that isn't a power of two, which elimination can't", async () => {
    const { stage } = await roundRobinTournament({ pools: 3, qualifiersPerPool: 2 });
    expect(stage).toMatchObject({ poolCount: 3, cut: 6 });

    const { tournament } = await setUpTournament();
    await expect(
      db.stage.update({
        where: { tournamentId_position: { tournamentId: tournament.id, position: 1 } },
        data: { poolCount: 3, cut: 6 },
      }),
    ).rejects.toThrow(/Stage_poolCount_power_of_two/);
  });

  it("can have no Qualifiers per Pool and no Cut when it's the only Stage", async () => {
    const { stage } = await roundRobinTournament({ pools: 1, qualifiersPerPool: null });
    expect(stage).toMatchObject({ qualifiersPerPool: null, cut: null });
  });

  it("has a Cut that's Pools × Qualifiers per Pool", async () => {
    const { stage } = await roundRobinTournament();

    await expect(db.stage.update({ where: { id: stage.id }, data: { cut: 3 } })).rejects.toThrow(
      /Stage_round_robin_cut/,
    );
    await expect(
      db.stage.update({ where: { id: stage.id }, data: { qualifiersPerPool: 0 } }),
    ).rejects.toThrow(/Stage_qualifiersPerPool_positive|Stage_round_robin_cut/);
  });

  it("lists each Tie-breaker at most once", async () => {
    const { stage } = await roundRobinTournament();

    await expect(
      db.stage.update({ where: { id: stage.id }, data: { tieBreakers: ["HEAD_TO_HEAD", "HEAD_TO_HEAD"] } }),
    ).rejects.toThrow(/Stage_tieBreakers_distinct/);
    await expect(
      db.stage.update({
        where: { id: stage.id },
        data: { tieBreakers: ["GAMES_WON", "GAME_DIFFERENCE", "GAMES_WON"] },
      }),
    ).rejects.toThrow(/Stage_tieBreakers_distinct/);
  });

  it("is the only kind of Stage with Qualifiers per Pool or Tie-breakers", async () => {
    const { tournament } = await setUpTournament();
    const where = { tournamentId_position: { tournamentId: tournament.id, position: 1 } };

    await expect(db.stage.update({ where, data: { qualifiersPerPool: 1 } })).rejects.toThrow(
      /Stage_round_robin_only_columns/,
    );
    await expect(db.stage.update({ where, data: { tieBreakers: ["HEAD_TO_HEAD"] } })).rejects.toThrow(
      /Stage_round_robin_only_columns/,
    );
  });
});

describe("a round robin Match's identity", () => {
  async function setUp() {
    const setup = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    const participants = await enterParticipants(setup.tournament.id, 4);
    await db.stage.deleteMany({ where: { tournamentId: setup.tournament.id } });
    const stage = await db.stage.create({
      data: {
        tournamentId: setup.tournament.id,
        position: 1,
        name: "Pools",
        slug: "pools",
        format: "ROUND_ROBIN",
        qualifiersPerPool: 1,
        tieBreakers: [...DEFAULT_TIE_BREAKERS],
        cut: 2,
        poolCount: 2,
        defaultFirstTo: 2,
        pools: { create: [{ number: 1 }, { number: 2 }] },
      },
      include: { pools: { orderBy: { number: "asc" } } },
    });
    const [a, b, c, d] = participants.map((p) => p.id) as [string, string, string, string];
    const match = (poolId: string, side: "ROUND_ROBIN" | "WINNERS", round: number, position: number) =>
      db.match.create({
        data: {
          tournamentId: setup.tournament.id,
          poolId,
          // A Bracket Match has a Bracket (a Stage): this one stands in for it.
          ...(side === "WINNERS" && { bracketId: stage.id }),
          side,
          round,
          position,
          participantAId: a,
          participantBId: b,
          status: "READY",
          firstTo: 2,
        },
      });
    return { ...setup, stage, pools: stage.pools, ids: { a, b, c, d }, match };
  }

  it("is (Pool, Round, position): Pools can use the same Rounds and positions", async () => {
    const { pools, match } = await setUp();

    await match(pools[0]!.id, "ROUND_ROBIN", 1, 1);
    await match(pools[1]!.id, "ROUND_ROBIN", 1, 1);
    await match(pools[0]!.id, "ROUND_ROBIN", 1, 2);
    await match(pools[0]!.id, "ROUND_ROBIN", 2, 1);
  });

  it("is refused for a second Match at the same place in the same Pool", async () => {
    const { pools, match } = await setUp();
    await match(pools[0]!.id, "ROUND_ROBIN", 1, 1);

    await expect(match(pools[0]!.id, "ROUND_ROBIN", 1, 1)).rejects.toThrow(/Match_round_robin_position_key/);
  });

  it("doesn't clash with Bracket positions, and Bracket Matches keep (Bracket, side, Round, position)", async () => {
    const { pools, match } = await setUp();

    await match(pools[0]!.id, "ROUND_ROBIN", 1, 1);
    await match(pools[0]!.id, "WINNERS", 1, 1);
    await match(pools[1]!.id, "ROUND_ROBIN", 1, 1);

    await expect(match(pools[1]!.id, "WINNERS", 1, 1)).rejects.toThrow(
      /Match_bracketId_side_round_position_key/,
    );
  });

  it("is looked up by Pool, Round and position", async () => {
    const { pools, match } = await setUp();
    const wanted = await match(pools[1]!.id, "ROUND_ROBIN", 3, 2);
    await match(pools[0]!.id, "ROUND_ROBIN", 3, 2);

    const found = await db.match.findUniqueOrThrow({
      where: { poolId_round_position: { poolId: pools[1]!.id, round: 3, position: 2 } },
    });

    expect(found.id).toBe(wanted.id);
  });
});
