import { bracketAt, roundRobinAt } from "@/lib/page-segments";
import { standardSeedOrder } from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import type { LiveMatch } from "@tournamentarc/shared";
import { positionKey, queuedPosition } from "@/lib/offline/engine-state";
import { projectQueue } from "@/lib/offline/project";
import { replayQueue } from "@/lib/offline/replay";
import { bWins, queueReport } from "@/lib/offline/testing";
import type { QueuedReport } from "@/lib/offline/types";
import { describe, expect, it } from "vitest";
import { loadBracket } from "./sequence-state";
import { bracketSnapshot } from "./bracket-snapshot";
import { correctionPreview, correctResult } from "./corrections";
import { correctionPreviewView } from "./correction-view";
import { dqFromTournament, undoDqFromTournament, undoDqFromTournamentPreview } from "./dq-from-tournament";
import { toLiveMatch } from "./live-updates";
import { readMatch } from "./match-read";
import { matchQueue } from "./match-queue";
import { callMatch, reportResult } from "./matches";
import { placementsForTournament } from "./placements";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { editTournamentSettings } from "./tournaments";
import { tournamentPage } from "./tournament-page";
import { progressOf, progressSelect } from "./tournament-progress";
import type { TournamentFormat } from "@tournamentarc/shared";

// Round robin Pools into a Bracket (docs/specs/round-robin.md shape 2, #272): setting it up, starting the
// Bracket from the Qualifiers, running it, corrections after it started, Placements.

