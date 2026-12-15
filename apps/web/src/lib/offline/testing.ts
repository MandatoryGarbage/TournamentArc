import {
  DEFAULT_TIE_BREAKERS,
  isVacantMatch,
  reportResult,
  reportRoundRobinResult,
  roundName,
  snakePools,
  startRoundRobinStage,
  startStage,
  tournamentLayout,
  withVacantMatches,
  type Format,
  type MatchPosition,
  type MatchState,
  type RoundRobinStage,
  type RunningTournament,
  type StageDefinition,
} from "@tournamentarc/bracket-engine";
import type { LiveMatch, MatchQueueRow } from "@tournamentarc/shared";
import type { OperationFailure } from "@/lib/operations/result";
import { enqueue } from "./enter";
import {
  bracketOrder,
  matchPosition,
  newMatch,
  positionKey,
  queuedPosition,
  seedIndex,
  toMatchState,
  toReportedResult,
  toRoundRobinState,
  withState,
} from "./engine-state";
import { projectQueue } from "./project";
import {
  snapshotRoundKey,
  type BracketSnapshot,
  type QueuedPosition,
  type QueuedReport,
  type QueuedResult,
  type SendQueuedReport,
} from "./types";

// Test fixtures for the offline queue: a real started Bracket from the engine's own layout, and an
// in-memory "server" that applies the engine itself and bumps versions, so projection and replay
// are exercised end to end. Not imported by app code.

export const winnersAt = (round: number, position: number): MatchPosition => ({
  side: "winners",
  round,
  position,
});
export const losersAt = (round: number, position: number): MatchPosition => ({
  side: "losers",
  round,
  position,
});
export const GRAND_FINALS: MatchPosition = { side: "grandFinals", round: 1, position: 1 };
export const GRAND_FINALS_RESET: MatchPosition = { side: "grandFinals", round: 2, position: 1 };

export const participantId = (seed: number) => `p${seed}`;
export const stageOf = (cut: number | null, pools = 1, firstTo = 2): StageDefinition => ({
  cut,
  pools,
  firstTo,
});
export const played = (scoreA: number, scoreB: number): QueuedResult => ({
  outcome: "PLAYED",
  scoreA,
  scoreB,
});
export const dq = (participantId: string): QueuedResult => ({
  outcome: "DQ",
  dqParticipantId: participantId,
});

export interface FixtureOptions {
  format?: Format;
  /** Number of Participants; Seeds 1..n. */
  seeds?: number;
  stages?: StageDefinition[];
  reset?: boolean;
  dqFromTournament?: number[];
  /** Vacant Bracket Seeds among 1..n: nobody holds them, and no Match against one is stored. */
  vacant?: number[];
}

/** A started Stage 1 of a real layout, as the server would store it. Version 1 on every Match. */
export function makeSnapshot(options: FixtureOptions = {}): BracketSnapshot {
  const { format = "singleElimination", seeds = 8, stages = [stageOf(null)], reset = true } = options;
  const { vacant = [] } = options;
  const seedList = Array.from({ length: seeds }, (_, i) => i + 1);
  const result = tournamentLayout({ format, seeds: seedList, stages });
  if (result.status !== "ok") throw new Error(result.blocked.map((p) => p.message).join("; "));
  const running: RunningTournament = {
    layout: result.layout,
    reset,
    dqFromTournament: [...vacant, ...(options.dqFromTournament ?? [])],
  };
  const people = seedList.filter((s) => !vacant.includes(s));
  const seedRecord = Object.fromEntries(people.map((s) => [participantId(s), s]));
  const index = seedIndex(seedRecord);
  const started = startStage(running, [], 1);
  if (started.status !== "ok") throw new Error(started.message);

  const layoutOf = new Map(result.layout.matches.map((m) => [positionKey(m.position), m]));
  const poolIdOf = (position: MatchPosition) => {
    const m = layoutOf.get(positionKey(position))!;
    return `pool-${m.stage}-${m.pool}`;
  };
  const rows = started.matches
    .filter((state) => !isVacantMatch(state, new Set(vacant)))
    .map((state, i) => ({ ...newMatch(state, poolIdOf(state.position), index), id: `m${i + 1}`, version: 1 }))
    .sort(bracketOrder);

  const stageDefs = result.layout.stages;
  const roundNames: Record<string, string> = {};
  const naming = {
    format: result.layout.bracket.format,
    size: result.layout.bracket.size,
    nameRoundsFrom: 8,
    custom: {},
  };
  const storedSide = { winners: "WINNERS", losers: "LOSERS", grandFinals: "GRAND_FINALS" } as const;
  for (const m of [
    ...result.layout.matches,
    ...(result.layout.grandFinalsReset ? [result.layout.grandFinalsReset] : []),
  ]) {
    roundNames[snapshotRoundKey(storedSide[m.position.side], m.position.round)] = roundName(
      naming,
      m.position,
    );
  }

  return {
    tournamentId: "t1",
    running,
    roundRobin: null,
    matches: rows,
    seeds: seedRecord,
    stages: result.layout.stages.map((s) => ({
      id: `stage-${s.stage}`,
      number: s.stage,
      status: s.stage === 1 ? ("STARTED" as const) : ("DRAFT" as const),
      poolIds: s.pools.map((p) => `pool-${s.stage}-${p.pool}`),
    })),
    vacant,
    participants: people.map((seed) => ({ id: participantId(seed), entryName: `Player ${seed}`, seed })),
    pools: stageDefs.flatMap((s) =>
      s.pools.map((p) => ({
        id: `pool-${s.stage}-${p.pool}`,
        number: p.pool,
        label: null,
        stageId: `stage-${s.stage}`,
        stageName: `Stage ${s.stage}`,
      })),
    ),
    roundNames,
  };
}

