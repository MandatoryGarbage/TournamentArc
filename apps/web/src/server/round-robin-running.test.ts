import type { Match } from "@tournamentarc/db";
import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { bracketSnapshot } from "./bracket-snapshot";
import { correctionPreviewView } from "./correction-view";
import { correctionPreview, correctResult } from "./corrections";
import { dqFromTournament, undoDqFromTournament, undoDqFromTournamentPreview } from "./dq-from-tournament";
import { ForbiddenError } from "./errors";
import type { LiveUpdatePublisher } from "./live-updates";
import { matchPanel } from "./match-panel";
import { matchQueue } from "./match-queue";
import { callMatch, dqInMatch, reportResult, uncallMatch } from "./matches";
import { placementsForPlayer, placementsForTournament } from "./placements";
import { setSeeds } from "./seeds";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { tournamentPage } from "./tournament-page";

// Running a round robin Pool (docs/specs/round-robin.md §4.2–§4.7, §5, #269): the Match queue,
// reporting, DQ, corrections, completion and Placements.

function recordingPublisher() {
  const published: LiveUpdateEvent[] = [];
  const publisher: LiveUpdatePublisher = {
    async publish(events) {
      published.push(...events);
    },
  };
  return { publisher, published };
}

/** A started round robin-only Tournament of `count` Participants: "Player 1" is Seed 1. */
async function startedPool(count = 5) {
  const setup = await setUpTournament({ format: "ROUND_ROBIN" });
  const participants = await enterParticipants(setup.tournament.id, count);
  await setSeeds(db, setup.admin.id, {
    tournamentId: setup.tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  const [stage] = await db.stage.findMany({ where: { tournamentId: setup.tournament.id } });
  await startStage(db, setup.admin.id, { tournamentId: setup.tournament.id, stageId: stage!.id });
  const tournamentId = setup.tournament.id;
  const matches = () =>
    db.match.findMany({
      where: { tournamentId, side: "ROUND_ROBIN" },
      include: { participantA: true, participantB: true },
      orderBy: [{ round: "asc" }, { position: "asc" }],
    });
  /** The Match between Players `a` and `b`, as stored now. */
  const between = async (a: number, b: number): Promise<Match> => {
    const names = [`Player ${a}`, `Player ${b}`].sort();
    const found = (await matches()).find(
      (m) => [m.participantA!.entryName, m.participantB!.entryName].sort().join() === names.join(),
    );
    if (!found) throw new Error(`No Match between ${a} and ${b}`);
    return found;
  };
  /** Reports Match `a` v `b`: `a` wins `firstTo`–`loserGames`, whichever side they're on. */
  const win = async (a: number, b: number, loserGames = 0, publisher?: LiveUpdatePublisher) => {
    const match = await between(a, b);
    const winnerIsA = match.participantAId === participants[a - 1]!.id;
    const firstTo = match.firstTo;
    return reportResult(
      db,
      setup.organizer.id,
      {
        tournamentId,
        matchId: match.id,
        version: match.version,
        scoreA: winnerIsA ? firstTo : loserGames,
        scoreB: winnerIsA ? loserGames : firstTo,
      },
      publisher,
    );
  };
  const refresh = (id: string) => db.match.findUniqueOrThrow({ where: { id } });
  return { ...setup, participants, stageId: stage!.id, tournamentId, matches, between, win, refresh };
}

type Pool = Awaited<ReturnType<typeof startedPool>>;

/** Plays every Match so the lower Seed wins 2–0: Standings 1st Player 1 … 5th Player 5. */
async function playAll(pool: Pool, except: [number, number][] = []) {
  for (const m of await pool.matches()) {
    const a = Number(m.participantA!.entryName.slice(7));
    const b = Number(m.participantB!.entryName.slice(7));
    if (except.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) continue;
    if (m.status === "COMPLETED") continue;
    await pool.win(Math.min(a, b), Math.max(a, b));
  }
}

const storedPlacements = async (tournamentId: string) =>
  Object.fromEntries(
    (
      await db.placement.findMany({
        where: { participant: { tournamentId } },
        include: { participant: true },
      })
    ).map((p) => [p.participant.entryName, `${p.number}${p.byDq ? " DQ" : ""}`]),
  );

/** Starts a Stage after the Pool, as shape 2 will have it: the Pool qualifies two, and the Bracket is Started. */
async function startLaterStage(pool: Pool) {
  await db.stage.updateMany({
    where: { tournamentId: pool.tournamentId, position: 1 },
    data: { qualifiersPerPool: 2, cut: 2 },
  });
  await db.stage.create({
    data: {
      tournamentId: pool.tournamentId,
      position: 2,
      name: "Bracket",
      slug: "bracket",
      format: "SINGLE_ELIMINATION",
      cut: null,
      poolCount: 1,
      defaultFirstTo: 2,
      status: "STARTED",
      startedAt: new Date(),
    },
  });
}

const statusOf = async (tournamentId: string) => ({
  tournament: (await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).status,
  stage: (await db.stage.findFirstOrThrow({ where: { tournamentId } })).status,
});

describe("the Match queue in a round robin Pool", () => {
  it("lists the earliest Round first, then Pool, as Round 1…", async () => {
    const pool = await startedPool(5);

    const rows = await matchQueue(db, pool.organizer.id, { tournamentId: pool.tournamentId });

    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.round)).toEqual([...rows.map((r) => r.round)].sort((a, b) => a - b));
    expect(rows[0]).toMatchObject({ side: "ROUND_ROBIN", round: 1, roundName: "Round 1" });
    expect(rows.at(-1)!.roundName).toBe("Round 5");
    expect(rows.every((r) => r.busyParticipantIds.length === 0)).toBe(true);
  });

  it('marks a Ready Match whose Participant is In Progress elsewhere ("[Entry Name] is playing")', async () => {
    const pool = await startedPool(5);
    const called = await pool.between(1, 2);
    await callMatch(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: called.id,
      version: called.version,
    });

    const rows = await matchQueue(db, pool.organizer.id, { tournamentId: pool.tournamentId });

    const busyOf = (a: number, b: number) =>
      rows
        .filter(
          (r) =>
            [r.participantA.entryName, r.participantB.entryName].sort().join() ===
            [`Player ${a}`, `Player ${b}`].sort().join(),
        )
        .map((r) => r.busyParticipantIds)[0]!;
    // The called Match itself isn't marked, and neither is a Match of two idle Participants.
    expect(rows.find((r) => r.matchId === called.id)).toMatchObject({
      status: "IN_PROGRESS",
      busyParticipantIds: [],
    });
    expect(busyOf(3, 4)).toEqual([]);
    expect(busyOf(1, 3)).toEqual([pool.participants[0]!.id]);
    expect(busyOf(2, 5)).toEqual([pool.participants[1]!.id]);
    // Players 1 and 2 are both busy, but never against each other in a second Match.
    expect(rows.filter((r) => r.busyParticipantIds.length > 0)).toHaveLength(6);
  });

  it("still lets a marked Match be called and reported, and uncalling clears the mark", async () => {
    const pool = await startedPool(5);
    const first = await pool.between(1, 2);
    await callMatch(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: first.id,
      version: first.version,
    });
    const marked = await pool.between(1, 3);

    await pool.win(1, 3);
    expect(await pool.refresh(marked.id)).toMatchObject({ status: "COMPLETED" });

    const called = await pool.refresh(first.id);
    await uncallMatch(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: called.id,
      version: called.version,
    });
    const rows = await matchQueue(db, pool.organizer.id, { tournamentId: pool.tournamentId });
    expect(rows.every((r) => r.busyParticipantIds.length === 0)).toBe(true);
  });

  it("narrows to one Pool when asked, and leaves Completed Matches out", async () => {
    const pool = await startedPool(5);
    await pool.win(1, 2);
    const poolRow = await db.pool.findFirstOrThrow({ where: { stage: { tournamentId: pool.tournamentId } } });

    const rows = await matchQueue(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      poolId: poolRow.id,
    });
    const none = await matchQueue(db, pool.organizer.id, { tournamentId: pool.tournamentId, poolId: "nope" });

    expect(rows).toHaveLength(9);
    expect(rows.every((r) => r.poolId === poolRow.id)).toBe(true);
    expect(none).toEqual([]);
  });
});

