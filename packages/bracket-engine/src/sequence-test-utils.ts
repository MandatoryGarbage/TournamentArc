/** Helpers for the stage sequence tests: define Stages, lay a sequence out and play it. */
import { expect } from "vitest";
import { reportResult, startStage, tournamentProgress, type MatchState } from "./progression";
import {
  reportRoundRobinResult,
  roundRobinProgress,
  startRoundRobinStage,
  type RoundRobinMatchState,
} from "./round-robin-play";
import { DEFAULT_TIE_BREAKERS } from "./round-robin-standings";
import { sequenceLayout, type SequenceLayout } from "./sequence-layout";
import { resolveSequence, type SegmentMatches, type SequenceRun } from "./sequence-run";
import type {
  EliminationStageDefinition,
  RoundRobinStageDefinition,
  SequenceStageDefinition,
} from "./stage-sequence";
import type { Format } from "./stages";

export const seedsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** A round robin Stage: `qualifiersPerPool` is `null` on the last Stage. */
export const robin = (
  pools: number,
  qualifiersPerPool: number | null,
  extra: Partial<RoundRobinStageDefinition> = {},
): RoundRobinStageDefinition => ({
  format: "roundRobin",
  pools,
  qualifiersPerPool,
  firstTo: 2,
  tieBreakers: DEFAULT_TIE_BREAKERS,
  ...extra,
});

/** An elimination Stage: `cut` is `null` on the last Stage. */
export const elim = (format: Format, cut: number | null, pools = 1): EliminationStageDefinition => ({
  format,
  cut,
  pools,
  firstTo: 2,
});
export const se = (cut: number | null, pools = 1) => elim("singleElimination", cut, pools);
export const de = (cut: number | null, pools = 1) => elim("doubleElimination", cut, pools);

/** The laid-out sequence, or a failure that says why it's blocked. */
export function layoutOf(n: number, stages: readonly SequenceStageDefinition[]): SequenceLayout {
  const result = sequenceLayout({ seeds: seedsUpTo(n), stages });
  if (result.status !== "ok") {
    throw new Error(`Blocked: ${result.blocked.map((p) => p.message).join(" ")}`);
  }
  return result.layout;
}

/** A Tournament nobody has started. */
export function newRun(
  n: number,
  stages: readonly SequenceStageDefinition[],
  extra: Partial<SequenceRun> = {},
): SequenceRun {
  return { layout: layoutOf(n, stages), matches: [], reset: false, dqFromTournament: [], ...extra };
}

/** Replaces one segment's Matches. */
export function withMatches(run: SequenceRun, segment: number, matches: SegmentMatches): SequenceRun {
  const next = [...run.matches];
  while (next.length < run.layout.segments.length) next.push(undefined);
  next[segment] = matches;
  return { ...run, matches: next };
}

/**
 * Plays a segment until it's complete, the higher Seed (lower number) winning every Match. `wins`
 * overrides it: a function that gives the winner of a Match between two Seeds of the segment.
 */
export function playSegment(
  run: SequenceRun,
  segment: number,
  wins: (a: number, b: number, segment: number) => number = (a, b) => Math.min(a, b),
): SequenceRun {
  const resolved = resolveSequence(run)[segment]!;
  expect(resolved.status, `segment ${segment} is known`).toBe("known");
  const score = (a: number, b: number, firstTo: number) =>
    wins(a, b, segment) === a ? { scoreA: firstTo, scoreB: 0 } : { scoreA: 0, scoreB: firstTo };

  if (resolved.roundRobin) {
    const stage = resolved.roundRobin;
    let matches: RoundRobinMatchState[] = [...(resolved.matches as RoundRobinMatchState[])];
    if (matches.length === 0) {
      const started = startRoundRobinStage(stage, matches);
      if (started.status !== "ok") throw new Error(started.message);
      matches = started.matches;
    }
    for (const match of [...matches]) {
      if (match.status === "completed") continue;
      const done = reportRoundRobinResult(stage, matches, match.position, {
        outcome: "played",
        ...score(match.participantA, match.participantB, match.firstTo),
      });
      if (done.status !== "ok") throw new Error(done.message);
      matches = done.matches;
    }
    expect(roundRobinProgress(stage, matches).complete).toBe(true);
    return withMatches(run, segment, matches);
  }

  const running = resolved.running!;
  let matches: MatchState[] = [...(resolved.matches as MatchState[])];
  for (let guard = 0; guard < 10_000; guard++) {
    const progress = tournamentProgress(running, matches);
    if (progress.completed) return withMatches(run, segment, matches);
    const draft = progress.stages.find((s) => s.status === "draft");
    const open = progress.stages.some((s) => s.status === "started");
    const ready = matches.find((m) => m.status === "ready" || m.status === "inProgress");
    if (ready) {
      const done = reportResult(running, matches, ready.position, {
        outcome: "played",
        ...score(ready.participantA!, ready.participantB!, ready.firstTo),
      });
      if (done.status !== "ok") throw new Error(done.message);
      matches = done.matches;
    } else if (draft && !open) {
      const started = startStage(running, matches, draft.stage);
      if (started.status !== "ok") throw new Error(started.message);
      matches = started.matches;
    } else {
      throw new Error("The Bracket is stuck");
    }
  }
  throw new Error("The Bracket never finished");
}

/** Plays segments 0…`through` (inclusive) to completion. */
export function playThrough(
  run: SequenceRun,
  through: number,
  wins?: (a: number, b: number, segment: number) => number,
): SequenceRun {
  let current = run;
  for (let i = 0; i <= through; i++) current = playSegment(current, i, wins);
  return current;
}
