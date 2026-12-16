import { describe, expect, it } from "vitest";
import { callMatch, reportResult } from "./matches";
import { roundNaming } from "./round-names";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { db } from "./testing/db";
import { enterParticipants, setUpSeeded, setUpTournament } from "./testing/fixtures";
import { editTournamentSettings } from "./tournaments";

// A Bracket Match is identified by (Bracket, side, Round, position), where the Bracket is the Stage that
// starts it, and custom Round names belong to the Bracket too (docs/specs/stage-sequences.md §9, #299).

/**
 * A Tournament with two Brackets, which no operation makes yet: Single Elimination, then Double
 * Elimination. Written directly, as Stages in play order, each with one Pool.
 */
async function twoBrackets() {
  const setup = await setUpTournament({ format: "SINGLE_ELIMINATION" });
  await db.stage.deleteMany({ where: { tournamentId: setup.tournament.id } });
  const make = (position: number, format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION", cut: number | null) =>
    db.stage.create({
      data: {
        tournamentId: setup.tournament.id,
        position,
        name: `Stage ${position}`,
        slug: `stage-${position}`,
        format,
        cut,
        poolCount: 1,
        defaultFirstTo: 2,
        pools: { create: { number: 1 } },
      },
      include: { pools: true },
    });
  const first = await make(1, "SINGLE_ELIMINATION", 4);
  const second = await make(2, "DOUBLE_ELIMINATION", null);
  const [a, b] = await enterParticipants(setup.tournament.id, 2);
  const match = (
    stage: typeof first,
    side: "WINNERS" | "LOSERS" | "GRAND_FINALS" | "ROUND_ROBIN",
    round: number,
    position: number,
    bracketId: string | null = stage.id,
  ) =>
    db.match.create({
      data: {
        tournamentId: setup.tournament.id,
        poolId: stage.pools[0]!.id,
        bracketId,
        side,
        round,
        position,
        participantAId: a!.id,
        participantBId: b!.id,
        status: "READY",
        firstTo: 2,
      },
    });
  return { ...setup, first, second, match };
}

describe("a Bracket Match's identity", () => {
  it("lets two Brackets of one Tournament have Matches at the same side, Round and position", async () => {
    const { tournament, first, second, match } = await twoBrackets();

    const inFirst = await match(first, "WINNERS", 1, 1);
    const inSecond = await match(second, "WINNERS", 1, 1);
    await match(first, "LOSERS", 1, 1);
    await match(second, "LOSERS", 1, 1);
    await match(first, "GRAND_FINALS", 1, 1);
    await match(second, "GRAND_FINALS", 1, 1);

    expect(inFirst.id).not.toBe(inSecond.id);
    const found = await db.match.findMany({ where: { tournamentId: tournament.id, side: "WINNERS" } });
    expect(found.map((m) => m.bracketId).sort()).toEqual([first.id, second.id].sort());
    // Each is found by its own Bracket.
    await expect(
      db.match.findUniqueOrThrow({
        where: {
          bracketId_side_round_position: { bracketId: second.id, side: "WINNERS", round: 1, position: 1 },
        },
      }),
    ).resolves.toMatchObject({ id: inSecond.id });
  });

  it("is still refused for a second Match at the same place in the same Bracket", async () => {
    const { first, second, match } = await twoBrackets();
    await match(first, "WINNERS", 2, 3);

    await expect(match(first, "WINNERS", 2, 3)).rejects.toThrow(/Match_bracketId_side_round_position_key/);
    // Even from another Pool of it (here the Bracket's other Stage's Pool stands in for one).
    await expect(
      db.match.create({
        data: {
          tournamentId: first.tournamentId,
          poolId: second.pools[0]!.id,
          bracketId: first.id,
          side: "WINNERS",
          round: 2,
          position: 3,
          status: "PENDING",
          firstTo: 2,
        },
      }),
    ).rejects.toThrow(/Match_bracketId_side_round_position_key/);
  });

  it("is (Pool, Round, position) for a round robin Match, which has no Bracket", async () => {
    const { first, match } = await twoBrackets();

    await match(first, "ROUND_ROBIN", 1, 1, null);
    await expect(match(first, "ROUND_ROBIN", 1, 1, null)).rejects.toThrow(/Match_round_robin_position_key/);
    // A round robin Match can't have a Bracket (a Bracket Match without one is given the first, see below).
    await expect(match(first, "ROUND_ROBIN", 1, 6, first.id)).rejects.toThrow(/Match_bracket_by_side/);
  });

  it("is filled with the Tournament's first Bracket when a Match is inserted without one", async () => {
    // What the release before this one does: it has no Bracket column.
    const { tournament, first, second } = await twoBrackets();

    const old = await db.$queryRaw<{ bracketId: string }[]>`
      INSERT INTO "Match" ("id", "tournamentId", "poolId", "side", "round", "position", "firstTo", "updatedAt")
      VALUES ('old-' || ${tournament.id}, ${tournament.id}, ${second.pools[0]!.id}, 'WINNERS', 9, 9, 2, now())
      RETURNING "bracketId"`;

    expect(old[0]!.bracketId).toBe(first.id);
  });

  it("goes with its Bracket when the Stage is deleted", async () => {
    const { tournament, first, second, match } = await twoBrackets();
    await match(first, "WINNERS", 1, 1);
    await match(second, "WINNERS", 1, 1);

    await db.stage.delete({ where: { id: second.id } });

    const left = await db.match.findMany({ where: { tournamentId: tournament.id } });
    expect(left.map((m) => m.bracketId)).toEqual([first.id]);
  });
});

describe("the Bracket of the Matches the app creates", () => {
  it("is the Bracket's first Stage, for every Stage of an elimination Tournament", async () => {
    const { tournament, admin, organizer, stageIds } = await setUpSeeded({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
    const ready = await db.match.findMany({ where: { tournamentId: tournament.id, status: "READY" } });
    await callMatch(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: ready[0]!.id,
      version: ready[0]!.version,
    });
    const winnerSide = ready[0]!;
    await reportResult(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: winnerSide.id,
      version: winnerSide.version + 1,
      scoreA: 2,
      scoreB: 0,
    });

    const rows = await db.match.findMany({ where: { tournamentId: tournament.id } });
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.bracketId).toBe(stageIds[0]);
  });

  it("is the Bracket's Stage after the round robin Stage, and none for a round robin Match", async () => {
    const setup = await setUpTournament({ format: "ROUND_ROBIN_DOUBLE_ELIMINATION" });
    const { tournament, admin, organizer } = setup;
    const participants = await enterParticipants(tournament.id, 6);
    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: null, poolCount: 2, qualifiersPerPool: 2, defaultFirstTo: 2 },
        { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 },
      ],
    });
    await setSeeds(db, admin.id, {
      tournamentId: tournament.id,
      participantIds: participants.map((p) => p.id),
    });
    await startStage(db, admin.id, {
      tournamentId: tournament.id,
      stageId: stages[0]!.id,
      acceptWarnings: true,
    });
    const seed = new Map(participants.map((p, i) => [p.id, i + 1]));
    // Play every Pool Match, the higher Seed winning.
    for (;;) {
      const next = await db.match.findFirst({ where: { tournamentId: tournament.id, status: "READY" } });
      if (!next) break;
      const aWins = seed.get(next.participantAId!)! < seed.get(next.participantBId!)!;
      await reportResult(db, organizer.id, {
        tournamentId: tournament.id,
        matchId: next.id,
        version: next.version,
        scoreA: aWins ? 2 : 0,
        scoreB: aWins ? 0 : 2,
      });
    }
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stages[1]!.id });

    const rows = await db.match.findMany({ where: { tournamentId: tournament.id } });
    const roundRobin = rows.filter((m) => m.side === "ROUND_ROBIN");
    const bracket = rows.filter((m) => m.side !== "ROUND_ROBIN");
    expect(roundRobin.length).toBeGreaterThan(0);
    expect(bracket.length).toBeGreaterThan(0);
    for (const m of roundRobin) expect(m.bracketId).toBeNull();
    for (const m of bracket) expect(m.bracketId).toBe(stages[1]!.id);
  });
});

