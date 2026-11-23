import type { Match, Participant } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { correctionPreview, correctResult } from "./corrections";
import { dqFromTournament, undoDqFromTournament, undoDqFromTournamentPreview } from "./dq-from-tournament";
import { ForbiddenError, NotFoundError, WinnerChangeNotConfirmedError } from "./errors";
import { callMatch, dqInMatch, reportResult } from "./matches";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { describeMatches, playStage, setUpSeeded, setUpStartedStage } from "./testing/fixtures";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4 = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

const dqFrom = (userId: string, participant: Participant) =>
  dqFromTournament(db, userId, { tournamentId: participant.tournamentId, participantId: participant.id });

const previewUndo = (userId: string, participant: Participant) =>
  undoDqFromTournamentPreview(db, userId, {
    tournamentId: participant.tournamentId,
    participantId: participant.id,
  });

const undo = (userId: string, participant: Participant, confirmedClears?: Match[]) =>
  undoDqFromTournament(db, userId, {
    tournamentId: participant.tournamentId,
    participantId: participant.id,
    ...(confirmedClears && {
      confirmedClears: confirmedClears.map((m) => ({ matchId: m.id, version: m.version })),
    }),
  });

const report = (userId: string, match: Match, scoreA: number, scoreB: number) =>
  reportResult(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    scoreA,
    scoreB,
  });

const reload = (participant: Participant) =>
  db.participant.findUniqueOrThrow({ where: { id: participant.id } });

const tournamentStatus = async (tournamentId: string) =>
  (await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).status;

/** The Tournament's stored Placements by Participant id: the number, with " DQ" if a DQ decided it. */
async function storedPlacements(tournamentId: string): Promise<Record<string, string>> {
  const rows = await db.placement.findMany({ where: { participant: { tournamentId } } });
  return Object.fromEntries(rows.map((p) => [p.participantId, `${p.number}${p.byDq ? " DQ" : ""}`]));
}

