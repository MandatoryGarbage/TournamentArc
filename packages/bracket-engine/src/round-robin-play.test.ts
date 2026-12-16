import { describe, expect, it } from "vitest";
import type { RoundRobinPosition } from "./round-robin";
import {
  applyRoundRobinDqFromTournament,
  clearRoundRobinResults,
  correctRoundRobinResult,
  projectRoundRobin,
  reportRoundRobinResult,
  roundRobinCorrectionImpact,
  roundRobinPlacements,
  roundRobinProgress,
  roundRobinStandings,
  startRoundRobinStage,
  wouldChangeFinish,
  type RoundRobinMatchState,
  type RoundRobinStage,
} from "./round-robin-play";
import { DEFAULT_TIE_BREAKERS } from "./round-robin-standings";

const stageOf = (pool: number[], extra: Partial<RoundRobinStage> = {}): RoundRobinStage => ({
  pools: [pool],
  firstTo: 2,
  tieBreakers: DEFAULT_TIE_BREAKERS,
  dqFromTournament: [],
  ...extra,
});

function started(stage: RoundRobinStage): RoundRobinMatchState[] {
  const result = startRoundRobinStage(stage, []);
  if (result.status !== "ok") throw new Error(result.message);
  return result.matches;
}

/** The Match between a and b (in whatever Pool). */
const find = (matches: readonly RoundRobinMatchState[], a: number, b: number) => {
  const m = matches.find(
    (m) => (m.participantA === a && m.participantB === b) || (m.participantA === b && m.participantB === a),
  );
  if (!m) throw new Error(`no Match ${a}v${b}`);
  return m;
};

/** Reports `winner` beating `loser` by `loserGames` to First To. */
function report(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  winner: number,
  loser: number,
  loserGames = 0,
): RoundRobinMatchState[] {
  const m = find(matches, winner, loser);
  const won = m.firstTo;
  const result = reportRoundRobinResult(stage, matches, m.position, {
    outcome: "played",
    scoreA: m.participantA === winner ? won : loserGames,
    scoreB: m.participantA === winner ? loserGames : won,
  });
  if (result.status !== "ok") throw new Error(result.message);
  return result.matches;
}

const order = (stage: RoundRobinStage, matches: readonly RoundRobinMatchState[], pool = 1) =>
  roundRobinStandings(stage, matches)[pool - 1]!.map((r) => r.seed);

/** A complete Pool of 1..4 where each Seed beats every lower-ranked one 2-0. */
function straightPool(stage: RoundRobinStage) {
  let matches = started(stage);
  for (const [w, l] of [
    [1, 2],
    [1, 3],
    [1, 4],
    [2, 3],
    [2, 4],
    [3, 4],
  ] as const) {
    matches = report(stage, matches, w, l);
  }
  return matches;
}

describe("startRoundRobinStage", () => {
  it("creates every Match of every Pool, all Ready, with the Stage's First To", () => {
    const stage: RoundRobinStage = {
      ...stageOf([1, 4, 5, 8]),
      pools: [
        [1, 4, 5, 8],
        [2, 3, 6],
      ],
      firstTo: 3,
    };
    const matches = started(stage);
    expect(matches).toHaveLength(6 + 3);
    expect(matches.every((m) => m.status === "ready" && m.result === null && m.firstTo === 3)).toBe(true);
    expect(matches.filter((m) => m.position.pool === 2)).toHaveLength(3);
    expect(matches.every((m) => m.participantA < m.participantB)).toBe(true);
  });

  it("is rejected once its Matches exist", () => {
    const stage = stageOf([1, 2, 3]);
    expect(startRoundRobinStage(stage, started(stage))).toMatchObject({
      status: "rejected",
      code: "stageStarted",
    });
  });

  it("lists every created Match", () => {
    const result = startRoundRobinStage(stageOf([1, 2, 3, 4]), []);
    expect(result).toMatchObject({ status: "ok", updated: [] });
    expect(result.status === "ok" && result.created).toHaveLength(6);
  });
});