/**
 * A started round robin-only Tournament as the server would store it: one Pool (or `pools`) of
 * `players` Participants, Seeds 1..n snaked into Pools, every Match Ready at version 1.
 * Match ids are `rr1`, `rr2`… in schedule order.
 */
export function makeRoundRobinSnapshot(
  options: { players?: number; pools?: number; firstTo?: number; dqFromTournament?: number[] } = {},
): BracketSnapshot {
  const { players = 5, pools = 1, firstTo = 2, dqFromTournament = [] } = options;
  const seedList = Array.from({ length: players }, (_, i) => i + 1);
  const seedRecord = Object.fromEntries(seedList.map((s) => [participantId(s), s]));
  const index = seedIndex(seedRecord);
  const stage: RoundRobinStage = {
    pools: snakePools(seedList, pools),
    firstTo,
    tieBreakers: [...DEFAULT_TIE_BREAKERS],
    qualifiersPerPool: null,
    dqFromTournament,
  };
  const started = startRoundRobinStage(stage, []);
  if (started.status !== "ok") throw new Error(started.message);
  const poolIds = Array.from({ length: pools }, (_, i) => `pool-1-${i + 1}`);
  const rows: LiveMatch[] = started.matches.map((m, i) => ({
    id: `rr${i + 1}`,
    poolId: poolIds[m.position.pool - 1]!,
    side: "ROUND_ROBIN",
    round: m.position.round,
    position: m.position.position,
    participantAId: participantId(m.participantA),
    participantBId: participantId(m.participantB),
    status: "READY",
    firstTo: m.firstTo,
    winnerId: null,
    outcome: null,
    scoreA: null,
    scoreB: null,
    dqParticipantId: null,
    reportedAt: null,
    version: 1,
  }));
  return {
    tournamentId: "t1",
    running: null,
    roundRobin: { stage },
    matches: rows,
    seeds: seedRecord,
    vacant: [],
    stages: [{ id: "stage-1", number: 1, status: "STARTED", poolIds }],
    participants: seedList.map((seed) => ({ id: participantId(seed), entryName: `Player ${seed}`, seed })),
    pools: poolIds.map((id, i) => ({
      id,
      number: i + 1,
      label: null,
      stageId: "stage-1",
      stageName: "Pools",
    })),
    roundNames: {},
  };
}

/** The round robin Match between two Seeds in a snapshot, whatever order they're named in. */
export function roundRobinRowOf(matches: readonly LiveMatch[], seedA: number, seedB: number): LiveMatch {
  const ids = [participantId(seedA), participantId(seedB)].sort();
  const row = matches.find(
    (m) => m.side === "ROUND_ROBIN" && [m.participantAId, m.participantBId].sort().join() === ids.join(),
  );
  if (!row) throw new Error(`No round robin Match between ${seedA} and ${seedB}`);
  return row;
}

