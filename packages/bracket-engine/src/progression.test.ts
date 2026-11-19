import { describe, expect, it } from "vitest";
import type { MatchPosition } from "./layout";
import {
  applyDqFromTournament,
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
  seeds: number[] | number,
  stages: StageDefinition[] = [stage(null)],
  options: { reset?: boolean; dqFromTournament?: number[] } = {},
): RunningTournament {
  const result = tournamentLayout({
    format,
    seeds: typeof seeds === "number" ? range(1, seeds) : seeds,
    stages,
  });
  if (result.status !== "ok") throw new Error(result.blocked.map((p) => p.message).join("; "));
  return {
    layout: result.layout,
    reset: options.reset ?? true,
    dqFromTournament: options.dqFromTournament ?? [],
  };
}

function ok(progression: Progression): MatchState[] {
  if (progression.status !== "ok") throw new Error(`Rejected (${progression.code}): ${progression.message}`);
  return progression.matches;
}

function find(matches: MatchState[], position: MatchPosition): MatchState {
  const match = matches.find((m) => key(m.position) === key(position));
  if (!match) throw new Error(`No Match at ${key(position)}`);
  return match;
}

/** Plays a Match with the given winner (a stored Seed) winning by First To to 0. */
function win(t: RunningTournament, matches: MatchState[], position: MatchPosition, winner: number) {
  const match = find(matches, position);
  const result: ReportedResult =
    match.participantA === winner
      ? { outcome: "played", scoreA: match.firstTo, scoreB: 0 }
      : { outcome: "played", scoreA: 0, scoreB: match.firstTo };
  return ok(reportResult(t, matches, position, result));
}

/** Plays every Ready Match in turn, each won by whoever `pick` chooses, until none are left. */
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

const startAll = (t: RunningTournament) => {
  let matches: MatchState[] = [];
  t.layout.stages.forEach((s) => {
    matches = playOut(t, ok(startStage(t, matches, s.stage)));
  });
  return matches;
};

describe("startStage", () => {
  it("creates every Match of the Stage, with Matches whose Participants are both known Ready", () => {
    const t = tournament("singleElimination", 4);
    const progression = startStage(t, [], 1);
    const matches = ok(progression);
    expect(matches).toEqual([
      {
        position: winners(1, 1),
        participantA: 1,
        participantB: 4,
        status: "ready",
        firstTo: 2,
        result: null,
      },
      {
        position: winners(1, 2),
        participantA: 2,
        participantB: 3,
        status: "ready",
        firstTo: 2,
        result: null,
      },
      {
        position: winners(2, 1),
        participantA: null,
        participantB: null,
        status: "pending",
        firstTo: 2,
        result: null,
      },
    ]);
    expect(progression.status === "ok" && progression.created.map(key)).toEqual(
      [winners(1, 1), winners(1, 2), winners(2, 1)].map(key),
    );
  });

  it("resolves Byes, so a Participant facing one is already in their next Match", () => {
    const t = tournament("singleElimination", 3);
    const matches = ok(startStage(t, [], 1));
    // Seed 1 faces a Bye, which is not a Match.
    expect(matches.map((m) => key(m.position))).toEqual([key(winners(1, 2)), key(winners(2, 1))]);
    expect(find(matches, winners(2, 1))).toMatchObject({
      participantA: 1,
      participantB: null,
      status: "pending",
    });
  });

  it("refers to Participants by their stored Seeds", () => {
    const t = tournament("singleElimination", [3, 10, 20, 7]);
    const matches = ok(startStage(t, [], 1));
    expect(find(matches, winners(1, 1))).toMatchObject({ participantA: 3, participantB: 20 });
    expect(find(matches, winners(1, 2))).toMatchObject({ participantA: 7, participantB: 10 });
  });

  it("only creates the Matches of that Stage, each with its First To", () => {
    const t = tournament("singleElimination", 8, [stage(4, 2, 2), { cut: null, pools: 1, firstTo: 3 }]);
    const matches = ok(startStage(t, [], 1));
    expect(matches.map((m) => key(m.position))).toEqual(range(1, 4).map((p) => key(winners(1, p))));
    const next = ok(startStage(t, playOut(t, matches), 2));
    expect(find(next, winners(3, 1)).firstTo).toBe(3);
  });

  it("rejects a Stage that has already started, or whose previous Stage isn't complete", () => {
    const t = tournament("singleElimination", 8, [stage(4, 2), stage(null)]);
    const matches = ok(startStage(t, [], 1));
    expect(startStage(t, matches, 1)).toMatchObject({ status: "rejected", code: "stageStarted" });
    expect(startStage(t, [], 2)).toMatchObject({ status: "rejected", code: "previousStageNotComplete" });
    expect(startStage(t, matches, 2)).toMatchObject({ status: "rejected", code: "previousStageNotComplete" });
    expect(startStage(t, matches, 3)).toMatchObject({ status: "rejected", code: "unknownStage" });
  });
});