describe("custom Round names", () => {
  it("are kept on the Bracket's first Stage, and read from it", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      roundNames: { "winners:1": "Pools Opener" },
    });

    const stages = await db.stage.findMany({
      where: { tournamentId: tournament.id },
      orderBy: { position: "asc" },
    });
    expect(stages[0]!.roundNames).toEqual({
      format: "doubleElimination",
      size: 8,
      names: { "winners:1": "Pools Opener" },
    });
    expect(stages[1]!.roundNames).toBeNull();
    expect(stages[0]!.id).toBe(stageIds[0]);
    expect((await roundNaming(db, tournament.id)).get(stageIds[0]!)!.custom).toEqual({
      "winners:1": "Pools Opener",
    });

    await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, roundNames: {} });
    expect((await db.stage.findUniqueOrThrow({ where: { id: stageIds[0]! } })).roundNames).toBeNull();
    expect((await roundNaming(db, tournament.id)).get(stageIds[0]!)!.custom).toEqual({});
  });

  it("belong to the Bracket Stage after a round robin Stage, not the round robin one", async () => {
    const { tournament, admin } = await setUpTournament({ format: "ROUND_ROBIN_DOUBLE_ELIMINATION" });
    await enterParticipants(tournament.id, 6);

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      roundNames: { "winners:1": "Bracket Opener" },
    });

    const stages = await db.stage.findMany({
      where: { tournamentId: tournament.id },
      orderBy: { position: "asc" },
    });
    expect(stages.map((s) => s.format)).toEqual(["ROUND_ROBIN", "DOUBLE_ELIMINATION"]);
    expect(stages[0]!.roundNames).toBeNull();
    expect(stages[1]!.roundNames).toMatchObject({ names: { "winners:1": "Bracket Opener" } });
    expect((await roundNaming(db, tournament.id)).get(stages[1]!.id)!.custom).toEqual({
      "winners:1": "Bracket Opener",
    });
  });

  it("are kept for the old column too, until it's dropped", async () => {
    const { tournament, admin } = await setUpTournament();
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      roundNames: { "winners:1": "A" },
    });

    const row = await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
    const stage = await db.stage.findFirstOrThrow({ where: { tournamentId: tournament.id } });
    expect(row.roundNames).toEqual(stage.roundNames);
  });

  it("go with the Bracket's Stage when a Format change in Draft rebuilds the Stages", async () => {
    const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      roundNames: { "winners:1": "A" },
    });

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      format: "ROUND_ROBIN_DOUBLE_ELIMINATION",
    });

    const stages = await db.stage.findMany({
      where: { tournamentId: tournament.id },
      orderBy: { position: "asc" },
    });
    expect(stages[0]!.roundNames).toBeNull();
    expect(stages[1]!.roundNames).toMatchObject({ names: { "winners:1": "A" } });
  });
});

