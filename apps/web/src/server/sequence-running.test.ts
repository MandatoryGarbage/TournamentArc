import { resolveSequence } from "@tournamentarc/bracket-engine";
import type { DefineStagesInput } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { bracketAt, roundRobinAt } from "@/lib/page-segments";
import { correctionPreviewView } from "./correction-view";
import { correctResult } from "./corrections";
import { dqFromTournament, undoDqFromTournament } from "./dq-from-tournament";
import { reportResult } from "./matches";
import { placementsForTournament } from "./placements";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { tournamentPage } from "./tournament-page";
import { loadSequence } from "./sequence-state";
import { setupPage } from "./setup-page";
import { progressOf, progressSelect } from "./tournament-progress";
import { editTournamentSettings } from "./tournaments";

// Running any sequence of Stages (docs/specs/stage-sequences.md §5–§8, #301): hand-overs between round
// robin Stages and Brackets, Entry Seeds, corrections across a hand-over and Placements.

type Stages = DefineStagesInput["stages"];

const robin = (name: string, pools: number, qualifiersPerPool: number | null): Stages[number] => ({
  name,
  format: "ROUND_ROBIN",
  cut: null,
  poolCount: pools,
  defaultFirstTo: 2,
  qualifiersPerPool,
});
const elimination = (
  name: string,
  format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION",
  cut: number | null,
  pools = 1,
): Stages[number] => ({ name, format, cut, poolCount: pools, defaultFirstTo: 2 });