describe("reportResult", () => {
  const t = tournament("singleElimination", 4);
  const started = ok(startStage(t, [], 1));

  it("completes the Match and moves the winner on, making the next Match Ready once it's full", () => {
    const progression = reportResult(t, started, winners(1, 1), { outcome: "played", scoreA: 1, scoreB: 2 });
    let matches = ok(progression);
    expect(find(matches, winners(1, 1))).toMatchObject({
      status: "completed",
      result: { outcome: "played", winner: 4, scoreA: 1, scoreB: 2 },
    });
    expect(find(matches, winners(2, 1))).toMatchObject({ participantA: 4, status: "pending" });
    expect(progression.status === "ok" && progression.updated.map(key)).toEqual(
      [winners(1, 1), winners(2, 1)].map(key),
    );
    matches = win(t, matches, winners(1, 2), 3);
    expect(find(matches, winners(2, 1))).toMatchObject({ participantA: 4, participantB: 3, status: "ready" });
  });

  it("accepts results for In Progress Matches", () => {
    const called = started.map((m) =>
      key(m.position) === key(winners(1, 1)) ? { ...m, status: "inProgress" as const } : m,
    );
    expect(reportResult(t, called, winners(1, 1), { outcome: "played", scoreA: 2, scoreB: 0 }).status).toBe(
      "ok",
    );
  });

  it("doesn't change the Match states it was given", () => {
    const copy = JSON.parse(JSON.stringify(started)) as MatchState[];
    win(t, started, winners(1, 1), 1);
    expect(started).toEqual(copy);
  });

  it.each([
    ["the winner has fewer than First To Games", 1, 0],
    ["the winner has more than First To Games", 3, 1],
    ["both have First To Games", 2, 2],
    ["nobody won", 0, 0],
    ["a Score is negative", 2, -1],
    ["a Score isn't a whole number", 2, 0.5],
  ])("rejects an invalid Score where %s", (_, scoreA, scoreB) => {
    expect(reportResult(t, started, winners(1, 1), { outcome: "played", scoreA, scoreB })).toMatchObject({
      status: "rejected",
      code: "invalidScore",
    });
  });

  it("rejects results for Matches that aren't Ready or In Progress", () => {
    const done = win(t, started, winners(1, 1), 1);
    expect(reportResult(t, done, winners(1, 1), { outcome: "played", scoreA: 2, scoreB: 0 })).toMatchObject({
      status: "rejected",
      code: "matchNotReady",
    });
    expect(reportResult(t, done, winners(2, 1), { outcome: "played", scoreA: 2, scoreB: 0 })).toMatchObject({
      status: "rejected",
      code: "matchNotReady",
    });
    expect(reportResult(t, started, winners(3, 1), { outcome: "dq", dq: 1 })).toMatchObject({
      status: "rejected",
      code: "unknownMatch",
    });
  });

  it("completes a DQ with the opponent as winner and no Score", () => {
    const matches = ok(reportResult(t, started, winners(1, 2), { outcome: "dq", dq: 2 }));
    expect(find(matches, winners(1, 2))).toMatchObject({
      status: "completed",
      result: { outcome: "dq", winner: 3, dq: 2 },
    });
    expect(find(matches, winners(2, 1)).participantB).toBe(3);
  });

  it("rejects a DQ of someone who isn't in the Match", () => {
    expect(reportResult(t, started, winners(1, 2), { outcome: "dq", dq: 1 })).toMatchObject({
      status: "rejected",
      code: "notInMatch",
    });
  });
});