describe("reportRoundRobinResult", () => {
  const stage = stageOf([1, 2, 3, 4]);

  it("completes the Match with its result and moves nobody", () => {
    const matches = started(stage);
    const m = find(matches, 1, 2);
    const result = reportRoundRobinResult(stage, matches, m.position, {
      outcome: "played",
      scoreA: 2,
      scoreB: 1,
    });
    expect(result).toMatchObject({ status: "ok", created: [], updated: [m.position] });
    if (result.status !== "ok") return;
    expect(find(result.matches, 1, 2)).toMatchObject({
      status: "completed",
      result: { winner: 1, scoreA: 2, scoreB: 1 },
    });
    expect(result.matches.filter((x) => x.status === "ready")).toHaveLength(5);
  });

  it("takes a result for an In Progress Match", () => {
    const matches = started(stage).map((m) => ({ ...m, status: "inProgress" as const }));
    expect(
      reportRoundRobinResult(stage, matches, matches[0]!.position, {
        outcome: "dq",
        dq: matches[0]!.participantA,
      }),
    ).toMatchObject({
      status: "ok",
    });
  });

  it("rejects an invalid Score, a Participant not in the Match, an unknown Match and a Completed one", () => {
    const matches = started(stage);
    const m = find(matches, 1, 2);
    expect(
      reportRoundRobinResult(stage, matches, m.position, { outcome: "played", scoreA: 1, scoreB: 1 }),
    ).toMatchObject({ code: "invalidScore" });
    expect(
      reportRoundRobinResult(stage, matches, m.position, { outcome: "played", scoreA: 3, scoreB: 0 }),
    ).toMatchObject({ code: "invalidScore" });
    expect(reportRoundRobinResult(stage, matches, m.position, { outcome: "dq", dq: 3 })).toMatchObject({
      code: "notInMatch",
    });
    expect(
      reportRoundRobinResult(stage, matches, { pool: 9, round: 1, position: 1 }, { outcome: "dq", dq: 1 }),
    ).toMatchObject({ code: "unknownMatch" });
    const done = report(stage, matches, 1, 2);
    expect(
      reportRoundRobinResult(stage, done, m.position, { outcome: "played", scoreA: 2, scoreB: 0 }),
    ).toMatchObject({ code: "matchNotReady" });
  });

  it("records a DQ in a Match as a loss with no Games, and the Participant keeps playing", () => {
    const matches = started(stage);
    const m = find(matches, 1, 2);
    const result = reportRoundRobinResult(stage, matches, m.position, { outcome: "dq", dq: 1 });
    if (result.status !== "ok") throw new Error();
    expect(find(result.matches, 1, 2).result).toEqual({ outcome: "dq", winner: 2, dq: 1 });
    expect(
      result.matches
        .filter((x) => x.participantA === 1 || x.participantB === 1)
        .filter((x) => x.status === "ready"),
    ).toHaveLength(2);
    expect(roundRobinStandings(stage, result.matches)[0]!.find((r) => r.seed === 2)).toMatchObject({
      matchesWon: 1,
      gamesWon: 0,
    });
  });
});

describe("roundRobinProgress: Pool and Stage completion", () => {
  it("completes a Pool when its last Match completes, and the Stage when every Pool has", () => {
    const stage: RoundRobinStage = {
      ...stageOf([1, 4, 5]),
      pools: [
        [1, 4, 5],
        [2, 3, 6],
      ],
    };
    let matches = started(stage);
    expect(roundRobinProgress(stage, [])).toMatchObject({ started: false, complete: false });
    expect(roundRobinProgress(stage, matches)).toMatchObject({ started: true, complete: false });
    matches = report(stage, matches, 1, 4);
    matches = report(stage, matches, 1, 5);
    expect(roundRobinProgress(stage, matches).pools[0]).toMatchObject({
      played: 2,
      total: 3,
      complete: false,
    });
    matches = report(stage, matches, 4, 5);
    let progress = roundRobinProgress(stage, matches);
    expect(progress.pools.map((p) => p.complete)).toEqual([true, false]);
    expect(progress.complete).toBe(false);
    for (const [w, l] of [
      [2, 3],
      [2, 6],
      [3, 6],
    ] as const)
      matches = report(stage, matches, w, l);
    progress = roundRobinProgress(stage, matches);
    expect(progress.pools.map((p) => p.complete)).toEqual([true, true]);
    expect(progress.complete).toBe(true);
  });
});

