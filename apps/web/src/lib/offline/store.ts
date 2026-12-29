import type { LiveMatch, LiveUpdateEvent } from "@tournamentarc/shared";
import type { ConnectionState } from "@/lib/live/use-live-tournament";
import type { ActionResult, LocalRejectionReason, OperationFailure } from "@/lib/operations/result";
import { retryDelay } from "./backoff";
import { mergeMatches, queuedPosition } from "./engine-state";
import {
  checkReport,
  discard as discardReports,
  editQueued,
  enqueue,
  previewDiscard,
  previewEdit,
} from "./enter";
import type { QueuePersistence } from "./persistence";
import { CHANGED_SINCE_QUEUED, projectQueue, type QueueProjection } from "./project";
import { recheckAfterResolve, removeSent, replayQueue } from "./replay";
import type { BracketSnapshot, QueuedReport, QueuedResult, ResetMarker, SendQueuedReport } from "./types";

// The offline-reporting store (ui-core §6.9, ADR-0003): the snapshot, the queue and everything that
// moves them, with no React in it. The `manage` provider holds one and renders from it through
// `useSyncExternalStore`, so the state survives the page re-rendering around it.
//
// The rules it keeps:
//   - What decides whether a report is sent or queued is `submitReport` (below).
//   - The projection is computed from (snapshot, queue) and never written anywhere but this store.
//   - While a replay runs the projection is held steady (the replay has its own copy of the snapshot,
//     which it updates as responses arrive); the sending statuses are drawn over it. Live events
//     that arrive meanwhile are applied once it ends.
//   - One run at a time: a request that arrives during a run is merged into one more run.
//   - The unconfirmed reports are saved on every change (persistence.ts) and restored by `load()`, but
//     only for the owner. Nothing is saved before the restore has been tried, so a page that mounts
//     with an empty queue never wipes the saved one.

export type Connection = ConnectionState;

export interface QueueOwner {
  id: string;
  name: string;
}

export interface OfflineDeps {
  tournamentId: string;
  loadSnapshot: () => Promise<ActionResult<BracketSnapshot | ResetMarker | null>>;
  send: SendQueuedReport;
  /** A fresh read of one Match. Rejects like a network call, and for a read that was refused. */
  loadMatch: (matchId: string) => Promise<LiveMatch | null>;
  /** Who owns the queue: the User signed in when the page mounted. Their id is checked before a paused queue resumes. */
  owner: QueueOwner;
  /** Who is signed in right now (`null` when nobody). Rejects like a network call. */
  currentUser: () => Promise<QueueOwner | null>;
  /** Where the queue is kept between page loads. Without it the queue lives in memory only. */
  persistence?: QueuePersistence;
  isOnline?: () => boolean;
  now?: () => number;
  /** In [0, 1), for the retry backoff's jitter. */
  random?: () => number;
  /** How long a send can take before it counts as lost (spec §6.8). */
  timeoutMs?: number;
}

export const DEFAULT_SEND_TIMEOUT_MS = 15_000;

export type SubmitOutcome =
  /** The server confirmed it. */
  | { kind: "saved" }
  /** Held in the queue, to be sent in order. Drawn as Provisional until it's confirmed. */
  | { kind: "queued" }
  /** Refused at once, never queued: an invalid Score, a Match that isn't Ready, or the server's rejection. */
  | { kind: "rejected"; error: OperationFailure };

export interface QueueCounts {
  /** Reports not yet confirmed: every status but `sent`. The counter chip's number. */
  notSent: number;
  queued: number;
  sending: number;
  sent: number;
  conflict: number;
  blocked: number;
  notAllowed: number;
}

export interface OfflineState {
  /** False until the snapshot is loaded, and for a Tournament that hasn't started: the feature is inert. */
  enabled: boolean;
  snapshot: BracketSnapshot | null;
  projection: QueueProjection | null;
  /** The queue with its statuses settled (Conflicts and Blocked reports marked), sending status drawn over it. */
  queue: QueuedReport[];
  counts: QueueCounts;
  /** The Live indicator's state, bridged from the page, with the device being offline winning over it. */
  connection: Connection;
  /** A report would go to the queue right now: offline, Reconnecting…, or the queue isn't empty. The button reads "Queue report". */
  wouldQueue: boolean;
  /**
   * Signed out: the queue waits for `resume()` after an in-page sign-in. `count` is how many it holds.
   * `otherUser` is set when someone other than `owner` signed in: nothing is sent as them.
   */
  paused: { reason: "signedOut"; count: number; owner: string; otherUser: boolean } | null;
  replaying: boolean;
  /** Set when the queue emptied after sending: `count` reports were sent. For the toast. */
  lastDrained: { count: number; at: number } | null;
  /** Set when reports were thrown away because the Tournament was reset since they were entered. */
  resetDiscarded: { count: number; at: number } | null;
  /** Every Pool of the Stage is complete in the projection while the queue holds reports: show "Next Stage starts once you're back online". */
  stageBoundaryReached: boolean;
  /** "Correct instead" on a Conflict: the screen opens the Match panel on `matchId`, then calls `clearCorrectionRequest`. */
  correctionRequest: { reportId: string; matchId: string } | null;
}

