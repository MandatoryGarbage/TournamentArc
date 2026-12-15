import type { MatchPosition, MatchState } from "@tournamentarc/bracket-engine";
import type { LiveMatch, MatchPanelMatch, MatchPanelParticipant, MatchQueueRow } from "@tournamentarc/shared";
import { matchKey, type RoundRobinMatch } from "@/components/round-robin/model";
import {
  matchPosition,
  sameBracket,
  positionKey,
  seedIndex,
  toMatchState,
  toRoundRobinState,
} from "./engine-state";
import type { QueueProjection } from "./project";
import { snapshotRoundKey, type BracketSnapshot, type QueuedReport, type QueuedReportStatus } from "./types";

// Provisional overlays (ui-core §6.9): what the Match queue, the staff Bracket and the Match panel
// draw when Queued reports are applied to the server's state. Pure functions of the server data, the
// snapshot and the projection. With nothing queued each returns exactly what it was given (same
// object), so a page with an empty queue is the page it was.

/** Reports the projection applied: they're what makes Matches Provisional. */
function applied(projection: QueueProjection): QueuedReport[] {
  const satisfied = new Set(projection.satisfied);
  return projection.queue.filter(
    (r) => (r.status === "queued" || r.status === "sending") && !satisfied.has(r.id),
  );
}

/** Whether there is anything Provisional to draw. */
export const hasProvisional = (projection: QueueProjection | null): projection is QueueProjection =>
  projection !== null && projection.provisionalMatchIds.size > 0;

const waiting = (r: QueuedReport) => r.status !== "sent";

// --- The Match queue ---------------------------------------------------------------------

/**
 * A Match queue row, as the server gives it, plus what a queued report makes of it.
 * - `provisional: "reported"`: a Queued report completes this Match (and it's not sent yet). The row
 *   keeps the Match's state from before the report, so it can be shown as "reported, not sent".
 * - `provisional: "ready"`: only Queued reports made this Match Ready. It doesn't exist in the
 *   server's queue yet.
 * - `queueStatus`: the status of the report on this Match, whatever it is (a Conflict shows on its row).
 */
export type QueueRowData = MatchQueueRow & {
  provisional?: "reported" | "ready";
  queuedReportId?: string;
  queueStatus?: QueuedReportStatus;
};

function displayRow(
  snapshot: BracketSnapshot,
  match: LiveMatch,
  people: { a: string; b: string },
): QueueRowData | null {
  const pool = snapshot.pools.find((p) => p.id === match.poolId);
  const a = snapshot.participants.find((p) => p.id === people.a);
  const b = snapshot.participants.find((p) => p.id === people.b);
  if (!pool || !a || !b) return null;
  return {
    matchId: match.id,
    version: match.version,
    status: "READY",
    calledAt: null,
    stageId: pool.stageId,
    stageName: pool.stageName,
    poolId: pool.id,
    poolNumber: pool.number,
    poolLabel: pool.label,
    side: match.side,
    round: match.round,
    roundName: snapshot.roundNames[snapshotRoundKey(match.side, match.round)] ?? `Round ${match.round}`,
    position: match.position,
    firstTo: match.firstTo,
    participantA: { participantId: a.id, entryName: a.entryName, seed: a.seed },
    participantB: { participantId: b.id, entryName: b.entryName, seed: b.seed },
    busyParticipantIds: [],
  };
}

const sideOrder = { ROUND_ROBIN: 0, WINNERS: 1, LOSERS: 2, GRAND_FINALS: 3 } as const;

/**
 * The server's Match queue with Queued reports applied: Matches a report completes stay in the list
 * as `provisional: "reported"`, and Matches the reports made Ready are added as `provisional: "ready"`
 * (after the server's own Ready rows, Round by Round). Rows of other Matches are the server's own.
 */