describe("DQ from the Tournament", () => {
  it("completes every remaining Match as a DQ loss and leaves played results", () => {
    const base = stageOf([1, 2, 3, 4]);
    let matches = report(base, started(base), 2, 1);
    const stage = { ...base, dqFromTournament: [2] };
    const result = applyRoundRobinDqFromTournament(stage, matches);
    if (result.status !== "ok") throw new Error();
    matches = result.matches;
    const theirs = matches.filter((m) => m.participantA === 2 || m.participantB === 2);
    expect(theirs.every((m) => m.status === "completed")).toBe(true);
    expect(find(matches, 2, 1).result).toMatchObject({ outcome: "played", winner: 2 });
    expect(find(matches, 2, 3).result).toEqual({ outcome: "dq", winner: 3, dq: 2 });
    expect(find(matches, 2, 4).result).toEqual({ outcome: "dq", winner: 4, dq: 2 });
    expect(result.updated).toHaveLength(2);
    // Their opponents' other Matches are untouched.
    expect(find(matches, 3, 4).status).toBe("ready");
  });

  it("also completes an In Progress Match", () => {
    const base = stageOf([1, 2, 3]);
    const matches = started(base).map((m) => ({ ...m, status: "inProgress" as const }));
    const result = applyRoundRobinDqFromTournament({ ...base, dqFromTournament: [3] }, matches);
    if (result.status !== "ok") throw new Error();
    expect(find(result.matches, 1, 3).result).toEqual({ outcome: "dq", winner: 1, dq: 3 });
    expect(find(result.matches, 1, 2).status).toBe("inProgress");
  });

  it("has the one DQ'd first take the loss when both Participants are DQ'd", () => {
    const base = stageOf([1, 2, 3]);
    const result = applyRoundRobinDqFromTournament({ ...base, dqFromTournament: [3, 2] }, started(base));
    if (result.status !== "ok") throw new Error();
    expect(find(result.matches, 2, 3).result).toEqual({ outcome: "dq", winner: 2, dq: 3 });
  });

  it("completes the Pool when the DQ'd Participant's Matches were the last ones, ranking them last", () => {
    const base = stageOf([1, 2, 3]);
    let matches = report(base, started(base), 1, 2);
    const stage = { ...base, dqFromTournament: [3] };
    const result = applyRoundRobinDqFromTournament(stage, matches);
    if (result.status !== "ok") throw new Error();
    matches = result.matches;
    expect(roundRobinProgress(stage, matches).pools[0]!.complete).toBe(true);
    expect(order(stage, matches)).toEqual([1, 2, 3]);
  });

  it("undoing it clears the DQ-decided Matches back to Ready and reopens the Pool", () => {
    const base = stageOf([1, 2, 3]);
    const dqStage = { ...base, dqFromTournament: [3] };
    let matches = report(base, started(base), 1, 2);
    const dq = applyRoundRobinDqFromTournament(dqStage, matches);
    if (dq.status !== "ok") throw new Error();
    matches = dq.matches;
    expect(roundRobinProgress(dqStage, matches).complete).toBe(true);

    const decided = matches.filter((m) => m.result?.outcome === "dq").map((m) => m.position);
    expect(decided).toHaveLength(2);
    const undone = clearRoundRobinResults(base, matches, decided);
    if (undone.status !== "ok") throw new Error();
    expect(find(undone.matches, 1, 3)).toMatchObject({ status: "ready", result: null });
    expect(find(undone.matches, 2, 3)).toMatchObject({ status: "ready", result: null });
    expect(find(undone.matches, 1, 2).status).toBe("completed");
    expect(undone.updated).toHaveLength(2);
    expect(roundRobinProgress(base, undone.matches).complete).toBe(false);
  });

  it("clearing keeps DQ from the Tournament for anyone still marked", () => {
    const base = stageOf([1, 2, 3, 4]);
    const both = { ...base, dqFromTournament: [3, 4] };
    const dq = applyRoundRobinDqFromTournament(both, started(base));
    if (dq.status !== "ok") throw new Error();
    const stillOut = { ...base, dqFromTournament: [4] };
    const cleared = clearRoundRobinResults(
      stillOut,
      dq.matches,
      dq.matches
        .filter(
          (m) =>
            m.result?.outcome === "dq" && m.result.dq === 3 && m.participantA !== 4 && m.participantB !== 4,
        )
        .map((m) => m.position),
    );
    if (cleared.status !== "ok") throw new Error();
    expect(find(cleared.matches, 3, 1).status).toBe("ready");
    expect(find(cleared.matches, 3, 2).status).toBe("ready");
    expect(find(cleared.matches, 3, 4).status).toBe("completed");
    expect(find(cleared.matches, 4, 1).status).toBe("completed");
  });

  it("refuses to clear once the next Stage has started, and clears only Completed Matches", () => {
    const base = stageOf([1, 2, 3]);
    const matches = report(base, started(base), 1, 2);
    const position = find(matches, 1, 2).position;
    expect(clearRoundRobinResults(base, matches, [position], { laterStageStarted: true })).toMatchObject({
      code: "laterStageStarted",
    });
    expect(clearRoundRobinResults(base, matches, [find(matches, 1, 3).position])).toMatchObject({
      code: "matchNotCompleted",
    });
    expect(clearRoundRobinResults(base, matches, [{ pool: 5, round: 1, position: 1 }])).toMatchObject({
      code: "unknownMatch",
    });
  });
});