describe("reporting a round robin Match", () => {
  it("completes the Match and nothing else, recorded as reported by the User", async () => {
    const pool = await startedPool(5);
    const { publisher, published } = recordingPublisher();

    const result = await pool.win(1, 2, 1, publisher);

    expect(result.match).toMatchObject({
      status: "COMPLETED",
      outcome: "PLAYED",
      reportedById: pool.organizer.id,
      winnerId: pool.participants[0]!.id,
    });
    expect(result.matches).toHaveLength(1);
    expect(result).toMatchObject({ completedPoolIds: [], completedStages: [], tournamentCompleted: false });
    expect(await db.match.count({ where: { tournamentId: pool.tournamentId, status: "READY" } })).toBe(9);
    expect(published.map((e) => e.type)).toEqual(["match.updated"]);
    expect(published[0]).toMatchObject({ match: { side: "ROUND_ROBIN", status: "COMPLETED" } });
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "STARTED", stage: "STARTED" });
  });

  it("rejects an invalid Score, a second report, and anyone who isn't an Organizer", async () => {
    const pool = await startedPool(5);
    const match = await pool.between(1, 2);

    await expectRuleViolation(
      reportResult(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: match.version,
        scoreA: 1,
        scoreB: 1,
      }),
      "INVALID_SCORE",
    );
    expect(
      await rejectionOf(
        reportResult(db, pool.outsider.id, {
          tournamentId: pool.tournamentId,
          matchId: match.id,
          version: match.version,
          scoreA: 2,
          scoreB: 0,
        }),
      ),
    ).toBeInstanceOf(ForbiddenError);
    await pool.win(1, 2);
    const again = await pool.refresh(match.id);
    await expectRuleViolation(
      reportResult(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: again.id,
        version: again.version,
        scoreA: 2,
        scoreB: 0,
      }),
      "MATCH_NOT_READY",
    );
  });

  it("completes the Pool, Stage and Tournament with the last Match, with their events and Placements", async () => {
    const pool = await startedPool(5);
    await playAll(pool, [[4, 5]]);
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "STARTED", stage: "STARTED" });
    // No Placements until the Pool completes (spec §5, decision 16).
    expect(await storedPlacements(pool.tournamentId)).toEqual({});
    const { publisher, published } = recordingPublisher();

    const last = await pool.win(4, 5, 0, publisher);

    expect(last.completedPoolIds).toHaveLength(1);
    expect(last.completedStages).toHaveLength(1);
    expect(last.tournamentCompleted).toBe(true);
    expect(published.map((e) => e.type)).toEqual([
      "match.updated",
      "pool.completed",
      "stage.completed",
      "tournament.completed",
    ]);
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "COMPLETED", stage: "COMPLETED" });
    expect(await storedPlacements(pool.tournamentId)).toEqual({
      "Player 1": "1",
      "Player 2": "2",
      "Player 3": "3",
      "Player 4": "4",
      "Player 5": "5",
    });
    expect(
      (await placementsForTournament(db, { tournamentId: pool.tournamentId })).map((p) => [
        p.entryName,
        p.number,
      ]),
    ).toEqual([
      ["Player 1", 1],
      ["Player 2", 2],
      ["Player 3", 3],
      ["Player 4", 4],
      ["Player 5", 5],
    ]);
    const player = await db.player.findFirstOrThrow({
      where: { participants: { some: { id: pool.participants[2]!.id } } },
    });
    expect(await placementsForPlayer(db, { playerId: player.id })).toMatchObject([
      { format: "ROUND_ROBIN", number: 3 },
    ]);
    const page = await tournamentPage(db, pool.admin.id, { slug: pool.tournament.slug });
    expect(page.status).toBe("COMPLETED");
    expect(page.placements.map((p) => [p.entryName, p.number])).toEqual([
      ["Player 1", 1],
      ["Player 2", 2],
      ["Player 3", 3],
      ["Player 4", 4],
      ["Player 5", 5],
    ]);
  });

  it("shows no Placements on the Tournament page while the Pool runs", async () => {
    const pool = await startedPool(5);
    await pool.win(1, 2);

    const page = await tournamentPage(db, pool.admin.id, { slug: pool.tournament.slug });

    expect(page.placements).toEqual([]);
  });

  it("orders Placements by the Tie-breakers when Participants win the same number of Matches", async () => {
    const pool = await startedPool(3);
    // A three-way tie on one win each, level on Games too: Seed decides, so 1, 2, 3.
    await pool.win(1, 2);
    await pool.win(2, 3);
    await pool.win(3, 1);

    expect(await storedPlacements(pool.tournamentId)).toEqual({
      "Player 1": "1",
      "Player 2": "2",
      "Player 3": "3",
    });
  });
});

