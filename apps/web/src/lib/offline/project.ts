import {
  reportResult,
  tournamentProgress,
  type MatchSource,
  type ProgressionProblemCode,
  type MatchState,
  type ReportedResult,
  type TournamentMatch,
} from "@tournamentarc/bracket-engine";
import type { LiveMatch } from "@tournamentarc/shared";
import {
  matchPosition,
  newMatch,
  positionKey,
  sameState,
  seedIndex,
  toMatchState,
  toReportedResult,
  withState,
} from "./engine-state";
import type { LocalRejectionReason } from "@/lib/operations/result";
import type { BracketSnapshot, QueuedReport } from "./types";

// Projection (ui-core §6.9, ADR-0003): the bracket engine's `reportResult` run in the browser over
// the server snapshot, once per Queued report in entry order. Everything it produces is
// Provisional. It never starts a Stage and never computes Qualifier slots or Placements: later
// Stages' Matches don't exist in the snapshot, so the engine has nothing to fill in there, and the
// chain ends at the Stage boundary by itself.

/** §6.7's notice, the reason when a Queued report no longer fits. */
export const CHANGED_SINCE_QUEUED = "This Match changed since you queued the report.";
export const BLOCKED_BY_CONFLICT = "Waiting for an earlier report that has a conflict.";

/** Statuses of reports the projection doesn't apply: they wait for the Organizer or for access. */
const HELD: ReadonlySet<QueuedReport["status"]> = new Set(["conflict", "blocked", "notAllowed"]);

/** The engine's rejection codes, in the terms a refused report is shown in. */
const engineReasons: Record<ProgressionProblemCode, LocalRejectionReason> = {
  invalidScore: "invalidScore",
  notInMatch: "notInMatch",
  // The rest all mean the Match can't take a result on this projection.
  unknownStage: "notReady",
  stageStarted: "notReady",
  previousStageNotComplete: "notReady",
  unknownMatch: "notReady",
  matchNotReady: "notReady",
};

interface Refusal {
  reason: LocalRejectionReason;
  message: string;
}

export const bySeq = (a: QueuedReport, b: QueuedReport): number => a.seq - b.seq;

export interface PoolProgress {
  complete: boolean;
  /** Complete in the projection but not in the snapshot: it follows Queued reports. */
  provisional: boolean;
}

export interface QueueProjection {
  /** The Matches with Queued reports applied: the snapshot's rows (same ids and versions), then any created. */
  matches: LiveMatch[];
  /** Matches whose result, Participants or status come from Queued reports. Includes a created Match. */
  provisionalMatchIds: ReadonlySet<string>;
  /**
   * The queue with each report's status settled: reports that no longer fit are `conflict`, those
   * depending on a held report are `blocked`, both with a `conflictReason`. Sent reports are dropped.
   */
  queue: QueuedReport[];
  /** Direct dependencies: report id → ids of the reports whose winner or loser its Match waits on. */
  dependsOn: ReadonlyMap<string, readonly string[]>;
  /** Reports whose Match the server already holds with exactly the queued result (another sender, or a lost response). */
  satisfied: readonly string[];
  /** By Pool id. Pool completion is Provisional too. */
  pools: ReadonlyMap<string, PoolProgress>;
  /**
   * Every Pool of a started Stage is complete while a later Stage is still Draft. Starting it needs
   * the server: the page says "Next Stage starts once you're back online".
   */
  stageBoundaryReached: boolean;
}

/** Every Match of the Bracket by position, Grand Finals Reset included. */
function layoutMatches(snapshot: BracketSnapshot): Map<string, TournamentMatch> {
  const { layout } = snapshot.running;
  const all = new Map(layout.matches.map((m) => [positionKey(m.position), m]));
  if (layout.grandFinalsReset)
    all.set(positionKey(layout.grandFinalsReset.position), layout.grandFinalsReset);
  return all;
}