/** A Tournament of `count` Participants ("Player n" is Seed n) with the Stages, nothing started. */
async function setUp(count: number, stages: Stages) {
  const setup = await setUpTournament({ format: "ROUND_ROBIN" });
  const { tournament, admin, organizer } = setup;
  const participants = await enterParticipants(tournament.id, count);
  await defineStages(db, admin.id, { tournamentId: tournament.id, stages });
  await setSeeds(db, admin.id, {
    tournamentId: tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  const stageRows = await db.stage.findMany({
    where: { tournamentId: tournament.id },
    orderBy: { position: "asc" },
  });
  const tournamentId = tournament.id;
  const seedOf = new Map(participants.map((p, i) => [p.id, i + 1]));
  const nameOf = new Map(participants.map((p) => [p.id, p.entryName]));

  const start = (stageIndex: number) =>
    startStage(db, admin.id, { tournamentId, stageId: stageRows[stageIndex]!.id, acceptWarnings: true });
  const rows = (stageIndex: number) =>
    db.match.findMany({
      where: { tournamentId, pool: { stageId: stageRows[stageIndex]!.id } },
      orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
    });
  /**
   * Reports every Match of the Stage, the lower Tournament Seed winning, until none is Ready. A Stage
   * that isn't started is started first.
   */
  const play = async (stageIndex: number, winner: (a: number, b: number) => number = Math.min) => {
    if ((await db.stage.findUniqueOrThrow({ where: { id: stageRows[stageIndex]!.id } })).status === "DRAFT") {
      await start(stageIndex);
    }
    for (;;) {
      const next = (await rows(stageIndex)).find((m) => m.status === "READY");
      if (!next) return;
      const a = seedOf.get(next.participantAId!)!;
      const b = seedOf.get(next.participantBId!)!;
      const aWins = winner(a, b) === a;
      await reportResult(db, organizer.id, {
        tournamentId,
        matchId: next.id,
        version: next.version,
        scoreA: aWins ? next.firstTo : 0,
        scoreB: aWins ? 0 : next.firstTo,
      });
    }
  };
  /** The Tournament Seeds of each Pool's Participants in a round robin Stage, Pool 1 first. */
  const pools = async (stageIndex: number) => {
    const matches = await rows(stageIndex);
    const stage = await db.stage.findUniqueOrThrow({
      where: { id: stageRows[stageIndex]!.id },
      include: { pools: { orderBy: { number: "asc" } } },
    });
    return stage.pools.map((pool) =>
      [
        ...new Set(
          matches
            .filter((m) => m.poolId === pool.id)
            .flatMap((m) => [seedOf.get(m.participantAId!)!, seedOf.get(m.participantBId!)!]),
        ),
      ].sort((x, y) => x - y),
    );
  };
  const placements = async () => {
    const stored = await placementsForTournament(db, { tournamentId });
    return Object.fromEntries(stored.map((p) => [nameOf.get(p.participantId)!, p.number]));
  };
  const status = async () => (await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).status;
  return {
    ...setup,
    tournamentId,
    participants,
    stageRows,
    seedOf,
    nameOf,
    start,
    rows,
    play,
    pools,
    placements,
    status,
    slug: tournament.slug,
  };
}

describe("round robin Pools into a final round robin Pool", () => {
  it("runs 15 Participants, 3 Pools of 5 with the top 2 into a Pool of 6, to completion", async () => {
    const t = await setUp(15, [robin("Pools", 3, 2), robin("Final", 1, null)]);
    await t.play(0);
    expect(await t.pools(0)).toEqual([
      [1, 6, 7, 12, 13],
      [2, 5, 8, 11, 14],
      [3, 4, 9, 10, 15],
    ]);
    // Before the Final starts there are no Placements, and the Final is laid out from the Qualifiers.
    expect(await t.placements()).toEqual({});

    await t.start(1);
    // Every 1st by Seed (1, 2, 3), then every 2nd by Seed (4, 5, 6): Entry Seeds 1…6, in one Pool of 6.
    expect(await t.pools(1)).toEqual([[1, 2, 3, 4, 5, 6]]);
    expect(await t.rows(1)).toHaveLength(15);
    expect(await t.status()).toBe("STARTED");

    await t.play(1);
    expect(await t.status()).toBe("COMPLETED");
    const placements = await t.placements();
    // The Final's Standings take 1st to 6th. Everyone else shares by Finish across Pools:
    // 3rds (7, 8, 9) share 7th, 4ths (10, 11, 12) 10th, 5ths (13, 14, 15) 13th.
    expect(placements).toMatchObject({
      "Player 1": 1,
      "Player 2": 2,
      "Player 3": 3,
      "Player 4": 4,
      "Player 5": 5,
      "Player 6": 6,
      "Player 7": 7,
      "Player 8": 7,
      "Player 9": 7,
      "Player 10": 10,
      "Player 11": 10,
      "Player 12": 10,
      "Player 13": 13,
      "Player 14": 13,
      "Player 15": 13,
    });
  });

  it("spreads Participants of one Pool into different Pools of a round robin Stage after it", async () => {
    // 4 Pools of 4 with the top 2 (8) into 2 Pools of 4: 1sts are Seeds 1–4, 2nds 5–8.
    const t = await setUp(16, [robin("Pools", 4, 2), robin("Semis", 2, 2), robin("Final", 1, null)]);
    await t.play(0);
    await t.start(1);
    const semis = await t.pools(1);
    expect(semis.flat().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    // Snaked 1–16 into 4 Pools, Seeds 1 and 8, 2 and 7, 3 and 6, and 4 and 5 shared a Pool: each pair is
    // split between the two Semis Pools.
    for (const [a, b] of [
      [1, 8],
      [2, 7],
      [3, 6],
      [4, 5],
    ] as const) {
      expect(semis.findIndex((pool) => pool.includes(a))).not.toBe(
        semis.findIndex((pool) => pool.includes(b)),
      );
    }
    await t.play(1);
    await t.start(2);
    expect((await t.pools(2))[0]).toHaveLength(4);
    await t.play(2);
    expect(await t.status()).toBe("COMPLETED");
  });
});

describe("Single Elimination Pools into a final round robin Pool", () => {
  it("runs 16 Participants, 4 Pools down to the Top 8, into a round robin Pool of 8", async () => {
    const t = await setUp(16, [elimination("Pools", "SINGLE_ELIMINATION", 8, 4), robin("Final", 1, null)]);
    await t.play(0);
    expect(await t.status()).toBe("STARTED");
    // A Bracket out of a hand-over has no Placements until the Tournament completes.
    expect(await t.placements()).toEqual({});

    await t.start(1);
    // Winners side only, each by Seed: 1…8 are the Entry Seeds.
    expect(await t.pools(1)).toEqual([[1, 2, 3, 4, 5, 6, 7, 8]]);
    expect(await t.rows(1)).toHaveLength(28);

    await t.play(1);
    expect(await t.status()).toBe("COMPLETED");
    const placements = await t.placements();
    for (let n = 1; n <= 8; n++) expect(placements[`Player ${n}`]).toBe(n);
    // Everyone knocked out in Round 1 shares 9th.
    for (let n = 9; n <= 16; n++) expect(placements[`Player ${n}`]).toBe(9);
  });

  it("shows each Stage by its own Format, with the Entry Seeds on the Final", async () => {
    const t = await setUp(16, [elimination("Pools", "SINGLE_ELIMINATION", 8, 4), robin("Final", 1, null)]);
    await t.play(0);
    const draft = await tournamentPage(db, t.admin.id, { slug: t.slug });
    expect(draft.stages.map((s) => [s.format, s.segment])).toEqual([
      ["SINGLE_ELIMINATION", 0],
      ["ROUND_ROBIN", 1],
    ]);
    // The Qualifiers are known, so the Final isn't projected, and the Bracket marks them as going on.
    expect(draft.segments[1]!.projected).toBe(false);
    expect(bracketAt(draft)!.handOverCut).toBe(8);
    expect(
      roundRobinAt(draft)!
        .participants.map((p) => `${p.seed}:${p.entryName}`)
        .slice(0, 3),
    ).toEqual(["1:Player 1", "2:Player 2", "3:Player 3"]);
  });
});

describe("corrections across a hand-over", () => {
  it("refuses one that changes who qualifies once the next Stage has started, and allows one that changes nothing", async () => {
    const t = await setUp(15, [robin("Pools", 3, 2), robin("Final", 1, null)]);
    await t.play(0);
    await t.start(1);

    const pool = await t.rows(0);
    const between = (a: number, b: number) =>
      pool.find((m) => {
        const x = t.seedOf.get(m.participantAId!)!;
        const y = t.seedOf.get(m.participantBId!)!;
        return (x === a && y === b) || (x === b && y === a);
      })!;
    const flip = (m: (typeof pool)[number], winnerSeed: number) =>
      t.seedOf.get(m.participantAId!) === winnerSeed
        ? { outcome: "PLAYED" as const, scoreA: 2, scoreB: 0 }
        : { outcome: "PLAYED" as const, scoreA: 0, scoreB: 2 };

    // Pool 1 is 1, 6, 7, 12, 13: 6 beats 7, 12 and 13 to finish 2nd. If 7 beat 6 instead, 7 would be 2nd.
    const decisive = between(6, 7);
    const reversed = flip(decisive, 7);
    const view = await correctionPreviewView(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: decisive.id,
      result: reversed,
    });
    expect(view.standings).toMatchObject({ blocked: true, changesFinish: true });
    await expectRuleViolation(
      correctResult(db, t.organizer.id, {
        tournamentId: t.tournamentId,
        matchId: decisive.id,
        version: decisive.version,
        result: reversed,
      }),
      "LATER_STAGE_STARTED",
    );

    // 12 beat 13 2–0; 2–1 moves nobody, so the correction is allowed.
    const quiet = between(12, 13);
    const closer = await correctResult(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: quiet.id,
      version: quiet.version,
      result: {
        outcome: "PLAYED",
        scoreA: t.seedOf.get(quiet.participantAId!) === 12 ? 2 : 1,
        scoreB: t.seedOf.get(quiet.participantAId!) === 12 ? 1 : 2,
      },
    });
    expect(closer.match).toMatchObject({ outcome: "PLAYED" });

    // Swapping two non-Qualifiers' places changes neither who qualifies nor an Entry Seed.
    const nonQualifiers = between(7, 12);
    const swapped = await correctResult(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: nonQualifiers.id,
      version: nonQualifiers.version,
      result: flip(nonQualifiers, 12),
    });
    expect(swapped.winnerChanged).toBe(true);
  });

  it("refuses to undo a DQ from the Tournament once the next Stage has started", async () => {
    const t = await setUp(12, [robin("Pools", 3, 2), robin("Final", 1, null)]);
    await t.start(0);
    await dqFromTournament(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      participantId: t.participants[11]!.id,
    });
    await t.play(0);
    await t.start(1);
    await expectRuleViolation(
      undoDqFromTournament(db, t.organizer.id, {
        tournamentId: t.tournamentId,
        participantId: t.participants[11]!.id,
      }),
      "LATER_STAGE_STARTED",
    );
  });
});

