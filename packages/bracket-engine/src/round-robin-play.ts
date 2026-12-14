import type { MatchResult, MatchStatus, ReportedResult } from "./progression";
import type { ParticipantPlacement } from "./placements";
import { matchCount, roundRobinSchedule, type RoundRobinPosition } from "./round-robin";
import {
  poolStandings,
  type StandingsMatch,
  type StandingsRow,
  type TieBreaker,
} from "./round-robin-standings";

/**
 * A round robin Stage as it runs: who is in each Pool and the rules it's played by. Everything else
 * (the Matches) is passed separately, as the database stores it.
 */
export interface RoundRobinStage {
  /** Each Pool's Participants (stored Seeds), Pool 1 first, as `snakePools` returns them. */
  pools: readonly (readonly number[])[];
  /** The Stage's First To, for every Match. */
  firstTo: number;
  /** The Stage's Tie-breakers, ending with Seed. */
  tieBreakers: readonly TieBreaker[];
  /** Qualifiers per Pool when a Bracket follows, else `null`. */
  qualifiersPerPool?: number | null;
  /**
   * The stored Seeds of every Participant DQ'd from the Tournament, in the order the DQs were
   * applied. When both Participants of a Match were, the one DQ'd first takes the DQ loss.
   */
  dqFromTournament: readonly number[];
}

/**
 * One round robin Match that exists, as the database stores it. All of a Stage's Matches exist,
 * Ready, as soon as it starts, so there's no Pending status.
 */
export interface RoundRobinMatchState {
  position: RoundRobinPosition;
  /** The higher Seed. */
  participantA: number;
  participantB: number;
  status: Exclude<MatchStatus, "pending">;
  firstTo: number;
  /** Set exactly when the Match is Completed. */
  result: MatchResult | null;
}

export type RoundRobinProblemCode =
  | "stageStarted"
  | "unknownMatch"
  | "matchNotReady"
  | "matchNotCompleted"
  | "invalidScore"
  | "notInMatch"
  /** The next Stage has started, and the change would alter a Finish (or reopen a Pool). */
  | "laterStageStarted";

type Rejected = { status: "rejected"; code: RoundRobinProblemCode; message: string };

/**
 * The Match states after a change, or why it was rejected. `matches` is every Match state, in the
 * same order as given (new ones last); `created` and `updated` list which are new or changed, so
 * they can be inserted or written with a version check.
 */
export type RoundRobinProgression =
  | {
      status: "ok";
      matches: RoundRobinMatchState[];
      created: RoundRobinPosition[];
      updated: RoundRobinPosition[];
    }
  | Rejected;

/** What a correction does to its Pool, worked out before applying it (the confirmation). */
export type RoundRobinCorrectionImpact =
  | {
      status: "ok";
      pool: number;
      /** The Pool's Standings before and after the correction. */
      before: StandingsRow[];
      after: StandingsRow[];
      /** Whether any Participant's position in the Standings changes. */
      changesFinish: boolean;
      /**
       * The Qualifiers (stored Seeds) before and after, when a Bracket follows and the Pool is
       * complete; `null` otherwise.
       */
      qualifiers: { before: number[]; after: number[] } | null;
    }
  | Rejected;

/** Which Pools are complete: a Pool completes when its last Match does (spec §2.5). */
export interface RoundRobinProgress {
  /** Whether the Stage's Matches exist. */
  started: boolean;
  pools: { pool: number; /** Completed Matches. */ played: number; total: number; complete: boolean }[];
  /** Whether every Pool is complete, which completes the Stage. */
  complete: boolean;
}

/** One unplayed Match, with the winner the Projected Bracket gives it. */
export interface ProjectedRoundRobinMatch extends RoundRobinPosition {
  participantA: number;
  participantB: number;
  /** The higher Seed, unless they're DQ'd from the Tournament. No Score, no Games. */
  winner: number;
}

/** The Projected Standings and the Matches projected to get there. */
export interface RoundRobinProjection {
  /** Every Match still to be decided, in schedule order. */
  matches: ProjectedRoundRobinMatch[];
  /** Each Pool's Standings with the projected wins added, Pool 1 first. Marked as projected by the caller. */
  standings: StandingsRow[][];
}

const key = (p: RoundRobinPosition) => `${p.pool}:${p.round}:${p.position}`;
const name = ({ pool, round, position }: RoundRobinPosition) =>
  `Pool ${pool} Round ${round} position ${position}`;
