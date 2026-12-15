import type { MatchPosition, MatchSource } from "./layout";
import type { TournamentLayout, TournamentMatch } from "./stages";

/**
 * Pending: waiting on an earlier Match for a Participant. Ready: both Participants known.
 * In Progress: called to play by an Organizer. Completed: has a result.
 */
export type MatchStatus = "pending" | "ready" | "inProgress" | "completed";

/** How a Match ended. Participants are stored Seeds. */
export type MatchResult =
  /** Decided by Games won: `scoreA` and `scoreB` are Participant A's and B's Games. */
  | { outcome: "played"; winner: number; scoreA: number; scoreB: number }
  /** `dq` was DQ'd from this Match (always the loser), and no Score is recorded. */
  | { outcome: "dq"; winner: number; dq: number };

/**
 * One Match that exists, as the database stores it. A Match exists once its Stage has started
 * (Grand Finals Reset: once it's created), and is identified by its position in the Bracket.
 * Participants are stored Seeds, as in the layout. Which Pool and Stage it's in, and which Matches
 * it feeds, come from the layout.
 */
export interface MatchState {
  position: MatchPosition;
  /** Empty until an earlier Match supplies them. */
  participantA: number | null;
  participantB: number | null;
  status: MatchStatus;
  /** Worked out from the Stage's First To and overrides when the Match is created. */
  firstTo: number;
  /** Set exactly when the Match is Completed. */
  result: MatchResult | null;
}

/** What the engine needs to move Participants through a running Tournament. */
export interface RunningTournament {
  layout: TournamentLayout;
  /** Whether Grand Finals Reset is on. */
  reset: boolean;
  /**
   * The stored Seeds of every Participant DQ'd from the Tournament, in the order the DQs were
   * applied. When both Participants of a Match were, the one DQ'd first takes the DQ loss.
   */
  dqFromTournament: readonly number[];
}

/** A result as an Organizer reports it. The winner follows from it. */
export type ReportedResult =
  | { outcome: "played"; scoreA: number; scoreB: number }
  /** `dq` is the stored Seed of the Participant DQ'd from this Match. */
  | { outcome: "dq"; dq: number };

export type ProgressionProblemCode =
  | "unknownStage"
  | "stageStarted"
  | "previousStageNotComplete"
  | "unknownMatch"
  | "matchNotReady"
  | "invalidScore"
  | "notInMatch";

/**
 * The Match states after a change, or why it was rejected.
 *
 * `matches` is every Match state: the ones given, in the same order, then any created. `created`
 * and `updated` list which of them are new or changed, in that same order, so they can be inserted
 * or written with a version check. Everything else is exactly as given.
 */
export type Progression =
  | { status: "ok"; matches: MatchState[]; created: MatchPosition[]; updated: MatchPosition[] }
  | { status: "rejected"; code: ProgressionProblemCode; message: string };

export type StageStatus = "draft" | "started" | "completed";

export interface TournamentProgress {
  stages: {
    /** From 1. */
    stage: number;
    status: StageStatus;
    /**
     * A Pool is complete once its Qualifiers (in the last Stage, the Tournament winner) are known.
     * A Bracket that hands over at a Cut (see `TournamentInput.continues`) has Qualifiers in its last Stage too.
     */
    pools: { pool: number; complete: boolean }[];
  }[];
  /** Whether the Tournament winner is known. */
  completed: boolean;
}

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;
const name = ({ side, round, position }: MatchPosition) =>
  side === "grandFinals"
    ? round === 1
      ? "Grand Finals"
      : "Grand Finals Reset"
    : `${side === "winners" ? "Winners" : "Losers"} Bracket Round ${round} position ${position}`;
const reject = (code: ProgressionProblemCode, message: string): Progression => ({
  status: "rejected",
  code,
  message,
});

/**
 * Starts a Stage (from 1): creates every Match in its Rounds as Pending, resolves Byes, and makes
 * every Match with both Participants known Ready. Participants come from their Bracket slots, so
 * in later Stages each Qualifier starts where they qualified, on the same side, with no re-seeding.
 * Participants DQ'd from the Tournament lose each Match by DQ as soon as their opponent is known.
 *
 * Rejected unless the Stage hasn't started yet and the previous Stage is Completed.
 */