describe("round robin → round robin → Double Elimination", () => {
  it("runs 12 Participants through 3 Pools, 2 Pools and a Bracket to the end", async () => {
    const t = await setUp(12, [
      robin("Pools", 3, 2),
      robin("Semis", 2, 2),
      elimination("Finals", "DOUBLE_ELIMINATION", null),
    ]);
    await t.play(0);
    await t.start(1);
    expect((await t.pools(1)).flat()).toHaveLength(6);
    await t.play(1);

    const draft = await tournamentPage(db, t.admin.id, { slug: t.slug });
    expect(draft.formatChain).toEqual(["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"]);
    await t.start(2);
    // The Bracket holds the 4 who qualified, as Entry Seeds 1…4.
    const bracket = bracketAt(await tournamentPage(db, t.admin.id, { slug: t.slug }));
    expect(bracket!.participants.map((p) => p.seed)).toEqual([1, 2, 3, 4]);
    await t.play(2);

    expect(await t.status()).toBe("COMPLETED");
    const placements = await t.placements();
    expect(placements["Player 1"]).toBe(1);
    // Pools' non-qualifiers (Finish 3 and 4 of 4 per Pool) place below the 6, and Semis' below the 4.
    expect(Object.keys(placements)).toHaveLength(12);
    expect(placements["Player 7"]).toBeGreaterThan(6);
    const semis = Object.entries(placements).filter(([, n]) => n >= 5 && n <= 6);
    expect(semis).toHaveLength(2);
  });
});

