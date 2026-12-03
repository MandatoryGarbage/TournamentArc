import { describe, expect, it } from "vitest";
import type { MatchPosition } from "./layout";
import {
  applyDqFromTournament,
  reportResult,
  startStage,
  type MatchState,
  type Progression,
  type ReportedResult,
  type RunningTournament,
} from "./progression";
import { projectRemaining, type Projection } from "./projection";
import { tournamentLayout, type Format, type StageDefinition } from "./stages";

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const winners = (round: number, position: number): MatchPosition => ({ side: "winners", round, position });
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

function win(t: RunningTournament, matches: MatchState[], position: MatchPosition, winner: number) {
  const match = find(matches, position);
  const result: ReportedResult =
    match.participantA === winner
      ? { outcome: "played", scoreA: match.firstTo, scoreB: 0 }
      : { outcome: "played", scoreA: 0, scoreB: match.firstTo };
  return ok(reportResult(t, matches, position, result));
}

const higherSeed = (m: MatchState) => Math.min(m.participantA!, m.participantB!);

/** Plays the whole Tournament from `matches` on, the higher Seed winning every Match, Stage by Stage. */
function playOutBySeed(t: RunningTournament, matches: MatchState[]): MatchState[] {
  for (const s of t.layout.stages) {
    if (
      !matches.some((m) =>
        t.layout.matches.some((l) => l.stage === s.stage && key(l.position) === key(m.position)),
      )
    ) {
      matches = ok(startStage(t, matches, s.stage));
    }
    for (;;) {
      const ready = matches.find((m) => m.status === "ready" || m.status === "inProgress");
      if (!ready) break;
      matches = win(t, matches, ready.position, higherSeed(ready));
    }
  }
  return matches;
}

/**
 * The projection has to agree with actually playing the rest of the Tournament with the higher Seed
 * winning: every undecided Match ends up with the projected Participants and winner, and nothing else
 * is projected.
 */
function expectMatchesPlayOut(t: RunningTournament, matches: MatchState[], projection: Projection) {
  const decided = new Set(matches.filter((m) => m.status === "completed").map((m) => key(m.position)));
  const final = playOutBySeed(t, matches);
  const undecided = final.filter((m) => !decided.has(key(m.position)));
  expect(projection.matches.map((m) => key(m.position)).sort()).toEqual(
    undecided.map((m) => key(m.position)).sort(),
  );
  for (const p of projection.matches) {
    const played = find(final, p.position);
    expect([p.participantA, p.participantB, p.winner], key(p.position)).toEqual([
      played.participantA,
      played.participantB,
      played.result!.winner,
    ]);
  }
  const last =
    final.find((m) => key(m.position) === key(grandFinalsReset)) ??
    final.find((m) => key(m.position) === key(grandFinals)) ??
    find(final, winners(t.layout.bracket.rounds, 1));
  expect(projection.winner).toBe(last.result!.winner);
}

