import {
  resolveSequence,
  sequenceLayout,
  withVacantMatches,
  type MatchState,
  type ResolvedSegment,
  type RoundRobinMatchState,
  type SegmentMatches,
  type SequenceLayout,
  type SequenceRun,
  type StageProblem,
} from "@tournamentarc/bracket-engine";
import type { Match } from "@tournamentarc/db";
import { positionKey, seedMap, toMatchState, type LoadedBracket, type SeedMap } from "./bracket-state";
import type { Tx } from "./operation";
import { roundRobinKey, toRoundRobinState, type LoadedRoundRobin } from "./round-robin-state";
import { checkStored, storedStages, type SeededParticipant, type StoredStages } from "./stage-checks";

// The bridge between everything stored about a Tournament and the engine's view of a sequence of
// Stages (docs/specs/stage-sequences.md §3, §5). Every segment (a round robin Stage or a Bracket) runs
// in its own Seeds: the Tournament Seeds in the first, Entry Seeds after a hand-over. This loads the
// whole Tournament once, works out each segment's Participants with `resolveSequence`, and hands out
// each segment as the `LoadedBracket` or `LoadedRoundRobin` the operations already know.

/** A Tournament's stored Stages and Matches, with the engine's view of them. */
export interface LoadedSequence {
  status: "ok";
  tournamentId: string;
  stored: StoredStages;
  /** Warnings from the Stage checks, which an Admin accepts when Stage 1 starts. */
  warnings: StageProblem[];
  /** Every Participant, top Seed first, with placeholder Seeds for unseeded ones (Draft). */
  participants: SeededParticipant[];
  /** Participant id ↔ stored Tournament Seed. */
  tournamentSeeds: SeedMap;
  layout: SequenceLayout;
  /** The engine's input: every started segment's Match states, in that segment's Seeds, and the DQs. */
  run: SequenceRun;
  /** Each segment with its Participants worked out from final results only (`known` or `unknown`). */
  resolved: ResolvedSegment[];
  /** Every stored Match of the Tournament. */
  matchRows: Match[];
}

export type SequenceLoad =
  | LoadedSequence
  | {
      /** The Stages can't be laid out: only possible in Draft, since Start Stage needs them to pass. */
      status: "blocked";
      blocked: StageProblem[];
      warnings: StageProblem[];
      participants: SeededParticipant[];
      stored: StoredStages;
    };

/**
 * Reads the whole Tournament. Call it after lockTournament, in the same transaction, so nothing
 * changes underneath.
 */