describe("Single Elimination Pools into Double Elimination", () => {
  it("starts everyone in the Winners Bracket, 32 Participants through 2 Pools to the Top 16", async () => {
    const t = await setUp(32, [
      elimination("Pools", "SINGLE_ELIMINATION", 16, 2),
      elimination("Finals", "DOUBLE_ELIMINATION", null),
    ]);
    await t.play(0);
    await t.start(1);
    const round1 = (await t.rows(1)).filter((m) => m.side === "WINNERS" && m.round === 1);
    expect(round1).toHaveLength(8);
    expect(round1.every((m) => m.status === "READY")).toBe(true);
    expect((await t.rows(1)).filter((m) => m.side === "LOSERS" && m.status === "READY")).toEqual([]);

    await t.play(1);
    expect(await t.status()).toBe("COMPLETED");
    const placements = await t.placements();
    expect(placements["Player 1"]).toBe(1);
    expect(Object.keys(placements)).toHaveLength(32);
    // Everyone knocked out of the Single Elimination Pools shares 17th.
    expect(placements["Player 32"]).toBe(17);
    expect(placements["Player 17"]).toBe(17);
  });

  it("names each Bracket's Rounds from its own size, and the progress line follows the current Stage", async () => {
    const t = await setUp(32, [
      elimination("Pools", "SINGLE_ELIMINATION", 16, 2),
      elimination("Finals", "DOUBLE_ELIMINATION", null),
    ]);
    await t.start(0);
    const line = async () =>
      progressOf(
        await db.tournament.findUniqueOrThrow({ where: { id: t.tournamentId }, select: progressSelect }),
      );
    expect(await line()).toMatch(/^Pools · /);
    await t.play(0);
    await t.start(1);
    expect(await line()).toMatch(/^Finals · /);
  });
});