describe("corrections: wouldChangeFinish", () => {
  const stage = stageOf([1, 2, 3, 4]);
  const complete = straightPool(stage);
  const position = (a: number, b: number): RoundRobinPosition => find(complete, a, b).position;

  it("is true when a winner change reorders the Standings", () => {
    // 3 beat 4; 4 beating 3 puts 4 above 3.
    expect(
      wouldChangeFinish(stage, complete, position(3, 4), { outcome: "played", scoreA: 0, scoreB: 2 }),
    ).toBe(true);
  });

  it("is false when the winner changes but nobody's position does", () => {
    // 4 beats 1 instead: 1 and 2 both have 2 wins, 1 won their Match, so the order stays.
    const m = find(complete, 1, 4);
    const reported = {
      outcome: "played" as const,
      scoreA: m.participantA === 1 ? 0 : 2,
      scoreB: m.participantA === 1 ? 2 : 0,
    };
    const impact = roundRobinCorrectionImpact(stage, complete, m.position, reported);
    expect(wouldChangeFinish(stage, complete, m.position, reported)).toBe(false);
    expect(impact).toMatchObject({ status: "ok", changesFinish: false });
    if (impact.status === "ok") {
      expect(impact.before.map((r) => r.seed)).toEqual([1, 2, 3, 4]);
      expect(impact.after.map((r) => r.seed)).toEqual([1, 2, 3, 4]);
      expect(impact.after.find((r) => r.seed === 1)).toMatchObject({
        matchesWon: 2,
        tied: true,
        decidedBy: "headToHead",
      });
    }
  });

  it("is false for a Score-only correction that moves nobody", () => {
    expect(
      wouldChangeFinish(stage, complete, position(1, 2), { outcome: "played", scoreA: 2, scoreB: 1 }),
    ).toBe(false);
  });

  describe("with a circular Pool decided by Game difference", () => {
    const circle = stageOf([1, 2, 3]);
    let matches = started(circle);
    // 1 beat 2 2-0, 2 beat 3 2-0, 3 beat 1 2-1.
    matches = report(circle, matches, 1, 2, 0);
    matches = report(circle, matches, 2, 3, 0);
    matches = report(circle, matches, 3, 1, 1);

    it("starts with Game difference ordering 1, 2, 3", () => {
      expect(order(circle, matches)).toEqual([1, 2, 3]);
    });

    it("is true for a Score-only correction that changes the Game difference order", () => {
      const m = find(matches, 2, 3);
      // 2 beating 3 2-1 instead of 2-0 drops 2 below 3.
      const reported = { outcome: "played" as const, scoreA: 2, scoreB: 1 };
      expect(wouldChangeFinish(circle, matches, m.position, reported)).toBe(true);
      const impact = roundRobinCorrectionImpact(circle, matches, m.position, reported);
      expect(impact).toMatchObject({ status: "ok", changesFinish: true });
      if (impact.status === "ok") expect(impact.after.map((r) => r.seed)).toEqual([1, 3, 2]);
    });

    it("is false for a Score-only correction that leaves the order alone", () => {
      const m = find(matches, 3, 1);
      expect(
        wouldChangeFinish(circle, matches, m.position, { outcome: "played", scoreA: 0, scoreB: 2 }),
      ).toBe(false);
    });
  });

  it("is false for a correction that would be rejected", () => {
    expect(
      wouldChangeFinish(stage, complete, position(1, 2), { outcome: "played", scoreA: 1, scoreB: 1 }),
    ).toBe(false);
    expect(
      roundRobinCorrectionImpact(stage, complete, position(1, 2), {
        outcome: "played",
        scoreA: 1,
        scoreB: 1,
      }),
    ).toMatchObject({ code: "invalidScore" });
    expect(
      roundRobinCorrectionImpact(
        stage,
        started(stage),
        { pool: 1, round: 1, position: 1 },
        { outcome: "dq", dq: 1 },
      ),
    ).toMatchObject({ code: "matchNotCompleted" });
  });

  it("names the Qualifiers before and after when a Bracket follows", () => {
    const bracketStage = { ...stage, qualifiersPerPool: 2 };
    const impact = roundRobinCorrectionImpact(bracketStage, complete, position(2, 3), {
      outcome: "played",
      scoreA: 0,
      scoreB: 2,
    });
    expect(impact).toMatchObject({ status: "ok", qualifiers: { before: [1, 2], after: [1, 3] } });
    expect(
      roundRobinCorrectionImpact(stage, complete, position(2, 3), {
        outcome: "played",
        scoreA: 0,
        scoreB: 2,
      }),
    ).toMatchObject({ qualifiers: null });
  });
});