export async function loadSequence(tx: Tx, tournamentId: string): Promise<SequenceLoad> {
  // One after another: a transaction has one connection, and pg warns about overlapping queries on it.
  const stored = await storedStages(tx, tournamentId);
  const participants = stored.participants;
  const result = sequenceLayout({ seeds: participants.map((p) => p.seed), stages: stored.definitions });
  if (result.status === "blocked") {
    return { status: "blocked", blocked: result.blocked, warnings: result.warnings, participants, stored };
  }
  const { layout } = result;
  const tournament = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { grandFinalsReset: true },
  });
  const dqRows = await tx.participant.findMany({
    where: { tournamentId, tournamentDqAt: { not: null } },
    select: { id: true, tournamentDqAt: true },
    orderBy: [{ tournamentDqAt: "asc" }, { id: "asc" }],
  });
  // In Bracket order: the engine returns the Matches it changes in the order given, so this is the
  // order operations return them in. Without it, Postgres may return rows in any order.
  const matchRows = await tx.match.findMany({
    where: { tournamentId },
    orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
  });

  const tournamentSeeds = seedMap(participants);
  const dqSeeds = dqRows.map((p) => tournamentSeeds.seedOf(p.id));
  // Entry Seeds are fixed once the next Stage starts, so a DQ after that doesn't change them.
  const dqCountAtStart = layout.segments.map((segment, i) => {
    const startedAt = stored.stages[segment.stages[0]! - 1]!.startedAt;
    if (i === 0 || startedAt === null) return undefined;
    return dqRows.filter((p) => p.tournamentDqAt! <= startedAt).length;
  });
  const base: SequenceRun = {
    layout,
    matches: [],
    // Grand Finals Reset only ever applies to the last Bracket, and only when the last Stage is Double
    // Elimination (stage-sequences spec §2.1).
    reset: tournament.grandFinalsReset && stored.definitions.at(-1)?.format === "doubleElimination",
    dqFromTournament: dqSeeds,
    dqCountAtStart,
  };

  const stageOfPool = new Map(stored.stages.flatMap((s) => s.poolIds.map((id) => [id, s] as const)));
  const matches: (SegmentMatches | undefined)[] = [];
  for (let i = 0; i < layout.segments.length; i++) {
    const segment = resolveSequence({ ...base, matches })[i]!;
    if (segment.status !== "known") break;
    const seeds = segmentSeeds(tournamentSeeds, segment);
    const stages = segment.layout.stages.map((n) => stored.stages[n - 1]!);
    if (segment.layout.kind === "bracket") {
      const first = stages[0]!.id;
      const states = matchRows.filter((r) => r.bracketId === first).map((r) => toMatchState(r, seeds));
      const started = new Set(stages.flatMap((s, k) => (s.status === "DRAFT" ? [] : [k + 1])));
      matches[i] = withVacantMatches(
        segment.running!,
        states,
        started,
        new Set(segment.entering?.vacant ?? []),
      );
    } else {
      const stage = stages[0]!;
      const numberOf = new Map(stage.poolIds.map((id, k) => [id, k + 1]));
      matches[i] = matchRows
        .filter((r) => r.side === "ROUND_ROBIN" && stageOfPool.get(r.poolId)?.id === stage.id)
        .map((r) => toRoundRobinState(r, numberOf.get(r.poolId)!, seeds))
        .sort(
          (a, b) =>
            a.position.pool - b.position.pool ||
            a.position.round - b.position.round ||
            a.position.position - b.position.position,
        );
    }
  }
  const run: SequenceRun = { ...base, matches };
  return {
    status: "ok",
    tournamentId,
    stored,
    warnings: checkStored(stored).warnings,
    participants,
    tournamentSeeds,
    layout,
    run,
    resolved: resolveSequence(run),
    matchRows,
  };
}

/** Participant id ↔ the Seed a segment's engine uses (Entry Seeds after a hand-over). Members only. */
export function segmentSeeds(tournamentSeeds: SeedMap, segment: ResolvedSegment): SeedMap {
  return {
    seedOf(participantId) {
      const local = segment.toLocal.get(tournamentSeeds.seedOf(participantId));
      if (local === undefined) throw new Error(`Participant ${participantId} isn't in this Stage`);
      return local;
    },
    participantIdOf(local) {
      const seed = segment.toSeed.get(local);
      if (seed === undefined) throw new Error(`Nobody has Seed ${local} in this Stage`);
      return tournamentSeeds.participantIdOf(seed);
    },
  };
}

/** Whether `participantId` is in the segment. */
export function inSegment(seq: LoadedSequence, index: number, participantId: string): boolean {
  return seq.resolved[index]!.toLocal.has(seq.tournamentSeeds.seedOf(participantId));
}

/** The same run with one segment's Match states replaced. */
export function withSegmentMatches(run: SequenceRun, index: number, matches: SegmentMatches): SequenceRun {
  const next = [...run.matches];
  while (next.length < run.layout.segments.length) next.push(undefined);
  next[index] = matches;
  return { ...run, matches: next };
}

/** The index of the segment holding Stage number `stage` (from 1). */
export function segmentIndexOfStage(seq: LoadedSequence, stage: number): number {
  return seq.layout.segments.findIndex((s) => s.stages.includes(stage));
}