describe("a Participant DQ'd from the Tournament between Stages", () => {
  it("takes the Placement of their Finish when they didn't qualify, and the Pools go on without them", async () => {
    const t = await setUp(12, [robin("Pools", 3, 2), robin("Final", 1, null)]);
    // Player 1 tops Pool 1, and is DQ'd after the Pools complete: they drop to the bottom of it.
    await t.play(0);
    await dqFromTournament(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      participantId: t.participants[0]!.id,
    });
    await t.start(1);
    expect(await t.pools(1)).toEqual([[2, 3, 4, 5, 6, 7]]);
    await t.play(1);
    expect(await t.status()).toBe("COMPLETED");
    const placements = await t.placements();
    expect(placements["Player 2"]).toBe(1);
    expect(placements["Player 1"]).toBeGreaterThan(6);
  });

  it("leaves a vacant Entry Seed out of the Pool when most of a Pool was DQ'd in a qualifying place", async () => {
    const t = await setUp(12, [robin("Pools", 3, 2), robin("Final", 1, null)]);
    await t.start(0);
    // Pool 1 is Seeds 1, 6, 7, 12: with 6, 7 and 12 DQ'd only Player 1 can qualify, and 2nd place is empty.
    for (const n of [6, 7, 12]) {
      await dqFromTournament(db, t.organizer.id, {
        tournamentId: t.tournamentId,
        participantId: t.participants[n - 1]!.id,
      });
    }
    await t.play(0);
    await t.start(1);
    expect(await t.pools(1)).toEqual([[1, 2, 3, 4, 5]]);
    await t.play(1);
    expect(await t.status()).toBe("COMPLETED");
    const placements = await t.placements();
    expect(placements["Player 1"]).toBe(1);
    // Never played a Match: no Placement.
    expect(placements["Player 6"]).toBeUndefined();
  });
});

describe("Grand Finals Reset in a sequence", () => {
  const resetOf = async (t: Awaited<ReturnType<typeof setUp>>) => {
    await editTournamentSettings(db, t.admin.id, { tournamentId: t.tournamentId, grandFinalsReset: true });
    const seq = await db.$transaction((tx) => loadSequence(tx, t.tournamentId));
    if (seq.status !== "ok") throw new Error("blocked");
    const page = await tournamentPage(db, t.admin.id, { slug: t.slug });
    return {
      engine: resolveSequence(seq.run, { project: true }).map((s) => (s.running ? s.running.reset : null)),
      layouts: resolveSequence(seq.run, { project: true }).map((s) =>
        s.running ? s.running.layout.grandFinalsReset !== null : null,
      ),
      page: page.segments.map((s) => (s.kind === "bracket" ? s.bracket!.reset : null)),
    };
  };

  it("applies to the last Bracket only: Single Elimination into Double Elimination", async () => {
    const t = await setUp(16, [
      elimination("Pools", "SINGLE_ELIMINATION", 8, 2),
      elimination("Finals", "DOUBLE_ELIMINATION", null),
    ]);
    const reset = await resetOf(t);
    expect(reset.engine).toEqual([false, true]);
    expect(reset.layouts).toEqual([false, true]);
    expect(reset.page).toEqual([false, true]);
  });

  it("is on no Bracket when the last Stage isn't Double Elimination: Double Elimination into Single Elimination", async () => {
    const t = await setUp(16, [
      elimination("Pools", "DOUBLE_ELIMINATION", 8),
      elimination("Finals", "SINGLE_ELIMINATION", null),
    ]);
    const reset = await resetOf(t);
    expect(reset.engine).toEqual([false, false]);
    expect(reset.layouts).toEqual([false, false]);
    expect(reset.page).toEqual([false, false]);
  });
});