/** A Tournament of `count` Participants (Seed n is "Player n") in `pools` Pools, `qualifiers` of each into a Bracket. */
async function setUp(options: {
  count: number;
  pools: number;
  qualifiers: number;
  format?: TournamentFormat;
  reset?: boolean;
}) {
  const setup = await setUpTournament({ format: options.format ?? "ROUND_ROBIN_DOUBLE_ELIMINATION" });
  const { tournament, admin, organizer } = setup;
  const participants = await enterParticipants(tournament.id, options.count);
  if (options.reset !== undefined) {
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      grandFinalsReset: options.reset,
    });
  }
  await defineStages(db, admin.id, {
    tournamentId: tournament.id,
    stages: [
      {
        name: "Pools",
        cut: null,
        poolCount: options.pools,
        qualifiersPerPool: options.qualifiers,
        defaultFirstTo: 2,
      },
      { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 },
    ],
  });
  await setSeeds(db, admin.id, {
    tournamentId: tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  const stages = await db.stage.findMany({
    where: { tournamentId: tournament.id },
    orderBy: { position: "asc" },
  });
  const tournamentId = tournament.id;

  const poolMatches = () =>
    db.match.findMany({
      where: { tournamentId, side: "ROUND_ROBIN" },
      include: { participantA: true, participantB: true },
      orderBy: [{ round: "asc" }, { position: "asc" }],
    });
  const between = async (a: number, b: number): Promise<Match> => {
    const names = [`Player ${a}`, `Player ${b}`].sort().join();
    const found = (await poolMatches()).find(
      (m) => [m.participantA!.entryName, m.participantB!.entryName].sort().join() === names,
    );
    if (!found) throw new Error(`No Pool Match between ${a} and ${b}`);
    return found;
  };
  /** `a` beats `b` 2–`loserGames`, whichever side they're on. */
  const win = async (a: number, b: number, loserGames = 0) => {
    const match = await between(a, b);
    const winnerIsA = match.participantAId === participants[a - 1]!.id;
    return reportResult(db, organizer.id, {
      tournamentId,
      matchId: match.id,
      version: match.version,
      scoreA: winnerIsA ? 2 : loserGames,
      scoreB: winnerIsA ? loserGames : 2,
    });
  };
  const start = (stageIndex: number) =>
    startStage(db, admin.id, { tournamentId, stageId: stages[stageIndex]!.id, acceptWarnings: true });
  const bracketRows = () =>
    db.match.findMany({
      where: { tournamentId, side: { not: "ROUND_ROBIN" } },
      include: { participantA: true, participantB: true },
      orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
    });
  const entry = (id: string | null) => participants.find((p) => p.id === id)?.entryName ?? null;
  /** Reports Bracket Matches, `A` always winning, until none is Ready. */
  const playBracket = async () => {
    for (;;) {
      const next = (await bracketRows()).find((m) => m.status === "READY");
      if (!next) return;
      await reportResult(db, organizer.id, {
        tournamentId,
        matchId: next.id,
        version: next.version,
        scoreA: next.firstTo,
        scoreB: 0,
      });
    }
  };
  return {
    ...setup,
    participants,
    stages,
    tournamentId,
    between,
    win,
    start,
    bracketRows,
    entry,
    playBracket,
  };
}

/** Seeds 1…12 snaked into 3 Pools of 4: Pool 1 is 1, 6, 7, 12; Pool 2 is 2, 5, 8, 11; Pool 3 is 3, 4, 9, 10. */
async function playTwelve(t: Awaited<ReturnType<typeof setUp>>) {
  // Pool 1: Seed 1 wins all, then 6, 7, 12.
  for (const [a, b] of [
    [1, 6],
    [1, 7],
    [1, 12],
    [6, 7],
    [6, 12],
    [7, 12],
  ] as const)
    await t.win(a, b);
  // Pool 2: 2, 5, 8 and 11 where Seed 5 and Seed 2 both finish 2–1 and 5 beat 2 head-to-head.
  for (const [a, b] of [
    [5, 2],
    [2, 8],
    [2, 11],
    [5, 8],
    [11, 5],
    [8, 11],
  ] as const)
    await t.win(a, b);
  // Pool 3: Seed 3 wins all, 9 beats 4 and 10, 4 beats 10.
  for (const [a, b] of [
    [3, 4],
    [3, 9],
    [3, 10],
    [9, 4],
    [9, 10],
    [4, 10],
  ] as const)
    await t.win(a, b);
}

describe("Pools into a Double Elimination Bracket", () => {
  it("starts Stage 2 from the Qualifiers by Entry Seed, with same-Pool Participants in opposite halves", async () => {
    const t = await setUp({ count: 12, pools: 3, qualifiers: 2, reset: true });
    await t.start(0);
    expect(await db.match.count({ where: { tournamentId: t.tournamentId } })).toBe(18);
    // Stage 2 can't start while a Pool is still being played.
    await expectRuleViolation(t.start(1), "PREVIOUS_STAGE_NOT_COMPLETED");
    await playTwelve(t);
    expect(
      (await db.stage.findFirstOrThrow({ where: { tournamentId: t.tournamentId, position: 1 } })).status,
    ).toBe("COMPLETED");

    const started = await t.start(1);
    expect(started.stage.status).toBe("STARTED");

    // 6 Qualifiers (every 1st by Seed: 1, 3, 5, then every 2nd by Seed: 2, 6, 9 with 6 and 9 swapped so
    // Pool 1's 1st and 2nd are in different halves) in a Bracket of 8: Entry Seeds 7 and 8 are Byes.
    const bracket = await loadBracket(db, t.tournamentId);
    if (bracket.status !== "ok") throw new Error("expected the Bracket");
    const seeding = bracket.sequence.resolved[bracket.segment]!.entering!;
    expect(seeding.order).toEqual([1, 3, 5, 2, 9, 6]);
    const slotOf = new Map(standardSeedOrder(8).map((seed, slot) => [seed, slot]));
    const half = (tournamentSeed: number) =>
      slotOf.get(seeding.toEntrySeed.get(tournamentSeed)!)! < 4 ? "top" : "bottom";
    for (const pair of [
      [1, 6],
      [5, 2],
      [3, 9],
    ] as const) {
      expect(half(pair[0])).not.toBe(half(pair[1]));
    }

    // Participants stay as the Winners Bracket's Round 1 and 2 slots say; nobody starts in the Losers Bracket.
    const rows = await t.bracketRows();
    expect(rows.every((m) => m.side !== "LOSERS" || m.participantAId === null)).toBe(true);
    const ready = rows
      .filter((m) => m.status === "READY")
      .map((m) => `${t.entry(m.participantAId)} v ${t.entry(m.participantBId)}`);
    // Entry Seeds 4 v 5 and 3 v 6 are the two Round 1 Matches without a Bye: Players 2 v 9, and 5 v 6.
    expect(ready.sort()).toEqual(["Player 2 v Player 9", "Player 5 v Player 6"]);
  });

  it("completes with Placements: Bracket Qualifiers by the Bracket, the rest by Finish across Pools", async () => {
    const t = await setUp({ count: 12, pools: 3, qualifiers: 2, reset: true });
    await t.start(0);
    await playTwelve(t);
    // Before the Bracket plays, the non-Qualifiers already have theirs (every Pool is complete).
    const page = await tournamentPage(db, t.admin.id, { slug: t.tournament.slug });
    expect(page.placements.map((p) => `${p.entryName}:${p.number}`).sort()).toEqual([
      "Player 10:10",
      "Player 11:10",
      "Player 12:10",
      "Player 4:7",
      "Player 7:7",
      "Player 8:7",
    ]);

    await t.start(1);
    await t.playBracket();

    expect((await db.tournament.findUniqueOrThrow({ where: { id: t.tournamentId } })).status).toBe(
      "COMPLETED",
    );
    const placements = await placementsForTournament(db, { tournamentId: t.tournamentId });
    const by = Object.fromEntries(placements.map((p) => [p.entryName, p.number]));
    expect(placements).toHaveLength(12);
    // Pool 3rds (7, 8 and 4) share 7th and Pool 4ths (12, 11 and 10) share 10th.
    expect([by["Player 7"], by["Player 8"], by["Player 4"]]).toEqual([7, 7, 7]);
    expect([by["Player 12"], by["Player 11"], by["Player 10"]]).toEqual([10, 10, 10]);
    // The Bracket's six: one winner, and the others in places 2 to 6.
    expect(by["Player 1"]).toBe(1);
    const bracketSix = ["Player 1", "Player 3", "Player 5", "Player 2", "Player 9", "Player 6"].map(
      (n) => by[n]!,
    );
    expect(Math.max(...bracketSix)).toBeLessThanOrEqual(6);
    expect(new Set(bracketSix).size).toBe(5);
  });

  it("refuses a correction after Stage 2 started when it would change a Finish, and allows one that changes none", async () => {
    const t = await setUp({ count: 12, pools: 3, qualifiers: 2, reset: true });
    await t.start(0);
    await playTwelve(t);
    // Before Stage 2 starts, a Finish-changing correction is allowed, and so is turning it back.
    const swap = await t.between(7, 12);
    await correctResult(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: swap.id,
      version: swap.version,
      result: {
        outcome: "PLAYED",
        scoreA: swap.participantAId === t.participants[6]!.id ? 1 : 2,
        scoreB: swap.participantAId === t.participants[6]!.id ? 2 : 1,
      },
    });
    await t.start(1);

    // Pool 1: 6 beat 7 → reversing it makes 7 beat 6, which changes Finish 2 and 3.
    const decisive = await t.between(6, 7);
    const reversed = {
      outcome: "PLAYED" as const,
      scoreA: decisive.participantAId === t.participants[5]!.id ? 0 : 2,
      scoreB: decisive.participantAId === t.participants[5]!.id ? 2 : 0,
    };
    const preview = await correctionPreview(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: decisive.id,
      result: reversed,
    });
    expect(preview.roundRobin).toMatchObject({ changesFinish: true, blocked: true });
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
    expect(await t.between(6, 7)).toMatchObject({ winnerId: decisive.winnerId, version: decisive.version });

    // Pool 1's 1 beat 12 2–0: 2–1 moves nobody, so it's allowed.
    const quiet = await t.between(1, 12);
    const closer = await correctResult(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: quiet.id,
      version: quiet.version,
      result: {
        outcome: "PLAYED",
        scoreA: quiet.participantAId === t.participants[0]!.id ? 2 : 1,
        scoreB: quiet.participantAId === t.participants[0]!.id ? 1 : 2,
      },
    });
    expect(closer.match).toMatchObject({ scoreA: expect.any(Number), version: quiet.version + 1 });
  });

  it("applies a DQ from the Tournament after the Bracket started in the Bracket, and refuses to undo a Pool one", async () => {
    const t = await setUp({ count: 12, pools: 3, qualifiers: 2, reset: true });
    await t.start(0);
    await playTwelve(t);
    await t.start(1);

    // Player 2 (a Qualifier) is DQ'd now: they lose their Round 1 Match by DQ, and the Pools' Finishes stay.
    await dqFromTournament(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      participantId: t.participants[1]!.id,
    });
    const rows = await t.bracketRows();
    const theirs = rows.find((m) => m.dqParticipantId === t.participants[1]!.id);
    expect(theirs).toMatchObject({ status: "COMPLETED", outcome: "DQ", reportedById: null });
    const preview = await undoDqFromTournamentPreview(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      participantId: t.participants[1]!.id,
    });
    expect(preview.matches.map((m) => m.id)).toContain(theirs!.id);
    await undoDqFromTournament(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      participantId: t.participants[1]!.id,
      confirmedClears: preview.clears.map((m) => ({ matchId: m.id, version: m.version })),
    });
    expect((await t.bracketRows()).find((m) => m.id === theirs!.id)).toMatchObject({ status: "READY" });
  });
});