describe("DQ in a round robin Match", () => {
  it("completes the Match as a DQ loss and the Participant keeps playing their other Matches", async () => {
    const pool = await startedPool(5);
    const match = await pool.between(1, 2);
    const { publisher, published } = recordingPublisher();

    const result = await dqInMatch(
      db,
      pool.organizer.id,
      {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: match.version,
        dqParticipantId: pool.participants[0]!.id,
      },
      publisher,
    );

    expect(result.match).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      dqParticipantId: pool.participants[0]!.id,
      winnerId: pool.participants[1]!.id,
      scoreA: null,
      reportedById: pool.organizer.id,
    });
    expect(published.map((e) => e.type)).toEqual(["match.updated"]);
    // Still in the Pool: their other Matches are Ready.
    expect(await pool.refresh((await pool.between(1, 3)).id)).toMatchObject({ status: "READY" });
    const participant = await db.participant.findUniqueOrThrow({ where: { id: pool.participants[0]!.id } });
    expect(participant.tournamentDqAt).toBeNull();
    await expectRuleViolation(
      dqInMatch(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: result.match.version,
        dqParticipantId: pool.participants[0]!.id,
      }),
      "MATCH_NOT_READY",
    );
  });

  it("rejects a Participant who isn't in the Match", async () => {
    const pool = await startedPool(5);
    const match = await pool.between(1, 2);

    await expectRuleViolation(
      dqInMatch(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: match.version,
        dqParticipantId: pool.participants[4]!.id,
      }),
      "PARTICIPANT_NOT_IN_MATCH",
    );
  });
});

