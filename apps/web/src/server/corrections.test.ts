import type { Match } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { correctionPreview, correctResult } from "./corrections";
import { ForbiddenError, StaleMatchVersionError, WinnerChangeNotConfirmedError } from "./errors";
import { dqInMatch, reportResult } from "./matches";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { describeMatches, playStage, setUpStartedStage } from "./testing/fixtures";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const poolsThenTop4 = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

const report = (userId: string, match: Match, scoreA: number, scoreB: number) =>
  reportResult(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    scoreA,
    scoreB,
  });

const preview = (userId: string, match: Match) =>
  correctionPreview(db, userId, { tournamentId: match.tournamentId, matchId: match.id });

/** The Tournament's stored Placements by Participant id: the number, with " DQ" if a DQ decided it. */
async function storedPlacements(tournamentId: string): Promise<Record<string, string>> {
  const rows = await db.placement.findMany({ where: { participant: { tournamentId } } });
  return Object.fromEntries(rows.map((p) => [p.participantId, `${p.number}${p.byDq ? " DQ" : ""}`]));
}

const confirmationOf = (matches: Match[]) => matches.map((m) => ({ matchId: m.id, version: m.version }));

/** Corrects the Match as it is now to a played Score, confirming `confirmedClears` if given. */
const correct = (userId: string, match: Match, scoreA: number, scoreB: number, confirmedClears?: Match[]) =>
  correctResult(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    result: { outcome: "PLAYED", scoreA, scoreB },
    ...(confirmedClears && { confirmedClears: confirmationOf(confirmedClears) }),
  });

/**
 * Double Elimination, 4 Participants, First To 2: Player 1 beats Player 4 and Player 2 beats
 * Player 3 in the Winners Bracket, and Player 4 beats Player 3 in the Losers Bracket.
 */
async function setUpLosersBracketPlayed() {
  const setup = await setUpStartedStage({ format: "DOUBLE_ELIMINATION", count: 4, stages: singleStage });
  const { organizer, match } = setup;
  await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
  await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
  await report(organizer.id, await match("LOSERS", 1, 1), 2, 0);
  return setup;
}

describe("correctionPreview", () => {
  it("lists every later Match the result reached, through the winner or the loser, in Bracket order", async () => {
    const { organizer, match } = await setUpLosersBracketPlayed();
    const first = await match("WINNERS", 1, 1);

    const { match: previewed, clears, blockedBy } = await preview(organizer.id, first);

    expect(previewed).toEqual(first);
    expect(clears).toEqual([
      await match("WINNERS", 2, 1),
      await match("LOSERS", 1, 1),
      await match("LOSERS", 2, 1),
    ]);
    expect(blockedBy).toEqual([]);
  });

  it("only previews a Completed Match, and is for Organizers and Admins only", async () => {
    const { organizer, outsider, match } = await setUpLosersBracketPlayed();

    await expectRuleViolation(preview(organizer.id, await match("WINNERS", 2, 1)), "MATCH_NOT_COMPLETED");
    expect(await rejectionOf(preview(outsider.id, await match("WINNERS", 1, 1)))).toBeInstanceOf(
      ForbiddenError,
    );
  });
});