describe("dqFromTournament", () => {
  it("marks the Participant and completes their current Match as a DQ loss reported by no one", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const first = await match("WINNERS", 1, 1);

    const result = await dqFrom(organizer.id, participants[0]!);

    expect(result.participant).toMatchObject({ tournamentDqById: organizer.id });
    expect(result.participant.tournamentDqAt).toBeInstanceOf(Date);
    expect(await reload(participants[0]!)).toEqual(result.participant);
    const completed = await match("WINNERS", 1, 1);
    expect(completed).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: participants[3]!.id,
      dqParticipantId: participants[0]!.id,
      scoreA: null,
      scoreB: null,
      reportedById: null,
      version: first.version + 1,
    });
    expect(completed.reportedAt).toBeInstanceOf(Date);
    expect(result.matches.map((m) => m.id).sort()).toEqual(
      [completed.id, (await match("WINNERS", 2, 1)).id].sort(),
    );
    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 4 (COMPLETED)",
      "WINNERS 1.2: Player 2 v Player 3 (READY)",
      "WINNERS 2.1: Player 4 v ? (PENDING)",
    ]);
  });

  it("completes an In Progress current Match as well", async () => {
    const { organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const first = await match("WINNERS", 1, 1);
    await callMatch(db, organizer.id, {
      tournamentId: first.tournamentId,
      matchId: first.id,
      version: first.version,
    });

    await dqFrom(organizer.id, participants[3]!);

    expect(await match("WINNERS", 1, 1)).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      dqParticipantId: participants[3]!.id,
    });

    // Undone, it goes back to Ready rather than In Progress: the Organizer calls it again.
    const { clears } = await previewUndo(organizer.id, participants[3]!);
    await undo(organizer.id, participants[3]!, clears);
    expect(await match("WINNERS", 1, 1)).toMatchObject({ status: "READY" });
  });

  describe("opponents never wait", () => {
    it("a Match filled later by another Organizer's report completes as a DQ loss straight away", async () => {
      const { tournament, organizer, admin, participants, match } = await setUpStartedStage({
        format: "DOUBLE_ELIMINATION",
        count: 4,
        stages: singleStage,
      });
      await dqFrom(organizer.id, participants[0]!);
      // Player 1 has dropped into the Losers Bracket, waiting for the loser of Player 2 v Player 3.
      expect(await describeMatches(tournament.id)).toContain("LOSERS 1.1: Player 1 v ? (PENDING)");

      const reported = await report(admin.id, await match("WINNERS", 1, 2), 2, 0);

      const losers = await match("LOSERS", 1, 1);
      expect(losers).toMatchObject({
        status: "COMPLETED",
        outcome: "DQ",
        winnerId: participants[2]!.id,
        dqParticipantId: participants[0]!.id,
        reportedById: null,
      });
      expect(reported.matches.map((m) => m.id)).toContain(losers.id);
      expect(await describeMatches(tournament.id)).toEqual([
        "WINNERS 1.1: Player 1 v Player 4 (COMPLETED)",
        "WINNERS 1.2: Player 2 v Player 3 (COMPLETED)",
        "WINNERS 2.1: Player 4 v Player 2 (READY)",
        "LOSERS 1.1: Player 1 v Player 3 (COMPLETED)",
        "LOSERS 2.1: ? v Player 3 (PENDING)",
        "GRAND_FINALS 1.1: ? v ? (PENDING)",
      ]);
    });

    it("a Match they reach after winning completes once the opponent is known, and can complete the Tournament", async () => {
      const { tournament, organizer, participants, match } = await setUpStartedStage({
        format: "SINGLE_ELIMINATION",
        count: 4,
        stages: singleStage,
      });
      await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
      // Player 1 is waiting in the final, so nothing is completed yet.
      const { matches } = await dqFrom(organizer.id, participants[0]!);
      expect(matches).toEqual([]);

      const reported = await report(organizer.id, await match("WINNERS", 1, 2), 2, 1);

      expect(await match("WINNERS", 2, 1)).toMatchObject({
        status: "COMPLETED",
        outcome: "DQ",
        winnerId: participants[1]!.id,
        dqParticipantId: participants[0]!.id,
      });
      expect(reported).toMatchObject({ tournamentCompleted: true });
      expect(await tournamentStatus(tournament.id)).toBe("COMPLETED");
      // Player 1 played a Match, so gets the Placement of the Round a DQ knocked them out in.
      expect(await storedPlacements(tournament.id)).toMatchObject({
        [participants[0]!.id]: "2 DQ",
        // Player 2 won the final by DQ, so a DQ decided theirs too.
        [participants[1]!.id]: "1 DQ",
      });
    });

    it("a correction that sends them on applies it too", async () => {
      const { organizer, participants, match } = await setUpStartedStage({
        format: "SINGLE_ELIMINATION",
        count: 4,
        stages: singleStage,
      });
      await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
      const semifinal = await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
      // Player 3 is already knocked out when DQ'd from the Tournament.
      await dqFrom(organizer.id, participants[2]!);
      const { clears } = await correctionPreview(db, organizer.id, {
        tournamentId: semifinal.match.tournamentId,
        matchId: semifinal.match.id,
      });

      await correctResult(db, organizer.id, {
        tournamentId: semifinal.match.tournamentId,
        matchId: semifinal.match.id,
        version: semifinal.match.version,
        result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
        confirmedClears: clears.map((m) => ({ matchId: m.id, version: m.version })),
      });

      expect(await match("WINNERS", 2, 1)).toMatchObject({
        status: "COMPLETED",
        outcome: "DQ",
        winnerId: participants[0]!.id,
        dqParticipantId: participants[2]!.id,
      });
    });

    it("a Match in a later Stage completes when that Stage starts", async () => {
      const { tournament, organizer, admin, stageIds, match } = await setUpStartedStage({
        format: "DOUBLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      await playStage(tournament.id, 1, organizer.id);
      const qualifierId = (await match("WINNERS", 2, 1)).winnerId!;
      await dqFrom(organizer.id, await db.participant.findUniqueOrThrow({ where: { id: qualifierId } }));

      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });

      const theirs = await db.match.findMany({
        where: {
          tournamentId: tournament.id,
          pool: { stageId: stageIds[1]! },
          OR: [{ participantAId: qualifierId }, { participantBId: qualifierId }],
        },
      });
      // Every Match of theirs whose opponent is known is a DQ loss. One still waiting on its opponent
      // (in the Losers Bracket, after the first DQ loss) completes when the opponent arrives.
      const decided = theirs.filter((m) => m.participantAId !== null && m.participantBId !== null);
      expect(decided.length).toBeGreaterThan(0);
      for (const m of decided) {
        expect(m).toMatchObject({ status: "COMPLETED", outcome: "DQ", dqParticipantId: qualifierId });
      }
    });
  });

  it("gives the loss to whoever was DQ'd from the Tournament first when both Participants were", async () => {
    const { organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: singleStage,
    });
    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    await dqFrom(organizer.id, participants[0]!);
    // Player 1 loses their next Match by DQ to the winner of the second Winners Bracket Round 1 Match.
    const second = await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
    const loserId = second.match.participantBId!;
    // That Match's loser is knocked out, then DQ'd from the Tournament after Player 1.
    await dqFrom(organizer.id, await db.participant.findUniqueOrThrow({ where: { id: loserId } }));
    const { clears } = await correctionPreview(db, organizer.id, {
      tournamentId: second.match.tournamentId,
      matchId: second.match.id,
    });

    // Corrected, they meet Player 1 instead, and both are DQ'd from the Tournament.
    await correctResult(db, organizer.id, {
      tournamentId: second.match.tournamentId,
      matchId: second.match.id,
      version: second.match.version,
      result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
      confirmedClears: clears.map((m) => ({ matchId: m.id, version: m.version })),
    });

    expect(await match("WINNERS", 2, 1)).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: loserId,
      dqParticipantId: participants[0]!.id,
    });
  });

  it("is rejected unless the Tournament is Started, or when the Participant already is DQ'd", async () => {
    const draft = await setUpSeeded({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    await expectRuleViolation(dqFrom(draft.organizer.id, draft.participants[0]!), "TOURNAMENT_NOT_STARTED");
    expect((await reload(draft.participants[0]!)).tournamentDqAt).toBeNull();

    const { organizer, participants } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await dqFrom(organizer.id, participants[0]!);
    await expectRuleViolation(dqFrom(organizer.id, participants[0]!), "ALREADY_DQ_FROM_TOURNAMENT");
  });

  it("is for Organizers and Admins only, and only for Participants of the Tournament", async () => {
    const { tournament, admin, outsider, participants } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const other = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });

    expect(await rejectionOf(dqFrom(outsider.id, participants[0]!))).toBeInstanceOf(ForbiddenError);
    expect(
      await rejectionOf(
        dqFromTournament(db, admin.id, {
          tournamentId: tournament.id,
          participantId: other.participants[0]!.id,
        }),
      ),
    ).toBeInstanceOf(NotFoundError);
    expect(await dqFrom(admin.id, participants[0]!)).toMatchObject({
      participant: { tournamentDqById: admin.id },
    });
  });
});