/**
 * Which Queued reports each report waits on. A report depends on another when its Match gets a
 * Participant (as winner or loser) from the other's Match, directly or through a Match nobody
 * reported (a DQ from the Tournament can complete one). This follows the layout rather than
 * diffing projections, so it's the same for a report the projection holds back: a Conflict still
 * has dependents, whatever the snapshot says about its Match now. A Match nobody reported that the
 * snapshot has Completed ends the chain: its result is the server's.
 */
export function reportDependencies(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
): Map<string, string[]> {
  const layout = layoutMatches(snapshot);
  const rows = new Map(snapshot.matches.map((m) => [positionKey(matchPosition(m)), m]));
  const active = queue.filter((r) => r.status !== "sent").sort(bySeq);
  const reportsAt = new Map<string, QueuedReport[]>();
  for (const r of active) {
    const k = positionKey(r.position);
    reportsAt.set(k, [...(reportsAt.get(k) ?? []), r]);
  }

  const result = new Map<string, string[]>();
  for (const r of active) {
    const found = new Set<string>();
    const seen = new Set<string>();
    const visit = (m: TournamentMatch) => {
      for (const source of [m.participantA, m.participantB] as MatchSource[]) {
        if (source.kind === "seed") continue;
        const k = positionKey(source.of);
        if (seen.has(k)) continue;
        seen.add(k);
        const row = rows.get(k);
        const reports = reportsAt.get(k);
        if (reports) reports.forEach((q) => q.seq < r.seq && found.add(q.id));
        else if (row && row.status !== "COMPLETED") {
          const upstream = layout.get(k);
          if (upstream) visit(upstream);
        }
      }
    };
    const own = layout.get(positionKey(r.position));
    if (own) visit(own);
    result.set(
      r.id,
      active.filter((q) => found.has(q.id)).map((q) => q.id),
    );
  }
  return result;
}

/** `id` and every report that depends on it, directly or not, in entry order. `id` itself is not included. */
export function dependentsOf(
  dependsOn: ReadonlyMap<string, readonly string[]>,
  id: string,
  queue: readonly QueuedReport[],
): QueuedReport[] {
  const out = new Set([id]);
  // Entry order puts a report after the reports it waits on, so one pass is enough.
  const dependents: QueuedReport[] = [];
  for (const r of [...queue].sort(bySeq)) {
    if (r.id === id) continue;
    if ((dependsOn.get(r.id) ?? []).some((d) => out.has(d))) {
      out.add(r.id);
      dependents.push(r);
    }
  }
  return dependents;
}

const resultAgrees = (m: MatchState, reported: ReportedResult): boolean =>
  m.result !== null &&
  (reported.outcome === "played"
    ? m.result.outcome === "played" &&
      m.result.scoreA === reported.scoreA &&
      m.result.scoreB === reported.scoreB
    : m.result.outcome === "dq" && m.result.dq === reported.dq);