export function overlayQueueRows(
  rows: MatchQueueRow[],
  snapshot: BracketSnapshot | null,
  projection: QueueProjection | null,
): QueueRowData[];
export function overlayQueueRows(
  rows: readonly MatchQueueRow[],
  snapshot: BracketSnapshot | null,
  projection: QueueProjection | null,
): readonly QueueRowData[];
export function overlayQueueRows(
  rows: readonly MatchQueueRow[],
  snapshot: BracketSnapshot | null,
  projection: QueueProjection | null,
): readonly QueueRowData[] {
  if (!snapshot || !projection || projection.queue.filter(waiting).length === 0) return rows;

  const byMatch = new Map(projection.queue.filter(waiting).map((r) => [r.matchId, r]));
  const reported = new Map(applied(projection).map((r) => [r.matchId, r]));
  const server = new Map(rows.map((r) => [r.matchId, r]));

  const out: QueueRowData[] = rows.map((row) => {
    const report = byMatch.get(row.matchId);
    if (!report) return row;
    return {
      ...row,
      ...(reported.has(row.matchId) && { provisional: "reported" as const }),
      queuedReportId: report.id,
      queueStatus: report.status,
    };
  });

  const added: QueueRowData[] = [];
  for (const match of projection.matches) {
    if (server.has(match.id)) continue;
    const report = reported.get(match.id);
    if (report) {
      // Completed by a report, and not in the server's queue: it was made Ready by an earlier report.
      const row = displayRow(snapshot, match, { a: report.participantAId, b: report.participantBId });
      if (row) {
        added.push({
          ...row,
          provisional: "reported",
          queuedReportId: report.id,
          queueStatus: report.status,
        });
      }
      continue;
    }
    if (!projection.provisionalMatchIds.has(match.id) || match.status !== "READY") continue;
    if (!match.participantAId || !match.participantBId) continue;
    const row = displayRow(snapshot, match, { a: match.participantAId, b: match.participantBId });
    if (row) added.push({ ...row, provisional: "ready" });
  }
  added.sort(
    (a, b) =>
      a.round - b.round ||
      sideOrder[a.side] - sideOrder[b.side] ||
      a.poolNumber - b.poolNumber ||
      a.position - b.position,
  );

  // The server's order stands: In Progress, then Ready. Provisional Ready rows follow the Ready ones.
  return [...out, ...added];
}

// --- The Match panel ---------------------------------------------------------------------

/** A Match as the panel draws it from the snapshot: what the server's read gives, plus its Queued report. */
export type LocalPanelMatch = MatchPanelMatch & {
  /** Set when a Queued report decides this Match: the panel shows it as "Not sent". */
  provisional?: { reportId: string; status: QueuedReportStatus };
};

const panelStatus = {
  PENDING: "PENDING",
  READY: "READY",
  IN_PROGRESS: "IN_PROGRESS",
  COMPLETED: "COMPLETED",
} as const;

/**
 * The Match panel's Match, built from the snapshot and the projection: for a Match that's Provisional
 * (including one that exists only in the projection), and for any Match while the server can't be
 * reached. `null` for a Match the snapshot doesn't know.
 */
export function panelMatchFromSnapshot(
  snapshot: BracketSnapshot,
  projection: QueueProjection,
  matchId: string,
): LocalPanelMatch | null {
  const match = projection.matches.find((m) => m.id === matchId);
  if (!match) return null;
  const pool = snapshot.pools.find((p) => p.id === match.poolId);
  const participant = (id: string | null): MatchPanelParticipant | null => {
    if (!id) return null;
    const found = snapshot.participants.find((p) => p.id === id);
    return found ? { participantId: id, entryName: found.entryName, seed: found.seed } : null;
  };
  const report = projection.queue.find((r) => r.matchId === matchId && waiting(r));
  const decidedByReport = report !== undefined && applied(projection).some((r) => r.id === report.id);
  return {
    matchId,
    version: match.version,
    status: panelStatus[match.status],
    stageName: pool?.stageName ?? "",
    poolNumber: pool?.number ?? 1,
    poolLabel: pool?.label ?? null,
    side: match.side,
    round: match.round,
    roundName: snapshot.roundNames[snapshotRoundKey(match.side, match.round)] ?? `Round ${match.round}`,
    position: match.position,
    firstTo: match.firstTo,
    participantA: participant(match.participantAId),
    participantB: participant(match.participantBId),
    result:
      match.status === "COMPLETED" && match.winnerId && match.outcome
        ? {
            winnerId: match.winnerId,
            outcome: match.outcome,
            scoreA: match.scoreA,
            scoreB: match.scoreB,
            dqParticipantId: match.dqParticipantId,
          }
        : null,
    ...(report && decidedByReport && { provisional: { reportId: report.id, status: report.status } }),
  };
}

// --- The Bracket -------------------------------------------------------------------------

export interface BracketOverlay {
  /** The Match states to draw: the page's, with each Provisional Match replaced and created ones added. */
  matches: readonly MatchState[];
  /** `positionKey`s of the Provisional Matches. */
  provisional: ReadonlySet<string>;
}

const noPositions: ReadonlySet<string> = new Set();

/**
 * The staff Bracket's Matches with Queued reports applied. Qualifier slots and Placements aren't
 * drawn from these: the Bracket takes `provisional` and resolves those from the confirmed Matches
 * only, and Placements come from the page's server read, which this never touches.
 */