describe("correctRoundRobinResult", () => {
  const stage = stageOf([1, 2, 3, 4]);
  const complete = straightPool(stage);

  it("changes only the corrected Match, with no other Match cleared", () => {
    const m = find(complete, 3, 4);
    const result = correctRoundRobinResult(stage, complete, m.position, {
      outcome: "played",
      scoreA: 0,
      scoreB: 2,
    });
    if (result.status !== "ok") throw new Error(result.message);
    expect(result.updated).toEqual([m.position]);
    expect(result.created).toEqual([]);
    expect(find(result.matches, 3, 4).result).toMatchObject({ winner: 4 });
    expect(result.matches.filter((x) => x.status === "completed")).toHaveLength(6);
    expect(order(stage, result.matches)).toEqual([1, 2, 4, 3]);
  });

  it("allows any correction before the next Stage starts, and keeps the Pool complete", () => {
    const m = find(complete, 1, 2);
    const result = correctRoundRobinResult(stage, complete, m.position, { outcome: "dq", dq: 1 });
    if (result.status !== "ok") throw new Error(result.message);
    expect(roundRobinProgress(stage, result.matches).complete).toBe(true);
  });

  it("refuses a correction that changes a Finish once the next Stage has started, and says why", () => {
    const m = find(complete, 3, 4);
    const result = correctRoundRobinResult(
      stage,
      complete,
      m.position,
      { outcome: "played", scoreA: 0, scoreB: 2 },
      { laterStageStarted: true },
    );
    expect(result).toMatchObject({ status: "rejected", code: "laterStageStarted" });
    expect(result.status === "rejected" && result.message).toContain("Finish");
  });

  it("allows one that changes no Finish once the next Stage has started", () => {
    const m = find(complete, 1, 2);
    const result = correctRoundRobinResult(
      stage,
      complete,
      m.position,
      { outcome: "played", scoreA: 2, scoreB: 1 },
      { laterStageStarted: true },
    );
    expect(result).toMatchObject({ status: "ok", updated: [m.position] });
  });

  it("rejects invalid reports and Matches that aren't Completed", () => {
    expect(
      correctRoundRobinResult(stage, complete, find(complete, 1, 2).position, {
        outcome: "played",
        scoreA: 5,
        scoreB: 0,
      }),
    ).toMatchObject({ code: "invalidScore" });
    expect(
      correctRoundRobinResult(
        stage,
        started(stage),
        { pool: 1, round: 1, position: 1 },
        { outcome: "dq", dq: 1 },
      ),
    ).toMatchObject({ code: "matchNotCompleted" });
    expect(
      correctRoundRobinResult(stage, complete, { pool: 3, round: 1, position: 1 }, { outcome: "dq", dq: 1 }),
    ).toMatchObject({ code: "unknownMatch" });
  });
});

