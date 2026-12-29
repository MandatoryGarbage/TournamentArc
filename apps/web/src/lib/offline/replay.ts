import type { LiveMatch } from "@tournamentarc/shared";
import { failureMessage } from "@/lib/operations/messages";
import type { OperationFailure } from "@/lib/operations/result";
import {
  isSyntheticMatchId,
  queuedPosition,
  sameBracket,
  mergeMatches,
  positionKey,
  resultOf,
  sameQueuedResult,
} from "./engine-state";
import {
  BLOCKED_BY_CONFLICT,
  CHANGED_SINCE_QUEUED,
  bySeq,
  dependentsOf,
  projectQueue,
  reportDependencies,
} from "./project";
import type { BracketSnapshot, QueuedReport, SendQueuedReport } from "./types";

// Sending the queue (ui-core §6.9 "Sending", ADR-0003). A pure async driver: the server call and
// the fresh read are injected, so the order, version and Conflict rules are tested without a
// network. Reports go one at a time in entry order. Each uses the Match `version` from the latest
// server copy, which is the snapshot with every response folded in ("version rebasing").

export interface ReplayInput {
  snapshot: BracketSnapshot;
  queue: readonly QueuedReport[];
  send: SendQueuedReport;
  /** A fresh read of one Match from the server, or null if it doesn't exist. May reject like a network call. */
  loadMatch: (matchId: string) => Promise<LiveMatch | null>;
  /** Called after every status change, `sending` included, with the whole queue. */
  onUpdate?: (queue: QueuedReport[]) => void;
}

export type ReplayResult = {
  /**
   * `done`: nothing left to try (some reports may be Conflicts). `offline`: the connection failed;
   * retry on a backoff. `paused`: signed out; resume after signing in. `notAllowed`: access was removed.
   * `reset`: the Tournament was reset since a report was entered; read the snapshot again.
   */
  outcome: "done" | "offline" | "paused" | "notAllowed" | "reset";
  reason?: "signedOut";
  /** Every report with its final status. Reports that were sent stay, as `sent`; see `removeSent`. */
  queue: QueuedReport[];
  /** The snapshot with every server response folded in. */
  snapshot: BracketSnapshot;
  /** Ids of the reports that were sent in this run. */
  sent: string[];
};

/** The queue without its sent reports: the store drops them once it has counted them for the toast. */
export const removeSent = (queue: readonly QueuedReport[]): QueuedReport[] =>
  queue.filter((r) => r.status !== "sent");

const withMatches = (snapshot: BracketSnapshot, incoming: readonly LiveMatch[]): BracketSnapshot => ({
  ...snapshot,
  matches: mergeMatches(snapshot.matches, incoming),
});

/** The latest known server copy of a report's Match: by id, or by position for a Match that was only Provisional. */
function serverCopy(snapshot: BracketSnapshot, r: QueuedReport): LiveMatch | undefined {
  const byId = isSyntheticMatchId(r.matchId) ? undefined : snapshot.matches.find((m) => m.id === r.matchId);
  // Positions repeat across Brackets: a report of another Bracket's Match is never matched by position.
  if (!sameBracket(snapshot, r.bracketId)) return byId;
  const key = positionKey(r.position);
  return byId ?? snapshot.matches.find((m) => positionKey(queuedPosition(m)) === key);
}

const samePeople = (m: LiveMatch, r: QueuedReport) =>
  m.participantAId === r.participantAId && m.participantBId === r.participantBId;

/** The server has this Match Completed with exactly the queued result: the report is done already. */
const alreadyHas = (m: LiveMatch, r: QueuedReport) => {
  const held = resultOf(m);
  return held !== null && samePeople(m, r) && sameQueuedResult(held, r.result);
};

const isNetworkFailure = (e: OperationFailure) => e.kind === "NetworkError" || e.kind === "TimeoutError";