const reject = (code: RoundRobinProblemCode, message: string): Rejected => ({
  status: "rejected",
  code,
  message,
});

/**
 * Creates every Match of every Pool, all Ready (spec §4.1), as the Stage starts. A Participant
 * already DQ'd from the Tournament loses their Matches by DQ at once. Rejected if the Stage's
 * Matches already exist.
 */
export function startRoundRobinStage(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): RoundRobinProgression {
  if (matches.length > 0) return reject("stageStarted", "The round robin Stage has already started.");
  const created: RoundRobinMatchState[] = roundRobinSchedule(stage.pools).map((m) => ({
    position: { pool: m.pool, round: m.round, position: m.position },
    participantA: m.participantA,
    participantB: m.participantB,
    status: "ready",
    firstTo: stage.firstTo,
    result: null,
  }));
  return settle(stage, [], created);
}

/**
 * Reports a result for a Ready or In Progress Match. A played result needs a valid Score: the
 * winner has exactly First To Games and the loser fewer. A DQ names the Participant DQ'd (a DQ in a
 * Match: they keep playing their other Matches).
 *
 * The Match becomes Completed and nothing else moves: nobody advances in a Pool. Whether the Pool
 * is complete follows from `roundRobinProgress`.
 */
export function reportRoundRobinResult(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  position: RoundRobinPosition,
  reported: ReportedResult,
): RoundRobinProgression {
  const index = matches.findIndex((m) => key(m.position) === key(position));
  const match = matches[index];
  if (!match) return reject("unknownMatch", `${name(position)} hasn't been created.`);
  if (match.status !== "ready" && match.status !== "inProgress") {
    return reject("matchNotReady", `${name(position)} is ${match.status}, so it can't take a result.`);
  }
  const result = resultOf(match, reported);
  if ("status" in result) return result;
  const next = [...matches];
  next[index] = { ...match, status: "completed", result };
  return settle(stage, next, [], [position], matches);
}

/**
 * Applies DQ from the Tournament after `stage.dqFromTournament` gains a Participant: every Match of
 * theirs that isn't Completed (Ready or In Progress) completes at once as a DQ loss, so their
 * opponents never wait. Results already played stand.
 */
export function applyRoundRobinDqFromTournament(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): RoundRobinProgression {
  return settle(stage, matches, []);
}

/**
 * What correcting the Completed Match at `position` would do to its Pool's Standings, worked out
 * before anything changes. Rejected if the Match doesn't exist, isn't Completed, or the corrected
 * result isn't valid.
 */
export function roundRobinCorrectionImpact(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  position: RoundRobinPosition,
  reported: ReportedResult,
): RoundRobinCorrectionImpact {
  const corrected = apply(stage, matches, position, reported);
  if (corrected.status === "rejected") return corrected;
  const pool = position.pool;
  const before = standingsOf(stage, matches, pool);
  const after = standingsOf(stage, corrected.matches, pool);
  const order = (rows: StandingsRow[]) => rows.map((r) => r.seed).join();
  const q = stage.qualifiersPerPool ?? null;
  const complete = q !== null && poolComplete(stage, matches, pool);
  return {
    status: "ok",
    pool,
    before,
    after,
    changesFinish: order(before) !== order(after),
    qualifiers: complete
      ? { before: before.slice(0, q).map((r) => r.seed), after: after.slice(0, q).map((r) => r.seed) }
      : null,
  };
}

/**
 * Whether correcting the Completed Match at `position` would change any Finish in its Pool: any
 * Participant's position in the Standings. A Score-only correction counts when it changes the order,
 * for example through Game difference. A correction that would be rejected changes nothing.
 */
export function wouldChangeFinish(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  position: RoundRobinPosition,
  reported: ReportedResult,
): boolean {
  const impact = roundRobinCorrectionImpact(stage, matches, position, reported);
  return impact.status === "ok" && impact.changesFinish;
}

/**
 * Corrects the result of a Completed Match (a winner or Score change, or turning a DQ into a played
 * result or back). Nothing inside a Pool depends on a result, so no other Match is cleared.
 *
 * Before the next Stage starts any valid correction is allowed. With `laterStageStarted`, one that
 * would change any Finish is rejected, and one that changes none is allowed.
 */
