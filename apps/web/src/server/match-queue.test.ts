import type { Match } from "@tournamentarc/db";
import type { MatchQueueRow } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidInputError } from "./errors";
import { matchQueue } from "./match-queue";
import { callMatch, reportResult } from "./matches";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, setUpStartedStage, type StageInput } from "./testing/fixtures";

const singleStage: StageInput[] = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4: StageInput[] = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

/** `side round.position (status)`, one per row, in queue order. */
const describeQueue = (rows: MatchQueueRow[]) =>
  rows.map((r) => `${r.side} ${r.round}.${r.position} (${r.status})`);

const ref = (match: Match) => ({
  tournamentId: match.tournamentId,
  matchId: match.id,
  version: match.version,
});

/** Participant A wins the Match as it is now, by the most it can. */
const winAsA = (userId: string, match: Match) =>
  reportResult(db, userId, { ...ref(match), scoreA: match.firstTo, scoreB: 0 });

describe("matchQueue", () => {
  it("never returns Pending or Completed Matches", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: singleStage,
    });
    await winAsA(organizer.id, await match("WINNERS", 1, 1));

    const queue = await matchQueue(db, organizer.id, { tournamentId: tournament.id });

    // 1.1 is Completed and Round 2 is still Pending, waiting on 1.2.
    expect(describeQueue(queue)).toEqual([
      "WINNERS 1.2 (READY)",
      "WINNERS 1.3 (READY)",
      "WINNERS 1.4 (READY)",
    ]);
    const stored = await db.match.findMany({ where: { tournamentId: tournament.id } });
    expect(stored.map((m) => m.status)).toEqual(expect.arrayContaining(["PENDING", "COMPLETED"]));
  });

  it("puts In Progress Matches first, with when they were called, then Ready ones, each in Round order", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: singleStage,
    });
    await winAsA(organizer.id, await match("WINNERS", 1, 1));
    await winAsA(organizer.id, await match("WINNERS", 1, 2));

    const beforeCall = new Date();
    await callMatch(db, organizer.id, ref(await match("WINNERS", 2, 1)));
    await callMatch(db, organizer.id, ref(await match("WINNERS", 1, 4)));
    const afterCall = new Date();

    const queue = await matchQueue(db, organizer.id, { tournamentId: tournament.id });

    expect(describeQueue(queue)).toEqual([
      "WINNERS 1.4 (IN_PROGRESS)",
      "WINNERS 2.1 (IN_PROGRESS)",
      "WINNERS 1.3 (READY)",
    ]);
    for (const row of queue.filter((r) => r.status === "IN_PROGRESS")) {
      expect(row.calledAt).toBeInstanceOf(Date);
      expect(row.calledAt!.getTime()).toBeGreaterThanOrEqual(beforeCall.getTime() - 1000);
      expect(row.calledAt!.getTime()).toBeLessThanOrEqual(afterCall.getTime() + 1000);
    }
    expect(queue.find((r) => r.status === "READY")!.calledAt).toBeNull();
  });

  it("orders by Round across the Winners and Losers Brackets", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: singleStage,
    });
    for (const position of [1, 2, 3, 4]) await winAsA(organizer.id, await match("WINNERS", 1, position));

    const queue = await matchQueue(db, organizer.id, { tournamentId: tournament.id });

    expect(describeQueue(queue)).toEqual([
      "LOSERS 1.1 (READY)",
      "LOSERS 1.2 (READY)",
      "WINNERS 2.1 (READY)",
      "WINNERS 2.2 (READY)",
    ]);
  });

  it("gives each row its Stage, Pool, Round, both Participants with Entry Name and Seed, First To and version", async () => {
    const { tournament, organizer, match, participants, stageIds } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const stored = await callMatch(db, organizer.id, ref(await match("WINNERS", 1, 1)));
    const pool = await db.pool.findFirstOrThrow({ where: { stageId: stageIds[0]! } });
    const seedOf = (id: string) => participants.findIndex((p) => p.id === id) + 1;

    const [row] = await matchQueue(db, organizer.id, { tournamentId: tournament.id });

    expect(row).toEqual({
      matchId: stored.id,
      version: stored.version,
      status: "IN_PROGRESS",
      calledAt: stored.updatedAt,
      stageId: stageIds[0],
      stageName: "Bracket",
      poolId: pool.id,
      poolNumber: 1,
      poolLabel: null,
      side: "WINNERS",
      round: 1,
      roundName: "Semis",
      position: 1,
      firstTo: 2,
      participantA: {
        participantId: stored.participantAId,
        entryName: participants.find((p) => p.id === stored.participantAId)!.entryName,
        seed: seedOf(stored.participantAId!),
      },
      participantB: {
        participantId: stored.participantBId,
        entryName: participants.find((p) => p.id === stored.participantBId)!.entryName,
        seed: seedOf(stored.participantBId!),
      },
      busyParticipantIds: [],
    });
    expect(row!.participantA.seed).toBe(1);
  });

  it("names each row's Round with the Tournament's Name Rounds from", async () => {
    const { tournament, organizer } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 7,
      stages: singleStage,
    });
    const names = async () => [
      ...new Set(
        (await matchQueue(db, organizer.id, { tournamentId: tournament.id })).map((r) => r.roundName),
      ),
    ];

    // 7 Participants fill an 8-slot Bracket, so Round 1 is Quarters by default.
    expect(await names()).toEqual(["Quarters"]);
    await db.tournament.update({ where: { id: tournament.id }, data: { nameRoundsFrom: "OFF" } });
    expect(await names()).toEqual(["Round 1"]);
  });

  it("returns only the given Pool's Matches with the Pool filter", async () => {
    const { tournament, organizer, stageIds } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 16,
      stages: poolsThenTop4,
    });
    const pools = await db.pool.findMany({ where: { stageId: stageIds[0]! }, orderBy: { number: "asc" } });
    const all = await matchQueue(db, organizer.id, { tournamentId: tournament.id });

    const byPool = await Promise.all(
      pools.map((pool) => matchQueue(db, organizer.id, { tournamentId: tournament.id, poolId: pool.id })),
    );

    pools.forEach((pool, i) => {
      expect(byPool[i]!.length).toBeGreaterThan(0);
      expect(byPool[i]!.every((r) => r.poolId === pool.id && r.poolNumber === pool.number)).toBe(true);
    });
    expect(
      byPool
        .flat()
        .map((r) => r.matchId)
        .sort(),
    ).toEqual(all.map((r) => r.matchId).sort());
  });

  it("returns nothing for a Pool of another Tournament", async () => {
    const [mine, other] = await Promise.all([
      setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage }),
      setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage }),
    ]);
    const otherPool = await db.pool.findFirstOrThrow({ where: { stageId: other.stageIds[0]! } });

    const queue = await matchQueue(db, mine.organizer.id, {
      tournamentId: mine.tournament.id,
      poolId: otherPool.id,
    });

    expect(queue).toEqual([]);
  });

  it("only includes started Stages", async () => {
    const { tournament, admin } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 16,
      stages: poolsThenTop4,
    });

    const queue = await matchQueue(db, admin.id, { tournamentId: tournament.id });

    expect(queue.length).toBeGreaterThan(0);
    expect(new Set(queue.map((r) => r.stageName))).toEqual(new Set(["Pools"]));
  });

  it("is for Organizers and Admins only", async () => {
    const { tournament, admin, organizer, outsider } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const input = { tournamentId: tournament.id };

    expect(await matchQueue(db, admin.id, input)).toHaveLength(2);
    expect(await matchQueue(db, organizer.id, input)).toHaveLength(2);
    expect(await rejectionOf(matchQueue(db, outsider.id, input))).toBeInstanceOf(ForbiddenError);
    const stranger = await createUser("Stranger");
    expect(await rejectionOf(matchQueue(db, stranger.id, input))).toBeInstanceOf(ForbiddenError);
  });

  it("rejects a missing Tournament like one the User isn't Staff of, and invalid input", async () => {
    const user = await createUser();

    expect(await rejectionOf(matchQueue(db, user.id, { tournamentId: "missing" }))).toBeInstanceOf(
      ForbiddenError,
    );
    expect(await rejectionOf(matchQueue(db, user.id, { tournamentId: "" }))).toBeInstanceOf(
      InvalidInputError,
    );
  });
});