export async function replayQueue(input: ReplayInput): Promise<ReplayResult> {
  const { send, loadMatch, onUpdate } = input;
  let snapshot = input.snapshot;
  let queue = input.queue.map((r) => ({ ...r }));
  const sent: string[] = [];
  const dependsOn = reportDependencies(snapshot, queue);

  const update = (id: string, patch: Partial<QueuedReport>) => {
    queue = queue.map((r) => (r.id === id ? { ...r, ...patch } : r));
    onUpdate?.(queue);
  };
  const finish = (outcome: ReplayResult["outcome"], reason?: "signedOut"): ReplayResult => ({
    outcome,
    ...(reason ? { reason } : {}),
    queue,
    snapshot,
    sent,
  });
  const statusOf = (id: string) => queue.find((r) => r.id === id)?.status;
  const conflict = (id: string, reason: string) => {
    queue = queue.map((r) => {
      if (r.id === id) return { ...r, status: "conflict" as const, conflictReason: reason };
      return r;
    });
    // The reports waiting on it are held at once, so the list shows why they aren't being sent.
    const held = new Set(dependentsOf(dependsOn, id, queue).map((d) => d.id));
    queue = queue.map((r) =>
      held.has(r.id) && (r.status === "queued" || r.status === "sending")
        ? { ...r, status: "blocked" as const, conflictReason: BLOCKED_BY_CONFLICT }
        : r,
    );
    onUpdate?.(queue);
  };
  /** Marks a report sent, and re-reads the Matches that depend on it: the server wrote them too. */
  const confirmed = (r: QueuedReport) => {
    sent.push(r.id);
    update(r.id, { status: "sent" });
  };

  for (const first of [...queue].sort(bySeq)) {
    const r = queue.find((q) => q.id === first.id)!;
    if (r.status !== "queued" && r.status !== "sending") continue;

    if (
      (dependsOn.get(r.id) ?? []).some((d) =>
        ["conflict", "blocked", "notAllowed"].includes(statusOf(d) ?? ""),
      )
    ) {
      update(r.id, { status: "blocked", conflictReason: BLOCKED_BY_CONFLICT });
      continue;
    }

    const match = serverCopy(snapshot, r);
    if (!match) {
      conflict(r.id, CHANGED_SINCE_QUEUED);
      continue;
    }
    if (!samePeople(match, r)) {
      conflict(r.id, `${CHANGED_SINCE_QUEUED} It has different Participants now.`);
      continue;
    }

    update(r.id, { status: "sending", matchId: match.id });
    const response = await send({
      tournamentId: snapshot.tournamentId,
      matchId: match.id,
      version: match.version,
      result: r.result,
      ...(r.resetCount ? { resetCount: r.resetCount } : {}),
    });

    if (response.ok) {
      snapshot = withMatches(snapshot, response.value.matches);
      confirmed(r);
      continue;
    }

    const { error } = response;
    if (isNetworkFailure(error)) {
      // Stop and keep the order. After a timeout the save may have landed: the next run's
      // lost-response check (a stale version or MATCH_NOT_READY, then the same result) catches it.
      update(r.id, { status: "queued" });
      return finish("offline");
    }
    if (error.kind === "SignedOutError") {
      update(r.id, { status: "queued" });
      return finish("paused", "signedOut");
    }
    if (error.kind === "ForbiddenError") {
      queue = queue.map((q) =>
        q.status === "queued" || q.status === "sending" || q.status === "blocked"
          ? { ...q, status: "notAllowed" as const }
          : q,
      );
      onUpdate?.(queue);
      return finish("notAllowed");
    }

    if (error.kind === "RuleViolationError" && error.rule === "TOURNAMENT_RESET") {
      update(r.id, { status: "queued" });
      return finish("reset");
    }

    const lostResponseCandidate =
      error.kind === "StaleMatchVersionError" ||
      (error.kind === "RuleViolationError" && error.rule === "MATCH_NOT_READY");
    if (!lostResponseCandidate) {
      conflict(r.id, failureMessage(error));
      continue;
    }

    let fresh: LiveMatch | null;
    try {
      fresh = await loadMatch(match.id);
    } catch {
      update(r.id, { status: "queued" });
      return finish("offline");
    }
    if (fresh) snapshot = withMatches(snapshot, [fresh]);
    if (fresh && alreadyHas(fresh, r)) {
      // Lost response (or the same result from elsewhere). The save also moved Participants into
      // later Matches, which `snapshot` doesn't have, so read those Matches again before their
      // reports are checked against them.
      confirmed(r);
      const later = dependentsOf(dependsOn, r.id, queue);
      try {
        for (const d of later) {
          const row = serverCopy(snapshot, d);
          const copy = row && (await loadMatch(row.id));
          if (copy) snapshot = withMatches(snapshot, [copy]);
        }
      } catch {
        return finish("offline");
      }
      continue;
    }
    conflict(r.id, failureMessage(error));
  }
  return finish("done");
}