describe("projectRemaining", () => {
  describe("before the first Stage starts", () => {
    it("fills every Single Elimination Match, with Seed 1 the projected winner", () => {
      const t = tournament("singleElimination", 8);
      const projection = projectRemaining(t, []);
      expect(projection.matches).toHaveLength(7);
      expect(projection.winner).toBe(1);
      expect(projection.winnerProjected).toBe(true);
      expect(projection.matches.at(-1)).toEqual({
        position: winners(3, 1),
        participantA: 1,
        participantB: 2,
        projectedA: true,
        projectedB: true,
        winner: 1,
      });
      // Round 1 is placed by Seed, so nothing in it is projected but the winner.
      expect(projection.matches[0]).toMatchObject({
        participantA: 1,
        participantB: 8,
        projectedA: false,
        projectedB: false,
      });
      expectMatchesPlayOut(t, [], projection);
    });

    it("carries Seeds with Byes straight into their next Match, unprojected", () => {
      const t = tournament("singleElimination", 6);
      const projection = projectRemaining(t, []);
      expect(projection.matches).toHaveLength(5);
      expect(projection.matches.find((m) => key(m.position) === key(winners(2, 1)))).toMatchObject({
        participantA: 1,
        projectedA: false,
        participantB: 4,
        projectedB: true,
      });
      expectMatchesPlayOut(t, [], projection);
    });

    it("fills Double Elimination with Pools through Grand Finals, with no Reset and Seed 1 winning", () => {
      const t = tournament("doubleElimination", 16, [stage(8, 2), stage(null)]);
      const projection = projectRemaining(t, []);
      expect(projection.matches).toHaveLength(t.layout.matches.length);
      const gf = projection.matches.find((m) => key(m.position) === key(grandFinals))!;
      expect(gf).toMatchObject({ participantA: 1, participantB: 2, winner: 1 });
      expect(projection.matches.some((m) => key(m.position) === key(grandFinalsReset))).toBe(false);
      expect(projection.winner).toBe(1);
      expectMatchesPlayOut(t, [], projection);
    });

    it("follows multi-Stage Qualifiers, Single and Double Elimination, with gaps in the Seeds", () => {
      for (const format of ["singleElimination", "doubleElimination"] as const) {
        const t = tournament(format, [1, 2, 4, 5, 7, 9, 10, 12, 13, 15, 20, 21], [stage(4, 2), stage(null)]);
        expectMatchesPlayOut(t, [], projectRemaining(t, []));
      }
    });
  });

  describe("while running", () => {
    it("keeps a completed upset and carries the winner forward from there", () => {
      const t = tournament("singleElimination", 8);
      let matches = ok(startStage(t, [], 1));
      // Seed 5 beats Seed 4 in Winners Bracket Round 1.
      const upset = matches.find((m) => m.participantA === 4 || m.participantB === 4)!;
      matches = win(t, matches, upset.position, 5);
      const projection = projectRemaining(t, matches);
      expect(projection.matches.some((m) => key(m.position) === key(upset.position))).toBe(false);
      const next = projection.matches.find((m) => m.participantA === 5 || m.participantB === 5)!;
      expect(next).toMatchObject({ participantA: 1, participantB: 5, projectedA: true, projectedB: false });
      expectMatchesPlayOut(t, matches, projection);
    });

    it("projects the higher Seed in Ready and In Progress Matches", () => {
      const t = tournament("doubleElimination", 8);
      const matches = ok(startStage(t, [], 1)).map((m, i) =>
        i === 0 ? { ...m, status: "inProgress" as const } : m,
      );
      const projection = projectRemaining(t, matches);
      expect(projection.matches[0]).toMatchObject({ participantA: 1, participantB: 8, winner: 1 });
      expectMatchesPlayOut(t, matches, projection);
    });

    it("projects from partial results across Stages and Pools", () => {
      const t = tournament("doubleElimination", 16, [stage(8, 2), stage(null)]);
      let matches = ok(startStage(t, [], 1));
      // A few upsets in Stage 1: the lower Seed wins the first three Ready Matches.
      for (let i = 0; i < 3; i++) {
        const ready = matches.find((m) => m.status === "ready")!;
        matches = win(t, matches, ready.position, Math.max(ready.participantA!, ready.participantB!));
      }
      expectMatchesPlayOut(t, matches, projectRemaining(t, matches));
    });

    it("keeps a DQ's result, and has a Participant DQ'd from the Tournament lose every projected Match", () => {
      const t = tournament("doubleElimination", 8, [stage(null)], { dqFromTournament: [1] });
      const matches = ok(applyDqFromTournament(t, ok(startStage({ ...t, dqFromTournament: [] }, [], 1))));
      const dq = find(matches, winners(1, 1));
      expect(dq.result).toEqual({ outcome: "dq", winner: 8, dq: 1 });
      const projection = projectRemaining(t, matches);
      expect(projection.matches.some((m) => key(m.position) === key(winners(1, 1)))).toBe(false);
      // Seed 1 dropped to the Losers Bracket and is projected to lose there too.
      const losersMatch = projection.matches.find((m) => m.participantA === 1 || m.participantB === 1)!;
      expect(losersMatch.position.side).toBe("losers");
      expect(losersMatch.winner).not.toBe(1);
      expect(projection.winner).toBe(2);
      expectMatchesPlayOut(t, matches, projection);
    });

    it("projects nothing once the Tournament is complete", () => {
      const t = tournament("singleElimination", 4);
      const matches = playOutBySeed(t, []);
      expect(projectRemaining(t, matches)).toEqual({ matches: [], winner: 1, winnerProjected: false });
    });
  });

  describe("Grand Finals Reset", () => {
    /** Plays to Grand Finals with Seed 1 losing their first Winners Bracket Match, so they come from the Losers Bracket. */
    function toGrandFinals(t: RunningTournament) {
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 1), 4);
      for (;;) {
        const ready = matches.find((m) => m.status === "ready");
        if (!ready || key(ready.position) === key(grandFinals)) return matches;
        matches = win(t, matches, ready.position, higherSeed(ready));
      }
    }

    it("projects the Reset when the Losers Bracket Participant is the higher Seed, and they win it", () => {
      const t = tournament("doubleElimination", 4);
      const matches = toGrandFinals(t);
      expect(find(matches, grandFinals)).toMatchObject({ participantA: 2, participantB: 1 });
      const projection = projectRemaining(t, matches);
      expect(projection.matches.map((m) => key(m.position))).toEqual([
        key(grandFinals),
        key(grandFinalsReset),
      ]);
      expect(projection.matches[1]).toEqual({
        position: grandFinalsReset,
        participantA: 2,
        participantB: 1,
        projectedA: true,
        projectedB: true,
        winner: 1,
      });
      expect(projection.winner).toBe(1);
      expectMatchesPlayOut(t, matches, projection);
    });

    it("doesn't project the Reset when it's off", () => {
      const t = tournament("doubleElimination", 4, [stage(null)], { reset: false });
      const projection = projectRemaining(t, toGrandFinals(t));
      expect(projection.matches.map((m) => key(m.position))).toEqual([key(grandFinals)]);
      expect(projection.winner).toBe(1);
    });

    it("projects the winner of a Reset that already exists", () => {
      const t = tournament("doubleElimination", 4);
      const matches = win(t, toGrandFinals(t), grandFinals, 1);
      const projection = projectRemaining(t, matches);
      expect(projection.matches).toEqual([
        {
          position: grandFinalsReset,
          participantA: 2,
          participantB: 1,
          projectedA: false,
          projectedB: false,
          winner: 1,
        },
      ]);
      expect(projection).toMatchObject({ winner: 1, winnerProjected: true });
    });

    it("knows the winner once the Reset is played", () => {
      const t = tournament("doubleElimination", 4);
      const matches = win(t, win(t, toGrandFinals(t), grandFinals, 1), grandFinalsReset, 2);
      expect(projectRemaining(t, matches)).toEqual({ matches: [], winner: 2, winnerProjected: false });
    });
  });
});