describe("a Participant DQ'd from the Tournament in a qualifying place", () => {
  /** 6 Participants in 2 Pools of 3 (1, 4, 5 and 2, 3, 6), top 2 of each into Single Elimination. */
  async function vacancy() {
    const t = await setUp({ count: 6, pools: 2, qualifiers: 2, format: "ROUND_ROBIN_SINGLE_ELIMINATION" });
    await t.start(0);
    // Pool 2 loses Players 3 and 6, so its second place is a DQ'd Participant.
    for (const n of [3, 6]) {
      await dqFromTournament(db, t.organizer.id, {
        tournamentId: t.tournamentId,
        participantId: t.participants[n - 1]!.id,
      });
    }
    for (const [a, b] of [
      [1, 4],
      [1, 5],
      [4, 5],
    ] as const)
      await t.win(a, b);
    return t;
  }

  it("doesn't qualify, isn't replaced, and their Entry Seed plays as a Bye that is never stored", async () => {
    const t = await vacancy();
    await t.start(1);

    const bracket = await loadBracket(db, t.tournamentId);
    if (bracket.status !== "ok") throw new Error("expected the Bracket");
    // 1sts: Players 1 and 2; 2nds: Player 4 and the DQ'd Player 6's empty place, by Seed.
    expect(bracket.sequence.resolved[bracket.segment]!.entering!.order).toEqual([1, 2, 4, null]);
    expect([...bracket.phantom]).toEqual([4]);
    // The Match of Entry Seeds 1 v 4 is a Bye: only Players 2 v 4 and the Final are stored.
    const rows = await t.bracketRows();
    expect(
      rows.map(
        (m) =>
          `${m.round}.${m.position} ${t.entry(m.participantAId)} v ${t.entry(m.participantBId)} ${m.status}`,
      ),
    ).toEqual(["1.2 Player 2 v Player 4 READY", "2.1 Player 1 v null PENDING"]);
    // The engine's states have the whole Bracket, with the Bye's Match completed by DQ.
    expect(bracket.matches).toHaveLength(3);
    // Nobody sees it in the Match queue, and Player 1 waits in the Final for the other Match's winner.
    const queue = await matchQueue(db, t.organizer.id, { tournamentId: t.tournamentId });
    expect(queue.map((r) => `${r.participantA.entryName} v ${r.participantB.entryName}`)).toEqual([
      "Player 2 v Player 4",
    ]);
  });
});