/** The segment a stored Match belongs to. */
export function segmentIndexOfMatch(seq: LoadedSequence, row: Pick<Match, "bracketId" | "poolId">): number {
  if (row.bracketId) {
    const i = seq.layout.segments.findIndex(
      (s) => s.kind === "bracket" && seq.stored.stages[s.stages[0]! - 1]!.id === row.bracketId,
    );
    if (i >= 0) return i;
  }
  const i = seq.layout.segments.findIndex(
    (s) => s.kind === "roundRobin" && seq.stored.stages[s.stages[0]! - 1]!.poolIds.includes(row.poolId),
  );
  if (i < 0) throw new Error(`Match is in Pool ${row.poolId}, which isn't in any segment`);
  return i;
}

/** Whether the segment has started: its first Stage has. */
export function segmentStarted(seq: LoadedSequence, index: number): boolean {
  return seq.stored.stages[seq.layout.segments[index]!.stages[0]! - 1]!.status !== "DRAFT";
}

/** Whether the segment after `index` has started. */
export function nextSegmentStarted(seq: LoadedSequence, index: number): boolean {
  return index + 1 < seq.layout.segments.length && segmentStarted(seq, index + 1);
}

/** The latest segment that has started, or `-1`. */
export function currentSegmentIndex(seq: LoadedSequence): number {
  let current = -1;
  seq.layout.segments.forEach((_, i) => {
    if (segmentStarted(seq, i)) current = i;
  });
  return current;
}

/**
 * The segment a Participant's DQ from the Tournament applies in: the one where they are a member and
 * the DQ was applied before the next segment started. `-1` when it applies nowhere (they never reached
 * a segment it could apply in, so they're only marked).
 */
export function dqSegmentIndex(seq: LoadedSequence, participantId: string): number {
  const seed = seq.tournamentSeeds.seedOf(participantId);
  for (let i = seq.resolved.length - 1; i >= 0; i--) {
    const segment = seq.resolved[i]!;
    if (segment.status !== "known" || !segmentStarted(seq, i)) continue;
    const local = segment.toLocal.get(seed);
    if (local === undefined) continue;
    const dq = segment.roundRobin?.dqFromTournament ?? segment.running!.dqFromTournament;
    if (dq.includes(local)) return i;
  }
  return -1;
}

/** One Bracket segment as the operations run it. Throws unless the segment is a known Bracket. */
export function bracketSegment(seq: LoadedSequence, index: number): LoadedBracket {
  const segment = seq.resolved[index];
  if (!segment || segment.status !== "known" || segment.layout.kind !== "bracket") {
    throw new Error(`Segment ${index} isn't a Bracket that can run`);
  }
  const stages = segment.layout.stages.map((n) => seq.stored.stages[n - 1]!);
  const seeds = segmentSeeds(seq.tournamentSeeds, segment);
  const byTournamentSeed = new Map(seq.participants.map((p) => [p.seed, p]));
  const participants: SeededParticipant[] = [...segment.toSeed]
    .map(([local, seed]) => ({ ...byTournamentSeed.get(seed)!, seed: local }))
    .sort((a, b) => a.seed - b.seed);
  const matches = segment.matches as MatchState[];
  const first = stages[0]!.id;
  const rows = seq.matchRows.filter((r) => r.bracketId === first);
  const bySeeds = new Map(rows.map((r) => [positionKey(toMatchState(r, seeds).position), r] as const));
  return {
    tournamentId: seq.tournamentId,
    bracketId: first,
    running: segment.running!,
    matches,
    warnings: seq.warnings,
    participants,
    stages,
    seeds,
    rows: bySeeds,
    phantom: new Set(segment.entering?.vacant ?? []),
    segment: index,
    last: segment.layout.endsTournament,
    nextStarted: nextSegmentStarted(seq, index),
    sequence: seq,
  };
}

