import { createPrismaClient, type BracketSide, type Match } from "@tournamentarc/db";
import { afterAll, describe, expect, it } from "vitest";
import { writeMatch } from "./bracket-state";
import { ForbiddenError, InvalidInputError, NotFoundError, StaleMatchVersionError } from "./errors";
import { callMatch, reportResult, uncallMatch } from "./matches";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { testDatabaseUrl } from "./testing/database-url";
import { db } from "./testing/db";
import { describeMatches, setUpSeeded, type StageInput } from "./testing/fixtures";
import { editTournamentSettings } from "./tournaments";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4 = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

/** A Tournament seeded in entry order ("Player 1" is Seed 1) with Stage 1 started. */
async function setUpStarted(options: {
  format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION";
  count: number;
  stages?: StageInput[];
  grandFinalsReset?: boolean;
}) {
  const setup = await setUpSeeded({ ...options, stages: options.stages ?? singleStage });
  const { tournament, admin, stageIds } = setup;
  if (options.grandFinalsReset !== undefined) {
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      grandFinalsReset: options.grandFinalsReset,
    });
  }
  await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
  /** The stored Match at `side round.position`, as it is now. */
  const match = (side: BracketSide, round: number, position: number) =>
    db.match.findUniqueOrThrow({
      where: { tournamentId_side_round_position: { tournamentId: tournament.id, side, round, position } },
    });
  return { ...setup, match };
}

/** Reports a Score for the Match as it is now, as `userId`. */
const report = (userId: string, match: Match, scoreA: number, scoreB: number, client = db) =>
  reportResult(client, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    scoreA,
    scoreB,
  });

const ref = (match: Match) => ({
  tournamentId: match.tournamentId,
  matchId: match.id,
  version: match.version,
});

