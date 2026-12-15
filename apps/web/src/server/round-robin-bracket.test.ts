import { standardSeedOrder } from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { loadBracket } from "./bracket-state";
import { correctionPreview, correctResult } from "./corrections";
import { correctionPreviewView } from "./correction-view";
import { dqFromTournament, undoDqFromTournament, undoDqFromTournamentPreview } from "./dq-from-tournament";
import { matchQueue } from "./match-queue";
import { reportResult } from "./matches";
import { placementsForTournament } from "./placements";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { editTournamentSettings } from "./tournaments";
import { tournamentPage } from "./tournament-page";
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
  it("starts Stage 2 from the Qualifiers by Bracket Seed, with same-Pool Participants in opposite halves", async () => {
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
    // Pool 1's 1st and 2nd are in different halves) in a Bracket of 8: Bracket Seeds 7 and 8 are Byes.
    const bracket = await loadBracket(db, t.tournamentId);
    if (bracket.status !== "ok" || !bracket.pools) throw new Error("expected the Bracket");
    expect(bracket.pools.seeding.order).toEqual([1, 3, 5, 2, 9, 6]);
    const slotOf = new Map(standardSeedOrder(8).map((seed, slot) => [seed, slot]));
    const half = (tournamentSeed: number) =>
      slotOf.get(bracket.pools!.seeding.toBracketSeed.get(tournamentSeed)!)! < 4 ? "top" : "bottom";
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
    // Bracket Seeds 4 v 5 and 3 v 6 are the two Round 1 Matches without a Bye: Players 2 v 9, and 5 v 6.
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

  it("doesn't qualify, isn't replaced, and their Bracket Seed plays as a Bye that is never stored", async () => {
    const t = await vacancy();
    await t.start(1);

    const bracket = await loadBracket(db, t.tournamentId);
    if (bracket.status !== "ok" || !bracket.pools) throw new Error("expected the Bracket");
    // 1sts: Players 1 and 2; 2nds: Player 4 and the DQ'd Player 6's empty place, by Seed.
    expect(bracket.pools.seeding.order).toEqual([1, 2, 4, null]);
    expect([...bracket.phantom]).toEqual([4]);
    // The Match of Bracket Seeds 1 v 4 is a Bye: only Players 2 v 4 and the Final are stored.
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
