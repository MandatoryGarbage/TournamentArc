/**
 * Running a Tournament that is any sequence of Stages (spec stage-sequences §3, §5): who is in each
 * segment (a round robin Stage or a Bracket), the Entry Seeds at every hand-over, and the check that
 * a correction doesn't change them. Pure and framework-free (ADR-0003).
 *
 * Each segment runs on its own Seeds, as the existing per-Format engine does: Match states and
 * Standings in a later segment hold Entry Seeds. `resolveSequence` gives each segment ready-made
 * `RoundRobinStage` or `RunningTournament` values, so `startRoundRobinStage`, `reportResult`,
 * `startStage` and the rest apply to it unchanged, and the maps to turn its Seeds into Tournament
 * Seeds.
 */
import {
  entryPools,
  entrySeedsFromBracket,
  entrySeedsFromRoundRobin,
  type EntrySeeding,
  type EntryTarget,
  type QualifierSlot,
} from "./entry-seeds";
import type { MatchPosition } from "./layout";
import { projectBracket, type BracketOutcome } from "./projection";
import { tournamentProgress, type MatchState, type RunningTournament } from "./progression";
import { roundRobinQualifierSlots } from "./round-robin-bracket";
import {
  projectRoundRobin,
  roundRobinProgress,
  roundRobinStandings,
  type RoundRobinMatchState,
  type RoundRobinStage,
} from "./round-robin-play";
import type { SegmentLayout, SequenceLayout } from "./sequence-layout";
import type { TournamentLayout } from "./stages";

/** The Match states of one segment as the database stores them: round robin Matches or Bracket Matches. */
export type SegmentMatches = readonly MatchState[] | readonly RoundRobinMatchState[];

/** A Tournament as it runs: its layout, every segment's Matches and what the whole Tournament shares. */
export interface SequenceRun {
  layout: SequenceLayout;
  /**
   * Each segment's Match states, in segment order, in that segment's own Seeds. A segment that
   * hasn't started has none (an empty list, or missing).
   */
  matches: readonly (SegmentMatches | undefined)[];
  /** Whether Grand Finals Reset is on. It only applies when the last Stage is a Double Elimination one. */
  reset: boolean;
  /** The stored (Tournament) Seeds of every Participant DQ'd from the Tournament, in the order the DQs were applied. */
  dqFromTournament: readonly number[];
  /**
   * Per segment, how many of `dqFromTournament` (a prefix of it) had been applied when that segment
   * started; `undefined` for one that hasn't (then every DQ counts). Entry Seeds are fixed once the
   * next Stage starts (spec §3), so a Participant DQ'd after that doesn't vacate their Entry Seed or
   * change a Finish: they enter the Stage and lose by DQ there (spec §5). Index 0 isn't used. Absent
   * means no later segment has started.
   */
  dqCountAtStart?: readonly (number | undefined)[];
}

/**
 * - `known`: the segment's Participants follow from results that are final, so far as the Stage
 *   before is Completed.
 * - `projected`: they follow from the Stage before's projected results (`resolveSequence` with
 *   `project`). Its stored Matches, if any, are not used.
 * - `unknown`: the Stage before isn't Completed and nothing was projected.
 */
export type SegmentStatus = "known" | "projected" | "unknown";

/** One segment with its Participants worked out. */
export interface ResolvedSegment {
  layout: SegmentLayout;
  status: SegmentStatus;
  /** The segment's Seed to the stored Tournament Seed. Empty when `unknown`. The first segment's is the identity. */
  toSeed: Map<number, number>;
  /** The Tournament Seed to the Seed in this segment (the Entry Seed after a hand-over). Only Participants in the segment are in it. */
  toLocal: Map<number, number>;
  /**
   * The Entry Seeds the segment's Participants have, in the Seeds of the segment before. `null` for
   * the first segment, and while `unknown`.
   */
  entering: EntrySeeding | null;
  /** Round robin only: the Stage ready to run, with vacant Entry Seeds left out of the Pools. `null` while `unknown`. */
  roundRobin: RoundRobinStage | null;
  /** Bracket only: ready to run, with vacant Entry Seeds as DQ'd Participants. `null` while `unknown`. */
  running: RunningTournament | null;
  /** The Match states used (`[]` unless `known`). */
  matches: SegmentMatches;
  /** Whether the segment's last Stage is Completed, which is when its Qualifiers are known. */
  complete: boolean;
}

export interface ResolveOptions {
  /** Work out later segments from projected results when the Stage before isn't Completed. */
  project?: boolean;
}