describe("roundRobinPlacements", () => {
  it("lists nobody until the Pool is complete", () => {
    const stage = stageOf([1, 2, 3]);
    expect(roundRobinPlacements(stage, report(stage, started(stage), 1, 2))).toEqual([]);
    expect(roundRobinPlacements(stage, [])).toEqual([]);
  });

  it("gives each Participant their Finish as their Placement, with none shared", () => {
    const stage = stageOf([1, 2, 3, 4]);
    expect(roundRobinPlacements(stage, straightPool(stage))).toEqual([
      { seed: 1, placement: 1, byDq: false },
      { seed: 2, placement: 2, byDq: false },
      { seed: 3, placement: 3, byDq: false },
      { seed: 4, placement: 4, byDq: false },
    ]);
  });

  it("gives a Participant DQ'd from the Tournament the Placement of their Finish", () => {
    const base = stageOf([1, 2, 3]);
    let matches = report(base, started(base), 1, 2);
    matches = report(base, matches, 1, 3);
    matches = report(base, matches, 2, 3);
    // 1 is DQ'd after playing everything: they drop to last but keep that Placement.
    const stage = { ...base, dqFromTournament: [1] };
    expect(roundRobinPlacements(stage, matches)).toEqual([
      { seed: 2, placement: 1, byDq: false },
      { seed: 3, placement: 2, byDq: false },
      { seed: 1, placement: 3, byDq: true },
    ]);
  });

  it("gives no Placement to a Participant who never played a Match", () => {
    const base = stageOf([1, 2, 3, 4]);
    let matches = report(base, started(base), 1, 2);
    matches = report(base, matches, 1, 3);
    matches = report(base, matches, 2, 3);
    const stage = { ...base, dqFromTournament: [4] };
    const dq = applyRoundRobinDqFromTournament(stage, matches);
    if (dq.status !== "ok") throw new Error();
    const placements = roundRobinPlacements(stage, dq.matches);
    expect(placements.map((p) => [p.seed, p.placement])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, null],
    ]);
    expect(placements.at(-1)).toMatchObject({ seed: 4, placement: null, byDq: true });
  });

  it("keeps the Pool complete and follows the new Standings after a correction", () => {
    const stage = stageOf([1, 2, 3, 4]);
    const complete = straightPool(stage);
    const corrected = correctRoundRobinResult(stage, complete, find(complete, 3, 4).position, {
      outcome: "played",
      scoreA: 0,
      scoreB: 2,
    });
    if (corrected.status !== "ok") throw new Error();
    expect(roundRobinPlacements(stage, corrected.matches).map((p) => [p.seed, p.placement])).toEqual([
      [1, 1],
      [2, 2],
      [4, 3],
      [3, 4],
    ]);
  });

  it("needs exactly one Pool", () => {
    const stage: RoundRobinStage = {
      ...stageOf([1, 2, 3]),
      pools: [
        [1, 3, 5],
        [2, 4, 6],
      ],
    };
    expect(() => roundRobinPlacements(stage, [])).toThrow();
  });
});

