import type { LocalRejectionReason } from "@/lib/operations/result";
import { winnerOfQueued } from "./engine-state";
import { bySeq, dependentsOf, projectQueue, reportDependencies } from "./project";
import type { BracketSnapshot, QueuedReport, QueuedResult } from "./types";

// What the UI does with the queue (ui-core §6.9, "Entering reports" and "Editing"): add a report,
// edit one, discard one. All of it is pure: it returns the new queue and says what else was
// affected, so the UI can show the confirm first and apply it after.

/** A report as the UI enters it, before the queue gives it an id and a place in the order. */
export type NewReport = Omit<QueuedReport, "id" | "seq" | "status" | "conflictReason" | "rejection"> & {
  id?: string;
};

/** The report goes at the end of the queue as `queued`. `seq` is strictly increasing. */
export function enqueue(queue: readonly QueuedReport[], report: NewReport): QueuedReport[] {
  const seq = queue.reduce((max, r) => Math.max(max, r.seq), 0) + 1;
  return [...queue, { ...report, id: report.id ?? crypto.randomUUID(), seq, status: "queued" }];
}

/**
 * Whether the report would be accepted on top of the queue: a valid Score, a Match that is Ready on
 * the projection with these two Participants. The same rejections the server gives, shown at once.
 * Pass the report before it's enqueued.
 */
export function checkReport(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  report: NewReport,
): { ok: true } | { ok: false; reason: LocalRejectionReason; message: string } {
  const next = enqueue(queue, report);
  const added = projectQueue(snapshot, next).queue.find((r) => r.seq === next[next.length - 1]!.seq);
  if (added && added.status !== "queued") {
    return { ok: false, reason: added.rejection ?? "notReady", message: added.conflictReason ?? "" };
  }
  return { ok: true };
}

/**
 * What editing the report's result would clear. Only a changed winner does: the Participants of
 * later Matches follow the winner (and the loser, in Double Elimination), so the reports that
 * depend on this one no longer fit. A Score-only change, or one from a DQ to a played result with
 * the same winner, leaves them alone, which is the rule the engine's `correctResult` applies to a
 * confirmed result. The dependents come from the queue's own dependency graph rather than from
 * `correctionImpact`, because that one only looks at Completed Matches.
 */
export function previewEdit(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  id: string,
  result: QueuedResult,
): QueuedReport[] {
  const report = queue.find((r) => r.id === id);
  if (!report) return [];
  const before = winnerOfQueued(report.result, report.participantAId, report.participantBId);
  const after = winnerOfQueued(result, report.participantAId, report.participantBId);
  if (before === after) return [];
  return dependentsOf(reportDependencies(snapshot, queue), id, queue);
}

export type EditOutcome =
  | { ok: true; queue: QueuedReport[]; cleared: QueuedReport[] }
  /** The new result isn't valid (for example a Score), or the report can't be edited. Nothing changed. */
  | { ok: false; message: string; queue: QueuedReport[]; cleared: [] };

/**
 * Replaces a Queued report's result, keeping its id and place in the order, and removes the reports
 * `previewEdit` lists. Only a `queued` report can be edited: one that's sending is out of reach,
 * and a Conflict is resolved with Correct instead.
 */
export function editQueued(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  id: string,
  result: QueuedResult,
): EditOutcome {
  const report = queue.find((r) => r.id === id);
  if (!report || report.status !== "queued") {
    return { ok: false, message: "This report can't be edited now.", queue: [...queue], cleared: [] };
  }
  const cleared = previewEdit(snapshot, queue, id, result);
  const gone = new Set(cleared.map((r) => r.id));
  const next = queue.filter((r) => !gone.has(r.id)).map((r) => (r.id === id ? { ...r, result } : r));
  const edited = projectQueue(snapshot, next).queue.find((r) => r.id === id);
  if (edited && edited.status !== "queued") {
    return { ok: false, message: edited.conflictReason ?? "", queue: [...queue], cleared: [] };
  }
  return { ok: true, queue: next, cleared };
}

/**
 * The reports `discard` would remove besides this one. A Conflict is discarded on its own, because
 * the reports it holds are checked again afterwards (§6.9 "Sending"); any other report goes with
 * the reports that depend on it.
 */
export function previewDiscard(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  id: string,
): QueuedReport[] {
  const report = queue.find((r) => r.id === id);
  if (!report || report.status === "conflict") return [];
  return dependentsOf(reportDependencies(snapshot, queue), id, queue);
}

/** Removes the report and `previewDiscard`'s dependents. `removed` lists all of them, in entry order. */
export function discard(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  id: string,
): { queue: QueuedReport[]; removed: QueuedReport[] } {
  const report = queue.find((r) => r.id === id);
  if (!report) return { queue: [...queue], removed: [] };
  const removed = [report, ...previewDiscard(snapshot, queue, id)].sort(bySeq);
  const gone = new Set(removed.map((r) => r.id));
  return { queue: queue.filter((r) => !gone.has(r.id)), removed };
}