const emptyCounts: QueueCounts = {
  notSent: 0,
  queued: 0,
  sending: 0,
  sent: 0,
  conflict: 0,
  blocked: 0,
  notAllowed: 0,
};

const isNetworkFailure = (e: OperationFailure) => e.kind === "NetworkError" || e.kind === "TimeoutError";

/** A failure that retrying can't fix: the User has no access here, or the Tournament isn't there. The feature stays inert. */
const isFinalFailure = (e: OperationFailure) =>
  e.kind === "ForbiddenError" || e.kind === "SignedOutError" || e.kind === "NotFoundError";

/** Why a refused discard did nothing, shown by the queue list. */
export const BEING_SENT = "Reports are being sent. Try again in a moment.";

function countOf(queue: readonly QueuedReport[]): QueueCounts {
  const counts = { ...emptyCounts };
  for (const r of queue) counts[r.status]++;
  counts.notSent = queue.length - counts.sent;
  return counts;
}

/** Resolves with a TimeoutError result after `ms`, and with a NetworkError result if the call rejects. */
function sending<T>(call: () => Promise<ActionResult<T>>, ms: number): Promise<ActionResult<T>> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: { kind: "TimeoutError" } }), ms);
    call().then(
      (result) => {
        clearTimeout(timer);
        resolve(result);
      },
      () => {
        clearTimeout(timer);
        resolve({ ok: false, error: { kind: "NetworkError" } });
      },
    );
  });
}