describe("DQ from the Tournament in a round robin Pool", () => {
  it("completes every remaining Match of theirs as a DQ loss at once, and leaves played results standing", async () => {
    const pool = await startedPool(5);
    await pool.win(3, 1);
    await pool.win(2, 5);
    const { publisher, published } = recordingPublisher();

    const result = await dqFromTournament(
      db,
      pool.organizer.id,
      { tournamentId: pool.tournamentId, participantId: pool.participants[2]!.id },
      publisher,
    );

    // Player 3 has 4 Matches: one played, three left.
    expect(result.matches).toHaveLength(3);
    for (const m of result.matches) {
      expect(m).toMatchObject({
        status: "COMPLETED",
        outcome: "DQ",
        dqParticipantId: pool.participants[2]!.id,
        reportedById: null,
      });
    }
    const played = await pool.refresh((await pool.between(3, 1)).id);
    expect(played).toMatchObject({ outcome: "PLAYED", winnerId: pool.participants[2]!.id });
    expect(result.participant.tournamentDqAt).toBeInstanceOf(Date);
    expect(published.map((e) => e.type)).toEqual([
      "participant.updated",
      "match.updated",
      "match.updated",
      "match.updated",
    ]);
    // Their opponents never wait: no Ready Match of theirs is left.
    const ready = (await pool.matches()).filter((m) => m.status !== "COMPLETED");
    expect(ready.some((m) => [m.participantAId, m.participantBId].includes(pool.participants[2]!.id))).toBe(
      false,
    );
  });

  it("drops them to the bottom of the Standings, with Placements only once the Pool completes", async () => {
    const pool = await startedPool(5);
    await pool.win(1, 2);
    await dqFromTournament(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      participantId: pool.participants[0]!.id,
    });
    // Player 1 won against Player 2 and lost the rest by DQ, but is DQ'd from the Tournament: last.
    const remaining = (await pool.matches()).filter((m) => m.status !== "COMPLETED");
    expect(remaining.every((m) => m.participantA!.entryName !== "Player 1")).toBe(true);
    expect(await storedPlacements(pool.tournamentId)).toEqual({});

    for (const m of remaining) {
      const a = Number(m.participantA!.entryName.slice(7));
      const b = Number(m.participantB!.entryName.slice(7));
      await pool.win(Math.min(a, b), Math.max(a, b));
    }

    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "COMPLETED", stage: "COMPLETED" });
    expect(await storedPlacements(pool.tournamentId)).toEqual({
      "Player 2": "1",
      "Player 3": "2",
      "Player 4": "3",
      "Player 5": "4",
      "Player 1": "5 DQ",
    });
  });

  it("completes the Pool, Stage and Tournament when the DQ completes the last Matches, and gives a Participant who never played no Placement", async () => {
    const pool = await startedPool(3);
    await pool.win(1, 2);
    const { publisher, published } = recordingPublisher();

    await dqFromTournament(
      db,
      pool.organizer.id,
      { tournamentId: pool.tournamentId, participantId: pool.participants[2]!.id },
      publisher,
    );

    expect(published.map((e) => e.type)).toEqual([
      "participant.updated",
      "match.updated",
      "match.updated",
      "pool.completed",
      "stage.completed",
      "tournament.completed",
    ]);
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "COMPLETED", stage: "COMPLETED" });
    // Player 3 never played a Match, so they have no Placement.
    expect(await storedPlacements(pool.tournamentId)).toEqual({ "Player 1": "1", "Player 2": "2" });
  });

  it("undoes: clears their DQ-decided Matches, reopens the Pool, Stage and Tournament and drops the Placements", async () => {
    const pool = await startedPool(3);
    await pool.win(1, 2);
    await dqFromTournament(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      participantId: pool.participants[2]!.id,
    });
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "COMPLETED", stage: "COMPLETED" });
    const preview = await undoDqFromTournamentPreview(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      participantId: pool.participants[2]!.id,
    });
    expect(preview.matches).toHaveLength(2);
    expect(preview.clears).toEqual([]);
    expect(preview.blockedBy).toEqual([]);
    const { publisher, published } = recordingPublisher();

    const result = await undoDqFromTournament(
      db,
      pool.organizer.id,
      { tournamentId: pool.tournamentId, participantId: pool.participants[2]!.id },
      publisher,
    );

    expect(result.participant.tournamentDqAt).toBeNull();
    expect(result.matches).toHaveLength(2);
    for (const m of result.matches) {
      expect(m).toMatchObject({
        status: "READY",
        winnerId: null,
        outcome: null,
        dqParticipantId: null,
        reportedAt: null,
      });
    }
    expect(published.map((e) => e.type)).toEqual([
      "participant.updated",
      "match.updated",
      "match.updated",
      "pool.reopened",
      "stage.reopened",
      "tournament.reopened",
    ]);
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "STARTED", stage: "STARTED" });
    expect(await storedPlacements(pool.tournamentId)).toEqual({});
    // The result Player 1 and 2 played stands.
    expect(await pool.refresh((await pool.between(1, 2)).id)).toMatchObject({ status: "COMPLETED" });
  });

  it("leaves a DQ in a Match an Organizer reported when the Participant's DQ is undone", async () => {
    const pool = await startedPool(4);
    const inMatch = await pool.between(1, 4);
    await dqInMatch(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: inMatch.id,
      version: inMatch.version,
      dqParticipantId: pool.participants[0]!.id,
    });
    await dqFromTournament(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      participantId: pool.participants[0]!.id,
    });

    const result = await undoDqFromTournament(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      participantId: pool.participants[0]!.id,
    });

    // Their Matches against 2 and 3 were cleared, the reported DQ against 4 stays.
    expect(result.matches).toHaveLength(2);
    expect(await pool.refresh(inMatch.id)).toMatchObject({ status: "COMPLETED", outcome: "DQ" });
  });

  it("keeps the other Participant's DQ applying when one of two DQ'd Participants is undone", async () => {
    const pool = await startedPool(4);
    for (const i of [1, 2]) {
      await dqFromTournament(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        participantId: pool.participants[i]!.id,
      });
    }
    // Player 2 was DQ'd first, so they took the loss in Player 2 v Player 3.
    const both = await pool.between(2, 3);
    expect(both).toMatchObject({ dqParticipantId: pool.participants[1]!.id });

    await undoDqFromTournament(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      participantId: pool.participants[1]!.id,
    });

    // Player 3 is still DQ'd, so Player 3 v Player 2 completes again, now as Player 3's loss.
    expect(await pool.refresh(both.id)).toMatchObject({
      status: "COMPLETED",
      dqParticipantId: pool.participants[2]!.id,
      winnerId: pool.participants[1]!.id,
    });
  });

  it("is refused for a Participant who isn't DQ'd and when the Tournament isn't Started", async () => {
    const pool = await startedPool(3);
    await expectRuleViolation(
      undoDqFromTournament(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        participantId: pool.participants[0]!.id,
      }),
      "NOT_DQ_FROM_TOURNAMENT",
    );
    await playAll(pool);
    await expectRuleViolation(
      dqFromTournament(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        participantId: pool.participants[0]!.id,
      }),
      "TOURNAMENT_NOT_STARTED",
    );
  });
});