describe("Grand Finals Reset with an earlier Double Elimination Bracket", () => {
  it("gives none to a Double Elimination Bracket that isn't the last: Double Elimination, round robin, Double Elimination", async () => {
    const t = await setUp(16, [
      elimination("Opening", "DOUBLE_ELIMINATION", 8),
      robin("Pool", 1, 4),
      elimination("Finals", "DOUBLE_ELIMINATION", null),
    ]);
    await editTournamentSettings(db, t.admin.id, { tournamentId: t.tournamentId, grandFinalsReset: true });
    const seq = await db.$transaction((tx) => loadSequence(tx, t.tournamentId));
    if (seq.status !== "ok") throw new Error("blocked");
    const resolved = resolveSequence(seq.run, { project: true });
    expect(resolved.map((s) => (s.running ? s.running.reset : null))).toEqual([false, null, true]);
    expect(resolved.map((s) => (s.running ? s.running.layout.grandFinalsReset !== null : null))).toEqual([
      false,
      null,
      true,
    ]);
    const page = await tournamentPage(db, t.admin.id, { slug: t.slug });
    expect(page.segments.map((s) => (s.kind === "bracket" ? s.bracket!.reset : null))).toEqual([
      false,
      null,
      true,
    ]);
  });
});

describe("Round names per Bracket", () => {
  it("saves each Bracket's names on its first Stage, and only the first Bracket's on the Tournament", async () => {
    const t = await setUp(16, [
      elimination("Qualifying", "SINGLE_ELIMINATION", 8, 2),
      elimination("Finals", "DOUBLE_ELIMINATION", null),
    ]);
    const [qualifying, finals] = t.stageRows;
    await editTournamentSettings(db, t.admin.id, {
      tournamentId: t.tournamentId,
      roundNames: { "winners:1": "Qualifier Opener" },
      bracketRoundNames: [
        { bracketId: finals!.id, names: { "winners:1": "Finals Opener", "winners:2": " " } },
      ],
    });
    const rows = await db.stage.findMany({
      where: { tournamentId: t.tournamentId },
      orderBy: { position: "asc" },
    });
    expect(rows[0]!.roundNames).toMatchObject({ names: { "winners:1": "Qualifier Opener" } });
    // The second Bracket's size is the Cut of the Stage before it, and blank names are dropped.
    expect(rows[1]!.roundNames).toEqual({
      format: "doubleElimination",
      size: 8,
      names: { "winners:1": "Finals Opener" },
    });
    const tournament = await db.tournament.findUniqueOrThrow({ where: { id: t.tournamentId } });
    expect(tournament.roundNames).toMatchObject({ names: { "winners:1": "Qualifier Opener" } });

    const setup = await setupPage(db, t.admin.id, { tournamentId: t.tournamentId });
    expect(setup.brackets.map((b) => [b.bracketId, b.name, b.roundNames])).toEqual([
      [qualifying!.id, "Qualifying", { "winners:1": "Qualifier Opener" }],
      [finals!.id, "Finals", { "winners:1": "Finals Opener" }],
    ]);
    // A Bracket that hands over at its Top 8 plays only Round 1 of 16, so only that can be named.
    expect(setup.brackets[0]!.rounds.map((r) => r.key)).toEqual(["winners:1"]);
    // Only the last Bracket plays to Grand Finals.
    expect(setup.brackets[0]!.rounds.some((r) => r.side === "Grand Finals")).toBe(false);
    expect(setup.brackets[1]!.rounds.some((r) => r.side === "Grand Finals")).toBe(true);

    // Each Stage page reads its own Bracket's names.
    const page = await tournamentPage(db, t.admin.id, { slug: t.slug });
    expect(page.segments.map((s) => (s.kind === "bracket" ? s.bracket!.roundNames : null))).toEqual([
      { "winners:1": "Qualifier Opener" },
      { "winners:1": "Finals Opener" },
    ]);

    // A Bracket that isn't one of the Tournament's is refused; clearing a Bracket's names clears its Stage.
    await expect(
      editTournamentSettings(db, t.admin.id, {
        tournamentId: t.tournamentId,
        bracketRoundNames: [{ bracketId: "nope", names: {} }],
      }),
    ).rejects.toThrow();
    await editTournamentSettings(db, t.admin.id, {
      tournamentId: t.tournamentId,
      bracketRoundNames: [{ bracketId: finals!.id, names: {} }],
    });
    expect((await db.stage.findUniqueOrThrow({ where: { id: finals!.id } })).roundNames).toBeNull();
  });
});