export function startStage(t: RunningTournament, matches: readonly MatchState[], stage: number): Progression {
  const { stages } = t.layout;
  if (!Number.isInteger(stage) || stage < 1 || stage > stages.length) {
    return reject("unknownStage", `There's no Stage ${stage}: this Tournament has ${stages.length}.`);
  }
  const progress = tournamentProgress(t, matches);
  if (progress.stages[stage - 1]!.status !== "draft") {
    return reject("stageStarted", `Stage ${stage} has already started.`);
  }
  if (stage > 1 && progress.stages[stage - 2]!.status !== "completed") {
    return reject(
      "previousStageNotComplete",
      `Stage ${stage - 1} has to be completed before Stage ${stage} starts.`,
    );
  }
  const created: MatchState[] = t.layout.matches
    .filter((m) => m.stage === stage)
    .map((m) => ({
      position: m.position,
      participantA: null,
      participantB: null,
      status: "pending",
      firstTo: m.firstTo,
      result: null,
    }));
  return settle(t, matches, created);
}

/**
 * Reports a result for a Ready or In Progress Match. A played result needs a valid Score: the
 * winner has exactly First To Games, and the loser fewer. A DQ names the Participant DQ'd.
 *
 * The Match becomes Completed. The winner moves to their next slot. In Double Elimination, a
 * Winners Bracket loser drops into the Losers Bracket, where they can still play even after a DQ;
 * any other loser is knocked out. Every Match that now has both Participants becomes Ready.
 * When the Losers Bracket Participant wins Grand Finals and Reset is on, Grand Finals Reset is
 * created.
 */
export function reportResult(
  t: RunningTournament,
  matches: readonly MatchState[],
  position: MatchPosition,
  reported: ReportedResult,
): Progression {
  const index = matches.findIndex((m) => key(m.position) === key(position));
  const match = matches[index];
  if (!match) return reject("unknownMatch", `${name(position)} hasn't been created.`);
  const a = match.participantA;
  const b = match.participantB;
  if ((match.status !== "ready" && match.status !== "inProgress") || a === null || b === null) {
    return reject("matchNotReady", `${name(position)} is ${match.status}, so it can't take a result.`);
  }
  let result: MatchResult;
  if (reported.outcome === "played") {
    const { scoreA, scoreB } = reported;
    const valid = (s: number) => Number.isInteger(s) && s >= 0;
    const { firstTo } = match;
    if (
      !valid(scoreA) ||
      !valid(scoreB) ||
      Math.max(scoreA, scoreB) !== firstTo ||
      Math.min(scoreA, scoreB) >= firstTo
    ) {
      return reject(
        "invalidScore",
        `${scoreA}–${scoreB} isn't a valid Score for First To ${firstTo}: the winner needs exactly ` +
          `${firstTo} Games and the loser fewer.`,
      );
    }
    result = { outcome: "played", winner: scoreA > scoreB ? a : b, scoreA, scoreB };
  } else {
    if (reported.dq !== a && reported.dq !== b) {
      return reject("notInMatch", `Seed ${reported.dq} isn't playing in ${name(position)}.`);
    }
    result = { outcome: "dq", winner: reported.dq === a ? b : a, dq: reported.dq };
  }
  const next = [...matches];
  next[index] = { ...match, status: "completed", result };
  return settle(t, next, [], [position]);
}

/**
 * Applies DQ from the Tournament after `t.dqFromTournament` gains a Participant: each Match they're
 * in with both Participants known (their current Match) is completed as a DQ loss, and so is every
 * Match they reach after that, as soon as their opponent is known.
 */
export function applyDqFromTournament(t: RunningTournament, matches: readonly MatchState[]): Progression {
  return settle(t, matches, []);
}

/**
 * Which Stages are Draft, Started or Completed, which Pools are complete, and whether the
 * Tournament is. A Stage is Started once its Matches exist, and Completed once all its Pools are.
 */
export function tournamentProgress(t: RunningTournament, matches: readonly MatchState[]): TournamentProgress {
  const byKey = new Map(matches.map((m) => [key(m.position), m]));
  const lastStage = t.layout.stages.length;
  // A Bracket that hands over at a Cut (its last Stage has Qualifiers) has no winner of its own.
  const endsAtCut = t.layout.stages[lastStage - 1]!.qualifiers !== null;
  const winnerKnown = !endsAtCut && tournamentWinnerKnown(t, byKey);
  const stages = t.layout.stages.map((s) => {
    const own = t.layout.matches.filter((m) => m.stage === s.stage);
    const started = own.some((m) => byKey.has(key(m.position)));
    const pools = s.pools.map(({ pool }) => ({
      pool,
      // Every Match of a Pool leads to one of its Qualifiers, so they're known once all its
      // Matches are Completed. In the last Stage, the Tournament winner also needs Grand Finals Reset.
      complete:
        started &&
        own.every((m) => m.pool !== pool || byKey.get(key(m.position))?.status === "completed") &&
        (s.stage !== lastStage || endsAtCut || winnerKnown),
    }));
    const status: StageStatus = !started ? "draft" : pools.every((p) => p.complete) ? "completed" : "started";
    return { stage: s.stage, status, pools };
  });
  return { stages, completed: stages[lastStage - 1]!.status === "completed" };
}