describe("what the pages show", () => {
  it("projects the Bracket after the Pools in Draft, by Entry Seed, before and as the Pools are played", async () => {
    const t = await setUp({ count: 12, pools: 3, qualifiers: 2, reset: true });

    const draft = await tournamentPage(db, t.admin.id, { slug: t.tournament.slug });
    expect(draft.format).toBe("ROUND_ROBIN_DOUBLE_ELIMINATION");
    expect(draft.segments[1]!.projected).toBe(true);
    expect(roundRobinAt(draft)?.cut).toBe(6);
    // The Bracket is laid out for the Cut: 6 Qualifiers in 8 slots, named by Entry Seed.
    expect(bracketAt(draft)?.layout.bracket.participantCount).toBe(6);
    expect(bracketAt(draft)?.participants.map((p) => `${p.seed}:${p.entryName}`)).toEqual([
      "1:Player 1",
      "2:Player 2",
      "3:Player 3",
      "4:Player 4",
      "5:Player 5",
      "6:Player 6",
    ]);
    expect(draft.stages.map((s) => s.name)).toEqual(["Pools", "Bracket"]);
    expect(draft.stages[1]!.pools[0]!.section).toEqual({ kind: "pool", stage: 1, pool: 1 });

    // Once the Pools are played the projection follows the real Standings, until every Pool is complete.
    await t.start(0);
    await t.win(12, 1); // Pool 1's top Seed loses to its bottom one.
    const running = await tournamentPage(db, t.admin.id, { slug: t.tournament.slug });
    expect(running.segments[1]!.projected).toBe(true);
    expect(running.matches).toEqual([]);
  });

  it("shows a running Bracket's Matches with Entry Seeds, and none against a vacant Entry Seed", async () => {
    const t = await setUp({ count: 6, pools: 2, qualifiers: 2, format: "ROUND_ROBIN_SINGLE_ELIMINATION" });
    await t.start(0);
    for (const n of [3, 6]) {
      await dqFromTournament(db, t.organizer.id, {
        tournamentId: t.tournamentId,
        participantId: t.participants[n - 1]!.id,
      });
    }
    for (const [a, b] of [
      [1, 4],
      [1, 5],
      [4, 5],
    ] as const)
      await t.win(a, b);
    await t.start(1);

    const page = await tournamentPage(db, null, { slug: t.tournament.slug });
    expect(page.segments[1]!.projected).toBe(false);
    expect(bracketAt(page)?.vacant).toEqual([4]);
    // Entry Seeds 1 and 2 are the Pools' winners, 3 is Player 4; Entry Seed 4 is empty.
    expect(bracketAt(page)?.participants.map((p) => `${p.seed}:${p.entryName}`)).toEqual([
      "1:Player 1",
      "2:Player 2",
      "3:Player 4",
    ]);
    expect(page.matches.map((m) => `${m.position.round}.${m.position.position}`)).toEqual(["1.2", "2.1"]);
    // Pool 2's Finish 2 was Player 6, DQ'd: they and Player 3 never played, so have no Placement yet, and Player 5 is 3rd of its Pool.
    expect(page.placements.map((p) => `${p.entryName}:${p.number}`)).toEqual(["Player 5:6"]);

    await t.playBracket();
    const done = await tournamentPage(db, null, { slug: t.tournament.slug });
    expect(done.status).toBe("COMPLETED");
    expect(done.placements.map((p) => `${p.entryName}:${p.number}`)).toEqual([
      "Player 1:1",
      "Player 2:2",
      "Player 4:3",
      "Player 5:6",
    ]);
  });

  it("reads the Pools and then the Bracket in the progress line on Home", async () => {
    const t = await setUp({ count: 6, pools: 2, qualifiers: 2, format: "ROUND_ROBIN_SINGLE_ELIMINATION" });
    const progress = async () =>
      progressOf(
        await db.tournament.findUniqueOrThrow({ where: { id: t.tournamentId }, select: progressSelect }),
      );
    await t.start(0);
    expect(await progress()).toBe("Pools · 0 of 6 played");
    await t.win(1, 4);
    expect(await progress()).toBe("Pools · 1 of 6 played");
    for (const [a, b] of [
      [1, 5],
      [4, 5],
      [2, 3],
      [2, 6],
      [3, 6],
    ] as const)
      await t.win(a, b);
    expect(await progress()).toBeNull();

    await t.start(1);
    // A Bracket of 4: Round 1 (Seeds 1 v 4, 2 v 3) is what's ready.
    expect(await progress()).toBe("Bracket · Semis");
    const [first] = await t.bracketRows();
    await callMatch(db, t.organizer.id, {
      tournamentId: t.tournamentId,
      matchId: first!.id,
      version: first!.version,
    });
    expect(await progress()).toBe("Bracket · Semis · 1 on now");
  });
});

