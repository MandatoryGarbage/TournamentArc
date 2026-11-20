import { describe, expect, it } from "vitest";
import { clearResults, correctResult, correctionImpact, type Correction } from "./correction";
import type { MatchPosition } from "./layout";
import {
  reportResult,
  startStage,
  tournamentProgress,
  type MatchState,
  type Progression,
  type ReportedResult,
  type RunningTournament,
} from "./progression";
import { tournamentLayout, type Format, type StageDefinition } from "./stages";

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const winners = (round: number, position: number): MatchPosition => ({ side: "winners", round, position });
const losers = (round: number, position: number): MatchPosition => ({ side: "losers", round, position });
const grandFinals: MatchPosition = { side: "grandFinals", round: 1, position: 1 };
const grandFinalsReset: MatchPosition = { side: "grandFinals", round: 2, position: 1 };

const stage = (cut: number | null, pools = 1, firstTo = 2): StageDefinition => ({ cut, pools, firstTo });

function tournament(
  format: Format,
  seeds: number,
  stages: StageDefinition[] = [stage(null)],
  options: { reset?: boolean; dqFromTournament?: number[] } = {},
): RunningTournament {
  const result = tournamentLayout({ format, seeds: range(1, seeds), stages });
  if (result.status !== "ok") throw new Error(result.blocked.map((p) => p.message).join("; "));
  return {
    layout: result.layout,
    reset: options.reset ?? true,
    dqFromTournament: options.dqFromTournament ?? [],
  };
}

function ok(progression: Progression | Correction): MatchState[] {
  if (progression.status !== "ok") throw new Error(`Rejected (${progression.code}): ${progression.message}`);
  return progression.matches;
}

function find(matches: MatchState[], position: MatchPosition): MatchState {
  const match = matches.find((m) => key(m.position) === key(position));
  if (!match) throw new Error(`No Match at ${key(position)}`);
  return match;
}

const has = (matches: MatchState[], position: MatchPosition) =>
  matches.some((m) => key(m.position) === key(position));

/** A played result with `winner` (a stored Seed) winning by First To to `loserGames`. */
function played(match: MatchState, winner: number, loserGames = 0): ReportedResult {
  return match.participantA === winner
    ? { outcome: "played", scoreA: match.firstTo, scoreB: loserGames }
    : { outcome: "played", scoreA: loserGames, scoreB: match.firstTo };
}

function win(t: RunningTournament, matches: MatchState[], position: MatchPosition, winner: number) {
  return ok(reportResult(t, matches, position, played(find(matches, position), winner)));
}

/** Plays every Ready Match in turn, each won by whoever `pick` chooses (the lower Seed by default). */
function playOut(
  t: RunningTournament,
  matches: MatchState[],
  pick: (match: MatchState) => number = (m) => Math.min(m.participantA!, m.participantB!),
): MatchState[] {
  for (;;) {
    const ready = matches.find((m) => m.status === "ready");
    if (!ready) return matches;
    matches = win(t, matches, ready.position, pick(ready));
  }
}

function correct(t: RunningTournament, matches: MatchState[], position: MatchPosition, winner: number) {
  return correctResult(t, matches, position, played(find(matches, position), winner));
}

function affected(t: RunningTournament, matches: MatchState[], position: MatchPosition) {
  const impact = correctionImpact(t, matches, position);
  if (impact.status !== "ok") throw new Error(`Rejected (${impact.code}): ${impact.message}`);
  return impact;
}

/** Wins Grand Finals for Participant B, the Losers Bracket Participant, and the lower Seed elsewhere. */
const losersSideWinsGrandFinals = (m: MatchState) =>
  m.position.side === "grandFinals" && m.position.round === 1
    ? m.participantB!
    : Math.min(m.participantA!, m.participantB!);

