import { describe, expect, it } from "vitest";
import type { MatchPosition } from "./layout";
import { tournamentPlacements, type ParticipantPlacement } from "./placements";
import {
  applyDqFromTournament,
  reportResult,
  startStage,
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

const dq = (t: RunningTournament, matches: MatchState[], position: MatchPosition, seed: number) =>
  ok(reportResult(t, matches, position, { outcome: "dq", dq: seed }));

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

/** Starts and plays out every Stage in turn. */
function playAll(t: RunningTournament, pick?: (match: MatchState) => number): MatchState[] {
  let matches: MatchState[] = [];
  t.layout.stages.forEach((s) => {
    matches = playOut(t, ok(startStage(t, matches, s.stage)), pick);
  });
  return matches;
}

const placementOf = (placements: ParticipantPlacement[], seed: number) =>
  placements.find((p) => p.seed === seed);

/** Each Placement number, with how many Participants share it. */
function counts(placements: ParticipantPlacement[]): [number | null, number][] {
  const byPlacement = new Map<number | null, number>();
  placements.forEach((p) => byPlacement.set(p.placement, (byPlacement.get(p.placement) ?? 0) + 1));
  return [...byPlacement];
}

describe("tournamentPlacements", () => {
  it("gives Double Elimination 1st, 2nd, 3rd, 4th, 5th, 7th, 9th, 13th, 17th, 25th, 33rd, 49th", () => {
    const t = tournament("doubleElimination", 64);
    const placements = tournamentPlacements(t, playAll(t));
    expect(counts(placements)).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 2],
      [7, 2],
      [9, 4],
      [13, 4],
      [17, 8],
      [25, 8],
      [33, 16],
      [49, 16],
    ]);
    // With the top Seed winning every Match, every Seed finishes as high as its Placement allows.
    expect(placementOf(placements, 1)?.placement).toBe(1);
    expect(placementOf(placements, 2)?.placement).toBe(2);
    expect(placementOf(placements, 3)?.placement).toBe(3);
    expect(placementOf(placements, 64)?.placement).toBe(49);
    expect(placements.every((p) => !p.byDq)).toBe(true);
  });

  it("lists Participants by Placement, then Seed", () => {
    const t = tournament("singleElimination", 8);
    expect(tournamentPlacements(t, playAll(t))).toEqual([
      { seed: 1, placement: 1, byDq: false },
      { seed: 2, placement: 2, byDq: false },
      { seed: 3, placement: 3, byDq: false },
      { seed: 4, placement: 3, byDq: false },
      { seed: 5, placement: 5, byDq: false },
      { seed: 6, placement: 5, byDq: false },
      { seed: 7, placement: 5, byDq: false },
      { seed: 8, placement: 5, byDq: false },
    ]);
  });

  it("knocks Participants out in every Single Elimination Round, counting only Matches that exist", () => {
    // 6 Participants: Seeds 1 and 2 have Byes, so only 2 are knocked out in Round 1.
    const t = tournament("singleElimination", 6);
    expect(counts(tournamentPlacements(t, playAll(t)))).toEqual([
      [1, 1],
      [2, 1],
      [3, 2],
      [5, 2],
    ]);
  });

  it("counts only Losers Bracket Matches that exist, so Byes don't leave Placements empty", () => {
    // 6 Participants: no Losers Bracket Round 1 Match exists, since each of its slots faces a Bye's gap.
    const t = tournament("doubleElimination", 6);
    expect(counts(tournamentPlacements(t, playAll(t)))).toEqual([
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 2],
    ]);
  });

  it("gives everyone knocked out in the same Round the same Placement across every Pool", () => {
    const single = tournament("doubleElimination", 32);
    const staged = tournament("doubleElimination", 32, [stage(16, 2), stage(null)]);
    const pick = (m: MatchState) => Math.max(m.participantA!, m.participantB!);
    expect(tournamentPlacements(staged, playAll(staged, pick))).toEqual(
      tournamentPlacements(single, playAll(single, pick)),
    );
    expect(counts(tournamentPlacements(staged, playAll(staged, pick))).map(([p]) => p)).toEqual([
      1, 2, 3, 4, 5, 7, 9, 13, 17, 25,
    ]);
  });

  describe("Grand Finals", () => {
    /** Plays a 4-Participant Double Elimination Tournament up to Grand Finals: Seed 1 against Seed 2. */
    function toGrandFinals(reset: boolean) {
      const t = tournament("doubleElimination", 4, [stage(null)], { reset });
      let matches = ok(startStage(t, [], 1));
      for (;;) {
        const ready = matches.find((m) => m.status === "ready" && m.position.side !== "grandFinals");
        if (!ready) break;
        matches = win(t, matches, ready.position, Math.min(ready.participantA!, ready.participantB!));
      }
      expect(find(matches, grandFinals)).toMatchObject({ participantA: 1, participantB: 2, status: "ready" });
      return { t, matches };
    }

    it("gives the Grand Finals loser 2nd when the Winners Bracket Participant wins it", () => {
      const { t, matches } = toGrandFinals(true);
      const placements = tournamentPlacements(t, win(t, matches, grandFinals, 1));
      expect(placements.slice(0, 2)).toEqual([
        { seed: 1, placement: 1, byDq: false },
        { seed: 2, placement: 2, byDq: false },
      ]);
    });

    it("gives the Winners Bracket Participant 2nd when they lose Grand Finals with Reset off", () => {
      const { t, matches } = toGrandFinals(false);
      const placements = tournamentPlacements(t, win(t, matches, grandFinals, 2));
      expect(placements.slice(0, 2)).toEqual([
        { seed: 2, placement: 1, byDq: false },
        { seed: 1, placement: 2, byDq: false },
      ]);
    });

    it("waits for Grand Finals Reset when the Losers Bracket Participant wins Grand Finals with Reset on", () => {
      const { t, matches } = toGrandFinals(true);
      const afterGrandFinals = win(t, matches, grandFinals, 2);
      const pending = tournamentPlacements(t, afterGrandFinals);
      expect(placementOf(pending, 1)).toBeUndefined();
      expect(placementOf(pending, 2)).toBeUndefined();
      expect(pending.map((p) => p.placement)).toEqual([3, 4]);

      const placements = tournamentPlacements(t, win(t, afterGrandFinals, grandFinalsReset, 1));
      expect(placements.slice(0, 2)).toEqual([
        { seed: 1, placement: 1, byDq: false },
        { seed: 2, placement: 2, byDq: false },
      ]);
    });

    it("gives the Grand Finals Reset loser 2nd", () => {
      const { t, matches } = toGrandFinals(true);
      const placements = tournamentPlacements(
        t,
        win(t, win(t, matches, grandFinals, 2), grandFinalsReset, 2),
      );
      expect(placements.slice(0, 2)).toEqual([
        { seed: 2, placement: 1, byDq: false },
        { seed: 1, placement: 2, byDq: false },
      ]);
    });

    it("marks 1st and 2nd as decided by a DQ when Grand Finals Reset is a DQ", () => {
      const { t, matches } = toGrandFinals(true);
      const placements = tournamentPlacements(t, dq(t, win(t, matches, grandFinals, 2), grandFinalsReset, 1));
      expect(placements.slice(0, 2)).toEqual([
        { seed: 2, placement: 1, byDq: true },
        { seed: 1, placement: 2, byDq: true },
      ]);
    });

    it("marks 1st and 2nd as decided by a DQ when Grand Finals is a DQ", () => {
      const { t, matches } = toGrandFinals(true);
      const placements = tournamentPlacements(t, dq(t, matches, grandFinals, 2));
      expect(placements.slice(0, 2)).toEqual([
        { seed: 1, placement: 1, byDq: true },
        { seed: 2, placement: 2, byDq: true },
      ]);
    });
  });

  describe("an unfinished Tournament", () => {
    it("has no Placements before anyone is knocked out", () => {
      const t = tournament("doubleElimination", 8);
      expect(tournamentPlacements(t, [])).toEqual([]);
      expect(tournamentPlacements(t, ok(startStage(t, [], 1)))).toEqual([]);
    });

    it("gives Placements only to Participants already knocked out", () => {
      const t = tournament("singleElimination", 8);
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 1), 1);
      matches = win(t, matches, winners(1, 2), 5);
      expect(tournamentPlacements(t, matches)).toEqual([
        { seed: 4, placement: 5, byDq: false },
        { seed: 8, placement: 5, byDq: false },
      ]);
    });

    it("gives Placements to Participants knocked out in a Stage that's over before the next starts", () => {
      const t = tournament("doubleElimination", 16, [stage(8, 2), stage(null)]);
      const matches = playOut(t, ok(startStage(t, [], 1)));
      expect(counts(tournamentPlacements(t, matches))).toEqual([
        [9, 4],
        [13, 4],
      ]);
    });
  });

  describe("DQs", () => {
    it("gives a Participant knocked out by a DQ the Placement of that Round, marked as decided by a DQ", () => {
      const t = tournament("singleElimination", 4);
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 1), 1);
      matches = win(t, matches, winners(1, 2), 2);
      matches = dq(t, matches, winners(2, 1), 2);
      expect(tournamentPlacements(t, matches)).toEqual([
        { seed: 1, placement: 1, byDq: true },
        { seed: 2, placement: 2, byDq: true },
        { seed: 3, placement: 3, byDq: false },
        { seed: 4, placement: 3, byDq: false },
      ]);
    });

    it("gives a Participant DQ'd in the Winners Bracket the Placement of the Round they're knocked out in", () => {
      // Seed 4 is DQ'd in Winners Bracket Round 1, then wins in the Losers Bracket and loses Round 2.
      const t = tournament("doubleElimination", 8);
      let matches = ok(startStage(t, [], 1));
      matches = dq(t, matches, winners(1, 2), 4);
      matches = playOut(t, matches, (m) => {
        const [a, b] = [m.participantA!, m.participantB!];
        if (a !== 4 && b !== 4) return Math.min(a, b);
        if (m.position.side === "losers" && m.position.round === 1) return 4;
        return a === 4 ? b : a;
      });
      expect(placementOf(tournamentPlacements(t, matches), 4)).toEqual({
        seed: 4,
        placement: 5,
        byDq: false,
      });
    });

    it("gives no Placement to a Participant who only had DQs", () => {
      // Seed 8 is DQ'd in Winners Bracket Round 1, then in Losers Bracket Round 1.
      const t = tournament("doubleElimination", 8);
      let matches = ok(startStage(t, [], 1));
      matches = dq(t, matches, winners(1, 1), 8);
      matches = win(t, matches, winners(1, 2), 4);
      expect(find(matches, losers(1, 1))).toMatchObject({ participantA: 8, participantB: 5 });
      matches = dq(t, matches, losers(1, 1), 8);
      expect(placementOf(tournamentPlacements(t, matches), 8)).toEqual({
        seed: 8,
        placement: null,
        byDq: true,
      });
    });

    it("gives no Placement to a Participant who only had DQs and Byes, even after winning by DQ", () => {
      // 6 Participants: Seed 2 has a Bye, wins Winners Bracket Round 2 by DQ, then is DQ'd twice.
      const t = tournament("singleElimination", 6);
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 4), 3);
      matches = dq(t, matches, winners(2, 2), 3);
      matches = win(t, matches, winners(1, 2), 4);
      matches = win(t, matches, winners(2, 1), 1);
      matches = dq(t, matches, winners(3, 1), 2);
      const placements = tournamentPlacements(t, matches);
      expect(placementOf(placements, 2)).toEqual({ seed: 2, placement: null, byDq: true });
      expect(placementOf(placements, 3)).toEqual({ seed: 3, placement: 3, byDq: true });
    });

    it("gives no Placement to a Participant DQ'd from the Tournament before playing", () => {
      const t = tournament("doubleElimination", 4, [stage(null)], { dqFromTournament: [4] });
      const matches = playOut(t, ok(applyDqFromTournament(t, ok(startStage(t, [], 1)))));
      const placements = tournamentPlacements(t, matches);
      expect(placementOf(placements, 4)).toEqual({ seed: 4, placement: null, byDq: true });
      expect(counts(placements)).toEqual([
        [1, 1],
        [2, 1],
        [3, 1],
        [null, 1],
      ]);
    });

    it("gives a Participant DQ'd from the Tournament after playing the Placement of the Round they're knocked out in", () => {
      // Seed 1 wins Winners Bracket Round 1, is DQ'd from the Tournament, and is knocked out in Losers Bracket Round 2.
      const t = tournament("doubleElimination", 4);
      let matches = ok(startStage(t, [], 1));
      matches = win(t, matches, winners(1, 1), 1);
      matches = win(t, matches, winners(1, 2), 2);
      const dqd = { ...t, dqFromTournament: [1] };
      matches = playOut(dqd, ok(applyDqFromTournament(dqd, matches)));
      expect(placementOf(tournamentPlacements(dqd, matches), 1)).toEqual({
        seed: 1,
        placement: 3,
        byDq: true,
      });
    });
  });
});
