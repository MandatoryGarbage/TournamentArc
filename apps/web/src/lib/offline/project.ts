import {
  isVacantMatch,
  reportResult,
  reportRoundRobinResult,
  roundRobinProgress,
  tournamentProgress,
  withVacantMatches,
  type MatchSource,
  type MatchState,
  type ReportedResult,
  type RoundRobinMatchState,
  type TournamentMatch,
} from "@tournamentarc/bracket-engine";
import type { LiveMatch } from "@tournamentarc/shared";
import {
  newMatch,
  positionKey,
  queuedPosition,
  sameBracket,
  roundRobinStateKey,
  sameState,
  seedIndex,
  toMatchState,
  toReportedResult,
  toRoundRobinState,
  withState,
  type SeedIndex,
} from "./engine-state";
import type { LocalRejectionReason } from "@/lib/operations/result";
import type { BracketSnapshot, QueuedReport } from "./types";

// Projection (ui-core §6.9, ADR-0003): the bracket engine's `reportResult` run in the browser over
// the server snapshot, once per Queued report in entry order. Everything it produces is
// Provisional. It never starts a Stage and never computes Qualifier slots or Placements: later
// Stages' Matches don't exist in the snapshot, so the engine has nothing to fill in there, and the
// chain ends at the Stage boundary by itself.
//
// A round robin Stage runs through the engine's round robin reporting instead (round-robin spec §4.6):
// every Match is Ready from the start, so reports never depend on each other, and a report only
// completes its own Match. Standings, Finishes and Placements aren't drawn from the projection: they
// come from confirmed results only.

/** §6.7's notice, the reason when a Queued report no longer fits. */
export const CHANGED_SINCE_QUEUED = "This Match changed since you queued the report.";
export const BLOCKED_BY_CONFLICT = "Waiting for an earlier report that has a conflict.";

/** Statuses of reports the projection doesn't apply: they wait for the Organizer or for access. */
const HELD: ReadonlySet<QueuedReport["status"]> = new Set(["conflict", "blocked", "notAllowed"]);

/** The engine's rejection codes, in the terms a refused report is shown in. */
const engineReason = (code: string): LocalRejectionReason =>
  code === "invalidScore" ? "invalidScore" : code === "notInMatch" ? "notInMatch" : "notReady"; // The rest all mean the Match can't take a result on this projection.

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

/** Every Match of the Bracket by position, Grand Finals Reset included. Empty for a round robin Stage. */
function layoutMatches(snapshot: BracketSnapshot): Map<string, TournamentMatch> {
  if (!snapshot.running) return new Map();
  const { layout } = snapshot.running;
  const all = new Map(layout.matches.map((m) => [positionKey(m.position), m]));
  if (layout.grandFinalsReset)
    all.set(positionKey(layout.grandFinalsReset.position), layout.grandFinalsReset);
  return all;
}

/**
 * The Bracket's Match states as the engine needs them: every stored Match and, with a vacant Bracket
 * Seed, the Matches against it that no row holds, rebuilt as the server does on load.
 */
function bracketStates(snapshot: BracketSnapshot, index: SeedIndex): MatchState[] {
  // Pools before the Bracket: a live update can add a Pool Match (a correction after the Bracket started), which isn't in it.
  const stored = snapshot.matches.filter((m) => m.side !== "ROUND_ROBIN").map((m) => toMatchState(m, index));
  const started = new Set(snapshot.stages.filter((s) => s.status !== "DRAFT").map((s) => s.number));
  return withVacantMatches(snapshot.running!, stored, started, new Set(snapshot.vacant));
}

/**
 * Which Queued reports each report waits on. A report depends on another when its Match gets a
 * Participant (as winner or loser) from the other's Match, directly or through a Match nobody
 * reported (a DQ from the Tournament can complete one). This follows the layout rather than
 * diffing projections, so it's the same for a report the projection holds back: a Conflict still
 * has dependents, whatever the snapshot says about its Match now. A Match nobody reported that the
 * snapshot has Completed ends the chain: its result is the server's. A Match against a vacant
 * Entry Seed that's still waiting passes the chain through.
 */