export function rowAt(matches: readonly LiveMatch[], position: QueuedPosition): LiveMatch {
  const row = matches.find((m) => positionKey(queuedPosition(m)) === positionKey(position));
  if (!row) throw new Error(`No Match at ${positionKey(position)}`);
  return row;
}

/**
 * What the UI does to queue a report: reads the Match off the projection (so a chained Match is
 * reportable) and enqueues it with the Participants it shows.
 */
export function queueReport(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  position: QueuedPosition,
  result: QueuedResult,
  id?: string,
): QueuedReport[] {
  const match = rowAt(projectQueue(snapshot, queue).matches, position);
  if (!match.participantAId || !match.participantBId)
    throw new Error(`${positionKey(position)} has no Participants`);
  return enqueue(queue, {
    ...(id ? { id } : {}),
    matchId: match.id,
    position,
    participantAId: match.participantAId,
    participantBId: match.participantBId,
    result,
  });
}

/** The winner's result for a Match between the Seeds it holds: Participant A wins 2-0, or B does. */
export const aWins: QueuedResult = played(2, 0);
export const bWins: QueuedResult = played(0, 2);

export type Fault =
  /** The server never sees the request. */
  | { before: OperationFailure }
  /** The server applies the report, but the response is lost: the client sees this failure. */
  | { lostResponse: OperationFailure };

/**
 * A server holding the Matches. `send` checks the version, runs the engine and bumps versions the
 * way `saveProgression` does. `external` plays another Organizer. Faults are consumed one per call.
 */
export class FakeServer {
  readonly matches = new Map<string, LiveMatch>();
  readonly calls: { matchId: string; version: number; result: QueuedResult }[] = [];
  /** One entry per call, in order; `null` lets that call through. */
  readonly faults: (Fault | null)[] = [];
  private nextId = 1000;
  private readonly index;

  constructor(private readonly snapshot: BracketSnapshot) {
    for (const m of snapshot.matches) this.matches.set(m.id, m);
    this.index = seedIndex(snapshot.seeds);
  }

  /** A snapshot of the server's current truth, as a resync would fetch it. */
  fetch(): BracketSnapshot {
    return { ...this.snapshot, matches: [...this.matches.values()].sort(bracketOrder) };
  }

  /** The server's copy of a Match by position. */
  at(position: QueuedPosition): LiveMatch {
    return rowAt([...this.matches.values()], position);
  }

  /** Another Organizer's report, applied directly. Returns the Matches it wrote. */
  external(position: QueuedPosition, result: QueuedResult): LiveMatch[] {
    const out = this.apply(position, result);
    if ("failure" in out) throw new Error(`External report rejected: ${JSON.stringify(out.failure)}`);
    return out.written;
  }

  readonly send: SendQueuedReport = async ({ matchId, version, result }) => {
    this.calls.push({ matchId, version, result });
    const fault = this.faults.shift();
    if (fault && "before" in fault) return { ok: false, error: fault.before };
    const row = this.matches.get(matchId);
    if (!row) return { ok: false, error: { kind: "NotFoundError", entity: "Match", id: matchId } };
    if (row.version !== version) {
      return { ok: false, error: { kind: "StaleMatchVersionError", matchId, currentVersion: row.version } };
    }
    const out = this.apply(queuedPosition(row), result);
    if ("failure" in out) return { ok: false, error: out.failure };
    if (fault && "lostResponse" in fault) return { ok: false, error: fault.lostResponse };
    return { ok: true, value: { matches: out.written } };
  };

  readonly loadMatch = async (matchId: string): Promise<LiveMatch | null> =>
    this.matches.get(matchId) ?? null;