describe("correctionImpact", () => {
  it("lists every later Match the result reached through the winner, directly or through other Matches", () => {
    const t = tournament("singleElimination", 8);
    let matches = ok(startStage(t, [], 1));
    matches = win(t, matches, winners(1, 1), 1);
    matches = win(t, matches, winners(1, 2), 4);
    matches = win(t, matches, winners(2, 1), 1);
    expect(affected(t, matches, winners(1, 1))).toEqual({
      status: "ok",
      affected: [winners(2, 1), winners(3, 1)],
      blockedBy: [],
    });
    // Winners Round 2 position 1 only supplied Seed 1 to the final, which hasn't been played.
    expect(affected(t, matches, winners(2, 1)).affected).toEqual([winners(3, 1)]);
  });

  it("stops at a Match the result reached that hasn't been played yet", () => {
    const t = tournament("singleElimination", 8);
    let matches = ok(startStage(t, [], 1));
    matches = win(t, matches, winners(1, 1), 1);
    expect(affected(t, matches, winners(1, 1)).affected).toEqual([winners(2, 1)]);
  });

  it("follows the loser too, through the Losers Bracket", () => {
    const t = tournament("doubleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)));
    // Winners: 1 beats 4, 2 beats 3, 1 beats 2. Losers: 3 beats 4, 2 beats 3. Grand Finals: 1 beats 2.
    expect(affected(t, matches, winners(1, 1)).affected).toEqual([
      winners(2, 1),
      losers(1, 1),
      losers(2, 1),
      grandFinals,
    ]);
    // The winners final's loser dropped into Losers Round 2; its winner went to Grand Finals.
    expect(affected(t, matches, winners(2, 1)).affected).toEqual([losers(2, 1), grandFinals]);
  });

  it("includes the Grand Finals Reset after Grand Finals", () => {
    const t = tournament("doubleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)), losersSideWinsGrandFinals);
    expect(affected(t, matches, grandFinals).affected).toEqual([grandFinalsReset]);
    expect(affected(t, matches, losers(2, 1)).affected).toEqual([grandFinals, grandFinalsReset]);
    expect(affected(t, matches, grandFinalsReset).affected).toEqual([]);
  });

  it("lists the affected Matches in a later Stage that has already started as blocking", () => {
    const t = tournament("singleElimination", 8, [stage(4, 2), stage(null)]);
    const stage1 = playOut(t, ok(startStage(t, [], 1)));
    expect(affected(t, stage1, winners(1, 1))).toMatchObject({ affected: [], blockedBy: [] });
    const stage2 = win(t, ok(startStage(t, stage1, 2)), winners(2, 1), 1);
    expect(affected(t, stage2, winners(1, 1))).toEqual({
      status: "ok",
      affected: [winners(2, 1), winners(3, 1)],
      blockedBy: [winners(2, 1), winners(3, 1)],
    });
  });

  it("rejects a Match that hasn't been created or isn't Completed", () => {
    const t = tournament("singleElimination", 4);
    const matches = ok(startStage(t, [], 1));
    expect(correctionImpact(t, matches, winners(1, 1))).toMatchObject({
      status: "rejected",
      code: "matchNotCompleted",
    });
    expect(correctionImpact(t, matches, winners(3, 1))).toMatchObject({
      status: "rejected",
      code: "unknownMatch",
    });
  });
});

describe("correctResult", () => {
  describe("Score only", () => {
    it("updates the Score and changes nothing else", () => {
      const t = tournament("doubleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      const correction = correctResult(t, matches, winners(1, 1), {
        outcome: "played",
        scoreA: 2,
        scoreB: 1,
      });
      expect(correction).toEqual({
        status: "ok",
        matches: matches.map((m) =>
          key(m.position) === key(winners(1, 1))
            ? { ...m, result: { outcome: "played", winner: 1, scoreA: 2, scoreB: 1 } }
            : m,
        ),
        created: [],
        updated: [winners(1, 1)],
        removed: [],
      });
    });

    it("turns a DQ into a played result with the same winner as a Score-only correction", () => {
      const t = tournament("singleElimination", 4);
      let matches = ok(reportResult(t, ok(startStage(t, [], 1)), winners(1, 1), { outcome: "dq", dq: 4 }));
      matches = playOut(t, matches);
      const correction = correctResult(t, matches, winners(1, 1), {
        outcome: "played",
        scoreA: 2,
        scoreB: 0,
      });
      expect(correction).toMatchObject({ status: "ok", updated: [winners(1, 1)], created: [], removed: [] });
      expect(find(ok(correction), winners(2, 1))).toEqual(find(matches, winners(2, 1)));
    });

    it("is allowed when the Match reached a later Stage that has already started", () => {
      const t = tournament("singleElimination", 8, [stage(4, 2), stage(null)]);
      const stage2 = ok(startStage(t, playOut(t, ok(startStage(t, [], 1))), 2));
      const correction = correctResult(t, stage2, winners(1, 1), { outcome: "played", scoreA: 2, scoreB: 1 });
      expect(correction).toMatchObject({ status: "ok", updated: [winners(1, 1)] });
    });
  });

  describe("winner changes", () => {
    it("clears later Matches on the winner's path and moves the new winner on", () => {
      const t = tournament("singleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      expect(tournamentProgress(t, matches).completed).toBe(true);
      const correction = correct(t, matches, winners(1, 1), 4);
      const after = ok(correction);
      expect(find(after, winners(1, 1)).result).toEqual({
        outcome: "played",
        winner: 4,
        scoreA: 0,
        scoreB: 2,
      });
      expect(find(after, winners(2, 1))).toMatchObject({
        participantA: 4,
        participantB: 2,
        status: "ready",
        result: null,
      });
      expect(find(after, winners(1, 2))).toEqual(find(matches, winners(1, 2)));
      expect(correction).toMatchObject({ updated: [winners(1, 1), winners(2, 1)], created: [], removed: [] });
      expect(tournamentProgress(t, after).completed).toBe(false);
    });

    it("clears a whole chain of later Matches back to Pending or Ready", () => {
      const t = tournament("singleElimination", 8);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      const after = ok(correct(t, matches, winners(1, 1), 8));
      expect(find(after, winners(2, 1))).toMatchObject({ participantA: 8, participantB: 4, status: "ready" });
      expect(find(after, winners(3, 1))).toMatchObject({
        participantA: null,
        participantB: 2,
        status: "pending",
        result: null,
      });
    });

    it("clears later Matches on the loser's path through the Losers Bracket", () => {
      const t = tournament("doubleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      // 2 beat 3 in Winners Round 1; now 3 did. 2 drops instead of 3.
      const correction = correct(t, matches, winners(1, 2), 3);
      const after = ok(correction);
      expect(find(after, winners(2, 1))).toMatchObject({ participantA: 1, participantB: 3, status: "ready" });
      expect(find(after, losers(1, 1))).toMatchObject({ participantA: 4, participantB: 2, status: "ready" });
      expect(find(after, losers(2, 1))).toMatchObject({
        participantA: null,
        participantB: null,
        status: "pending",
      });
      expect(find(after, grandFinals)).toMatchObject({
        participantA: null,
        participantB: null,
        status: "pending",
      });
      expect(correction).toMatchObject({
        updated: [winners(1, 2), winners(2, 1), losers(1, 1), losers(2, 1), grandFinals],
      });
    });

    it("clears only the loser's path when that's all the result reached", () => {
      const t = tournament("doubleElimination", 4);
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 1), 1);
      matches = win(t, matches, winners(1, 2), 2);
      matches = win(t, matches, losers(1, 1), 3);
      // The winners final is played but Losers Round 2 isn't.
      matches = win(t, matches, winners(2, 1), 1);
      expect(affected(t, matches, losers(1, 1)).affected).toEqual([losers(2, 1)]);
      const after = ok(correct(t, matches, losers(1, 1), 4));
      expect(find(after, losers(2, 1))).toMatchObject({ participantA: 2, participantB: 4, status: "ready" });
    });

    it("creates the Grand Finals Reset when the Losers Bracket Participant now wins Grand Finals", () => {
      const t = tournament("doubleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      expect(has(matches, grandFinalsReset)).toBe(false);
      const correction = correct(t, matches, grandFinals, 2);
      const after = ok(correction);
      expect(find(after, grandFinalsReset)).toMatchObject({
        participantA: 1,
        participantB: 2,
        status: "ready",
      });
      expect(correction).toMatchObject({ updated: [grandFinals], created: [grandFinalsReset], removed: [] });
      expect(tournamentProgress(t, after).completed).toBe(false);
    });

    it("removes the Grand Finals Reset when the Winners Bracket Participant now wins Grand Finals", () => {
      const t = tournament("doubleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)), losersSideWinsGrandFinals);
      expect(find(matches, grandFinalsReset).status).toBe("completed");
      const correction = correct(t, matches, grandFinals, 1);
      const after = ok(correction);
      expect(has(after, grandFinalsReset)).toBe(false);
      expect(correction).toMatchObject({ updated: [grandFinals], created: [], removed: [grandFinalsReset] });
      expect(tournamentProgress(t, after).completed).toBe(true);
    });

    it("clears Grand Finals and removes the Reset when the Losers Bracket final changes", () => {
      const t = tournament("doubleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)), losersSideWinsGrandFinals);
      // Losers Round 2 was 2 beating 3; now 3 wins it.
      const correction = correct(t, matches, losers(2, 1), 3);
      const after = ok(correction);
      expect(find(after, grandFinals)).toMatchObject({
        participantA: 1,
        participantB: 3,
        status: "ready",
        result: null,
      });
      expect(has(after, grandFinalsReset)).toBe(false);
      expect(correction).toMatchObject({ updated: [losers(2, 1), grandFinals], removed: [grandFinalsReset] });
    });

    it("keeps the Grand Finals Reset when correcting it", () => {
      const t = tournament("doubleElimination", 2);
      const matches = playOut(t, ok(startStage(t, [], 1)), losersSideWinsGrandFinals);
      // Seed 1 won the Reset; now Seed 2 does.
      const correction = correct(t, matches, grandFinalsReset, 2);
      expect(find(ok(correction), grandFinalsReset).result).toMatchObject({ winner: 2 });
      expect(correction).toMatchObject({ updated: [grandFinalsReset], created: [], removed: [] });
    });

    it("undoes a DQ by turning it into a played result for the DQ'd Participant", () => {
      const t = tournament("doubleElimination", 4);
      let matches = ok(reportResult(t, ok(startStage(t, [], 1)), winners(1, 1), { outcome: "dq", dq: 1 }));
      matches = playOut(t, matches);
      const after = ok(correctResult(t, matches, winners(1, 1), { outcome: "played", scoreA: 2, scoreB: 1 }));
      expect(find(after, winners(1, 1)).result).toEqual({
        outcome: "played",
        winner: 1,
        scoreA: 2,
        scoreB: 1,
      });
      expect(find(after, winners(2, 1))).toMatchObject({ participantA: 1, participantB: 2, status: "ready" });
      expect(find(after, losers(1, 1))).toMatchObject({ participantA: 4, participantB: 3, status: "ready" });
    });

    it("turns a played result into a DQ of its winner", () => {
      const t = tournament("singleElimination", 4);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      const after = ok(correctResult(t, matches, winners(1, 2), { outcome: "dq", dq: 2 }));
      expect(find(after, winners(1, 2)).result).toEqual({ outcome: "dq", winner: 3, dq: 2 });
      expect(find(after, winners(2, 1))).toMatchObject({ participantA: 1, participantB: 3, status: "ready" });
    });

    it("sends a cleared In Progress Match back to Ready with its new Participants", () => {
      const t = tournament("singleElimination", 4);
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 1), 1);
      matches = win(t, matches, winners(1, 2), 2);
      matches = matches.map((m) =>
        key(m.position) === key(winners(2, 1)) ? { ...m, status: "inProgress" as const } : m,
      );
      const after = ok(correct(t, matches, winners(1, 1), 4));
      expect(find(after, winners(2, 1))).toMatchObject({ participantA: 4, participantB: 2, status: "ready" });
    });

    it("completes a cleared Match as a DQ loss when its new Participant was DQ'd from the Tournament", () => {
      const base = tournament("singleElimination", 4);
      const matches = playOut(base, ok(startStage(base, [], 1)));
      // Seed 4 lost already, then was DQ'd from the Tournament. Correcting their loss puts them back in.
      const t = { ...base, dqFromTournament: [4] };
      const after = ok(correct(t, matches, winners(1, 1), 4));
      expect(find(after, winners(2, 1))).toMatchObject({
        status: "completed",
        result: { outcome: "dq", winner: 2, dq: 4 },
      });
    });

    it("sends a Completed Pool and Stage whose Qualifiers change back to Started", () => {
      const t = tournament("singleElimination", 8, [stage(2, 2), stage(null)]);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      expect(tournamentProgress(t, matches).stages[0]).toMatchObject({ status: "completed" });
      const after = ok(correct(t, matches, winners(1, 1), 8));
      expect(tournamentProgress(t, after).stages[0]).toEqual({
        stage: 1,
        status: "started",
        pools: [
          { pool: 1, complete: false },
          { pool: 2, complete: true },
        ],
      });
    });

    it("is rejected when an affected Match is in a later Stage that has already started", () => {
      const t = tournament("doubleElimination", 16, [stage(8, 2), stage(null)]);
      const stage2 = ok(startStage(t, playOut(t, ok(startStage(t, [], 1))), 2));
      const match = find(stage2, winners(1, 1));
      expect(correctResult(t, stage2, winners(1, 1), played(match, match.participantB!))).toMatchObject({
        status: "rejected",
        code: "laterStageStarted",
      });
      // A Losers Bracket result reaches the later Stage too.
      const lb = find(stage2, losers(1, 1));
      const loser = lb.result!.winner === lb.participantA ? lb.participantB! : lb.participantA!;
      expect(correctResult(t, stage2, losers(1, 1), played(lb, loser))).toMatchObject({
        status: "rejected",
        code: "laterStageStarted",
      });
    });

    it("is allowed in a started later Stage when every affected Match is in that Stage", () => {
      const t = tournament("singleElimination", 8, [stage(4, 2), stage(null)]);
      let matches = ok(startStage(t, playOut(t, ok(startStage(t, [], 1))), 2));
      matches = playOut(t, matches);
      const after = ok(correct(t, matches, winners(2, 1), 4));
      expect(find(after, winners(3, 1))).toMatchObject({ participantA: 4, status: "ready" });
    });
  });

  it("rejects invalid results the same way as a report", () => {
    const t = tournament("singleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)));
    expect(
      correctResult(t, matches, winners(1, 1), { outcome: "played", scoreA: 2, scoreB: 2 }),
    ).toMatchObject({
      status: "rejected",
      code: "invalidScore",
    });
    expect(correctResult(t, matches, winners(1, 1), { outcome: "dq", dq: 2 })).toMatchObject({
      status: "rejected",
      code: "notInMatch",
    });
  });

  it("rejects a Match that hasn't been created or isn't Completed", () => {
    const t = tournament("singleElimination", 4);
    const matches = ok(startStage(t, [], 1));
    const result: ReportedResult = { outcome: "played", scoreA: 2, scoreB: 0 };
    expect(correctResult(t, matches, winners(1, 1), result)).toMatchObject({
      status: "rejected",
      code: "matchNotCompleted",
    });
    expect(correctResult(t, matches, winners(3, 1), result)).toMatchObject({
      status: "rejected",
      code: "unknownMatch",
    });
  });

  it("doesn't change the Match states it was given", () => {
    const t = tournament("doubleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)), losersSideWinsGrandFinals);
    const copy = JSON.parse(JSON.stringify(matches)) as MatchState[];
    ok(correct(t, matches, winners(1, 1), 4));
    ok(correct(t, matches, winners(1, 1), 1));
    expect(matches).toEqual(copy);
  });
});

describe("clearResults", () => {
  it("undoes DQ from the Tournament by clearing the DQ-decided Matches and everything they reached", () => {
    const marked = tournament("doubleElimination", 4, [stage(null)], { dqFromTournament: [2] });
    let matches = ok(startStage(marked, [], 1));
    matches = win(marked, matches, winners(1, 1), 1);
    expect(find(matches, losers(1, 1)).result).toEqual({ outcome: "dq", winner: 4, dq: 2 });
    // The mark is removed, then their DQ-decided Matches are cleared.
    const t = { ...marked, dqFromTournament: [] };
    const correction = clearResults(t, matches, [winners(1, 2), losers(1, 1)]);
    const after = ok(correction);
    expect(find(after, winners(1, 2))).toMatchObject({
      participantA: 2,
      participantB: 3,
      status: "ready",
      result: null,
    });
    expect(find(after, winners(2, 1))).toMatchObject({
      participantA: 1,
      participantB: null,
      status: "pending",
    });
    expect(find(after, losers(1, 1))).toMatchObject({
      participantA: 4,
      participantB: null,
      status: "pending",
    });
    // Losers Round 2 had Seed 4, the DQ's winner in Losers Round 1.
    expect(find(after, losers(2, 1))).toMatchObject({
      participantA: null,
      participantB: null,
      status: "pending",
    });
    expect(correction).toMatchObject({
      updated: [winners(1, 2), winners(2, 1), losers(1, 1), losers(2, 1)],
      removed: [],
    });
  });

  it("removes the Grand Finals Reset when clearing Grand Finals along with it", () => {
    const t = tournament("doubleElimination", 2);
    const matches = playOut(t, ok(startStage(t, [], 1)), losersSideWinsGrandFinals);
    const correction = clearResults(t, matches, [grandFinals, grandFinalsReset]);
    const after = ok(correction);
    expect(has(after, grandFinalsReset)).toBe(false);
    expect(find(after, grandFinals)).toMatchObject({ participantA: 1, participantB: 2, status: "ready" });
    expect(correction).toMatchObject({ updated: [grandFinals], removed: [grandFinalsReset] });
    // Grand Finals now won by the Winners Bracket Participant completes the Tournament.
    const done = win(t, after, grandFinals, 1);
    expect(has(done, grandFinalsReset)).toBe(false);
    expect(tournamentProgress(t, done).completed).toBe(true);
  });

  it("is rejected when a cleared Match reached a later Stage that has already started", () => {
    const t = tournament("singleElimination", 8, [stage(4, 2), stage(null)]);
    const stage2 = ok(startStage(t, playOut(t, ok(startStage(t, [], 1))), 2));
    expect(clearResults(t, stage2, [winners(1, 1)])).toMatchObject({
      status: "rejected",
      code: "laterStageStarted",
    });
  });

  it("rejects Matches that haven't been created or aren't Completed", () => {
    const t = tournament("singleElimination", 4);
    const matches = ok(startStage(t, [], 1));
    expect(clearResults(t, matches, [winners(1, 1)])).toMatchObject({ code: "matchNotCompleted" });
    expect(clearResults(t, matches, [winners(3, 1)])).toMatchObject({ code: "unknownMatch" });
  });
});
