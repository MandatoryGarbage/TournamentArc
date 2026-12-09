import type { Match, Participant } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { correctResult } from "./corrections";
import { dqFromTournament, undoDqFromTournament } from "./dq-from-tournament";
import { callMatch, dqInMatch, reportResult, uncallMatch } from "./matches";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { setTournamentStatus, setUpStartedStage } from "./testing/fixtures";
import { publishTournament, unpublishTournament } from "./tournaments";

// ui-core spec §5.3: a Started Tournament that's Unpublished has its results paused. Reporting and
// correcting Match results (a DQ included) is refused with RESULTS_PAUSED until it's Published again.
// Seating (call and uncall) and every read are unaffected.

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

async function startedTournament() {
  const setup = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  return setup;
}

const report = (userId: string, match: Match, scoreA = 2, scoreB = 0) =>
  reportResult(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    scoreA,
    scoreB,
  });

const dqIn = (userId: string, match: Match, participant: Participant) =>
  dqInMatch(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    dqParticipantId: participant.id,
  });

const fresh = (match: Match) => db.match.findUniqueOrThrow({ where: { id: match.id } });

describe("results paused while an in-progress Tournament is Unpublished", () => {
  it("refuses to report a result, with a clear message, and changes nothing", async () => {
    const { tournament, admin, organizer, match } = await startedTournament();
    const first = await match("WINNERS", 1, 1);
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });

    for (const user of [organizer, admin]) {
      const error = await rejectionOf(report(user.id, first));
      expect(error).toMatchObject({
        rule: "RESULTS_PAUSED",
        message: expect.stringMatching(/results paused/),
      });
    }

    expect(await fresh(first)).toMatchObject({ status: "READY", version: first.version });
  });

  it("refuses a DQ in a Match", async () => {
    const { tournament, admin, organizer, participants, match } = await startedTournament();
    const first = await match("WINNERS", 1, 1);
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });

    await expectRuleViolation(dqIn(organizer.id, first, participants[0]!), "RESULTS_PAUSED");

    expect(await fresh(first)).toMatchObject({ status: "READY" });
  });

  it("refuses a correction of a Completed Match, including one that undoes a DQ", async () => {
    const { tournament, admin, organizer, participants, match } = await startedTournament();
    const played = await match("WINNERS", 1, 1);
    const dqd = await match("WINNERS", 1, 2);
    await report(organizer.id, played);
    await dqIn(organizer.id, dqd, participants[1]!);
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    const completedPlayed = await fresh(played);
    const completedDq = await fresh(dqd);

    for (const target of [completedPlayed, completedDq]) {
      await expectRuleViolation(
        correctResult(db, organizer.id, {
          tournamentId: tournament.id,
          matchId: target.id,
          version: target.version,
          result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
        }),
        "RESULTS_PAUSED",
      );
      expect(await fresh(target)).toMatchObject({ version: target.version, winnerId: target.winnerId });
    }
  });

  it("refuses a DQ from the Tournament, and undoing one", async () => {
    const { tournament, admin, organizer, participants } = await startedTournament();
    await dqFromTournament(db, organizer.id, {
      tournamentId: tournament.id,
      participantId: participants[3]!.id,
    });
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });

    await expectRuleViolation(
      dqFromTournament(db, organizer.id, { tournamentId: tournament.id, participantId: participants[2]!.id }),
      "RESULTS_PAUSED",
    );
    await expectRuleViolation(
      undoDqFromTournament(db, organizer.id, {
        tournamentId: tournament.id,
        participantId: participants[3]!.id,
      }),
      "RESULTS_PAUSED",
    );
    expect(
      (await db.participant.findUniqueOrThrow({ where: { id: participants[3]!.id } })).tournamentDqAt,
    ).not.toBeNull();
  });

  it("still lets staff call and uncall Matches (seating)", async () => {
    const { tournament, admin, organizer, match } = await startedTournament();
    const first = await match("WINNERS", 1, 1);
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });

    const called = await callMatch(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: first.id,
      version: first.version,
    });
    expect(called.status).toBe("IN_PROGRESS");
    const uncalled = await uncallMatch(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: first.id,
      version: called.version,
    });
    expect(uncalled.status).toBe("READY");
  });

  it("resumes after Publishing again, with everything as it was", async () => {
    const { tournament, admin, organizer, match } = await startedTournament();
    const first = await match("WINNERS", 1, 1);
    const second = await match("WINNERS", 1, 2);
    await report(organizer.id, first);
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    await expectRuleViolation(report(organizer.id, second), "RESULTS_PAUSED");

    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    expect(await fresh(first)).toMatchObject({ status: "COMPLETED" });
    const reported = await report(organizer.id, second);
    expect(reported.match.status).toBe("COMPLETED");
  });

  it("doesn't pause a Completed Tournament that's Unpublished: results can still be corrected", async () => {
    const { tournament, admin, organizer, match } = await startedTournament();
    const first = await match("WINNERS", 1, 1);
    await report(organizer.id, first);
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    await setTournamentStatus(tournament.id, "COMPLETED");
    const completed = await fresh(first);

    const corrected = await correctResult(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: completed.id,
      version: completed.version,
      result: { outcome: "PLAYED", scoreA: 2, scoreB: 1 },
    });

    expect(corrected.match).toMatchObject({ scoreA: 2, scoreB: 1 });
  });

  it("doesn't pause a Published Tournament", async () => {
    const { organizer, match } = await startedTournament();

    const reported = await report(organizer.id, await match("WINNERS", 1, 1));

    expect(reported.match.status).toBe("COMPLETED");
  });
});