export function projectQueue(snapshot: BracketSnapshot, queue: readonly QueuedReport[]): QueueProjection {
  const index = seedIndex(snapshot.seeds);
  const { running } = snapshot;
  const baseStates = snapshot.matches.map((m) => toMatchState(m, index));
  const baseByKey = new Map(baseStates.map((s) => [positionKey(s.position), s]));
  const dependsOn = reportDependencies(snapshot, queue);

  let states: MatchState[] = baseStates;
  const held = new Set<string>();
  const settled = new Map<string, QueuedReport>();
  const satisfied: string[] = [];

  const hold = (
    r: QueuedReport,
    status: "conflict" | "blocked",
    conflictReason: string,
    rejection: LocalRejectionReason,
  ) => {
    held.add(r.id);
    settled.set(r.id, { ...r, status, conflictReason, rejection });
  };

  /** Why `r` can't be applied to the current projection, `"satisfied"`, or null after applying it. */
  const apply = (r: QueuedReport): Refusal | "satisfied" | null => {
    const k = positionKey(r.position);
    const at = states.findIndex((s) => positionKey(s.position) === k);
    const match = states[at];
    const a = index.seedOf(r.participantAId);
    const b = index.seedOf(r.participantBId);
    if (!match || a === undefined || b === undefined) {
      return { reason: "notReady", message: CHANGED_SINCE_QUEUED };
    }
    const reported = toReportedResult(r.result, index);
    const server = baseByKey.get(k);
    if (server?.status === "completed" && server.participantA === a && server.participantB === b) {
      if (resultAgrees(server, reported)) return "satisfied";
    }
    if (match.participantA !== a || match.participantB !== b) {
      return { reason: "notReady", message: `${CHANGED_SINCE_QUEUED} It has different Participants now.` };
    }
    if (match.status !== "ready" && match.status !== "inProgress") {
      return { reason: "notReady", message: `${CHANGED_SINCE_QUEUED} It can't take a result any more.` };
    }
    const progression = reportResult(running, states, r.position, reported);
    if (progression.status === "rejected") {
      return { reason: engineReasons[progression.code], message: progression.message };
    }
    states = progression.matches;
    return null;
  };

  for (const r of [...queue].filter((q) => q.status !== "sent").sort(bySeq)) {
    if (HELD.has(r.status)) {
      held.add(r.id);
      settled.set(r.id, r);
      continue;
    }
    if ((dependsOn.get(r.id) ?? []).some((d) => held.has(d))) {
      hold(r, "blocked", BLOCKED_BY_CONFLICT, "blocked");
      continue;
    }
    const verdict = apply(r);
    if (verdict === null)
      settled.set(r.id, r.status === "queued" || r.status === "sending" ? stripReason(r) : r);
    else if (verdict === "satisfied") {
      satisfied.push(r.id);
      settled.set(r.id, stripReason(r));
    } else hold(r, "conflict", verdict.message, verdict.reason);
  }

  // Projected rows: unchanged Matches are the snapshot's own objects.
  const layout = layoutMatches(snapshot);
  const rows = new Map(snapshot.matches.map((m) => [positionKey(matchPosition(m)), m]));
  const provisional = new Set<string>();
  const matches = states.map((state): LiveMatch => {
    const k = positionKey(state.position);
    const row = rows.get(k);
    if (row) {
      if (sameState(baseByKey.get(k)!, state)) return row;
      provisional.add(row.id);
      return withState(row, state, index);
    }
    const created = newMatch(state, poolIdOf(snapshot, layout.get(k)), index);
    provisional.add(created.id);
    return created;
  });

  const pools = poolProgress(snapshot, baseStates, states);
  const progress = tournamentProgress(running, states);
  const stageBoundaryReached = progress.stages.some(
    (s, i) => s.status === "completed" && progress.stages[i + 1]?.status === "draft",
  );

  const kept = new Set(settled.keys());
  return {
    matches,
    provisionalMatchIds: provisional,
    queue: [...settled.values()].sort(bySeq),
    dependsOn: new Map(
      [...dependsOn].filter(([id]) => kept.has(id)).map(([id, d]) => [id, d.filter((x) => kept.has(x))]),
    ),
    satisfied,
    pools,
    stageBoundaryReached,
  };
}

function stripReason(r: QueuedReport): QueuedReport {
  const { conflictReason: _dropped, rejection: _code, ...rest } = r;
  return rest;
}

function poolIdOf(snapshot: BracketSnapshot, match: TournamentMatch | undefined): string {
  const poolId = match && snapshot.stages.find((s) => s.number === match.stage)?.poolIds[match.pool - 1];
  if (!poolId) throw new Error("A Match the engine created is in no stored Pool");
  return poolId;
}

function poolProgress(
  snapshot: BracketSnapshot,
  before: readonly MatchState[],
  after: readonly MatchState[],
): Map<string, PoolProgress> {
  const was = tournamentProgress(snapshot.running, before);
  const now = tournamentProgress(snapshot.running, after);
  const out = new Map<string, PoolProgress>();
  now.stages.forEach((stage) => {
    const poolIds = snapshot.stages.find((s) => s.number === stage.stage)?.poolIds ?? [];
    stage.pools.forEach(({ pool, complete }) => {
      const id = poolIds[pool - 1];
      if (!id) return;
      const already = was.stages[stage.stage - 1]!.pools[pool - 1]!.complete;
      out.set(id, { complete, provisional: complete && !already });
    });
  });
  return out;
}