describe("callMatch and uncallMatch", () => {
  it("moves a Ready Match to In Progress and back, incrementing its version each time", async () => {
    const { organizer, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const ready = await match("WINNERS", 1, 1);

    const called = await callMatch(db, organizer.id, ref(ready));
    expect(called).toMatchObject({ id: ready.id, status: "IN_PROGRESS", version: ready.version + 1 });

    const uncalled = await uncallMatch(db, organizer.id, ref(called));
    expect(uncalled).toMatchObject({ id: ready.id, status: "READY", version: ready.version + 2 });
  });

  it("only calls a Ready Match and only uncalls an In Progress one", async () => {
    const { organizer, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const pending = await match("WINNERS", 2, 1);
    const ready = await match("WINNERS", 1, 1);

    await expectRuleViolation(callMatch(db, organizer.id, ref(pending)), "MATCH_NOT_READY");
    await expectRuleViolation(uncallMatch(db, organizer.id, ref(ready)), "MATCH_NOT_IN_PROGRESS");
    await report(organizer.id, ready, 2, 0);
    await expectRuleViolation(
      callMatch(db, organizer.id, ref(await match("WINNERS", 1, 1))),
      "MATCH_NOT_READY",
    );
  });

  it("rejects a stale version without writing", async () => {
    const { organizer, admin, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const seen = await match("WINNERS", 1, 1);
    await callMatch(db, admin.id, ref(seen));

    // A second Organizer, who saw the Match before it was called, tries to call it too.
    const error = await rejectionOf(callMatch(db, organizer.id, ref(seen)));
    expect(error).toBeInstanceOf(StaleMatchVersionError);
    expect(error).toMatchObject({
      matchId: seen.id,
      expectedVersion: seen.version,
      currentVersion: seen.version + 1,
    });
    expect(await match("WINNERS", 1, 1)).toMatchObject({ status: "IN_PROGRESS", version: seen.version + 1 });
  });

  it("is for Organizers and Admins only, on a Match of the Tournament named", async () => {
    const { admin, outsider, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const other = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const ready = await match("WINNERS", 1, 1);

    expect(await rejectionOf(callMatch(db, outsider.id, ref(ready)))).toBeInstanceOf(ForbiddenError);
    const elsewhere = { ...ref(await other.match("WINNERS", 1, 1)), tournamentId: ready.tournamentId };
    expect(await rejectionOf(callMatch(db, admin.id, elsewhere))).toBeInstanceOf(NotFoundError);
    expect(await callMatch(db, admin.id, ref(ready))).toMatchObject({ status: "IN_PROGRESS" });
  });
});

describe("reportResult", () => {
  it("completes the Match and moves the winner on, making the next Match Ready once it's full", async () => {
    const { tournament, organizer, participants, match } = await setUpStarted({
      format: "SINGLE_ELIMINATION",
      count: 8,
    });
    const first = await match("WINNERS", 1, 1);

    const result = await report(organizer.id, first, 2, 1);

    expect(result.match).toMatchObject({
      id: first.id,
      status: "COMPLETED",
      outcome: "PLAYED",
      scoreA: 2,
      scoreB: 1,
      winnerId: participants[0]!.id,
      reportedById: organizer.id,
      version: first.version + 1,
    });
    expect(result.match.reportedAt).toBeInstanceOf(Date);
    expect(result.matches.map((m) => m.id).sort()).toEqual(
      [first.id, (await match("WINNERS", 2, 1)).id].sort(),
    );
    expect(result).toMatchObject({ completedPoolIds: [], completedStages: [], tournamentCompleted: false });

    // Player 5 beats Player 4 from an In Progress Match, which fills Winners Bracket Round 2.
    const called = await callMatch(db, organizer.id, ref(await match("WINNERS", 1, 2)));
    await report(organizer.id, called, 1, 2);
    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 8 (COMPLETED)",
      "WINNERS 1.2: Player 4 v Player 5 (COMPLETED)",
      "WINNERS 1.3: Player 2 v Player 7 (READY)",
      "WINNERS 1.4: Player 3 v Player 6 (READY)",
      "WINNERS 2.1: Player 1 v Player 5 (READY)",
      "WINNERS 2.2: ? v ? (PENDING)",
      "WINNERS 3.1: ? v ? (PENDING)",
    ]);
  });

  it("drops a Winners Bracket loser into the Losers Bracket, and knocks a Losers Bracket loser out", async () => {
    const { tournament, organizer, match } = await setUpStarted({ format: "DOUBLE_ELIMINATION", count: 4 });

    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    await report(organizer.id, await match("WINNERS", 1, 2), 0, 2);
    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 4 (COMPLETED)",
      "WINNERS 1.2: Player 2 v Player 3 (COMPLETED)",
      "WINNERS 2.1: Player 1 v Player 3 (READY)",
      "LOSERS 1.1: Player 4 v Player 2 (READY)",
      "LOSERS 2.1: ? v ? (PENDING)",
      "GRAND_FINALS 1.1: ? v ? (PENDING)",
    ]);

    // Player 2 loses in the Losers Bracket, so is knocked out: no other Match gains them.
    const result = await report(organizer.id, await match("LOSERS", 1, 1), 2, 0);
    expect(
      result.matches.map((m) => [m.side, m.round, m.position, m.participantAId, m.participantBId]),
    ).toEqual([
      ["LOSERS", 1, 1, result.match.participantAId, result.match.participantBId],
      ["LOSERS", 2, 1, null, result.match.winnerId],
    ]);
  });

  it("rejects an invalid Score without writing", async () => {
    const { organizer, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const ready = await match("WINNERS", 1, 1);

    // First To 2: the winner needs exactly 2 Games and the loser fewer.
    for (const [a, b] of [
      [2, 2],
      [1, 0],
      [3, 1],
      [0, 0],
    ] as const) {
      await expectRuleViolation(report(organizer.id, ready, a, b), "INVALID_SCORE");
    }
    expect(await rejectionOf(report(organizer.id, ready, -1, 2))).toBeInstanceOf(InvalidInputError);
    expect(await match("WINNERS", 1, 1)).toEqual(ready);
  });

  it("only takes a result for a Ready or In Progress Match", async () => {
    const { organizer, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });

    await expectRuleViolation(report(organizer.id, await match("WINNERS", 2, 1), 2, 0), "MATCH_NOT_READY");
    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    await expectRuleViolation(report(organizer.id, await match("WINNERS", 1, 1), 0, 2), "MATCH_NOT_READY");
  });

  it("rejects a stale version without writing", async () => {
    const { tournament, organizer, admin, match } = await setUpStarted({
      format: "SINGLE_ELIMINATION",
      count: 4,
    });
    const seen = await match("WINNERS", 1, 1);
    await report(admin.id, seen, 2, 1);
    const before = await describeMatches(tournament.id);

    // A second Organizer reports the same Match from what they saw before the first report.
    const error = await rejectionOf(report(organizer.id, seen, 0, 2));
    expect(error).toBeInstanceOf(StaleMatchVersionError);
    expect(error).toMatchObject({ expectedVersion: seen.version, currentVersion: seen.version + 1 });
    expect(await match("WINNERS", 1, 1)).toMatchObject({ scoreA: 2, scoreB: 1, reportedById: admin.id });
    expect(await describeMatches(tournament.id)).toEqual(before);

    // Being called also changes the Match, so a report from before it was called is stale too.
    const ready = await match("WINNERS", 1, 2);
    await callMatch(db, admin.id, ref(ready));
    expect(await rejectionOf(report(organizer.id, ready, 2, 0))).toBeInstanceOf(StaleMatchVersionError);
  });

  it("is for Organizers and Admins only", async () => {
    const { admin, outsider, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });

    expect(await rejectionOf(report(outsider.id, await match("WINNERS", 1, 1), 2, 0))).toBeInstanceOf(
      ForbiddenError,
    );
    expect((await report(admin.id, await match("WINNERS", 1, 1), 2, 0)).match.reportedById).toBe(admin.id);
  });

  describe("completion", () => {
    it("completes each Pool once its Qualifiers are known, and the Stage once every Pool is", async () => {
      const { organizer, stageIds, match } = await setUpStarted({
        format: "SINGLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      const pools = await db.pool.findMany({ where: { stageId: stageIds[0]! }, orderBy: { number: "asc" } });

      // A Top 4 Cut across 2 Pools: each Pool's Qualifiers are its two Round 1 winners.
      expect((await report(organizer.id, await match("WINNERS", 1, 1), 2, 0)).completedPoolIds).toEqual([]);
      const pool1 = await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
      expect(pool1).toMatchObject({ completedPoolIds: [pools[0]!.id], completedStages: [] });
      await report(organizer.id, await match("WINNERS", 1, 3), 2, 0);
      const pool2 = await report(organizer.id, await match("WINNERS", 1, 4), 2, 0);

      expect(pool2.completedPoolIds).toEqual([pools[1]!.id]);
      expect(pool2.completedStages).toEqual([
        expect.objectContaining({ id: stageIds[0], status: "COMPLETED" }),
      ]);
      expect(pool2.tournamentCompleted).toBe(false);
      expect(await db.stage.findUniqueOrThrow({ where: { id: stageIds[1]! } })).toMatchObject({
        status: "DRAFT",
      });
    });

    it("completes the Tournament when its last Round's Match is won", async () => {
      const { tournament, organizer, stageIds, match } = await setUpStarted({
        format: "SINGLE_ELIMINATION",
        count: 4,
      });
      const pool = await db.pool.findFirstOrThrow({ where: { stageId: stageIds[0]! } });
      await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
      await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);

      const final = await report(organizer.id, await match("WINNERS", 2, 1), 2, 1);

      expect(final).toMatchObject({ completedPoolIds: [pool.id], tournamentCompleted: true });
      expect(final.completedStages).toEqual([
        expect.objectContaining({ id: stageIds[0], status: "COMPLETED" }),
      ]);
      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        status: "COMPLETED",
      });
    });

    /**
     * Plays a 4-Participant Double Elimination Bracket up to Grand Finals: Player 1 from the Winners
     * Bracket v Player 3, who came back through the Losers Bracket.
     */
    async function playToGrandFinals(started: Awaited<ReturnType<typeof setUpStarted>>) {
      const { organizer, match } = started;
      await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
      await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
      await report(organizer.id, await match("WINNERS", 2, 1), 2, 0);
      await report(organizer.id, await match("LOSERS", 1, 1), 0, 2);
      await report(organizer.id, await match("LOSERS", 2, 1), 0, 2);
      return match("GRAND_FINALS", 1, 1);
    }

    it("completes the Tournament when the Winners Bracket Participant wins Grand Finals", async () => {
      const started = await setUpStarted({ format: "DOUBLE_ELIMINATION", count: 4 });
      const grandFinals = await playToGrandFinals(started);

      const result = await report(started.organizer.id, grandFinals, 2, 0);

      expect(result.tournamentCompleted).toBe(true);
      expect(result.matches.map((m) => m.id)).toEqual([grandFinals.id]);
    });

    it("creates Grand Finals Reset when the Losers Bracket Participant wins Grand Finals", async () => {
      const started = await setUpStarted({ format: "DOUBLE_ELIMINATION", count: 4 });
      const { tournament, organizer, participants, match } = started;
      const grandFinals = await playToGrandFinals(started);

      const result = await report(organizer.id, grandFinals, 1, 2);

      expect(result).toMatchObject({ completedPoolIds: [], completedStages: [], tournamentCompleted: false });
      const reset = await match("GRAND_FINALS", 2, 1);
      expect(reset).toMatchObject({
        status: "READY",
        participantAId: participants[0]!.id,
        participantBId: participants[2]!.id,
        version: 0,
      });
      expect(result.matches.map((m) => m.id).sort()).toEqual([grandFinals.id, reset.id].sort());

      const final = await report(organizer.id, reset, 2, 1);
      expect(final.tournamentCompleted).toBe(true);
      expect(await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).toMatchObject({
        status: "COMPLETED",
      });
    });

    it("completes the Tournament without a Reset when Grand Finals Reset is off", async () => {
      const started = await setUpStarted({ format: "DOUBLE_ELIMINATION", count: 4, grandFinalsReset: false });
      const grandFinals = await playToGrandFinals(started);

      const result = await report(started.organizer.id, grandFinals, 1, 2);

      expect(result.tournamentCompleted).toBe(true);
      expect(
        await db.match.count({ where: { tournamentId: started.tournament.id, side: "GRAND_FINALS" } }),
      ).toBe(1);
    });
  });

  describe("concurrency", () => {
    // Separate clients, so the reports run on separate connections, as from separate Organizers.
    // They really do overlap: with the FOR UPDATE removed from lockTournament, the first test fails
    // with StaleMatchVersionError on a next Match (the version check refusing to overwrite), instead
    // of both reports landing. With the lock they queue and both land.
    const clients = Array.from({ length: 4 }, () => createPrismaClient(testDatabaseUrl()));
    afterAll(() => Promise.all(clients.map((c) => c.$disconnect())));

    it("lands two concurrent reports feeding the same next Match without either overwriting the other", async () => {
      // Each pair of Winners Bracket Round 1 Matches feeds one Round 2 Match with its winners and,
      // in Double Elimination, one Losers Bracket Round 1 Match with its losers.
      const { tournament, admin, organizer, match } = await setUpStarted({
        format: "DOUBLE_ELIMINATION",
        count: 8,
      });
      const round1 = await Promise.all([1, 2, 3, 4].map((p) => match("WINNERS", 1, p)));

      const results = await Promise.all(
        round1.map((m, i) => report(i % 2 ? organizer.id : admin.id, m, 2, i % 2, clients[i])),
      );

      expect(results.map((r) => r.match.status)).toEqual([
        "COMPLETED",
        "COMPLETED",
        "COMPLETED",
        "COMPLETED",
      ]);
      const described = await describeMatches(tournament.id);
      expect(described.filter((m) => / [12]\.\d:/.test(m) && !m.includes("PENDING"))).toEqual([
        "WINNERS 1.1: Player 1 v Player 8 (COMPLETED)",
        "WINNERS 1.2: Player 4 v Player 5 (COMPLETED)",
        "WINNERS 1.3: Player 2 v Player 7 (COMPLETED)",
        "WINNERS 1.4: Player 3 v Player 6 (COMPLETED)",
        "WINNERS 2.1: Player 1 v Player 4 (READY)",
        "WINNERS 2.2: Player 2 v Player 3 (READY)",
        "LOSERS 1.1: Player 8 v Player 5 (READY)",
        "LOSERS 1.2: Player 7 v Player 6 (READY)",
      ]);
      // Each next Match was written once by each of the two reports feeding it, each time checking
      // the version the other left.
      for (const [side, position] of [
        ["WINNERS", 1],
        ["WINNERS", 2],
        ["LOSERS", 1],
        ["LOSERS", 2],
      ] as const) {
        const round = side === "WINNERS" ? 2 : 1;
        expect((await match(side, round, position)).version).toBe(2);
      }
    });

    it("lets exactly one of two concurrent reports of the same Match land", async () => {
      const { organizer, admin, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
      const seen = await match("WINNERS", 1, 1);

      const outcomes = await Promise.allSettled([
        report(admin.id, seen, 2, 0, clients[0]),
        report(organizer.id, seen, 0, 2, clients[1]),
      ]);

      const landed = outcomes.filter((o) => o.status === "fulfilled");
      const rejected = outcomes.filter((o) => o.status === "rejected");
      expect(landed).toHaveLength(1);
      expect(rejected.map((o) => o.reason)).toEqual([expect.any(StaleMatchVersionError)]);
      expect(await match("WINNERS", 1, 1)).toMatchObject({ version: seen.version + 1, status: "COMPLETED" });
    });
  });
});

describe("writeMatch", () => {
  it("refuses to overwrite a Match that changed after it was read", async () => {
    const { organizer, match } = await setUpStarted({ format: "SINGLE_ELIMINATION", count: 4 });
    const read = await match("WINNERS", 2, 1);
    // Another report fills the Match after `read` was taken.
    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    const filled = await match("WINNERS", 2, 1);

    const error = await rejectionOf(writeMatch(db, read, { participantAId: null }));

    expect(error).toBeInstanceOf(StaleMatchVersionError);
    expect(await match("WINNERS", 2, 1)).toEqual(filled);
  });
});