export function correctRoundRobinResult(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  position: RoundRobinPosition,
  reported: ReportedResult,
  options: { laterStageStarted?: boolean } = {},
): RoundRobinProgression {
  const impact = roundRobinCorrectionImpact(stage, matches, position, reported);
  if (impact.status === "rejected") return impact;
  if (options.laterStageStarted && impact.changesFinish) {
    return reject(
      "laterStageStarted",
      `Correcting ${name(position)} would change a Finish in Pool ${position.pool}, and the next Stage has already started.`,
    );
  }
  return apply(stage, matches, position, reported);
}

/**
 * Clears the results of the Completed Matches at `positions` back to Ready, without reporting
 * anything in their place. Undoing DQ from the Tournament uses this: remove the Participant from
 * `stage.dqFromTournament`, then clear their DQ-decided Matches. DQ from the Tournament still
 * applies to anyone else marked. A completed Pool reopens. Rejected once the next Stage has
 * started (`laterStageStarted`).
 */
export function clearRoundRobinResults(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  positions: readonly RoundRobinPosition[],
  options: { laterStageStarted?: boolean } = {},
): RoundRobinProgression {
  const keys = new Set(positions.map(key));
  for (const position of positions) {
    const match = matches.find((m) => key(m.position) === key(position));
    if (!match) return reject("unknownMatch", `${name(position)} hasn't been created.`);
    if (match.status !== "completed") {
      return reject(
        "matchNotCompleted",
        `${name(position)} is ${match.status}, so it has no result to clear.`,
      );
    }
  }
  if (options.laterStageStarted) {
    return reject(
      "laterStageStarted",
      "The next Stage has already started, so these results can't be cleared.",
    );
  }
  const cleared = matches.map((m): RoundRobinMatchState =>
    keys.has(key(m.position)) ? { ...m, status: "ready", result: null } : m,
  );
  return settle(stage, cleared, [], positions, matches);
}

/** Each Pool's Matches played and whether it's complete, and whether the Stage is. */
export function roundRobinProgress(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): RoundRobinProgress {
  const pools = stage.pools.map((participants, i) => {
    const pool = i + 1;
    const total = matchCount(participants.length);
    const played = matches.filter((m) => m.position.pool === pool && m.status === "completed").length;
    return { pool, played, total, complete: matches.length > 0 && played === total };
  });
  return { started: matches.length > 0, pools, complete: pools.every((p) => p.complete) };
}

/**
 * Each Pool's Standings, Pool 1 first, from the Completed Matches given (pass confirmed results
 * only: Queued reports never count). Once a Pool is complete a Participant's position is their
 * Finish.
 */
export function roundRobinStandings(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): StandingsRow[][] {
  return stage.pools.map((_, i) => standingsOf(stage, matches, i + 1));
}

/**
 * Placements of a round robin-only Tournament (spec §5, shape 1): a Participant's Placement is their
 * Finish, with no shared Placements. A Participant DQ'd from the Tournament gets the Placement of
 * their Finish, unless they never played a Match (every Match they had was a DQ), who get `null`.
 * `byDq` is whether they were DQ'd from the Tournament.
 *
 * Finishes only exist once the Pool is complete, so this lists nobody before then. The Stage must
 * have exactly one Pool. Listed by Placement, then Seed, with Participants who get no Placement last.
 */
export function roundRobinPlacements(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): ParticipantPlacement[] {
  if (stage.pools.length !== 1) throw new Error("A round robin-only Tournament has exactly one Pool");
  if (!poolComplete(stage, matches, 1)) return [];
  const played = new Set<number>();
  for (const m of matches) {
    if (m.result?.outcome === "played") {
      played.add(m.participantA);
      played.add(m.participantB);
    }
  }
  return standingsOf(stage, matches, 1).map((row) => ({
    seed: row.seed,
    placement: played.has(row.seed) ? row.position : null,
    byDq: row.dqFromTournament,
  }));
}

/**
 * The Projected Standings (spec §6): every Match not yet Completed (or not created yet, before the
 * Stage starts) is a win for the higher Seed, unless that Participant is DQ'd from the Tournament.
 * Projected Matches add no Games, so the order is Matches won, then the Tie-breakers.
 */
