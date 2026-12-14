import type { Match, Participant } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { correctResult } from "./corrections";
import { dqFromTournament, undoDqFromTournament } from "./dq-from-tournament";
import { WinnerChangeNotConfirmedError } from "./errors";
import { callMatch, dqInMatch, reportResult, uncallMatch } from "./matches";
import { db } from "./testing/db";
import { setUpStartedStage } from "./testing/fixtures";
import { publishTournament, unpublishTournament } from "./tournaments";

// Unpublishing only hides (ui-core spec §5.3): a Started Tournament that's Unpublished keeps taking
// results (reports, DQs, corrections), and seating, exactly as when it's Published.

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

async function unpublishedStartedTournament() {
  const setup = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  await unpublishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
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

/** Runs a winner-changing operation, confirming the later Matches it clears the way the UI does. */
async function confirming<T>(
  run: (confirmedClears?: { matchId: string; version: number }[]) => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof WinnerChangeNotConfirmedError)) throw error;
    return run(error.clears.map((m) => ({ matchId: m.id, version: m.version })));
  }
}

const fresh = (match: Match) => db.match.findUniqueOrThrow({ where: { id: match.id } });

describe("results while a Started Tournament is Unpublished", () => {
  it("takes a reported result, from an Organizer and an Admin", async () => {
    const { tournament, admin, organizer, match } = await unpublishedStartedTournament();
    const first = await match("WINNERS", 1, 1);
    const second = await match("WINNERS", 1, 2);

    expect((await report(organizer.id, first)).match.status).toBe("COMPLETED");
    expect((await report(admin.id, second)).match.status).toBe("COMPLETED");

    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).published).toBe(false);
  });

  it("takes a DQ in a Match", async () => {
    const { organizer, participants, match } = await unpublishedStartedTournament();
    const first = await match("WINNERS", 1, 1);

    await dqIn(organizer.id, first, participants[0]!);

    expect(await fresh(first)).toMatchObject({ status: "COMPLETED" });
  });

  it("takes a correction of a Completed Match, including one that undoes a DQ", async () => {
    const { tournament, organizer, participants, match } = await unpublishedStartedTournament();
    const played = await match("WINNERS", 1, 1);
    const dqd = await match("WINNERS", 1, 2);
    await report(organizer.id, played);
    await dqIn(organizer.id, dqd, participants[1]!);
    const completedPlayed = await fresh(played);
    const completedDq = await fresh(dqd);

    for (const target of [completedPlayed, completedDq]) {
      const corrected = await confirming((confirmedClears) =>
        correctResult(db, organizer.id, {
          tournamentId: tournament.id,
          matchId: target.id,
          version: target.version,
          result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
          confirmedClears,
        }),
      );
      expect(corrected.match).toMatchObject({ scoreA: 0, scoreB: 2 });
    }
  });

  it("takes a DQ from the Tournament, and undoing one", async () => {
    const { tournament, organizer, participants } = await unpublishedStartedTournament();

    await dqFromTournament(db, organizer.id, {
      tournamentId: tournament.id,
      participantId: participants[3]!.id,
    });
    expect(
      (await db.participant.findUniqueOrThrow({ where: { id: participants[3]!.id } })).tournamentDqAt,
    ).not.toBeNull();

    await confirming((confirmedClears) =>
      undoDqFromTournament(db, organizer.id, {
        tournamentId: tournament.id,
        participantId: participants[3]!.id,
        confirmedClears,
      }),
    );
    expect(
      (await db.participant.findUniqueOrThrow({ where: { id: participants[3]!.id } })).tournamentDqAt,
    ).toBeNull();
  });

  it("still lets staff call and uncall Matches (seating)", async () => {
    const { tournament, organizer, match } = await unpublishedStartedTournament();
    const first = await match("WINNERS", 1, 1);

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
});