  private apply(
    position: QueuedPosition,
    result: QueuedResult,
  ): { written: LiveMatch[] } | { failure: OperationFailure } {
    if (this.snapshot.roundRobin) return this.applyRoundRobin(position, result);
    if (position.side === "roundRobin") throw new Error("A round robin position in a Bracket");
    const running = this.snapshot.running!;
    const vacant = new Set(this.snapshot.vacant);
    const stored = [...this.matches.values()].sort(bracketOrder).map((m) => toMatchState(m, this.index));
    const started = new Set(this.snapshot.stages.filter((s) => s.status !== "DRAFT").map((s) => s.number));
    const states = withVacantMatches(running, stored, started, vacant);
    const progression = reportResult(running, states, position, toReportedResult(result, this.index));
    if (progression.status === "rejected") {
      const rule = progression.code === "matchNotReady" ? "MATCH_NOT_READY" : "INVALID_SCORE";
      return { failure: { kind: "RuleViolationError", rule, message: progression.message } };
    }
    const byKey = new Map(progression.matches.map((m: MatchState) => [positionKey(m.position), m]));
    const layoutMatch = (p: MatchPosition) =>
      [...running.layout.matches, running.layout.grandFinalsReset!].find(
        (m) => m && positionKey(m.position) === positionKey(p),
      )!;
    const written: LiveMatch[] = [];
    // Like `saveProgression`, the server never stores a Match against a vacant Bracket Seed.
    const real = (p: MatchPosition) => !isVacantMatch(byKey.get(positionKey(p))!, vacant);
    for (const p of progression.created.filter(real)) {
      const m = layoutMatch(p);
      const row = {
        ...newMatch(byKey.get(positionKey(p))!, `pool-${m.stage}-${m.pool}`, this.index),
        id: `m${this.nextId++}`,
        version: 1,
      };
      this.matches.set(row.id, row);
      written.push(row);
    }
    for (const p of progression.updated.filter(real)) {
      const row = rowAt([...this.matches.values()], p);
      const next = { ...withState(row, byKey.get(positionKey(p))!, this.index), version: row.version + 1 };
      this.matches.set(row.id, { ...next, reportedAt: next.reportedAt ?? "2026-12-03T10:00:00.000Z" });
      written.push(this.matches.get(row.id)!);
    }
    return { written };
  }

  /** Round robin: the engine's round robin report completes just the one Match. */
  private applyRoundRobin(
    position: QueuedPosition,
    result: QueuedResult,
  ): { written: LiveMatch[] } | { failure: OperationFailure } {
    const { stage } = this.snapshot.roundRobin!;
    const poolIds = this.snapshot.stages[0]!.poolIds;
    const rows = [...this.matches.values()];
    const states = rows.map((m) => toRoundRobinState(m, poolIds.indexOf(m.poolId) + 1, this.index));
    const key = positionKey(position);
    const at = rows.findIndex((m) => positionKey(queuedPosition(m)) === key);
    const progression = reportRoundRobinResult(
      stage,
      states,
      states[at]!.position,
      toReportedResult(result, this.index),
    );
    if (progression.status === "rejected") {
      const rule = progression.code === "matchNotReady" ? "MATCH_NOT_READY" : "INVALID_SCORE";
      return { failure: { kind: "RuleViolationError", rule, message: progression.message } };
    }
    const written: LiveMatch[] = [];
    progression.matches.forEach((state, i) => {
      if (
        !progression.updated.some(
          (p) =>
            p.pool === state.position.pool &&
            p.round === state.position.round &&
            p.position === state.position.position,
        )
      )
        return;
      const row = rows[i]!;
      const next = { ...withState(row, state, this.index), version: row.version + 1 };
      this.matches.set(row.id, { ...next, reportedAt: next.reportedAt ?? "2026-12-03T10:00:00.000Z" });
      written.push(this.matches.get(row.id)!);
    });
    return { written };
  }
}

/** The server's Match queue for the snapshot: its Ready Matches, as the queue page reads them. */
export function queueRowsOf(snapshot: BracketSnapshot): MatchQueueRow[] {
  return snapshot.matches
    .filter((m) => m.status === "READY" || m.status === "IN_PROGRESS")
    .map((m) => {
      const pool = snapshot.pools.find((p) => p.id === m.poolId)!;
      const person = (id: string | null) => {
        const p = snapshot.participants.find((x) => x.id === id)!;
        return { participantId: p.id, entryName: p.entryName, seed: p.seed };
      };
      return {
        matchId: m.id,
        version: m.version,
        status: m.status as "READY" | "IN_PROGRESS",
        calledAt: null,
        stageId: pool.stageId,
        stageName: pool.stageName,
        poolId: pool.id,
        poolNumber: pool.number,
        poolLabel: pool.label,
        side: m.side,
        round: m.round,
        roundName: snapshot.roundNames[`${m.side}:${m.round}`] ?? `Round ${m.round}`,
        position: m.position,
        firstTo: m.firstTo,
        participantA: person(m.participantAId),
        participantB: person(m.participantBId),
        busyParticipantIds: [],
      };
    });
}