function tournamentWinnerKnown(t: RunningTournament, byKey: Map<string, MatchState>): boolean {
  const { bracket, grandFinalsReset } = t.layout;
  if (bracket.format === "singleElimination") {
    return byKey.get(key({ side: "winners", round: bracket.rounds, position: 1 }))?.status === "completed";
  }
  const grandFinals = byKey.get(key({ side: "grandFinals", round: 1, position: 1 }));
  if (grandFinals?.status !== "completed") return false;
  if (!needsReset(t, grandFinals)) return true;
  return byKey.get(key(grandFinalsReset!.position))?.status === "completed";
}

/** Whether a Completed Grand Finals calls for Grand Finals Reset. */
const needsReset = (t: RunningTournament, grandFinals: MatchState) =>
  t.reset && grandFinals.result?.winner === grandFinals.participantB;

/**
 * Brings every Match up to date with the results so far, after adding `created` (`touched` lists
 * Matches the caller already changed): fills in
 * Participants from their sources, makes full Matches Ready, completes Matches of Participants
 * DQ'd from the Tournament as DQ losses, and creates Grand Finals Reset when it's called for.
 * Repeats until nothing changes, since each DQ can fill another Match.
 */
function settle(
  t: RunningTournament,
  given: readonly MatchState[],
  created: readonly MatchState[],
  touched: readonly MatchPosition[] = [],
): Progression {
  const layoutMatches = new Map<string, TournamentMatch>(t.layout.matches.map((m) => [key(m.position), m]));
  const reset = t.layout.grandFinalsReset;
  if (reset) layoutMatches.set(key(reset.position), reset);

  const matches = [...given, ...created];
  const byKey = new Map(matches.map((m, i) => [key(m.position), i]));
  const changed = new Set(touched.map(key));
  const dqOrder = new Map(t.dqFromTournament.map((seed, i) => [seed, i]));

  const resolve = (source: MatchSource): number | null => {
    if (source.kind === "seed") return source.seed;
    const i = byKey.get(key(source.of));
    const from = i === undefined ? undefined : matches[i];
    if (!from?.result) return null;
    return source.kind === "winner" ? from.result.winner : loserOf(from);
  };

  const update = (i: number, next: MatchState) => {
    matches[i] = next;
    changed.add(key(next.position));
  };

  for (let progressed = true; progressed;) {
    progressed = false;
    matches.forEach((match, i) => {
      if (match.status === "completed") return;
      const layout = layoutMatches.get(key(match.position));
      if (!layout) throw new Error(`${name(match.position)} isn't in the Bracket layout`);
      const a = resolve(layout.participantA);
      const b = resolve(layout.participantB);
      let next: MatchState = { ...match, participantA: a, participantB: b };
      if (a === null || b === null) next.status = "pending";
      else if (next.status === "pending") next.status = "ready";

      if (a !== null && b !== null) {
        const dqA = dqOrder.get(a);
        const dqB = dqOrder.get(b);
        if (dqA !== undefined || dqB !== undefined) {
          const dq = dqB === undefined || (dqA !== undefined && dqA < dqB) ? a : b;
          next = { ...next, status: "completed", result: { outcome: "dq", winner: dq === a ? b : a, dq } };
        }
      }
      if (
        next.participantA !== match.participantA ||
        next.participantB !== match.participantB ||
        next.status !== match.status
      ) {
        update(i, next);
        progressed = true;
      }
    });

    if (reset) {
      const gf = matches[byKey.get(key({ side: "grandFinals", round: 1, position: 1 })) ?? -1];
      if (gf?.status === "completed" && needsReset(t, gf) && !byKey.has(key(reset.position))) {
        byKey.set(key(reset.position), matches.length);
        matches.push({
          position: reset.position,
          participantA: null,
          participantB: null,
          status: "pending",
          firstTo: reset.firstTo,
          result: null,
        });
        progressed = true;
      }
    }
  }

  return {
    status: "ok",
    matches,
    created: matches.slice(given.length).map((m) => m.position),
    updated: matches
      .slice(0, given.length)
      .filter((m) => changed.has(key(m.position)))
      .map((m) => m.position),
  };
}

function loserOf(match: MatchState): number | null {
  const { result, participantA, participantB } = match;
  if (!result) return null;
  return result.winner === participantA ? participantB : participantA;
}