describe("Tournament.format", () => {
  it("is the first Bracket's Format, or Single Elimination when there's none", async () => {
    const cases = [
      ["SINGLE_ELIMINATION", "SINGLE_ELIMINATION"],
      ["DOUBLE_ELIMINATION", "DOUBLE_ELIMINATION"],
      ["ROUND_ROBIN", "SINGLE_ELIMINATION"],
      ["ROUND_ROBIN_SINGLE_ELIMINATION", "SINGLE_ELIMINATION"],
      ["ROUND_ROBIN_DOUBLE_ELIMINATION", "DOUBLE_ELIMINATION"],
    ] as const;
    for (const [preset, stored] of cases) {
      const { tournament } = await setUpTournament({ format: preset });
      expect(tournament.format, preset).toBe(stored);
    }
  });

  it("follows a Format change in Settings", async () => {
    const { tournament, admin } = await setUpTournament({ format: "DOUBLE_ELIMINATION" });

    const toRoundRobin = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      format: "ROUND_ROBIN",
    });
    expect(toRoundRobin.tournament.format).toBe("SINGLE_ELIMINATION");
    const toBracket = await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      format: "ROUND_ROBIN_DOUBLE_ELIMINATION",
    });
    expect(toBracket.tournament.format).toBe("DOUBLE_ELIMINATION");
  });
});