/** One round robin segment as the operations run it. Throws unless the segment is a known round robin Stage. */
export function roundRobinSegment(seq: LoadedSequence, index: number): LoadedRoundRobin {
  const segment = seq.resolved[index];
  if (!segment || segment.status !== "known" || segment.layout.kind !== "roundRobin") {
    throw new Error(`Segment ${index} isn't a round robin Stage that can run`);
  }
  const stage = seq.stored.stages[segment.layout.stages[0]! - 1]!;
  const seeds = segmentSeeds(seq.tournamentSeeds, segment);
  const states = segment.matches as RoundRobinMatchState[];
  const rowsByPool = seq.matchRows.filter(
    (r) => r.side === "ROUND_ROBIN" && stage.poolIds.includes(r.poolId),
  );
  const numberOf = new Map(stage.poolIds.map((id, k) => [id, k + 1]));
  const rows = new Map(
    rowsByPool.map((r) => [roundRobinKey(toRoundRobinState(r, numberOf.get(r.poolId)!, seeds).position), r]),
  );
  return {
    tournamentId: seq.tournamentId,
    stage: segment.roundRobin!,
    stageRow: stage.row,
    poolIds: stage.poolIds,
    last: segment.layout.endsTournament,
    laterStageStarted: nextSegmentStarted(seq, index),
    seeds,
    matches: states,
    rows,
    segment: index,
    sequence: seq,
  };
}

/** Why a Bracket can't be loaded to run. */
export type BracketLoad =
  | ({ status: "ok" } & LoadedBracket)
  | {
      status: "blocked";
      blocked: StageProblem[];
      warnings: StageProblem[];
      participants: SeededParticipant[];
    }
  /** There's no such Bracket, or the Stage before it isn't Completed, so who is in it isn't known. */
  | { status: "notReady" };

/**
 * A Bracket of the Tournament, by its first Stage's id (`Match.bracketId`): the first Bracket when not
 * given. Call it after lockTournament, in the same transaction.
 */
export async function loadBracket(tx: Tx, tournamentId: string, bracketId?: string): Promise<BracketLoad> {
  const seq = await loadSequence(tx, tournamentId);
  if (seq.status === "blocked") return seq;
  const index = seq.layout.segments.findIndex(
    (s) =>
      s.kind === "bracket" &&
      (bracketId === undefined || seq.stored.stages[s.stages[0]! - 1]!.id === bracketId),
  );
  if (index < 0 || seq.resolved[index]!.status !== "known") return { status: "notReady" };
  return { status: "ok", ...bracketSegment(seq, index) };
}

/** The Bracket a stored Match is in, loaded to run. */
export async function loadBracketOf(
  tx: Tx,
  tournamentId: string,
  row: Pick<Match, "bracketId">,
): Promise<LoadedBracket> {
  const bracket = await loadBracket(tx, tournamentId, row.bracketId ?? undefined);
  if (bracket.status !== "ok")
    throw new Error(`Started Tournament ${tournamentId}'s Bracket can't be loaded`);
  return bracket;
}

/**
 * A round robin Stage of the Tournament, by its id: the first round robin Stage when not given. `null`
 * when there is none, or who is in it isn't known yet.
 */
export async function loadRoundRobin(
  tx: Tx,
  tournamentId: string,
  stageId?: string,
): Promise<LoadedRoundRobin | null> {
  const seq = await loadSequence(tx, tournamentId);
  if (seq.status === "blocked") return null;
  return roundRobinOfSequence(seq, stageId);
}

export function roundRobinOfSequence(seq: LoadedSequence, stageId?: string): LoadedRoundRobin | null {
  const index = seq.layout.segments.findIndex(
    (s) =>
      s.kind === "roundRobin" &&
      (stageId === undefined || seq.stored.stages[s.stages[0]! - 1]!.id === stageId),
  );
  if (index < 0 || seq.resolved[index]!.status !== "known") return null;
  return roundRobinSegment(seq, index);
}

/** The round robin Stage a stored round robin Match is in, loaded to run. */
export async function loadRoundRobinOf(
  tx: Tx,
  tournamentId: string,
  row: Pick<Match, "poolId">,
): Promise<LoadedRoundRobin> {
  const seq = await loadSequence(tx, tournamentId);
  if (seq.status === "blocked") throw new Error(`Started Tournament ${tournamentId} can't be laid out`);
  return roundRobinSegment(seq, segmentIndexOfMatch(seq, { bracketId: null, poolId: row.poolId }));
}