export function overlayBracketMatches(
  matches: readonly MatchState[],
  snapshot: BracketSnapshot | null,
  projection: QueueProjection | null,
  /** The Bracket being drawn (its first Stage's id). A snapshot of another Bracket never applies to it. */
  bracketId?: string,
): BracketOverlay {
  // A round robin Stage has no Bracket to draw.
  if (!snapshot || snapshot.roundRobin || !hasProvisional(projection) || !sameBracket(snapshot, bracketId))
    return { matches, provisional: noPositions };
  const index = seedIndex(snapshot.seeds);
  const projected = new Map<string, MatchState>();
  for (const m of projection.matches) {
    if (projection.provisionalMatchIds.has(m.id)) {
      const state = toMatchState(m, index);
      projected.set(positionKey(state.position), state);
    }
  }
  const held = new Set(matches.map((m) => positionKey(m.position)));
  const next = matches.map((m) => projected.get(positionKey(m.position)) ?? m);
  for (const [key, state] of projected) if (!held.has(key)) next.push(state);
  return { matches: next, provisional: new Set(projected.keys()) };
}

export interface RoundRobinOverlay {
  /** The Matches with Queued reports applied. The page's own array, unchanged, when nothing is Provisional. */
  matches: readonly RoundRobinMatch[];
  /** `matchKey`s of the Matches a Queued report decides. */
  provisional: ReadonlySet<string>;
}

/**
 * The staff screen's round robin Matches with Queued reports applied (round-robin spec §4.6): each
 * Match a report decides is drawn with the reported result and marked Provisional. They're for
 * drawing the grid and By Round only: the Standings, Finishes and Qualifiers keep following the
 * confirmed Matches.
 */
export function overlayRoundRobinMatches(
  matches: readonly RoundRobinMatch[],
  snapshot: BracketSnapshot | null,
  projection: QueueProjection | null,
): RoundRobinOverlay {
  if (!snapshot?.roundRobin || !hasProvisional(projection)) return { matches, provisional: noPositions };
  const index = seedIndex(snapshot.seeds);
  const poolNumber = new Map(snapshot.pools.map((p) => [p.id, p.number]));
  const projected = new Map<string, RoundRobinMatch>();
  for (const m of projection.matches) {
    const number = poolNumber.get(m.poolId);
    if (!projection.provisionalMatchIds.has(m.id) || m.side !== "ROUND_ROBIN" || number === undefined) {
      continue;
    }
    projected.set(m.id, { ...toRoundRobinState(m, number, index), matchId: m.id, version: m.version });
  }
  if (projected.size === 0) return { matches, provisional: noPositions };
  return {
    matches: matches.map((m) => (m.matchId !== null && projected.get(m.matchId)) || m),
    provisional: new Set([...projected.values()].map((m) => matchKey(m.position))),
  };
}

/** A Match of the staff Bracket as the page gives it to the Match panel: its id, position and version. */
export interface BracketMatchRef {
  matchId: string;
  position: MatchPosition;
  version: number;
}

/** The page's Match refs plus the Matches only the projection has (Grand Finals Reset), under their provisional ids. */
export function overlayMatchRefs<T extends BracketMatchRef>(
  stored: readonly T[],
  projection: QueueProjection | null,
  snapshot?: Pick<BracketSnapshot, "bracketId"> | null,
  bracketId?: string,
): readonly (T | BracketMatchRef)[] {
  if (!hasProvisional(projection) || (snapshot && !sameBracket(snapshot, bracketId))) return stored;
  const held = new Set(stored.map((m) => positionKey(m.position)));
  const extra = projection.matches
    .filter(
      (m) =>
        m.side !== "ROUND_ROBIN" &&
        !held.has(positionKey(matchPosition(m))) &&
        projection.provisionalMatchIds.has(m.id),
    )
    .map((m): BracketMatchRef => ({ matchId: m.id, position: matchPosition(m), version: m.version }));
  return extra.length === 0 ? stored : [...stored, ...extra];
}

// --- Pools -------------------------------------------------------------------------------

/**
 * A Pool's completion with Queued reports applied. `provisional` is true when it's complete only
 * because of them. A Pool the projection doesn't know keeps the server's answer.
 */
export function poolCompletion(
  poolId: string,
  serverComplete: boolean,
  projection: QueueProjection | null,
): { complete: boolean; provisional: boolean } {
  const progress = projection?.pools.get(poolId);
  if (!progress || serverComplete) return { complete: serverComplete, provisional: false };
  return { complete: progress.complete, provisional: progress.provisional };
}