describe("standings use confirmed results only", () => {
  it("ignores Ready and In Progress Matches", () => {
    const stage = stageOf([1, 2, 3]);
    const matches = started(stage).map((m, i) => (i === 0 ? { ...m, status: "inProgress" as const } : m));
    expect(roundRobinStandings(stage, matches)[0]!.every((r) => r.matchesWon === 0)).toBe(true);
  });
});

describe("projectRoundRobin", () => {
  it("gives every unplayed Match to the higher Seed, with no Score or Games", () => {
    const stage = stageOf([1, 2, 3, 4]);
    const projection = projectRoundRobin(stage, started(stage));
    expect(projection.matches).toHaveLength(6);
    expect(projection.matches.every((m) => m.winner === Math.min(m.participantA, m.participantB))).toBe(true);
    expect(projection.standings[0]!.map((r) => r.seed)).toEqual([1, 2, 3, 4]);
    expect(projection.standings[0]!.map((r) => r.matchesWon)).toEqual([3, 2, 1, 0]);
    expect(projection.standings[0]!.every((r) => r.gamesWon === 0 && r.gamesLost === 0)).toBe(true);
  });

  it("works before the Stage starts", () => {
    expect(projectRoundRobin(stageOf([1, 2, 3]), []).matches).toHaveLength(3);
  });

  it("keeps real results and projects only what's left", () => {
    const stage = stageOf([1, 2, 3, 4]);
    const matches = report(stage, started(stage), 4, 1, 1);
    const projection = projectRoundRobin(stage, matches);
    expect(projection.matches).toHaveLength(5);
    const standings = projection.standings[0]!;
    // 4 won a real Match (with Games); the rest are projected to the higher Seed, so 3 beats 4.
    expect(standings.map((r) => r.seed)).toEqual([1, 2, 3, 4]);
    expect(standings.find((r) => r.seed === 4)).toMatchObject({ matchesWon: 1, gamesWon: 2, gamesLost: 1 });
    expect(standings.find((r) => r.seed === 1)).toMatchObject({ matchesWon: 2, gamesWon: 1 });
  });

  it("projects a DQ'd Participant to lose", () => {
    const base = stageOf([1, 2, 3]);
    const stage = { ...base, dqFromTournament: [1] };
    // Matches not created for the DQ yet (it was applied after): projected as losses.
    const projection = projectRoundRobin(stage, started(base));
    expect(projection.matches.find((m) => m.participantA === 1 && m.participantB === 2)!.winner).toBe(2);
    expect(projection.standings[0]!.at(-1)!.seed).toBe(1);
  });

  it("doesn't change what's been confirmed", () => {
    const stage = stageOf([1, 2, 3]);
    const matches = report(stage, started(stage), 3, 1, 1);
    const before = JSON.stringify(roundRobinStandings(stage, matches));
    projectRoundRobin(stage, matches);
    expect(JSON.stringify(roundRobinStandings(stage, matches))).toBe(before);
  });
});