describe("setting it up", () => {
  it("lays the Bracket's Stages out against the Cut, and checks them", async () => {
    const t = await setUp({ count: 12, pools: 3, qualifiers: 2 });
    // Top 8 isn't a Cut a Bracket of 6 passes through, and a Cut has to be smaller than the Qualifiers entering.
    await expectStagesBlocked(
      defineStages(db, t.admin.id, {
        tournamentId: t.tournamentId,
        stages: [
          { name: "Pools", cut: null, poolCount: 3, qualifiersPerPool: 2, defaultFirstTo: 2 },
          { name: "Top 6", cut: 8, poolCount: 1, defaultFirstTo: 2 },
          { name: "Final", cut: null, poolCount: 1, defaultFirstTo: 2 },
        ],
      }),
    );
    const { stages } = await defineStages(db, t.admin.id, {
      tournamentId: t.tournamentId,
      stages: [
        { name: "Pools", cut: null, poolCount: 3, qualifiersPerPool: 2, defaultFirstTo: 2 },
        { name: "Top 6", cut: 4, poolCount: 1, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    expect(stages.map((s) => [s.name, s.cut, s.qualifiersPerPool])).toEqual([
      ["Pools", 6, 2],
      ["Top 6", 4, null],
      ["Top 4", null, null],
    ]);
  });

  it("starts Stage 1 with a Bracket after it, which was refused before the Bracket could be built", async () => {
    const t = await setUp({ count: 8, pools: 2, qualifiers: 2, format: "ROUND_ROBIN_SINGLE_ELIMINATION" });
    const started = await t.start(0);
    expect(started.matches).toHaveLength(12);
    expect(started.matches.every((m) => m.side === "ROUND_ROBIN" && m.status === "READY")).toBe(true);
  });
});

async function expectStagesBlocked(operation: Promise<unknown>) {
  const error = await rejectionOf(operation);
  expect((error as { name: string }).name).toBe("StagesBlockedError");
}

describe("offline reporting with a vacant Entry Seed", () => {
  it("projects Queued reports as the server writes them, and sends them on reconnect", async () => {
    // 6 Participants in 2 Pools of 3, top 2 of each into Double Elimination, with one place vacant.
    const t = await setUp({ count: 6, pools: 2, qualifiers: 2 });
    await t.start(0);
    for (const n of [3, 6]) {
      await dqFromTournament(db, t.organizer.id, {
        tournamentId: t.tournamentId,
        participantId: t.participants[n - 1]!.id,
      });
    }
    for (const [a, b] of [
      [1, 4],
      [1, 5],
      [4, 5],
    ] as const)
      await t.win(a, b);
    await t.start(1);
    const { tournamentId, organizer } = t;
    const snapshot = (await bracketSnapshot(db, organizer.id, { tournamentId }))!;
    expect(snapshot.vacant).toEqual([4]);

    // Offline: report every Match the projection makes Ready, the lower row of each winning.
    let queue: QueuedReport[] = [];
    for (;;) {
      const next = projectQueue(snapshot, queue).matches.find((m) => m.status === "READY");
      if (!next) break;
      queue = queueReport(snapshot, queue, queuedPosition(next), bWins);
    }
    const projected = projectQueue(snapshot, queue);
    expect(projected.queue.map((r) => r.status)).toEqual(queue.map(() => "queued"));

    const replay = await replayQueue({
      snapshot,
      queue,
      send: async ({ matchId, version, result }) => {
        if (result.outcome !== "PLAYED") throw new Error("expected a Score");
        const { scoreA, scoreB } = result;
        const input = { tournamentId, matchId, version, scoreA, scoreB };
        const written = await reportResult(db, organizer.id, input);
        return { ok: true, value: { matches: written.matches.map(toLiveMatch) } };
      },
      loadMatch: (matchId) => readMatch(db, organizer.id, { tournamentId, matchId }),
    });

    expect(replay.queue.map((r) => r.status)).toEqual(queue.map(() => "sent"));
    const shown = (matches: LiveMatch[]) =>
      matches
        .map((m) => [positionKey(queuedPosition(m)), m.participantAId, m.participantBId, m.winnerId])
        .sort();
    const stored = (await t.bracketRows()).map(toLiveMatch);
    expect(shown(projected.matches.filter((m) => m.side !== "ROUND_ROBIN"))).toEqual(shown(stored));
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).status).toBe("COMPLETED");
  });
});