export function reportDependencies(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
): Map<string, string[]> {
  const layout = layoutMatches(snapshot);
  const states = snapshot.running ? bracketStates(snapshot, seedIndex(snapshot.seeds)) : [];
  const statusAt = new Map(states.map((s) => [positionKey(s.position), s.status]));
  const active = queue.filter((r) => r.status !== "sent").sort(bySeq);
  const reportsAt = new Map<string, QueuedReport[]>();
  for (const r of active) {
    const k = positionKey(r.position);
    reportsAt.set(k, [...(reportsAt.get(k) ?? []), r]);
  }

  const result = new Map<string, string[]>();
  for (const r of active) {
    // Round robin Matches are all Ready from the start: nothing waits on another report.
    if (!snapshot.running) {
      result.set(r.id, []);
      continue;
    }
    const found = new Set<string>();
    const seen = new Set<string>();
    const visit = (m: TournamentMatch) => {
      for (const source of [m.participantA, m.participantB] as MatchSource[]) {
        if (source.kind === "seed") continue;
        const k = positionKey(source.of);
        if (seen.has(k)) continue;
        seen.add(k);
        const status = statusAt.get(k);
        const reports = reportsAt.get(k);
        if (reports) reports.forEach((q) => q.seq < r.seq && found.add(q.id));
        else if (status && status !== "completed") {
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

const resultAgrees = (m: Pick<MatchState, "result">, reported: ReportedResult): boolean =>
  m.result !== null &&
  (reported.outcome === "played"
    ? m.result.outcome === "played" &&
      m.result.scoreA === reported.scoreA &&
      m.result.scoreB === reported.scoreB
    : m.result.outcome === "dq" && m.result.dq === reported.dq);

/** A Match state the projection runs on: a Bracket Match's or a round robin Match's. */
type AnyState = MatchState | RoundRobinMatchState;

/** What differs between projecting a Bracket and projecting a round robin Pool. */
interface Model {
  base: AnyState[];
  /** A state's key, the same as `positionKey` gives the stored row. */
  keyOf(state: AnyState): string;
  /** Applies a report the projection holds to `states`: the new states, or why it was refused. */
  report(states: AnyState[], r: QueuedReport, reported: ReportedResult): AnyState[] | Refusal;
  /** A Match the engine created that the snapshot has no row for. */
  create(state: AnyState): LiveMatch;
  /** Each Pool's completion before and after, by Pool id. */
  pools(before: AnyState[], after: AnyState[]): Map<string, PoolProgress>;
  /** Every Pool of a started Stage is complete while a later Stage is still Draft. */
  stageBoundaryReached(states: AnyState[]): boolean;
}

function bracketModel(snapshot: BracketSnapshot, index: SeedIndex): Model {
  const running = snapshot.running!;
  const layout = layoutMatches(snapshot);
  return {
    base: bracketStates(snapshot, index),
    keyOf: (state) => positionKey((state as MatchState).position),
    report(states, r, reported) {
      const progression = reportResult(
        running,
        states as MatchState[],
        (
          states.find(
            (s) => positionKey((s as MatchState).position) === positionKey(r.position),
          ) as MatchState
        ).position,
        reported,
      );
      if (progression.status === "rejected") {
        return { reason: engineReason(progression.code), message: progression.message };
      }
      return progression.matches;
    },
    create: (state) =>
      newMatch(
        state as MatchState,
        poolIdOf(snapshot, layout.get(positionKey((state as MatchState).position))),
        index,
      ),
    pools(before, after) {
      const was = tournamentProgress(running, before as MatchState[]);
      const now = tournamentProgress(running, after as MatchState[]);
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
    },
    stageBoundaryReached(states) {
      const progress = tournamentProgress(running, states as MatchState[]);
      return progress.stages.some(
        (s, i) => s.status === "completed" && progress.stages[i + 1]?.status === "draft",
      );
    },
  };
}

function roundRobinModel(snapshot: BracketSnapshot, index: SeedIndex): Model {
  const { stage } = snapshot.roundRobin!;
  const poolIds = snapshot.stages[0]!.poolIds;
  const poolNumber = new Map(poolIds.map((id, i) => [id, i + 1]));
  return {
    base: snapshot.matches
      .filter((m) => m.side === "ROUND_ROBIN")
      .map((m) => toRoundRobinState(m, poolNumber.get(m.poolId)!, index)),
    keyOf: (state) => roundRobinStateKey(poolIds, state as RoundRobinMatchState),
    report(states, r, reported) {
      const at = states.find(
        (s) => roundRobinStateKey(poolIds, s as RoundRobinMatchState) === positionKey(r.position),
      );
      const progression = reportRoundRobinResult(
        stage,
        states as RoundRobinMatchState[],
        (at as RoundRobinMatchState).position,
        reported,
      );
      if (progression.status === "rejected") {
        return { reason: engineReason(progression.code), message: progression.message };
      }
      return progression.matches;
    },
    create() {
      // Every round robin Match exists from the start, so a projection never creates one.
      throw new Error("A round robin Match the snapshot doesn't have");
    },
    pools(before, after) {
      const was = roundRobinProgress(stage, before as RoundRobinMatchState[]);
      const now = roundRobinProgress(stage, after as RoundRobinMatchState[]);
      return new Map(
        now.pools.map(({ pool, complete }) => [
          poolIds[pool - 1]!,
          { complete, provisional: complete && !was.pools[pool - 1]!.complete },
        ]),
      );
    },
    stageBoundaryReached(states) {
      const next = snapshot.stages[1];
      return next?.status === "DRAFT" && roundRobinProgress(stage, states as RoundRobinMatchState[]).complete;
    },
  };
}

export function projectQueue(snapshot: BracketSnapshot, queue: readonly QueuedReport[]): QueueProjection {
  const index = seedIndex(snapshot.seeds);
  const model = snapshot.roundRobin ? roundRobinModel(snapshot, index) : bracketModel(snapshot, index);
  const baseStates = model.base;
  const baseByKey = new Map(baseStates.map((s) => [model.keyOf(s), s]));
  const dependsOn = reportDependencies(snapshot, queue);

  let states: AnyState[] = baseStates;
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
    // A report of another Bracket's Match (the snapshot has moved on) never matches one by position.
    if (!sameBracket(snapshot, r.bracketId)) return { reason: "notReady", message: CHANGED_SINCE_QUEUED };
    const k = positionKey(r.position);
    const match = states.find((s) => model.keyOf(s) === k);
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
    const next = model.report(states, r, reported);
    if (!Array.isArray(next)) return next;
    states = next;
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
  const rows = new Map(snapshot.matches.map((m) => [positionKey(queuedPosition(m)), m]));
  const provisional = new Set<string>();
  // A Match against a vacant Entry Seed is a Bye: never a row, and its Seed is nobody.
  const vacant: ReadonlySet<number> = new Set(snapshot.vacant);
  const matches = states
    .filter((state) => !isVacantMatch(state, vacant))
    .map((state): LiveMatch => {
      const k = model.keyOf(state);
      const row = rows.get(k);
      if (row) {
        if (sameState(baseByKey.get(k)!, state)) return row;
        provisional.add(row.id);
        return withState(row, state, index);
      }
      const created = model.create(state);
      provisional.add(created.id);
      return created;
    });

  const pools = model.pools(baseStates, states);
  const stageBoundaryReached = model.stageBoundaryReached(states);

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