describe("Double Elimination", () => {
  it("drops the loser of a Winners Bracket Match into the Losers Bracket", () => {
    const t = tournament("doubleElimination", 4);
    let matches = ok(startStage(t, [], 1));
    matches = win(t, matches, winners(1, 1), 1);
    matches = win(t, matches, winners(1, 2), 3);
    expect(find(matches, losers(1, 1))).toMatchObject({ participantA: 4, participantB: 2, status: "ready" });
  });

  it("drops a Participant DQ'd in the Winners Bracket into the Losers Bracket, where they can still play", () => {
    const t = tournament("doubleElimination", 4);
    let matches = ok(startStage(t, [], 1));
    matches = ok(reportResult(t, matches, winners(1, 1), { outcome: "dq", dq: 1 }));
    matches = win(t, matches, winners(1, 2), 2);
    expect(find(matches, losers(1, 1))).toMatchObject({ participantA: 1, participantB: 3, status: "ready" });
    matches = win(t, matches, losers(1, 1), 1);
    expect(find(matches, losers(1, 1)).result).toMatchObject({ outcome: "played", winner: 1 });
  });

  it("knocks out a Participant who loses in the Losers Bracket", () => {
    const t = tournament("doubleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)));
    const played = matches.flatMap((m) => [m.participantA, m.participantB]);
    // Seed 4 loses twice (Winners Round 1 and Losers Round 1) and plays no more.
    expect(played.filter((s) => s === 4)).toHaveLength(2);
  });

  it("completes the Tournament when the Winners Bracket Participant wins Grand Finals", () => {
    const t = tournament("doubleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)));
    expect(find(matches, grandFinals).result).toMatchObject({ winner: 1 });
    expect(matches.some((m) => key(m.position) === key(grandFinalsReset))).toBe(false);
    expect(tournamentProgress(t, matches).completed).toBe(true);
  });

  it("creates the Grand Finals Reset when the Losers Bracket Participant wins Grand Finals and Reset is on", () => {
    const t = tournament("doubleElimination", 4);
    const matches = playOut(t, ok(startStage(t, [], 1)), (m) =>
      m.position.side === "grandFinals" ? m.participantB! : Math.min(m.participantA!, m.participantB!),
    );
    expect(find(matches, grandFinals)).toMatchObject({ participantA: 1, participantB: 2 });
    // The Reset's Participant A is the Grand Finals loser, from the Winners Bracket.
    expect(find(matches, grandFinalsReset)).toMatchObject({
      participantA: 1,
      participantB: 2,
      status: "completed",
      result: { winner: 2 },
    });
    expect(tournamentProgress(t, matches).completed).toBe(true);
  });

  it("doesn't complete the Tournament until the Grand Finals Reset is played", () => {
    const t = tournament("doubleElimination", 2);
    let matches = win(t, ok(startStage(t, [], 1)), winners(1, 1), 1);
    matches = win(t, matches, grandFinals, 2);
    expect(find(matches, grandFinalsReset)).toMatchObject({ status: "ready", result: null });
    expect(tournamentProgress(t, matches).completed).toBe(false);
    matches = win(t, matches, grandFinalsReset, 1);
    expect(tournamentProgress(t, matches).completed).toBe(true);
  });

  it("reports the Grand Finals Reset as created", () => {
    const t = tournament("doubleElimination", 2);
    const matches = win(t, ok(startStage(t, [], 1)), winners(1, 1), 1);
    const progression = reportResult(t, matches, grandFinals, { outcome: "played", scoreA: 0, scoreB: 2 });
    expect(progression.status === "ok" && progression.created.map(key)).toEqual([key(grandFinalsReset)]);
  });

  it("completes the Tournament at Grand Finals when Reset is off", () => {
    const t = tournament("doubleElimination", 4, [stage(null)], { reset: false });
    const matches = playOut(t, ok(startStage(t, [], 1)), (m) =>
      m.position.side === "grandFinals" ? m.participantB! : Math.min(m.participantA!, m.participantB!),
    );
    expect(find(matches, grandFinals).result).toMatchObject({ winner: 2 });
    expect(matches.some((m) => key(m.position) === key(grandFinalsReset))).toBe(false);
    expect(tournamentProgress(t, matches).completed).toBe(true);
  });
});

describe("full Tournaments", () => {
  // Upsets everywhere: the higher stored Seed (lower in rank) always wins, except in Grand Finals.
  const upsets = (m: MatchState) => Math.max(m.participantA!, m.participantB!);

  it.each([2, 3, 5, 8, 13, 16, 27, 64])("plays a Single Elimination Tournament of %i to completion", (n) => {
    const t = tournament("singleElimination", n);
    const matches = playOut(t, ok(startStage(t, [], 1)), upsets);
    // Every Participant but the winner loses exactly once.
    expect(matches).toHaveLength(n - 1);
    expect(matches.every((m) => m.status === "completed")).toBe(true);
    expect(find(matches, winners(t.layout.bracket.rounds, 1)).result?.winner).toBe(n);
    expect(tournamentProgress(t, matches)).toMatchObject({ completed: true });
  });

  it.each([
    [2, true],
    [3, false],
    [5, true],
    [8, true],
    [13, false],
    [16, true],
    [27, true],
    [64, false],
  ])("plays a Double Elimination Tournament of %i (Reset %s) to completion", (n, reset) => {
    const t = tournament("doubleElimination", n, [stage(null)], { reset });
    // The Losers Bracket Participant wins Grand Finals, so the Reset is played when it's on.
    const matches = playOut(t, ok(startStage(t, [], 1)), (m) =>
      m.position.side === "grandFinals" && m.position.round === 1 ? m.participantB! : upsets(m),
    );
    expect(matches.every((m) => m.status === "completed")).toBe(true);
    // Everyone but the winner loses twice, plus the Grand Finals loss of the eventual winner.
    expect(matches).toHaveLength(2 * (n - 1) + (reset ? 1 : 0));
    expect(tournamentProgress(t, matches).completed).toBe(true);
  });
});

describe("multi-Stage Tournaments", () => {
  it("starts Qualifiers in the next Stage in their own Bracket slot, on the side they qualified from", () => {
    // 16 in Double Elimination: Top 8 is 4 from the Winners Bracket + 4 from the Losers Bracket, 2 per side per Pool.
    const t = tournament("doubleElimination", 16, [stage(8, 2), stage(null)]);
    // Upsets everywhere, so nobody's Seed matches where they'd be if re-seeded.
    const pick = (m: MatchState) => Math.max(m.participantA!, m.participantB!);
    const stage1 = playOut(t, ok(startStage(t, [], 1)), pick);
    expect(tournamentProgress(t, stage1).stages[0]).toMatchObject({ status: "completed" });

    const stage2 = ok(startStage(t, stage1, 2));
    const winnersFinalists = stage1
      .filter((m) => m.position.side === "winners" && m.position.round === 2)
      .map((m) => m.result!.winner);
    const losersFinalists = stage1
      .filter((m) => m.position.side === "losers" && m.position.round === 2)
      .map((m) => m.result!.winner);

    // Winners Round 3 holds the Winners Bracket Qualifiers, in their Bracket slots.
    expect(find(stage2, winners(3, 1))).toMatchObject({
      participantA: find(stage1, winners(2, 1)).result!.winner,
      participantB: find(stage1, winners(2, 2)).result!.winner,
      status: "ready",
    });
    expect(find(stage2, winners(3, 2))).toMatchObject({
      participantA: find(stage1, winners(2, 3)).result!.winner,
      participantB: find(stage1, winners(2, 4)).result!.winner,
    });
    // Losers Round 3 pairs up the Losers Bracket Qualifiers.
    const losersRound3 = stage2.filter((m) => m.position.side === "losers" && m.position.round === 3);
    expect(losersRound3.flatMap((m) => [m.participantA, m.participantB]).sort()).toEqual(
      [...losersFinalists].sort(),
    );
    expect(winnersFinalists.every((s) => s >= 9)).toBe(true);

    const done = playOut(t, stage2, pick);
    expect(tournamentProgress(t, done)).toMatchObject({ completed: true });
  });

  it("starts Losers Bracket Qualifiers who dropped at the Cut in the next Stage's first Losers Round", () => {
    // Top 6 of 8 in Double Elimination is 2 + 4: the losers of Winners Round 2 qualify before dropping.
    const t = tournament("doubleElimination", 8, [stage(6), stage(null)]);
    const stage1 = playOut(t, ok(startStage(t, [], 1)));
    const stage2 = ok(startStage(t, stage1, 2));
    // Top Seeds win: Winners Round 2 is 1 beats 4 and 2 beats 3. Their losers drop in reversed, so 3 is
    // first, facing whoever came through Losers Round 1 in Stage 1.
    expect(find(stage2, losers(2, 1))).toMatchObject({
      participantA: 3,
      participantB: find(stage1, losers(1, 1)).result!.winner,
      status: "ready",
    });
    expect(stage2.filter((m) => m.position.side === "losers" && m.position.round === 2)).toHaveLength(2);
    expect(
      stage2.slice(stage1.length).every((m) => m.position.side !== "losers" || m.position.round >= 2),
    ).toBe(true);
    expect(tournamentProgress(t, playOut(t, stage2)).completed).toBe(true);
  });

  it("plays multi-Stage Single and Double Elimination Tournaments through to completion", () => {
    const se = tournament("singleElimination", 27, [stage(8, 4), stage(4), stage(null)]);
    expect(tournamentProgress(se, startAll(se)).completed).toBe(true);
    const de = tournament("doubleElimination", 60, [stage(24, 8), stage(8, 2), stage(null)]);
    expect(tournamentProgress(de, startAll(de)).completed).toBe(true);
  });
});

describe("tournamentProgress", () => {
  it("completes a Pool once its Qualifiers are known, and the Stage once all its Pools are", () => {
    const t = tournament("singleElimination", 8, [stage(4, 2), stage(null)]);
    let matches = ok(startStage(t, [], 1));
    expect(tournamentProgress(t, [])).toEqual({
      stages: [
        {
          stage: 1,
          status: "draft",
          pools: [
            { pool: 1, complete: false },
            { pool: 2, complete: false },
          ],
        },
        { stage: 2, status: "draft", pools: [{ pool: 1, complete: false }] },
      ],
      completed: false,
    });
    matches = win(t, matches, winners(1, 1), 1);
    matches = win(t, matches, winners(1, 2), 4);
    expect(tournamentProgress(t, matches).stages[0]).toEqual({
      stage: 1,
      status: "started",
      pools: [
        { pool: 1, complete: true },
        { pool: 2, complete: false },
      ],
    });
    matches = playOut(t, matches);
    expect(tournamentProgress(t, matches).stages.map((s) => s.status)).toEqual(["completed", "draft"]);
    matches = ok(startStage(t, matches, 2));
    expect(tournamentProgress(t, matches).stages.map((s) => s.status)).toEqual(["completed", "started"]);
    matches = playOut(t, matches);
    expect(tournamentProgress(t, matches)).toMatchObject({
      stages: [{ status: "completed" }, { status: "completed", pools: [{ complete: true }] }],
      completed: true,
    });
  });
});

describe("DQ from the Tournament", () => {
  it("completes their current Match as a DQ loss", () => {
    const base = tournament("singleElimination", 4);
    const matches = ok(startStage(base, [], 1));
    const t = { ...base, dqFromTournament: [4] };
    const progression = applyDqFromTournament(t, matches);
    const after = ok(progression);
    expect(find(after, winners(1, 1))).toMatchObject({
      status: "completed",
      result: { outcome: "dq", winner: 1, dq: 4 },
    });
    expect(progression.status === "ok" && progression.updated.map(key)).toEqual(
      [winners(1, 1), winners(2, 1)].map(key),
    );
  });

  it("completes each later Match as a DQ loss as soon as the opponent is known", () => {
    const t = tournament("singleElimination", 8, [stage(null)], { dqFromTournament: [1] });
    // Seed 1 is DQ'd from the Tournament before the Stage starts: they never play.
    let matches = ok(startStage(t, [], 1));
    expect(find(matches, winners(1, 1)).result).toEqual({ outcome: "dq", winner: 8, dq: 1 });
    matches = win(t, matches, winners(1, 2), 4);
    expect(find(matches, winners(2, 1))).toMatchObject({ participantA: 8, participantB: 4, status: "ready" });
  });

  it("drops a Participant DQ'd from the Tournament into the Losers Bracket and DQs them there too", () => {
    const t = tournament("doubleElimination", 4, [stage(null)], { dqFromTournament: [2] });
    let matches = ok(startStage(t, [], 1));
    expect(find(matches, winners(1, 2)).result).toEqual({ outcome: "dq", winner: 3, dq: 2 });
    // Losers Round 1 waits for Winners Round 1 position 1's loser.
    expect(find(matches, losers(1, 1))).toMatchObject({ participantB: 2, status: "pending" });
    matches = win(t, matches, winners(1, 1), 1);
    expect(find(matches, losers(1, 1))).toMatchObject({
      participantA: 4,
      participantB: 2,
      status: "completed",
      result: { outcome: "dq", winner: 4, dq: 2 },
    });
  });

  it("DQs whoever was DQ'd from the Tournament first when both Participants were", () => {
    const t = tournament("singleElimination", 4, [stage(null)], { dqFromTournament: [4, 1] });
    const matches = ok(startStage(t, [], 1));
    expect(find(matches, winners(1, 1)).result).toEqual({ outcome: "dq", winner: 1, dq: 4 });
  });

  it("completes the Grand Finals Reset as a DQ loss when its Participant was DQ'd from the Tournament", () => {
    const base = tournament("doubleElimination", 2);
    let matches = win(base, ok(startStage(base, [], 1)), winners(1, 1), 1);
    matches = win(base, matches, grandFinals, 2);
    const t = { ...base, dqFromTournament: [1] };
    matches = ok(applyDqFromTournament(t, matches));
    expect(find(matches, grandFinalsReset).result).toEqual({ outcome: "dq", winner: 2, dq: 1 });
    expect(tournamentProgress(t, matches).completed).toBe(true);
  });
});