export interface RecheckInput {
  snapshot: BracketSnapshot;
  /** The queue after the Conflict was resolved: its report discarded, or replaced by a correction. */
  queue: readonly QueuedReport[];
  loadMatch: (matchId: string) => Promise<LiveMatch | null>;
  onUpdate?: (queue: QueuedReport[]) => void;
}

/**
 * After a Conflict is resolved (spec §6.9): each held `blocked` report is checked again against
 * fresh server state. A report no other held report still holds goes back to `queued` if it still
 * fits, and becomes a `conflict` of its own if not. `offline` is true when the fresh read failed:
 * nothing changed and the caller tries again.
 *
 * The fresh read covers each blocked report's Match and every Match upstream of it, because the
 * engine derives a Match's Participants from the Matches it follows: a correction made online can
 * change any of them.
 */
export async function recheckAfterResolve(
  input: RecheckInput,
): Promise<{ queue: QueuedReport[]; snapshot: BracketSnapshot; offline: boolean }> {
  const { loadMatch, onUpdate } = input;
  const unchanged = { queue: [...input.queue], snapshot: input.snapshot, offline: true };
  const blocked = input.queue.filter((r) => r.status === "blocked");
  if (blocked.length === 0) return { queue: [...input.queue], snapshot: input.snapshot, offline: false };

  let snapshot = input.snapshot;
  const wanted = new Set<string>();
  for (const r of blocked) {
    for (const row of upstreamRows(snapshot, r)) wanted.add(row.id);
  }
  try {
    for (const id of wanted) {
      const fresh = await loadMatch(id);
      if (fresh) snapshot = withMatches(snapshot, [fresh]);
    }
  } catch {
    return unchanged;
  }

  const dependsOn = reportDependencies(snapshot, input.queue);
  const stillHeld = new Set(
    input.queue.filter((r) => r.status === "conflict" || r.status === "notAllowed").map((r) => r.id),
  );
  const resumed = [...input.queue].sort(bySeq).map((r) => {
    if (r.status !== "blocked") return r;
    if ((dependsOn.get(r.id) ?? []).some((d) => stillHeld.has(d))) {
      stillHeld.add(r.id);
      return r;
    }
    return { ...r, status: "queued" as const };
  });
  const queue = projectQueue(snapshot, resumed).queue;
  onUpdate?.(queue);
  return { queue, snapshot, offline: false };
}

/** The report's own Match and every Match upstream of it that the snapshot holds. */
function upstreamRows(snapshot: BracketSnapshot, r: QueuedReport): LiveMatch[] {
  // A round robin Match has nothing upstream: just its own row.
  if (!snapshot.running) {
    const own = serverCopy(snapshot, r);
    return own ? [own] : [];
  }
  const layout = new Map(snapshot.running.layout.matches.map((m) => [positionKey(m.position), m]));
  const reset = snapshot.running.layout.grandFinalsReset;
  if (reset) layout.set(positionKey(reset.position), reset);
  const rows = new Map(snapshot.matches.map((m) => [positionKey(queuedPosition(m)), m]));
  const seen = new Set<string>();
  const out: LiveMatch[] = [];
  const visit = (k: string) => {
    if (seen.has(k)) return;
    seen.add(k);
    const row = rows.get(k);
    if (row) out.push(row);
    const m = layout.get(k);
    if (!m) return;
    for (const s of [m.participantA, m.participantB]) if (s.kind !== "seed") visit(positionKey(s.of));
  };
  visit(positionKey(r.position));
  return out;
}
