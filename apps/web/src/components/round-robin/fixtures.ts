import {
  DEFAULT_TIE_BREAKERS,
  reportRoundRobinResult,
  roundRobinSchedule,
  type ReportedResult,
  type RoundRobinMatchState,
  type RoundRobinStage,
} from "@tournamentarc/bracket-engine";
import type { RoundRobinData } from "./model";

// Test fixtures: round robin Stages played through the engine, as a page read hands them over.
// No database.

export const entryNames = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel"];

/**
 * A started round robin Stage whose Pools hold `sizes` Participants each, Seeds 1… in order, with the
 * reported results applied: `[a, b, result]`. `inProgress` Matches are marked In Progress.
 */
export function roundRobinData(
  sizes: number | number[],
  reports: [number, number, ReportedResult][] = [],
  options: { stage?: Partial<RoundRobinStage>; cut?: number | null; inProgress?: [number, number][] } = {},
): RoundRobinData {
  const list = typeof sizes === "number" ? [sizes] : sizes;
  let next = 1;
  const pools = list.map((size) => Array.from({ length: size }, () => next++));
  const stage: RoundRobinStage = {
    pools,
    firstTo: 2,
    tieBreakers: DEFAULT_TIE_BREAKERS,
    dqFromTournament: [],
    ...options.stage,
  };
  let states: RoundRobinMatchState[] = roundRobinSchedule(stage.pools).map((m) => ({
    position: { pool: m.pool, round: m.round, position: m.position },
    participantA: m.participantA,
    participantB: m.participantB,
    status: "ready",
    firstTo: 2,
    result: null,
  }));
  const between = (a: number, b: number) =>
    states.find(
      (m) => (m.participantA === a && m.participantB === b) || (m.participantA === b && m.participantB === a),
    )!;
  for (const [a, b, reported] of reports) {
    const p = reportRoundRobinResult(stage, states, between(a, b).position, reported);
    if (p.status !== "ok") throw new Error(p.message);
    states = p.matches;
  }
  for (const [a, b] of options.inProgress ?? []) {
    const m = between(a, b);
    states = states.map((s) => (s === m ? { ...s, status: "inProgress" as const } : s));
  }
  return {
    stage,
    participants: Array.from({ length: next - 1 }, (_, i) => ({
      seed: i + 1,
      entryName: entryNames[i] ?? `Entry ${i + 1}`,
      dqFromTournament: stage.dqFromTournament.includes(i + 1),
    })),
    matches: states.map((m, i) => ({ ...m, matchId: `m${i}`, version: 1 })),
    cut: options.cut ?? null,
  };
}

/** `a` beats `b` 2–`loser`, with the Scores on the sides the schedule gives them (the lower Seed is A). */
export const played = (a: number, b: number, loser = 0): [number, number, ReportedResult] => [
  a,
  b,
  { outcome: "played", scoreA: a < b ? 2 : loser, scoreB: a < b ? loser : 2 },
];