describe("undoDqFromTournament", () => {
  it("removes the mark and restores their Match to Ready", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await dqFrom(organizer.id, participants[0]!);
    const preview = await previewUndo(organizer.id, participants[0]!);
    expect(preview.matches.map((m) => m.id)).toEqual([(await match("WINNERS", 1, 1)).id]);
    // Player 4 had moved on to the final, so clearing it has to be confirmed.
    expect(preview.clears.map((m) => m.id)).toEqual([(await match("WINNERS", 2, 1)).id]);
    expect(preview.blockedBy).toEqual([]);

    const result = await undo(organizer.id, participants[0]!, preview.clears);

    expect(result.participant).toMatchObject({ tournamentDqAt: null, tournamentDqById: null });
    expect(await reload(participants[0]!)).toEqual(result.participant);
    expect(await match("WINNERS", 1, 1)).toMatchObject({
      status: "READY",
      outcome: null,
      winnerId: null,
      dqParticipantId: null,
      reportedAt: null,
    });
    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 4 (READY)",
      "WINNERS 1.2: Player 2 v Player 3 (READY)",
      "WINNERS 2.1: ? v ? (PENDING)",
    ]);
    expect(result.matches.map((m) => m.id).sort()).toEqual(
      [(await match("WINNERS", 1, 1)).id, (await match("WINNERS", 2, 1)).id].sort(),
    );
  });

  it("clears every DQ-decided Match and what they reached, back to Pending or Ready, once confirmed", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await dqFrom(organizer.id, participants[0]!);
    await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
    const before = await describeMatches(tournament.id);

    const preview = await previewUndo(organizer.id, participants[0]!);
    expect(preview.matches.map((m) => [m.side, m.round, m.position])).toEqual([
      ["WINNERS", 1, 1],
      ["LOSERS", 1, 1],
    ]);
    expect(preview.clears.map((m) => [m.side, m.round, m.position])).toEqual([
      ["WINNERS", 2, 1],
      ["LOSERS", 2, 1],
    ]);

    // Clearing later Matches has to be confirmed, as for a winner-changing correction.
    const unconfirmed = await rejectionOf(undo(organizer.id, participants[0]!));
    expect(unconfirmed).toBeInstanceOf(WinnerChangeNotConfirmedError);
    expect((unconfirmed as WinnerChangeNotConfirmedError).clears).toEqual(preview.clears);
    expect(await describeMatches(tournament.id)).toEqual(before);
    expect((await reload(participants[0]!)).tournamentDqAt).not.toBeNull();

    const result = await undo(organizer.id, participants[0]!, preview.clears);

    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 4 (READY)",
      "WINNERS 1.2: Player 2 v Player 3 (COMPLETED)",
      "WINNERS 2.1: ? v Player 2 (PENDING)",
      "LOSERS 1.1: ? v Player 3 (PENDING)",
      "LOSERS 2.1: ? v ? (PENDING)",
      "GRAND_FINALS 1.1: ? v ? (PENDING)",
    ]);
    expect(result.matches.map((m) => m.id).sort()).toEqual(
      [...preview.matches, ...preview.clears].map((m) => m.id).sort(),
    );
  });

  it("leaves a DQ in a Match an Organizer reported as it is", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const first = await match("WINNERS", 1, 1);
    await dqInMatch(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: first.id,
      version: first.version,
      dqParticipantId: participants[0]!.id,
    });
    await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
    await dqFrom(organizer.id, participants[0]!);
    expect(await match("LOSERS", 1, 1)).toMatchObject({ status: "COMPLETED", reportedById: null });

    const preview = await previewUndo(organizer.id, participants[0]!);
    expect(preview.matches.map((m) => [m.side, m.round])).toEqual([["LOSERS", 1]]);
    await undo(organizer.id, participants[0]!, preview.clears);

    expect(await match("WINNERS", 1, 1)).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      reportedById: organizer.id,
    });
    expect(await describeMatches(tournament.id)).toContain("LOSERS 1.1: Player 1 v Player 3 (READY)");
  });

  it("keeps applying DQ from the Tournament to anyone else still marked", async () => {
    const { organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await dqFrom(organizer.id, participants[0]!);
    // Player 4 won by DQ and is now DQ'd from the Tournament too, waiting in the final.
    await dqFrom(organizer.id, participants[3]!);
    const { clears } = await previewUndo(organizer.id, participants[0]!);

    await undo(organizer.id, participants[0]!, clears);

    expect(await match("WINNERS", 1, 1)).toMatchObject({
      status: "COMPLETED",
      outcome: "DQ",
      winnerId: participants[0]!.id,
      dqParticipantId: participants[3]!.id,
    });
  });

  it("sends a Tournament the DQs completed back to Started, and deletes its Placements", async () => {
    const { tournament, organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    await dqFrom(organizer.id, participants[0]!);
    await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
    expect(await tournamentStatus(tournament.id)).toBe("COMPLETED");
    expect(Object.keys(await storedPlacements(tournament.id))).toHaveLength(4);
    const stage = await db.stage.findFirstOrThrow({ where: { tournamentId: tournament.id } });
    expect(stage.status).toBe("COMPLETED");

    const result = await undo(organizer.id, participants[0]!);

    expect(result).toMatchObject({
      tournamentReopened: true,
      reopenedStages: [expect.objectContaining({ id: stage.id, status: "STARTED" })],
      reopenedPoolIds: [(await match("WINNERS", 2, 1)).poolId],
    });
    expect(await match("WINNERS", 2, 1)).toMatchObject({ status: "READY" });
    expect(await tournamentStatus(tournament.id)).toBe("STARTED");
    expect(await storedPlacements(tournament.id)).toEqual({});

    // Played out, the Tournament completes again with Placements stored.
    const { tournamentCompleted } = await report(organizer.id, await match("WINNERS", 2, 1), 2, 0);
    expect(tournamentCompleted).toBe(true);
    expect(await storedPlacements(tournament.id)).toMatchObject({ [participants[0]!.id]: "1" });
  });

  it("is rejected when a Match it would clear is in a later Stage that has started", async () => {
    const { tournament, organizer, admin, participants, stageIds } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: poolsThenTop4,
    });
    await dqFrom(organizer.id, participants[0]!);
    await playStage(tournament.id, 1, organizer.id);
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });
    const preview = await previewUndo(organizer.id, participants[0]!);
    expect(preview.blockedBy.length).toBeGreaterThan(0);
    const before = await describeMatches(tournament.id);

    await expectRuleViolation(undo(organizer.id, participants[0]!, preview.clears), "LATER_STAGE_STARTED");

    expect(await describeMatches(tournament.id)).toEqual(before);
    expect((await reload(participants[0]!)).tournamentDqAt).not.toBeNull();
  });

  it("is rejected unless the Participant is DQ'd from the Tournament", async () => {
    const { organizer, participants } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });

    await expectRuleViolation(undo(organizer.id, participants[0]!), "NOT_DQ_FROM_TOURNAMENT");
    await expectRuleViolation(previewUndo(organizer.id, participants[0]!), "NOT_DQ_FROM_TOURNAMENT");
  });

  it("is for Organizers and Admins only", async () => {
    const { admin, organizer, outsider, participants } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await dqFrom(organizer.id, participants[0]!);

    expect(await rejectionOf(previewUndo(outsider.id, participants[0]!))).toBeInstanceOf(ForbiddenError);
    expect(await rejectionOf(undo(outsider.id, participants[0]!))).toBeInstanceOf(ForbiddenError);
    const { clears } = await previewUndo(admin.id, participants[0]!);
    expect(await undo(admin.id, participants[0]!, clears)).toMatchObject({
      participant: { tournamentDqAt: null },
    });
  });
});