describe("correcting a round robin result", () => {
  /** Players 1–5 in order, except Player 2 beats Player 1: 2 and 1 swap on Matches won? */
  async function playedWithOneUpset(pool: Pool) {
    await playAll(pool, [[1, 2]]);
    await pool.win(1, 2);
  }

  it("clears no other Match, and shows the Pool's Standings before and after when a position changes", async () => {
    const pool = await startedPool(5);
    await playedWithOneUpset(pool);
    const match = await pool.between(1, 2);
    // Player 1 v Player 2 is decided 2–0 for Player 1. Correct it to a 2–0 win for Player 2.
    const corrected = {
      outcome: "PLAYED" as const,
      scoreA: match.participantAId === pool.participants[0]!.id ? 0 : 2,
      scoreB: match.participantAId === pool.participants[0]!.id ? 2 : 0,
    };

    const preview = await correctionPreview(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
      result: corrected,
    });

    expect(preview.clears).toEqual([]);
    expect(preview.blockedBy).toEqual([]);
    expect(preview.roundRobin).toMatchObject({ changesFinish: true, blocked: false, qualifiers: null });
    expect(preview.roundRobin!.before.map((l) => l.participantId)).toEqual(
      [1, 2, 3, 4, 5].map((n) => pool.participants[n - 1]!.id),
    );
    // Player 2 now has 4 wins and Player 1 has 3.
    expect(preview.roundRobin!.after.map((l) => l.participantId).slice(0, 2)).toEqual([
      pool.participants[1]!.id,
      pool.participants[0]!.id,
    ]);
    const view = await correctionPreviewView(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
      result: corrected,
    });
    expect(view.standings).toMatchObject({ changesFinish: true, blocked: false, qualifiers: null });
    expect(view.standings!.before[0]).toMatchObject({ entryName: "Player 1", position: 1, record: "4–0" });
    expect(view.standings!.after[0]).toMatchObject({ entryName: "Player 2", position: 1, otherPosition: 2 });
    expect(view.clears).toEqual([]);
  });

  it("writes only the corrected Match, and a Completed Tournament stays Completed with Placements from the new Standings", async () => {
    const pool = await startedPool(5);
    await playAll(pool);
    expect(await storedPlacements(pool.tournamentId)).toMatchObject({ "Player 1": "1", "Player 2": "2" });
    const match = await pool.between(1, 2);
    const others = await db.match.findMany({
      where: { tournamentId: pool.tournamentId, id: { not: match.id } },
    });
    const { publisher, published } = recordingPublisher();

    const result = await correctResult(
      db,
      pool.organizer.id,
      {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: match.version,
        result: {
          outcome: "PLAYED",
          scoreA: match.participantAId === pool.participants[0]!.id ? 0 : 2,
          scoreB: match.participantAId === pool.participants[0]!.id ? 2 : 0,
        },
      },
      publisher,
    );

    expect(result.winnerChanged).toBe(true);
    expect(result.matches).toHaveLength(1);
    expect(result.removedMatches).toEqual([]);
    expect(result.match).toMatchObject({
      winnerId: pool.participants[1]!.id,
      reportedById: pool.organizer.id,
    });
    // No other Match changed.
    expect(await db.match.findMany({ where: { id: { in: others.map((m) => m.id) } } })).toEqual(others);
    // The Pool stays complete: only match.updated is published (spec §4.7).
    expect(published.map((e) => e.type)).toEqual(["match.updated"]);
    expect(await statusOf(pool.tournamentId)).toEqual({ tournament: "COMPLETED", stage: "COMPLETED" });
    expect(await storedPlacements(pool.tournamentId)).toMatchObject({ "Player 2": "1", "Player 1": "2" });
    const page = await tournamentPage(db, pool.admin.id, { slug: pool.tournament.slug });
    expect(page.placements.slice(0, 2).map((p) => [p.entryName, p.number])).toEqual([
      ["Player 2", 1],
      ["Player 1", 2],
    ]);
  });

  it("changes a Score without a position change and says so", async () => {
    const pool = await startedPool(5);
    await playAll(pool);
    const match = await pool.between(4, 5);
    const loserA = match.participantAId === pool.participants[3]!.id;

    const view = await correctionPreviewView(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
      result: { outcome: "PLAYED", scoreA: loserA ? 2 : 1, scoreB: loserA ? 1 : 2 },
    });
    const result = await correctResult(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
      version: match.version,
      result: { outcome: "PLAYED", scoreA: loserA ? 2 : 1, scoreB: loserA ? 1 : 2 },
    });

    expect(view.standings).toMatchObject({ changesFinish: false });
    expect(result.winnerChanged).toBe(false);
    expect(result.match).toMatchObject({ scoreA: loserA ? 2 : 1 });
  });

  it("turns a DQ into a played result and back, in a Match, and refuses a bad Score", async () => {
    const pool = await startedPool(4);
    const match = await pool.between(1, 2);
    const dqd = await dqInMatch(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
      version: match.version,
      dqParticipantId: pool.participants[0]!.id,
    });

    await expectRuleViolation(
      correctResult(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: dqd.match.version,
        result: { outcome: "PLAYED", scoreA: 1, scoreB: 1 },
      }),
      "INVALID_SCORE",
    );
    const played = await correctResult(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
      version: dqd.match.version,
      result: {
        outcome: "PLAYED",
        scoreA: match.participantAId === pool.participants[0]!.id ? 2 : 0,
        scoreB: match.participantAId === pool.participants[0]!.id ? 0 : 2,
      },
    });
    expect(played.match).toMatchObject({
      outcome: "PLAYED",
      dqParticipantId: null,
      winnerId: pool.participants[0]!.id,
    });
  });

  it("is refused for a Match that isn't Completed", async () => {
    const pool = await startedPool(4);
    const match = await pool.between(1, 2);

    await expectRuleViolation(
      correctResult(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: match.version,
        result: { outcome: "PLAYED", scoreA: 2, scoreB: 0 },
      }),
      "MATCH_NOT_COMPLETED",
    );
  });

  describe("once the next Stage has started (spec §4.5)", () => {
    /** A completed Pool followed by a Started Stage 2, as shape 2 will have it. */
    async function withLaterStage() {
      const pool = await startedPool(5);
      await playAll(pool);
      await startLaterStage(pool);
      return pool;
    }

    it("refuses a correction that would change a Finish, and says so in the preview", async () => {
      const pool = await withLaterStage();
      const match = await pool.between(1, 2);
      const flipped = {
        outcome: "PLAYED" as const,
        scoreA: match.participantAId === pool.participants[0]!.id ? 0 : 2,
        scoreB: match.participantAId === pool.participants[0]!.id ? 2 : 0,
      };

      const view = await correctionPreviewView(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        result: flipped,
      });
      await expectRuleViolation(
        correctResult(db, pool.organizer.id, {
          tournamentId: pool.tournamentId,
          matchId: match.id,
          version: match.version,
          result: flipped,
        }),
        "LATER_STAGE_STARTED",
      );

      expect(view.standings).toMatchObject({
        changesFinish: true,
        blocked: true,
        qualifiers: { before: ["Player 1", "Player 2"], after: ["Player 2", "Player 1"], changed: true },
      });
      expect(await pool.refresh(match.id)).toMatchObject({ winnerId: pool.participants[0]!.id });
    });

    it("allows a correction that changes no Finish", async () => {
      const pool = await withLaterStage();
      const match = await pool.between(4, 5);
      const loserA = match.participantAId === pool.participants[3]!.id;

      const result = await correctResult(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        matchId: match.id,
        version: match.version,
        result: { outcome: "PLAYED", scoreA: loserA ? 2 : 1, scoreB: loserA ? 1 : 2 },
      });

      expect(result.match).toMatchObject({ outcome: "PLAYED" });
    });

    it("refuses to undo a DQ from the Tournament", async () => {
      const pool = await startedPool(4);
      await dqFromTournament(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        participantId: pool.participants[3]!.id,
      });
      await playAll(pool);
      await startLaterStage(pool);

      const preview = await undoDqFromTournamentPreview(db, pool.organizer.id, {
        tournamentId: pool.tournamentId,
        participantId: pool.participants[3]!.id,
      });
      await expectRuleViolation(
        undoDqFromTournament(db, pool.organizer.id, {
          tournamentId: pool.tournamentId,
          participantId: pool.participants[3]!.id,
        }),
        "LATER_STAGE_STARTED",
      );

      expect(preview.blockedBy).toHaveLength(3);
    });
  });
});