export function projectRoundRobin(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): RoundRobinProjection {
  const states = new Map(matches.map((m) => [key(m.position), m]));
  const dqOrder = new Map(stage.dqFromTournament.map((seed, i) => [seed, i]));
  const pick = (a: number, b: number) => {
    const dqA = dqOrder.get(a);
    const dqB = dqOrder.get(b);
    if (dqA === undefined && dqB === undefined) return Math.min(a, b);
    return dqB === undefined || (dqA !== undefined && dqA < dqB) ? b : a;
  };
  const projected: ProjectedRoundRobinMatch[] = [];
  const all = roundRobinSchedule(stage.pools).map((m) => {
    const state = states.get(key(m));
    if (state?.status === "completed") return state;
    const winner = pick(m.participantA, m.participantB);
    projected.push({ ...m, winner });
    return {
      position: { pool: m.pool, round: m.round, position: m.position },
      participantA: m.participantA,
      participantB: m.participantB,
      status: "completed" as const,
      firstTo: stage.firstTo,
      result: { winner },
    };
  });
  return { matches: projected, standings: stage.pools.map((_, i) => standingsOf(stage, all, i + 1)) };
}

function standingsOf(
  stage: RoundRobinStage,
  matches: readonly (Pick<RoundRobinMatchState, "position"> & StandingsMatch)[],
  pool: number,
): StandingsRow[] {
  return poolStandings(
    stage.pools[pool - 1] ?? [],
    matches.filter((m) => m.position.pool === pool),
    stage.tieBreakers,
    stage.dqFromTournament,
  );
}

function poolComplete(stage: RoundRobinStage, matches: readonly RoundRobinMatchState[], pool: number) {
  return roundRobinProgress(stage, matches).pools[pool - 1]?.complete ?? false;
}

/** The result a report gives for `match`, or why it's invalid. */
function resultOf(match: RoundRobinMatchState, reported: ReportedResult): MatchResult | Rejected {
  const { participantA: a, participantB: b, firstTo } = match;
  if (reported.outcome === "played") {
    const { scoreA, scoreB } = reported;
    const valid = (s: number) => Number.isInteger(s) && s >= 0;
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
    return { outcome: "played", winner: scoreA > scoreB ? a : b, scoreA, scoreB };
  }
  if (reported.dq !== a && reported.dq !== b) {
    return reject("notInMatch", `Seed ${reported.dq} isn't playing in ${name(match.position)}.`);
  }
  return { outcome: "dq", winner: reported.dq === a ? b : a, dq: reported.dq };
}

/** Replaces the result of a Completed Match with a newly reported one. */
function apply(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  position: RoundRobinPosition,
  reported: ReportedResult,
): RoundRobinProgression {
  const index = matches.findIndex((m) => key(m.position) === key(position));
  const match = matches[index];
  if (!match) return reject("unknownMatch", `${name(position)} hasn't been created.`);
  if (match.status !== "completed") {
    return reject(
      "matchNotCompleted",
      `${name(position)} is ${match.status}, so it has no result to correct.`,
    );
  }
  const result = resultOf(match, reported);
  if ("status" in result) return result;
  const next = [...matches];
  next[index] = { ...match, result };
  return settle(stage, next, [], [position], matches);
}

/**
 * Completes every Match of a Participant DQ'd from the Tournament that isn't Completed as a DQ loss
 * (the one DQ'd first loses when both were). `touched` lists Matches the caller changed; `original`
 * is what to compare against when listing `updated` (the given Matches by default).
 */
function settle(
  stage: RoundRobinStage,
  given: readonly RoundRobinMatchState[],
  created: readonly RoundRobinMatchState[],
  touched: readonly RoundRobinPosition[] = [],
  original: readonly RoundRobinMatchState[] = given,
): RoundRobinProgression {
  const dqOrder = new Map(stage.dqFromTournament.map((seed, i) => [seed, i]));
  const changed = new Set(touched.map(key));
  const matches = [...given, ...created].map((match): RoundRobinMatchState => {
    if (match.status === "completed") return match;
    const dqA = dqOrder.get(match.participantA);
    const dqB = dqOrder.get(match.participantB);
    if (dqA === undefined && dqB === undefined) return match;
    const dq =
      dqB === undefined || (dqA !== undefined && dqA < dqB) ? match.participantA : match.participantB;
    changed.add(key(match.position));
    return {
      ...match,
      status: "completed",
      result: {
        outcome: "dq",
        winner: dq === match.participantA ? match.participantB : match.participantA,
        dq,
      },
    };
  });
  const before = new Map(original.map((m) => [key(m.position), m]));
  return {
    status: "ok",
    matches,
    created: created.map((m) => m.position),
    updated: matches
      .slice(0, given.length)
      .filter(
        (m) =>
          changed.has(key(m.position)) && JSON.stringify(before.get(key(m.position))) !== JSON.stringify(m),
      )
      .map((m) => m.position),
  };
}