function withTimeout<T>(call: () => Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    call().then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export function createOfflineStore(deps: OfflineDeps) {
  const now = deps.now ?? Date.now;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_SEND_TIMEOUT_MS;
  const isOnline = deps.isOnline ?? (() => typeof navigator === "undefined" || navigator.onLine !== false);

  // The truth the state is derived from.
  let snapshot: BracketSnapshot | null = null;
  let queue: QueuedReport[] = [];
  let bridged: ConnectionState = "connecting";
  let online = isOnline();
  let pausedFor: "signedOut" | null = null;
  let otherUser = false;
  let live: ReadonlyMap<string, QueuedReport["status"]> | null = null;
  let replaying = false;
  let lastDrained: OfflineState["lastDrained"] = null;
  let resetDiscarded: OfflineState["resetDiscarded"] = null;
  let sentSinceEmpty = 0;
  let needsRecheck = false;
  let correctionRequest: OfflineState["correctionRequest"] = null;

  // Persistence: the signature of what storage holds (so unchanged queues aren't rewritten), and
  // whether the restore has been tried. Writes are chained so they land in order.
  let savedSignature = "";
  let restoreTried = false;
  let writes: Promise<void> = Promise.resolve();

  // Between snapshot reads, Matches that live events changed: folded into the next snapshot.
  let buffer: { matches: LiveMatch[]; removed: Set<string> } | null = null;
  let discardedDuringReplay = new Set<string>();

  let projection: QueueProjection | null = null;
  let state: OfflineState;
  const listeners = new Set<() => void>();

  const connection = (): Connection => (online ? bridged : "offline");
  /** Whether a report goes to the queue instead of the server (spec §6.9: offline or Reconnecting…). */
  const offlineish = () => {
    const c = connection();
    return c === "offline" || c === "reconnecting";
  };
  const active = () => queue.filter((r) => r.status !== "sent");

  function derive() {
    projection = snapshot ? projectQueue(snapshot, queue) : null;
    // Hold what the projection settled (a Conflict stays a Conflict), but never write over `sent`.
    // While a replay runs the queue is the replay's to update, so it isn't settled here.
    if (projection && !replaying) {
      const settled = new Map(projection.queue.map((r) => [r.id, r]));
      queue = queue.map((r) => settled.get(r.id) ?? r);
    }
  }

  /** The queue as the screen shows it: while a replay runs, its statuses (Sending, Conflict, Blocked) are drawn over the store's. */
  const shownQueue = () =>
    live ? queue.map((r) => (live!.has(r.id) ? { ...r, status: live!.get(r.id)! } : r)) : queue;

  /** What is worth keeping: everything the server hasn't confirmed. A report mid-send is saved as queued. */
  const unconfirmed = (): QueuedReport[] =>
    queue
      .filter((r) => r.status !== "sent")
      .map((r) => (r.status === "sending" ? { ...r, status: "queued" as const } : r));

  /** Writes the queue (or removes the record when it's empty) if it differs from what is saved. */
  function persist() {
    if (!deps.persistence || !restoreTried) return;
    const kept = unconfirmed();
    const signature = kept.length === 0 ? "" : JSON.stringify(kept);
    if (signature === savedSignature) return;
    savedSignature = signature;
    const persistence = deps.persistence;
    const record =
      kept.length === 0
        ? null
        : { tournamentId: deps.tournamentId, owner: deps.owner, queue: kept, savedAt: now() };
    writes = writes.then(() => persistence.save(record));
  }

  function publish() {
    persist();
    const shown = shownQueue();
    const counts = countOf(shown);
    state = {
      enabled: snapshot !== null,
      snapshot,
      projection,
      queue: shown,
      counts,
      connection: connection(),
      wouldQueue: offlineish() || counts.notSent > 0,
      paused: pausedFor
        ? { reason: pausedFor, count: counts.notSent, owner: deps.owner.name, otherUser }
        : null,
      replaying,
      lastDrained,
      resetDiscarded,
      stageBoundaryReached: (projection?.stageBoundaryReached ?? false) && counts.notSent > 0,
      correctionRequest,
    };
    for (const listener of [...listeners]) listener();
  }

  function recompute() {
    derive();
    checkDrained();
    publish();
  }

  /** The queue emptied after reports were sent: say how many, once. */
  function checkDrained() {
    if (replaying || active().length > 0 || sentSinceEmpty === 0) return;
    lastDrained = { count: sentSinceEmpty, at: now() };
    sentSinceEmpty = 0;
    queue = [];
  }

  // --- Reading the server ---------------------------------------------------------------

  /** Throws away the reports entered before reset number `resetCount`: their Matches are gone. */
  function discardReset(resetCount: number) {
    const stale = active().filter((r) => (r.resetCount ?? 0) < resetCount);
    if (stale.length === 0) return;
    queue = queue.filter((r) => !stale.includes(r));
    resetDiscarded = { count: stale.length, at: now() };
    correctionRequest = null;
    needsRecheck = false;
  }

  /** Folds buffered live changes into `base`, which was read or produced meanwhile. */
  function withBuffered(base: BracketSnapshot): BracketSnapshot {
    if (!buffer) return base;
    const matches = mergeMatches(base.matches, buffer.matches).filter((m) => !buffer!.removed.has(m.id));
    return { ...base, matches };
  }

  function applyMatches(incoming: readonly LiveMatch[], removed: readonly string[] = []) {
    if (!snapshot) return;
    if (buffer) {
      buffer.matches.push(...incoming);
      removed.forEach((id) => buffer!.removed.add(id));
    }
    // A replay owns the queue and snapshot until it ends; what arrives meanwhile is buffered above.
    if (replaying) return;
    const gone = new Set(removed);
    snapshot = {
      ...snapshot,
      matches: mergeMatches(snapshot.matches, incoming).filter((m) => !gone.has(m.id)),
    };
    recompute();
  }

  /** Whether the last refetch failed, so the retry must read the snapshot again before sending on top of it. */
  let refetchFailed = false;

  /** Returns whether the snapshot was read. A failure schedules a retry unless it's one retrying can't fix. */
  async function fetchSnapshot(): Promise<boolean> {
    buffer = { matches: [], removed: new Set() };
    let result: ActionResult<BracketSnapshot | ResetMarker | null>;
    try {
      result = await withTimeout(deps.loadSnapshot, timeoutMs);
    } catch {
      result = { ok: false, error: { kind: "NetworkError" } };
    }
    const read = result.ok ? result.value : null;
    // A reset Tournament with no Matches reads as just its reset count.
    const folded = read && "matches" in read ? withBuffered(read) : null;
    buffer = null;
    if (!result.ok && result.error.kind === "NotFoundError") {
      // The Tournament is gone (or no longer visible to this User): what was queued for it can't be sent.
      queue = [];
      snapshot = null;
      recompute();
    }
    if (!result.ok) {
      refetchFailed = true;
      // Any other failure (an unexpected server error, say) may pass too: leaving the feature inert
      // until a reload would lose the queue's safety net for the whole session.
      if (!isFinalFailure(result.error)) scheduleRetry();
      return false;
    }
    refetchFailed = false;
    attempt = 0;
    snapshot = folded;
    if (read) discardReset(read.resetCount ?? 0);
    recompute();
    return true;
  }

  // --- Sending --------------------------------------------------------------------------

  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let want: { refetch: boolean; force: boolean } | null = null;
  let running = false;
  let waiters: (() => void)[] = [];

  const clearRetry = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  /** Retry on a backoff: the fallback when neither the Live indicator nor `online` fires. */
  function scheduleRetry() {
    clearRetry();
    timer = setTimeout(
      () => {
        timer = null;
        void request({ refetch: snapshot === null || refetchFailed, force: true });
      },
      retryDelay(attempt++, deps.random),
    );
  }

  /**
   * Fetch the snapshot and/or send the queue, one run at a time. `force` sends even though the Live
   * indicator hasn't caught up, as when the browser says it's online or the retry timer fires.
   */
  function request(options: { refetch?: boolean; force?: boolean } = {}): Promise<void> {
    want = {
      refetch: (want?.refetch ?? false) || (options.refetch ?? false),
      force: (want?.force ?? false) || (options.force ?? false),
    };
    if (!running) void run();
    return idle();
  }

  /** Settles when the current run (and any run requested meanwhile) has finished. */
  function idle(): Promise<void> {
    return running ? new Promise((resolve) => waiters.push(resolve)) : Promise.resolve();
  }

  async function run() {
    running = true;
    try {
      while (want) {
        const current = want;
        want = null;
        // The queue is sent on top of the replaced snapshot (§6.9). If it couldn't be read, sending
        // on the stale one could turn a report into a spurious Conflict: wait for the retry instead.
        if (current.refetch && !(await fetchSnapshot())) continue;
        await replayOnce(current.force);
      }
    } finally {
      running = false;
      const done = waiters;
      waiters = [];
      done.forEach((resolve) => resolve());
    }
  }

  const canSend = (force: boolean) => online && (force || !offlineish());

  async function replayOnce(force: boolean): Promise<void> {
    if (!snapshot || pausedFor || !canSend(force)) return;

    if (needsRecheck) {
      const rechecked = await recheckAfterResolve({
        snapshot,
        queue,
        loadMatch: (id) => withTimeout(() => deps.loadMatch(id), timeoutMs),
      });
      if (rechecked.offline) return scheduleRetry();
      needsRecheck = false;
      snapshot = rechecked.snapshot;
      queue = rechecked.queue;
      recompute();
    }
    if (!queue.some((r) => r.status === "queued" || r.status === "sending")) return;

    const startedWith = new Set(queue.map((r) => r.id));
    replaying = true;
    buffer = { matches: [], removed: new Set() };
    discardedDuringReplay = new Set();
    publish();

    const result = await replayQueue({
      snapshot,
      queue,
      send: (input) => sending(() => deps.send(input), timeoutMs),
      loadMatch: (id) => withTimeout(() => deps.loadMatch(id), timeoutMs),
      onUpdate: (q) => {
        live = new Map(q.map((r) => [r.id, r.status]));
        publish();
      },
    });

    sentSinceEmpty += result.sent.length;
    const added = queue.filter((r) => !startedWith.has(r.id));
    snapshot = withBuffered(result.snapshot);
    queue = [...removeSent(result.queue).filter((r) => !discardedDuringReplay.has(r.id)), ...added];
    buffer = null;
    live = null;
    replaying = false;
    if (result.outcome === "paused") pausedFor = result.reason ?? "signedOut";
    recompute();

    // Another run reads the snapshot again, which discards what the reset left behind.
    if (result.outcome === "reset") void request({ refetch: true, force });
    else if (result.outcome === "offline") scheduleRetry();
    else if (result.outcome === "done") attempt = 0;
  }

  // --- Entering reports ------------------------------------------------------------------

  /** Refused on this device: not a server rule, so it isn't dressed up as one. */
  const rejection = (reason: LocalRejectionReason, message: string): SubmitOutcome => ({
    kind: "rejected",
    error: { kind: "LocalRejection", reason, message },
  });

  /** Validate on the projection and put the report at the end of the queue. */
  function enter(matchId: string, result: QueuedResult): SubmitOutcome {
    if (!snapshot || !projection) return rejection("notLoaded", "Offline reporting isn't ready yet.");
    const match = projection.matches.find((m) => m.id === matchId);
    if (!match?.participantAId || !match.participantBId) {
      return rejection("notReady", `${CHANGED_SINCE_QUEUED} It isn't ready for a result.`);
    }
    const report = {
      matchId,
      position: queuedPosition(match),
      bracketId: snapshot.bracketId,
      ...(snapshot.resetCount ? { resetCount: snapshot.resetCount } : {}),
      participantAId: match.participantAId,
      participantBId: match.participantBId,
      result,
    };
    const verdict = checkReport(snapshot, queue, report);
    if (!verdict.ok) return rejection(verdict.reason, verdict.message);
    queue = enqueue(queue, report);
    recompute();
    return { kind: "queued" };
  }

  /**
   * Reports a result or DQ in a Match (spec §6.8, §6.9). Queues it when the device is offline or the
   * Live indicator says Reconnecting…, and whenever the queue isn't empty (reports go in order).
   * Otherwise it tries the server: a network failure or timeout falls back to the queue (a save that
   * did land is caught by replay's lost-response check), while a server rejection is returned and
   * never queued. `version` is the Match's `version` as the screen showed it.
   */
  async function submitReport(input: {
    matchId: string;
    result: QueuedResult;
    version: number;
  }): Promise<SubmitOutcome> {
    const { matchId, result, version } = input;
    if (snapshot && (active().length > 0 || offlineish())) {
      const outcome = enter(matchId, result);
      if (outcome.kind === "queued") void request({ force: false });
      return outcome;
    }

    const response = await sending(
      () =>
        deps.send({
          tournamentId: deps.tournamentId,
          matchId,
          version,
          result,
          ...(snapshot?.resetCount ? { resetCount: snapshot.resetCount } : {}),
        }),
      timeoutMs,
    );
    if (response.ok) {
      applyMatches(response.value.matches);
      return { kind: "saved" };
    }
    if (isNetworkFailure(response.error) && snapshot) {
      const outcome = enter(matchId, result);
      if (outcome.kind === "queued") scheduleRetry();
      return outcome;
    }
    const { error } = response;
    if (error.kind === "RuleViolationError" && error.rule === "TOURNAMENT_RESET") {
      void request({ refetch: true });
    }
    return { kind: "rejected", error };
  }

  // --- Editing the queue -----------------------------------------------------------------

  function edit(id: string, result: QueuedResult) {
    if (!snapshot || replaying) {
      return { ok: false as const, message: BEING_SENT, cleared: [] };
    }
    const outcome = editQueued(snapshot, queue, id, result);
    if (outcome.ok) {
      queue = outcome.queue;
      recompute();
    }
    return outcome;
  }

  /**
   * Decides on the status the screen shows (`shownQueue`), so a report listed as a Conflict mid-run
   * can be discarded even though the store's own copy still says `queued`. Whatever goes is also
   * remembered in `discardedDuringReplay`, so the run's end doesn't put it back.
   */
  function discard(id: string): { removed: QueuedReport[]; refused?: string } {
    const shown = shownQueue();
    const report = shown.find((r) => r.id === id);
    if (!snapshot || !report) return { removed: [] };
    // A report that's waiting to be sent can't be taken out from under a run that is sending the queue.
    if (replaying && (report.status === "queued" || report.status === "sending")) {
      return { removed: [], refused: BEING_SENT };
    }
    const out = discardReports(snapshot, shown, id);
    const gone = new Set(out.removed.map((r) => r.id));
    gone.forEach((g) => discardedDuringReplay.add(g));
    queue = queue.filter((r) => !gone.has(r.id));
    // A resolved Conflict frees the reports it held: check them against fresh server state, then send.
    if (report.status === "conflict") needsRecheck = true;
    recompute();
    if (needsRecheck) void request({ force: false });
    return { removed: out.removed };
  }

  /** "Correct instead?" saved a correction for this Match: any Conflict on it is resolved. */
  function correctionSaved(matchId: string) {
    const conflict = queue.find((r) => r.matchId === matchId && r.status === "conflict");
    if (conflict) discard(conflict.id);
  }

  // --- The page ---------------------------------------------------------------------------

  function reportEvent(event: LiveUpdateEvent) {
    if (event.type === "match.updated") {
      applyMatches(event.removed ? [] : [event.match], event.removed ? [event.match.id] : []);
      return;
    }
    // A Stage started, a DQ from the Tournament or a rename: more than Matches changed, so read it all again.
    if (event.type !== "pool.completed") void request({ refetch: true, force: false });
  }

  function reportConnection(next: ConnectionState) {
    if (next === bridged) return;
    bridged = next;
    publish();
  }

  /** The Live indicator joined the room (again): replace the snapshot, then send the queue on top of it. */
  function reportResync() {
    attempt = 0;
    clearRetry();
    void request({ refetch: true, force: false });
  }

  function setOnline(next: boolean) {
    if (next === online) return;
    online = next;
    publish();
    // The browser says the network is back: try now, whether or not the Live indicator has caught up.
    if (next) {
      attempt = 0;
      clearRetry();
      void request({ refetch: true, force: true });
    }
  }

  /** Attach to the window. Returns what undoes it. */
  function start(): () => void {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    online = isOnline();
    publish();
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
      clearRetry();
    };
  }

  /**
   * Brings back the queue saved on this device, if it is this User's: the owner's id is checked here
   * as well as in the storage key, so a record for anyone else is never loaded or shown, and stays
   * stored. Reports that were mid-send come back as queued; replay's lost-response check settles them.
   */
  async function restore() {
    if (restoreTried) return;
    let stored: Awaited<ReturnType<QueuePersistence["load"]>> = null;
    try {
      stored = (await deps.persistence?.load()) ?? null;
    } catch {
      // An unreadable store reads as empty.
    }
    restoreTried = true;
    if (!stored || stored.tournamentId !== deps.tournamentId || stored.owner.id !== deps.owner.id) {
      // Nothing saved, or someone else's: leave it, and write only this User's queue from here on.
      return;
    }
    if (queue.length === 0 && stored.queue.length > 0) {
      queue = stored.queue.map((r) => (r.status === "sending" ? { ...r, status: "queued" as const } : r));
      savedSignature = JSON.stringify(unconfirmed());
      recompute();
    }
  }

  /** Restores the saved queue, then loads the snapshot (for a started Tournament) and sends what's waiting. */
  async function load(): Promise<void> {
    await restore();
    return request({ refetch: true, force: false });
  }

  /** The signed-out pause ends after an in-page sign-in: send the queue again. */
  async function resume() {
    if (pausedFor && !(await signedInAsOwner())) return;
    pausedFor = null;
    otherUser = false;
    attempt = 0;
    publish();
    return request({ force: true });
  }

  /**
   * Whether the queue's owner is the one signed in now. Anyone else, nobody, or a failed check keeps
   * the queue paused (a different User must never send the owner's reports as themselves).
   */
  async function signedInAsOwner(): Promise<boolean> {
    let current: QueueOwner | null = null;
    try {
      current = await deps.currentUser();
    } catch {
      // Can't tell: stay paused.
    }
    const other = current !== null && current.id !== deps.owner.id;
    if (other !== otherUser) {
      otherUser = other;
      publish();
    }
    return current?.id === deps.owner.id;
  }

  /** "Send now": skips the wait for the backoff timer and for the Live indicator. */
  async function sendNow() {
    if (pausedFor && !(await signedInAsOwner())) return;
    pausedFor = null;
    otherUser = false;
    clearRetry();
    publish();
    return request({ force: true });
  }

  derive();
  publish();

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start,
    load,
    submitReport,
    previewEdit: (id: string, result: QueuedResult) =>
      snapshot ? previewEdit(snapshot, queue, id, result) : [],
    edit,
    previewDiscard: (id: string) => (snapshot ? previewDiscard(snapshot, shownQueue(), id) : []),
    discard,
    correctionSaved,
    requestCorrection(reportId: string) {
      const report = queue.find((r) => r.id === reportId);
      if (!report) return;
      correctionRequest = { reportId, matchId: report.matchId };
      publish();
    },
    clearCorrectionRequest() {
      if (!correctionRequest) return;
      correctionRequest = null;
      publish();
    },
    resume,
    sendNow,
    reportConnection,
    reportEvent,
    reportResync,
    /** Settles when the current run (and any run requested meanwhile) has finished. Tests await it. */
    idle,
    /** Settles when every write to persistence so far has finished. Tests await it. */
    saved: () => writes,
  };
}

export type OfflineStore = ReturnType<typeof createOfflineStore>;