describe("the Match panel and the offline snapshot", () => {
  it("reads a round robin Match with its Pool and Round", async () => {
    const pool = await startedPool(4);
    const match = await pool.between(1, 2);

    const panel = await matchPanel(db, pool.organizer.id, {
      tournamentId: pool.tournamentId,
      matchId: match.id,
    });

    expect(panel).toMatchObject({ side: "ROUND_ROBIN", stageName: "Pools", poolNumber: 1, status: "READY" });
    expect(panel.roundName).toMatch(/^Round \d$/);
  });

  it("includes round robin in the snapshot: Matches, the Stage's rules and no Bracket layout", async () => {
    const pool = await startedPool(5);
    await pool.win(1, 2);

    const snapshot = (await bracketSnapshot(db, pool.organizer.id, { tournamentId: pool.tournamentId }))!;

    expect(snapshot.running).toBeNull();
    expect(snapshot.roundRobin!.stage).toMatchObject({
      pools: [[1, 2, 3, 4, 5]],
      firstTo: 2,
      tieBreakers: ["headToHead", "gameDifference", "gamesWon", "seed"],
      dqFromTournament: [],
    });
    expect(snapshot.matches).toHaveLength(10);
    expect(snapshot.matches.every((m) => m.side === "ROUND_ROBIN")).toBe(true);
    expect(snapshot.matches.filter((m) => m.status === "COMPLETED")).toHaveLength(1);
    expect(Object.keys(snapshot.seeds)).toHaveLength(5);
    expect(snapshot.stages).toMatchObject([{ number: 1, status: "STARTED" }]);
    expect(snapshot.stages[0]!.poolIds).toHaveLength(1);
    expect(snapshot.pools).toMatchObject([{ number: 1, stageName: "Pools" }]);
  });
});
