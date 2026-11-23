import type { Match } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { ForbiddenError, StaleMatchVersionError } from "./errors";
import { callMatch, dqInMatch, reportResult } from "./matches";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { describeMatches, setUpStartedStage } from "./testing/fixtures";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

const dq = (userId: string, match: Match, dqParticipantId: string) =>
  dqInMatch(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    dqParticipantId,
  });

describe("dqInMatch", () => {
  it("completes a Ready Match as a DQ loss with no Score, and moves the opponent on", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const first = await match("WINNERS", 1, 1);

    const result = await dq(organizer.id, first, participants[0]!.id);

    expect(result.match).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: participants[3]!.id,
      dqParticipantId: participants[0]!.id,
      scoreA: null,
      scoreB: null,
      reportedById: organizer.id,
      version: first.version + 1,
    });
    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 4 (COMPLETED)",
      "WINNERS 1.2: Player 2 v Player 3 (READY)",
      "WINNERS 2.1: Player 4 v ? (PENDING)",
    ]);
  });

  it("drops a Participant DQ'd in the Winners Bracket into the Losers Bracket, where they can still play", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    // Player 1 is DQ'd from an In Progress Match.
    const called = await callMatch(
      db,
      organizer.id,
      (({ tournamentId, id, version }) => ({
        tournamentId,
        matchId: id,
        version,
      }))(await match("WINNERS", 1, 1)),
    );
    await dq(organizer.id, called, participants[0]!.id);
    await dq(organizer.id, await match("WINNERS", 1, 2), participants[2]!.id);

    expect(await describeMatches(tournament.id)).toContain("LOSERS 1.1: Player 1 v Player 3 (READY)");
    const losers = await match("LOSERS", 1, 1);
    const played = await reportResult(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: losers.id,
      version: losers.version,
      scoreA: 2,
      scoreB: 0,
    });
    expect(played.match).toMatchObject({ outcome: "PLAYED", winnerId: participants[0]!.id });
  });

  it("only DQs a Participant of a Ready or In Progress Match", async () => {
    const { organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const first = await match("WINNERS", 1, 1);

    await expectRuleViolation(dq(organizer.id, first, participants[1]!.id), "PARTICIPANT_NOT_IN_MATCH");
    await expectRuleViolation(
      dq(organizer.id, await match("WINNERS", 2, 1), participants[0]!.id),
      "MATCH_NOT_READY",
    );
    const { match: completed } = await dq(organizer.id, first, participants[0]!.id);
    await expectRuleViolation(dq(organizer.id, completed, participants[3]!.id), "MATCH_NOT_READY");
  });

  it("rejects a stale version, and is for Organizers and Admins only", async () => {
    const { admin, outsider, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const first = await match("WINNERS", 1, 1);

    expect(await rejectionOf(dq(outsider.id, first, participants[0]!.id))).toBeInstanceOf(ForbiddenError);
    expect(
      await rejectionOf(dq(admin.id, { ...first, version: first.version + 1 }, participants[0]!.id)),
    ).toBeInstanceOf(StaleMatchVersionError);
    expect(await dq(admin.id, first, participants[0]!.id)).toMatchObject({ match: { outcome: "DQ" } });
  });
});