describe("correctResult", () => {
  it("changes only the Score when the winner stays the same", async () => {
    const { tournament, admin, match } = await setUpLosersBracketPlayed();
    const before = await describeMatches(tournament.id);
    const others = await db.match.findMany({ where: { tournamentId: tournament.id } });
    const first = await match("WINNERS", 1, 1);

    const result = await correct(admin.id, first, 2, 1);

    expect(result).toMatchObject({ winnerChanged: false, removedMatches: [], reopenedStages: [] });
    expect(result.matches.map((m) => m.id)).toEqual([first.id]);
    expect(result.match).toMatchObject({
      scoreA: 2,
      scoreB: 1,
      winnerId: first.winnerId,
      reportedById: admin.id,
      version: first.version + 1,
    });
    expect(await describeMatches(tournament.id)).toEqual(before);
    const after = await db.match.findMany({ where: { tournamentId: tournament.id, id: { not: first.id } } });
    expect(after).toEqual(expect.arrayContaining(others.filter((m) => m.id !== first.id)));
  });

  it("writes nothing when the corrected result is the one already stored", async () => {
    const { organizer, match } = await setUpLosersBracketPlayed();
    const first = await match("WINNERS", 1, 1);

    const result = await correct(organizer.id, first, first.scoreA!, first.scoreB!);

    expect(result).toMatchObject({ match: first, matches: [], winnerChanged: false });
    expect(await match("WINNERS", 1, 1)).toEqual(first);
  });

  it("rejects an invalid Score, a Match that isn't Completed, and a stale version, without writing", async () => {
    const { tournament, organizer, match } = await setUpLosersBracketPlayed();
    const first = await match("WINNERS", 1, 1);
    const before = await db.match.findMany({ where: { tournamentId: tournament.id } });

    await expectRuleViolation(correct(organizer.id, first, 3, 0), "INVALID_SCORE");
    await expectRuleViolation(
      correct(organizer.id, await match("WINNERS", 2, 1), 2, 0),
      "MATCH_NOT_COMPLETED",
    );
    const stale = await rejectionOf(correct(organizer.id, { ...first, version: first.version + 1 }, 2, 1));
    expect(stale).toBeInstanceOf(StaleMatchVersionError);

    expect(await db.match.findMany({ where: { tournamentId: tournament.id } })).toEqual(
      expect.arrayContaining(before),
    );
  });

  it("asks for confirmation of a winner change, listing what it would clear", async () => {
    const { tournament, organizer, match } = await setUpLosersBracketPlayed();
    const before = await describeMatches(tournament.id);
    const first = await match("WINNERS", 1, 1);

    const error = await rejectionOf(correct(organizer.id, first, 0, 2));

    expect(error).toBeInstanceOf(WinnerChangeNotConfirmedError);
    expect((error as WinnerChangeNotConfirmedError).clears).toEqual(
      (await preview(organizer.id, first)).clears,
    );
    expect(await describeMatches(tournament.id)).toEqual(before);
  });

  it("on confirmation, clears every affected Match and re-applies the corrected result as a new report", async () => {
    const { tournament, organizer, participants, match } = await setUpLosersBracketPlayed();
    const first = await match("WINNERS", 1, 1);
    const { clears } = await preview(organizer.id, first);

    const result = await correct(organizer.id, first, 0, 2, clears);

    expect(result.winnerChanged).toBe(true);
    expect(result.match).toMatchObject({ winnerId: participants[3]!.id, scoreA: 0, scoreB: 2 });
    expect(await describeMatches(tournament.id)).toEqual([
      "WINNERS 1.1: Player 1 v Player 4 (COMPLETED)",
      "WINNERS 1.2: Player 2 v Player 3 (COMPLETED)",
      "WINNERS 2.1: Player 4 v Player 2 (READY)",
      "LOSERS 1.1: Player 1 v Player 3 (READY)",
      "LOSERS 2.1: ? v ? (PENDING)",
      "GRAND_FINALS 1.1: ? v ? (PENDING)",
    ]);
    // The cleared Losers Bracket Match has no result left.
    expect(await match("LOSERS", 1, 1)).toMatchObject({
      winnerId: null,
      outcome: null,
      scoreA: null,
      scoreB: null,
      reportedById: null,
      reportedAt: null,
    });
    // Each cleared Match was written once, version-checked: one `match.updated` per affected Match.
    expect(result.matches.map((m) => m.id).sort()).toEqual([first.id, ...clears.map((m) => m.id)].sort());
    for (const cleared of clears) {
      expect(result.matches.find((m) => m.id === cleared.id)!.version).toBe(cleared.version + 1);
    }
  });

  it("rejects a confirmation that no longer matches what the correction would clear", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
    const first = await match("WINNERS", 1, 1);
    const { clears } = await preview(organizer.id, first);
    expect(clears.map((m) => m.id)).toEqual([(await match("WINNERS", 2, 1)).id]);

    // Another Organizer reports the final after the preview.
    await report(organizer.id, await match("WINNERS", 2, 1), 2, 0);
    const before = await describeMatches(tournament.id);

    const stale = await rejectionOf(correct(organizer.id, first, 0, 2, clears));
    expect(stale).toBeInstanceOf(StaleMatchVersionError);
    expect(stale).toMatchObject({ matchId: clears[0]!.id, expectedVersion: clears[0]!.version });
    const other = await rejectionOf(correct(organizer.id, first, 0, 2, [first]));
    expect(other).toBeInstanceOf(WinnerChangeNotConfirmedError);
    expect(await describeMatches(tournament.id)).toEqual(before);
  });

  it("needs no confirmation when the winner change clears nothing", async () => {
    const { organizer, participants, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await report(organizer.id, await match("WINNERS", 1, 1), 2, 0);
    await report(organizer.id, await match("WINNERS", 1, 2), 2, 0);
    const final = await report(organizer.id, await match("WINNERS", 2, 1), 2, 0);
    expect(final.tournamentCompleted).toBe(true);

    const result = await correct(organizer.id, final.match, 0, 2);

    expect(result).toMatchObject({ winnerChanged: true, tournamentReopened: false });
    expect(result.match.winnerId).toBe(participants[1]!.id);
  });

  describe("Stage boundary", () => {
    /** Double Elimination, 8 Participants in 2 Pools sending 2 each to Top 4, with Pools played. */
    async function setUpPoolsPlayed() {
      const setup = await setUpStartedStage({
        format: "DOUBLE_ELIMINATION",
        count: 8,
        stages: poolsThenTop4,
      });
      await playStage(setup.tournament.id, 1, setup.organizer.id);
      return setup;
    }

    it("rejects a winner change reaching a later Stage that has started, but allows a Score-only correction there", async () => {
      const { tournament, admin, organizer, stageIds, match } = await setUpPoolsPlayed();
      await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[1]! });
      const poolFinal = await match("WINNERS", 2, 1);
      const { clears, blockedBy } = await preview(organizer.id, poolFinal);
      expect(blockedBy.length).toBeGreaterThan(0);
      expect(clears).toEqual(expect.arrayContaining(blockedBy));
      const before = await describeMatches(tournament.id);

      await expectRuleViolation(correct(organizer.id, poolFinal, 0, 2, clears), "LATER_STAGE_STARTED");
      expect(await describeMatches(tournament.id)).toEqual(before);

      const result = await correct(organizer.id, poolFinal, 2, 1);
      expect(result).toMatchObject({ winnerChanged: false, match: { scoreA: 2, scoreB: 1 } });
      expect(await describeMatches(tournament.id)).toEqual(before);
    });

    it("sends a Completed Pool and Stage whose Qualifiers change back to Started", async () => {
      const { tournament, organizer, stageIds, match } = await setUpPoolsPlayed();
      const stage = await db.stage.findUniqueOrThrow({
        where: { id: stageIds[0]! },
        include: { pools: true },
      });
      expect(stage.status).toBe("COMPLETED");
      const first = await match("WINNERS", 1, 1);
      const { clears } = await preview(organizer.id, first);

      const result = await correct(organizer.id, first, 0, 2, clears);

      expect(result.reopenedPoolIds).toEqual([first.poolId]);
      expect(result.reopenedStages).toEqual([expect.objectContaining({ id: stage.id, status: "STARTED" })]);
      expect(await db.stage.findUniqueOrThrow({ where: { id: stage.id } })).toMatchObject({
        status: "STARTED",
      });

      // Playing the Pool out again completes it, and the Stage, once more.
      await playStage(tournament.id, 1, organizer.id);
      expect(await db.stage.findUniqueOrThrow({ where: { id: stage.id } })).toMatchObject({
        status: "COMPLETED",
      });
    });
  });

  describe("Grand Finals", () => {
    /**
     * Double Elimination, 4 Participants, played to the end: Participant A wins every Match except
     * Grand Finals, which the Losers Bracket Participant wins, and the Winners Bracket Participant
     * then wins Grand Finals Reset.
     */
    async function setUpResetPlayed() {
      const setup = await setUpStartedStage({ format: "DOUBLE_ELIMINATION", count: 4, stages: singleStage });
      const { tournament, organizer, match } = setup;
      await playStage(tournament.id, 1, organizer.id, (m) =>
        m.position.side === "grandFinals"
          ? { scoreA: 0, scoreB: m.firstTo }
          : { scoreA: m.firstTo, scoreB: 0 },
      );
      // playStage leaves Grand Finals Reset, which isn't one of the layout's Stage Matches.
      const reset = await match("GRAND_FINALS", 2, 1);
      const { tournamentCompleted } = await report(organizer.id, reset, 2, 0);
      expect(tournamentCompleted).toBe(true);
      return {
        ...setup,
        grandFinals: await match("GRAND_FINALS", 1, 1),
        reset: await match("GRAND_FINALS", 2, 1),
      };
    }

    it("removes Grand Finals Reset when Grand Finals no longer calls for it", async () => {
      const { tournament, organizer, grandFinals, reset } = await setUpResetPlayed();
      expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe(
        "COMPLETED",
      );
      const { clears } = await preview(organizer.id, grandFinals);
      expect(clears.map((m) => m.id)).toEqual([reset.id]);

      const result = await correct(organizer.id, grandFinals, 2, 0, clears);

      expect(result.removedMatches).toEqual([reset]);
      expect(await db.match.findUnique({ where: { id: reset.id } })).toBeNull();
      expect(result).toMatchObject({ tournamentReopened: false, tournamentCompleted: false });
      expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe(
        "COMPLETED",
      );
    });

    it("sends a Completed Tournament whose winner is no longer known back to Started", async () => {
      const { tournament, organizer, match } = await setUpResetPlayed();
      const first = await match("WINNERS", 1, 1);
      const { clears } = await preview(organizer.id, first);

      const result = await correct(organizer.id, first, 0, 2, clears);

      expect(result.tournamentReopened).toBe(true);
      expect(result.reopenedStages).toHaveLength(1);
      expect(result.removedMatches.map((m) => m.side)).toEqual(["GRAND_FINALS"]);
      expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe(
        "STARTED",
      );
    });

    describe("stored Placements", () => {
      it("are deleted when a correction sends the Tournament back to Started", async () => {
        const { tournament, organizer, match } = await setUpResetPlayed();
        expect(Object.keys(await storedPlacements(tournament.id))).toHaveLength(4);
        const first = await match("WINNERS", 1, 1);
        const { clears } = await preview(organizer.id, first);

        await correct(organizer.id, first, 0, 2, clears);

        expect(await storedPlacements(tournament.id)).toEqual({});
      });

      it("are stored when the corrected result completes the Tournament", async () => {
        const setup = await setUpStartedStage({
          format: "DOUBLE_ELIMINATION",
          count: 4,
          stages: singleStage,
        });
        const { tournament, organizer, match } = setup;
        // The Losers Bracket Participant wins Grand Finals, so the Reset is created but not played.
        await playStage(tournament.id, 1, organizer.id, (m) =>
          m.position.side === "grandFinals"
            ? { scoreA: 0, scoreB: m.firstTo }
            : { scoreA: m.firstTo, scoreB: 0 },
        );
        const grandFinals = await match("GRAND_FINALS", 1, 1);
        expect(await storedPlacements(tournament.id)).toEqual({});
        const { clears } = await preview(organizer.id, grandFinals);

        // Corrected, the Winners Bracket Participant wins Grand Finals, which completes the Tournament.
        const result = await correct(organizer.id, grandFinals, 2, 0, clears);

        expect(result.tournamentCompleted).toBe(true);
        const placements = await storedPlacements(tournament.id);
        expect(placements[grandFinals.participantAId!]).toBe("1");
        expect(placements[grandFinals.participantBId!]).toBe("2");
      });

      it("are recomputed when a correction changes the winner of a Tournament that stays Completed", async () => {
        const { tournament, organizer, reset } = await setUpResetPlayed();
        expect(await storedPlacements(tournament.id)).toMatchObject({
          [reset.participantAId!]: "1",
          [reset.participantBId!]: "2",
        });

        const result = await correct(organizer.id, reset, 0, 2);

        expect(result).toMatchObject({ winnerChanged: true, tournamentReopened: false });
        expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe(
          "COMPLETED",
        );
        expect(await storedPlacements(tournament.id)).toMatchObject({
          [reset.participantAId!]: "2",
          [reset.participantBId!]: "1",
        });
      });

      it("are recomputed when a DQ in a Completed Tournament is undone", async () => {
        const { tournament, organizer, participants, match } = await setUpStartedStage({
          format: "SINGLE_ELIMINATION",
          count: 4,
          stages: singleStage,
        });
        const first = await match("WINNERS", 1, 1);
        const { match: dqd } = await dqInMatch(db, organizer.id, {
          tournamentId: tournament.id,
          matchId: first.id,
          version: first.version,
          dqParticipantId: participants[3]!.id,
        });
        await playStage(tournament.id, 1, organizer.id);
        // Player 4 never played a Match, so gets no Placement.
        expect(await storedPlacements(tournament.id)).not.toHaveProperty(participants[3]!.id);

        await correct(organizer.id, dqd, 2, 1);

        expect(await storedPlacements(tournament.id)).toMatchObject({ [participants[3]!.id]: "3" });
      });
    });
  });

  describe("undoing a DQ in a Match", () => {
    it("turns a DQ into a played result for the same winner, changing nothing else", async () => {
      const { tournament, organizer, participants, match } = await setUpStartedStage({
        format: "SINGLE_ELIMINATION",
        count: 4,
        stages: singleStage,
      });
      const first = await match("WINNERS", 1, 1);
      const { match: dqd } = await dqInMatch(db, organizer.id, {
        tournamentId: tournament.id,
        matchId: first.id,
        version: first.version,
        dqParticipantId: participants[3]!.id,
      });
      const before = await describeMatches(tournament.id);

      const result = await correct(organizer.id, dqd, 2, 1);

      expect(result).toMatchObject({ winnerChanged: false });
      expect(result.match).toMatchObject({
        outcome: "PLAYED",
        scoreA: 2,
        scoreB: 1,
        dqParticipantId: null,
        winnerId: participants[0]!.id,
      });
      expect(await describeMatches(tournament.id)).toEqual(before);
    });

    it("DQs the other Participant instead, clearing what the first DQ decided", async () => {
      const { tournament, organizer, participants, match } = await setUpStartedStage({
        format: "SINGLE_ELIMINATION",
        count: 4,
        stages: singleStage,
      });
      const first = await match("WINNERS", 1, 1);
      const { match: dqd } = await dqInMatch(db, organizer.id, {
        tournamentId: tournament.id,
        matchId: first.id,
        version: first.version,
        dqParticipantId: participants[3]!.id,
      });
      const { clears } = await preview(organizer.id, dqd);

      const result = await correctResult(db, organizer.id, {
        tournamentId: tournament.id,
        matchId: dqd.id,
        version: dqd.version,
        result: { outcome: "DQ", dqParticipantId: participants[0]!.id },
        confirmedClears: confirmationOf(clears),
      });

      expect(result.match).toMatchObject({ outcome: "DQ", winnerId: participants[3]!.id });
      expect(await describeMatches(tournament.id)).toContain("WINNERS 2.1: Player 4 v ? (PENDING)");
    });

    it("rejects a DQ of someone not in the Match", async () => {
      const { organizer, participants, match } = await setUpLosersBracketPlayed();
      const first = await match("WINNERS", 1, 1);

      await expectRuleViolation(
        correctResult(db, organizer.id, {
          tournamentId: first.tournamentId,
          matchId: first.id,
          version: first.version,
          result: { outcome: "DQ", dqParticipantId: participants[1]!.id },
        }),
        "PARTICIPANT_NOT_IN_MATCH",
      );
    });
  });

  it("is for Organizers and Admins only", async () => {
    const { outsider, match } = await setUpLosersBracketPlayed();
    expect(await rejectionOf(correct(outsider.id, await match("WINNERS", 1, 1), 2, 1))).toBeInstanceOf(
      ForbiddenError,
    );
  });
});