/**
 * Works out every segment's Participants, in order (spec §3): the first segment holds everyone, and
 * each later one holds the Qualifiers of the one before at their Entry Seeds (`entering`), once that
 * is Completed. Vacant Entry Seeds (spec §2.2) are DQ'd Participants in a Bracket and left out of the
 * Pools of a round robin Stage.
 */
export function resolveSequence(run: SequenceRun, options: ResolveOptions = {}): ResolvedSegment[] {
  const resolved: ResolvedSegment[] = [];
  let toSeed: Map<number, number> | null = null;
  let status: SegmentStatus = "known";
  let entering: EntrySeeding | null = null;

  run.layout.segments.forEach((segment, i) => {
    if (i === 0) {
      toSeed = new Map(segment.seeds.map((s) => [s, s]));
    }
    if (toSeed === null) {
      resolved.push({
        layout: segment,
        status: "unknown",
        toSeed: new Map(),
        toLocal: new Map(),
        entering: null,
        roundRobin: null,
        running: null,
        matches: [],
        complete: false,
      });
      return;
    }
    const toLocal = new Map([...toSeed].map(([local, seed]) => [seed, local] as const));
    const matches: SegmentMatches = status === "known" ? (run.matches[i] ?? []) : [];
    // Only the DQs before the next segment started decide the hand-over out of this one.
    const applied = run.dqCountAtStart?.[i + 1];
    const dqSeeds = applied === undefined ? run.dqFromTournament : run.dqFromTournament.slice(0, applied);
    const dq = dqSeeds.flatMap((seed) => toLocal.get(seed) ?? []);
    let roundRobin: RoundRobinStage | null = null;
    let running: RunningTournament | null = null;
    if (segment.kind === "roundRobin") {
      roundRobin = {
        pools: entering ? entryPools(entering, segment.definition.pools) : segment.pools,
        firstTo: segment.definition.firstTo,
        tieBreakers: segment.definition.tieBreakers,
        qualifiersPerPool: segment.endsTournament ? null : segment.definition.qualifiersPerPool,
        dqFromTournament: dq,
      };
    } else {
      running = {
        layout: segment.layout,
        reset: segment.endsTournament && run.reset,
        dqFromTournament: entering ? [...entering.vacant, ...dq] : dq,
      };
    }
    const here: ResolvedSegment = {
      layout: segment,
      status,
      toSeed,
      toLocal,
      entering,
      roundRobin,
      running,
      matches,
      complete: false,
    };
    here.complete = status === "known" && isComplete(here);
    resolved.push(here);

    const next = run.layout.segments[i + 1];
    if (!next) return;
    const seeding = handOverSeeding(here, matches, targetOf(next), options.project === true);
    if (!seeding) {
      toSeed = null;
      return;
    }
    const through: Map<number, number> = toSeed;
    toSeed = new Map([...seeding.toSeed].map(([entry, seed]) => [entry, through.get(seed)!] as const));
    entering = seeding;
    status = status === "known" && here.complete ? "known" : "projected";
  });
  return resolved;
}

/** The Stage the Qualifiers enter, as `entrySeedsFromRoundRobin` takes it. */
export function targetOf(segment: SegmentLayout): EntryTarget {
  return segment.kind === "bracket"
    ? { kind: "bracket" }
    : { kind: "roundRobin", pools: segment.definition.pools };
}

function isComplete(segment: ResolvedSegment): boolean {
  if (segment.roundRobin) {
    return roundRobinProgress(segment.roundRobin, segment.matches as readonly RoundRobinMatchState[])
      .complete;
  }
  return tournamentProgress(segment.running!, segment.matches as readonly MatchState[]).completed;
}

/**
 * The Entry Seeds the segment's Qualifiers get, in the segment's own Seeds, from `matches`: from the
 * final results once its last Stage is Completed, else from the projected results if `project`,
 * else `null`. Not for the last segment, which has no Qualifiers.
 */
export function handOverSeeding(
  segment: ResolvedSegment,
  matches: SegmentMatches,
  target: EntryTarget,
  project: boolean,
): EntrySeeding | null {
  if (segment.roundRobin) {
    const stage = segment.roundRobin;
    const states = matches as readonly RoundRobinMatchState[];
    const q = stage.qualifiersPerPool;
    if (q === null || q === undefined) throw new Error("The last Stage has no Qualifiers");
    const complete = roundRobinProgress(stage, states).complete;
    if (!complete && !project) return null;
    const standings = complete
      ? roundRobinStandings(stage, states)
      : projectRoundRobin(stage, states).standings;
    return entrySeedsFromRoundRobin(
      standings.map((rows) => roundRobinQualifierSlots(rows, q)),
      target,
    );
  }
  const running = segment.running!;
  const states = matches as readonly MatchState[];
  if (running.layout.stages[running.layout.stages.length - 1]!.qualifiers === null) {
    throw new Error("The last Stage has no Qualifiers");
  }
  if (!tournamentProgress(running, states).completed && !project) return null;
  const { winners, losers } = bracketQualifierSlots(
    running.layout,
    projectBracket(running, states).outcomes,
    new Set(running.dqFromTournament),
  );
  return entrySeedsFromBracket(winners, losers);
}

const positionKey = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;

/**
 * Who is still in a Bracket at its Cut (spec §3), from how each of its Matches ends: Participants
 * who haven't lost a Winners Bracket Match (the Winners side), and in Double Elimination those who
 * have but aren't out yet (the Losers side), including Winners Bracket losers still waiting to drop.
 * A Participant who is DQ'd from the Tournament (`dq`, which includes vacant Entry Seeds) never
 * qualifies: they come back as `{ vacant }`, so their Entry Seed stays empty.
 */
export function bracketQualifierSlots(
  layout: TournamentLayout,
  outcomes: ReadonlyMap<string, BracketOutcome>,
  dq: ReadonlySet<number>,
): { winners: QualifierSlot[]; losers: QualifierSlot[] } {
  const doubleElimination = layout.bracket.format === "doubleElimination";
  const out = new Set<number>();
  const lostWinners = new Set<number>();
  for (const m of layout.matches) {
    const o = outcomes.get(positionKey(m.position))!;
    const loser = o.winner === o.participantA ? o.participantB : o.participantA;
    if (doubleElimination && m.position.side === "winners") lostWinners.add(loser);
    else out.add(loser);
  }
  const slot = (seed: number): QualifierSlot => (dq.has(seed) ? { vacant: seed } : seed);
  const winners: QualifierSlot[] = [];
  const losers: QualifierSlot[] = [];
  for (const seed of layout.bracket.slots) {
    if (seed === null || out.has(seed)) continue;
    (lostWinners.has(seed) ? losers : winners).push(slot(seed));
  }
  return { winners, losers };
}

export type HandOverCorrection =
  | {
      status: "ok";
      /** Whether the correction changes who qualifies or any Entry Seed. Always `false` before the segment is Completed. */
      changes: boolean;
      /** The Entry Seeds from the Matches as they are, or `null` if the segment isn't Completed. */
      before: EntrySeeding | null;
      /** The Entry Seeds from the corrected Matches, or `null` if that leaves the segment not Completed. */
      after: EntrySeeding | null;
    }
  | { status: "rejected"; code: "laterStageStarted"; message: string };

/**
 * Whether a correction in a segment that hands over would change who qualifies or any Entry Seed
 * (spec §5), by comparing the Entry Seeds from the segment's Matches before and after it. `corrected`
 * is the segment's Match states after the correction, which the segment's own correction function
 * (`correctRoundRobinResult`, `correctResult`) works out; a correction that reopens the segment
 * counts as a change. Standing inside the segment, a correction that only moves Participants who don't
 * qualify (or changes a Score without changing who wins) changes nothing.
 *
 * With `nextSegmentStarted` (the Stage after the hand-over has started) a correction that changes
 * anything is rejected with `laterStageStarted`. Before that any valid correction is allowed.
 *
 * Needs a segment that hands over: not the last one.
 */
export function correctionAcrossHandOver(
  run: SequenceRun,
  segmentIndex: number,
  corrected: SegmentMatches,
  options: { nextSegmentStarted?: boolean } = {},
): HandOverCorrection {
  const next = run.layout.segments[segmentIndex + 1];
  if (!next) throw new Error("The last segment doesn't hand over");
  const segment = resolveSequence(run)[segmentIndex]!;
  if (segment.status !== "known") throw new Error("The segment's Participants aren't known yet");
  const target = targetOf(next);
  const before = handOverSeeding(segment, segment.matches, target, false);
  const after = handOverSeeding(segment, corrected, target, false);
  const changes = before !== null && (after === null || before.order.join() !== after.order.join());
  if (changes && options.nextSegmentStarted) {
    return {
      status: "rejected",
      code: "laterStageStarted",
      message:
        "The next Stage has already started, and this correction would change who qualifies or an Entry Seed.",
    };
  }
  return { status: "ok", changes, before, after };
}
