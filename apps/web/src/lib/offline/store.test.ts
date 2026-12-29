// @vitest-environment jsdom
import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OperationFailure } from "@/lib/operations/result";
import { createOfflineStore, type OfflineStore } from "./store";
import {
  FakeServer,
  aWins,
  bWins,
  dq,
  makeSnapshot,
  played,
  rowAt,
  stageOf,
  winnersAt,
  type Fault,
} from "./testing";
import type { BracketSnapshot, SendQueuedReport } from "./types";

const OWNER = { id: "u1", name: "Alice" };
/** Who the fake session says is signed in now. */
const signedIn: { user: { id: string; name: string } | null } = { user: OWNER };

const network: Fault = { before: { kind: "NetworkError" } };
const timeout: Fault = { before: { kind: "TimeoutError" } };

interface Options {
  snapshot?: BracketSnapshot;
  online?: boolean;
}

async function setup({ snapshot = makeSnapshot({ seeds: 8 }), online = true }: Options = {}) {
  const server = new FakeServer(snapshot);
  const state = { online };
  const send = vi.fn<SendQueuedReport>(server.send);
  const loadSnapshot = vi.fn(async () => ({ ok: true as const, value: server.fetch() }));
  const store = createOfflineStore({
    tournamentId: "t1",
    owner: OWNER,
    currentUser: async () => signedIn.user,
    loadSnapshot,
    send,
    loadMatch: server.loadMatch,
    isOnline: () => state.online,
    now: () => 1_000,
    random: () => 0,
  });
  store.reportConnection("live");
  await store.load();
  await store.idle();
  const id = (
    position: Parameters<typeof winnersAt>[0] extends number ? ReturnType<typeof winnersAt> : never,
  ) => rowAt(store.getState().projection!.matches, position).id;
  const report = (position: ReturnType<typeof winnersAt>, result = aWins) =>
    store.submitReport({ matchId: id(position), result, version: 1 });
  return { server, store, state, send, loadSnapshot, id, report };
}

const goOffline = (store: OfflineStore) => store.reportConnection("reconnecting");
const statuses = (store: OfflineStore) =>
  Object.fromEntries(store.getState().queue.map((r) => [r.id, r.status]));

beforeEach(() => {
  signedIn.user = OWNER;
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("loading", () => {
  it("is inert until a snapshot arrives, and for a Tournament without one", async () => {
    const store = createOfflineStore({
      tournamentId: "t1",
      owner: OWNER,
      currentUser: async () => signedIn.user,
      loadSnapshot: async () => ({ ok: true, value: null }),
      send: vi.fn(),
      loadMatch: async () => null,
      isOnline: () => true,
    });
    expect(store.getState().enabled).toBe(false);
    await store.load();
    expect(store.getState().enabled).toBe(false);
    expect(store.getState().projection).toBeNull();
  });

  function failingLoad(first: OperationFailure) {
    const server = new FakeServer(makeSnapshot({ seeds: 8 }));
    const loadSnapshot = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: first })
      .mockImplementation(async () => ({ ok: true, value: server.fetch() }));
    const store = createOfflineStore({
      tournamentId: "t1",
      owner: OWNER,
      currentUser: async () => signedIn.user,
      loadSnapshot,
      send: server.send,
      loadMatch: server.loadMatch,
      isOnline: () => true,
      random: () => 0,
    });
    store.reportConnection("live");
    return { store, loadSnapshot };
  }

  it("retries a failed first load on the backoff, whatever the failure", async () => {
    const { store, loadSnapshot } = failingLoad({ kind: "UnexpectedError" });
    await store.load();
    expect(store.getState().enabled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    await store.idle();
    expect(loadSnapshot).toHaveBeenCalledTimes(2);
    expect(store.getState().enabled).toBe(true);
  });

  it.each([
    { kind: "ForbiddenError", required: "ORGANIZER" },
    { kind: "SignedOutError" },
    { kind: "NotFoundError", entity: "Tournament", id: "t1" },
  ] as OperationFailure[])("stays inert, without retrying, after $kind", async (failure) => {
    const { store, loadSnapshot } = failingLoad(failure);
    await store.load();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(loadSnapshot).toHaveBeenCalledTimes(1);
    expect(store.getState().enabled).toBe(false);
  });

  it("holds the snapshot and an empty projection", async () => {
    const { store } = await setup();
    const s = store.getState();
    expect(s.enabled).toBe(true);
    expect(s.queue).toEqual([]);
    expect(s.projection!.matches).toEqual(s.snapshot!.matches);
  });
});

describe("entering a report: queue or send", () => {
  it("sends online and confirms, folding the response in", async () => {
    const { store, server, report } = await setup();
    expect(await report(winnersAt(1, 1))).toEqual({ kind: "saved" });
    expect(server.calls).toHaveLength(1);
    expect(store.getState().queue).toEqual([]);
    expect(rowAt(store.getState().snapshot!.matches, winnersAt(1, 1)).status).toBe("COMPLETED");
  });

  it("queues at once while the Live indicator says Reconnecting…", async () => {
    const { store, server, report } = await setup();
    goOffline(store);
    expect(await report(winnersAt(1, 1))).toEqual({ kind: "queued" });
    expect(server.calls).toHaveLength(0);
    expect(store.getState().queue.map((r) => r.status)).toEqual(["queued"]);
  });

  it("queues while the device is offline, whatever the Live indicator says", async () => {
    const { store, state, server, report } = await setup();
    state.online = false;
    window.dispatchEvent(new Event("offline"));
    const stop = store.start();
    state.online = false;
    window.dispatchEvent(new Event("offline"));
    expect(store.getState().connection).toBe("offline");
    expect(await report(winnersAt(1, 1))).toEqual({ kind: "queued" });
    expect(server.calls).toHaveLength(0);
    stop();
  });

  it("queues every report, in order, while the queue isn't empty — even when the connection looks fine", async () => {
    const { store, server, report } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    store.reportConnection("live");
    // Online again: the next report still goes through the queue, and both are sent in order.
    expect(await report(winnersAt(1, 2))).toEqual({ kind: "queued" });
    await store.idle();
    expect(server.calls.map((c) => c.matchId)).toEqual([
      server.at(winnersAt(1, 1)).id,
      server.at(winnersAt(1, 2)).id,
    ]);
    expect(store.getState().queue).toEqual([]);
  });

  it("queues after a network failure or a timeout, and retries on the backoff", async () => {
    for (const fault of [network, timeout]) {
      const { store, server, report } = await setup();
      server.faults.push(fault);
      expect(await report(winnersAt(1, 1))).toEqual({ kind: "queued" });
      expect(store.getState().queue).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(2_000);
      await store.idle();
      expect(store.getState().queue).toEqual([]);
      expect(server.at(winnersAt(1, 1)).status).toBe("COMPLETED");
    }
  });

  it("treats a send that never answers as a timeout", async () => {
    const { store, server, report } = await setup();
    const real = server.send;
    let first = true;
    const hang: SendQueuedReport = (input) => {
      if (first) {
        first = false;
        return new Promise(() => {});
      }
      return real(input);
    };
    const hung = createOfflineStore({
      tournamentId: "t1",
      owner: OWNER,
      currentUser: async () => signedIn.user,
      loadSnapshot: async () => ({ ok: true, value: server.fetch() }),
      send: hang,
      loadMatch: server.loadMatch,
      isOnline: () => true,
      random: () => 0,
    });
    await hung.load();
    const pending = hung.submitReport({
      matchId: rowAt(hung.getState().snapshot!.matches, winnersAt(1, 1)).id,
      result: aWins,
      version: 1,
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await pending).toEqual({ kind: "queued" });
    void store;
    void report;
  });

  it("returns a server rejection and never queues it", async () => {
    const { store, server, report } = await setup();
    server.faults.push({ before: { kind: "StaleMatchVersionError", matchId: "x", currentVersion: 5 } });
    const outcome = await report(winnersAt(1, 1));
    expect(outcome).toMatchObject({ kind: "rejected", error: { kind: "StaleMatchVersionError" } });
    expect(store.getState().queue).toEqual([]);
  });

  it("shows an invalid Score at once when offline and never queues it, as a local rejection", async () => {
    const { store, report } = await setup();
    goOffline(store);
    const outcome = await report(winnersAt(1, 1), played(1, 1));
    expect(outcome).toMatchObject({
      kind: "rejected",
      error: { kind: "LocalRejection", reason: "invalidScore" },
    });
    expect(store.getState().queue).toEqual([]);
  });

  it("refuses to queue a Match that isn't Ready, as not ready", async () => {
    const { store, id } = await setup();
    goOffline(store);
    const outcome = await store.submitReport({ matchId: id(winnersAt(2, 1)), result: aWins, version: 1 });
    expect(outcome).toMatchObject({
      kind: "rejected",
      error: { kind: "LocalRejection", reason: "notReady" },
    });
  });

  it("refuses a DQ of someone who isn't in the Match, as not in the Match", async () => {
    const { store, id } = await setup();
    goOffline(store);
    const outcome = await store.submitReport({
      matchId: id(winnersAt(1, 1)),
      // A seeded Participant, but of another Match.
      result: {
        outcome: "DQ",
        dqParticipantId: rowAt(store.getState().snapshot!.matches, winnersAt(1, 2)).participantAId!,
      },
      version: 1,
    });
    expect(outcome).toMatchObject({
      kind: "rejected",
      error: { kind: "LocalRejection", reason: "notInMatch" },
    });
  });

  it("queues a DQ the same way", async () => {
    const { store, report } = await setup();
    goOffline(store);
    const projected = rowAt(store.getState().projection!.matches, winnersAt(1, 1));
    expect(await report(winnersAt(1, 1), dq(projected.participantAId!))).toEqual({ kind: "queued" });
    expect(store.getState().queue[0]!.result.outcome).toBe("DQ");
  });

  it("makes the next Round's Match reportable from the projection (chains)", async () => {
    const { store, report, id } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    await report(winnersAt(1, 2));
    const next = rowAt(store.getState().projection!.matches, winnersAt(2, 1));
    expect(next.status).toBe("READY");
    expect(await store.submitReport({ matchId: id(winnersAt(2, 1)), result: aWins, version: 1 })).toEqual({
      kind: "queued",
    });
    expect(store.getState().projection!.provisionalMatchIds.size).toBeGreaterThanOrEqual(3);
  });
});

describe("live events and resyncs", () => {
  it("applies a live event, projects again, and turns a report that no longer fits into a Conflict at once", async () => {
    const { store, server, report } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    // Another Organizer reports the same Match with the other winner.
    const written = server.external(winnersAt(1, 1), bWins);
    for (const match of written) {
      store.reportEvent({ type: "match.updated", tournamentId: "t1", removed: false, match });
    }
    const [queued] = store.getState().queue;
    expect(queued!.status).toBe("conflict");
    expect(queued!.conflictReason).toContain("changed since");
  });

  it("keeps the highest version when events arrive out of order", async () => {
    const { store, server } = await setup();
    const [newer] = server.external(winnersAt(1, 1), aWins);
    const older = { ...newer!, version: 1, status: "READY" as const };
    store.reportEvent({ type: "match.updated", tournamentId: "t1", removed: false, match: newer! });
    store.reportEvent({ type: "match.updated", tournamentId: "t1", removed: false, match: older });
    expect(rowAt(store.getState().snapshot!.matches, winnersAt(1, 1)).version).toBe(newer!.version);
  });

  it("drops a Match a removed event names", async () => {
    const { store } = await setup();
    const row = rowAt(store.getState().snapshot!.matches, winnersAt(1, 1));
    store.reportEvent({ type: "match.updated", tournamentId: "t1", removed: true, match: row });
    expect(store.getState().snapshot!.matches.find((m) => m.id === row.id)).toBeUndefined();
  });

  it("replaces the snapshot on a resync and sends the queue on top of it", async () => {
    const { store, server, report, loadSnapshot } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    server.external(winnersAt(1, 2), aWins);
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(loadSnapshot).toHaveBeenCalledTimes(2);
    expect(rowAt(store.getState().snapshot!.matches, winnersAt(1, 2)).status).toBe("COMPLETED");
    expect(store.getState().queue).toEqual([]);
    expect(server.at(winnersAt(1, 1)).status).toBe("COMPLETED");
  });

  it("does not send on a stale snapshot when the refetch fails: it waits for the retry, which reads first", async () => {
    const { store, server, loadSnapshot, report } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    loadSnapshot.mockRejectedValueOnce(new Error("offline"));
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(server.calls).toHaveLength(0);
    expect(store.getState().queue.map((r) => r.status)).toEqual(["queued"]);

    await vi.advanceTimersByTimeAsync(1_000);
    await store.idle();
    // The retry read the snapshot again, then sent on top of it.
    expect(loadSnapshot).toHaveBeenCalledTimes(3);
    expect(server.calls).toHaveLength(1);
    expect(store.getState().queue).toEqual([]);
  });

  it("reads the snapshot again for events that aren't about Matches", async () => {
    const { store, loadSnapshot } = await setup();
    const event: LiveUpdateEvent = {
      type: "tournament.updated",
      tournamentId: "t1",
      nameRoundsFrom: "OFF",
    };
    store.reportEvent(event);
    await store.idle();
    expect(loadSnapshot).toHaveBeenCalledTimes(2);
  });
});

describe("sending", () => {
  async function queued(count = 2) {
    const ctx = await setup();
    goOffline(ctx.store);
    const positions = [winnersAt(1, 1), winnersAt(1, 2), winnersAt(2, 1)];
    for (const p of positions.slice(0, count)) await ctx.report(p);
    return ctx;
  }

  it("starts on the browser's online event, even before the Live indicator catches up", async () => {
    const { store, server, state } = await queued();
    const stop = store.start();
    state.online = false;
    window.dispatchEvent(new Event("offline"));
    state.online = true;
    window.dispatchEvent(new Event("online"));
    await store.idle();
    expect(server.calls).toHaveLength(2);
    expect(store.getState().queue).toEqual([]);
    stop();
  });

  it("starts when the Live indicator reconnects and resyncs", async () => {
    const { store, server } = await queued();
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(server.calls).toHaveLength(2);
  });

  it("retries on a backoff after the connection fails mid-send, and keeps the order", async () => {
    const { store, server } = await queued();
    server.faults.push(null, network);
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(server.calls).toHaveLength(2);
    expect(store.getState().queue.map((r) => r.status)).toEqual(["queued"]);
    // The first retry waits at least half of 2s, with the test's zero jitter exactly 1s.
    await vi.advanceTimersByTimeAsync(999);
    expect(server.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await store.idle();
    expect(server.calls).toHaveLength(3);
    expect(store.getState().queue).toEqual([]);
  });

  it("backs off further after each failure", async () => {
    const { store, server } = await queued(1);
    server.faults.push(network, network, network);
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    await vi.advanceTimersByTimeAsync(1_000);
    await store.idle();
    // The second wait is 2s (4s halved by zero jitter), not 1s.
    await vi.advanceTimersByTimeAsync(1_999);
    expect(server.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await store.idle();
    expect(server.calls).toHaveLength(3);
  });

  it("never runs two sends at once", async () => {
    const ctx = await queued();
    let inFlight = 0;
    let most = 0;
    const real = ctx.server.send;
    ctx.send.mockImplementation(async (input) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await Promise.resolve();
      const out = await real(input);
      inFlight--;
      return out;
    });
    const stop = ctx.store.start();
    ctx.store.reportConnection("live");
    ctx.store.reportResync();
    window.dispatchEvent(new Event("online"));
    ctx.store.reportResync();
    void ctx.store.sendNow();
    await ctx.store.idle();
    expect(most).toBe(1);
    expect(ctx.server.calls).toHaveLength(2);
    stop();
  });

  it("counts what was sent, then drops the sent reports and says so once", async () => {
    const { store } = await queued(3);
    expect(store.getState().lastDrained).toBeNull();
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(store.getState().queue).toEqual([]);
    expect(store.getState().lastDrained).toEqual({ count: 3, at: 1_000 });
  });

  it("shows each report as sending while it goes", async () => {
    const ctx = await queued();
    const seen: string[][] = [];
    ctx.store.subscribe(() => seen.push(ctx.store.getState().queue.map((r) => r.status)));
    ctx.store.reportConnection("live");
    ctx.store.reportResync();
    await ctx.store.idle();
    expect(seen.some((s) => s.includes("sending"))).toBe(true);
    expect(seen.some((s) => s.every((x) => x === "sent"))).toBe(true);
  });

  it("holds the projection steady while it sends: a chained Match stays Ready on screen", async () => {
    const ctx = await queued(3);
    const observed: string[] = [];
    ctx.store.subscribe(() => {
      const m = ctx.store.getState().projection?.matches;
      if (m) observed.push(rowAt(m, winnersAt(2, 1)).status);
    });
    ctx.store.reportConnection("live");
    ctx.store.reportResync();
    await ctx.store.idle();
    // Never flickered back to Pending, and ends confirmed.
    expect(observed.filter((s) => s === "PENDING")).toEqual([]);
    expect(ctx.store.getState().queue).toEqual([]);
  });

  it("keeps a report entered while sending, and sends it too", async () => {
    const ctx = await queued(1);
    const real = ctx.server.send;
    let entered = false;
    ctx.send.mockImplementation(async (input) => {
      const out = await real(input);
      if (!entered) {
        entered = true;
        await ctx.store.submitReport({
          matchId: ctx.id(winnersAt(1, 3)),
          result: aWins,
          version: 1,
        });
      }
      return out;
    });
    ctx.store.reportConnection("live");
    ctx.store.reportResync();
    await ctx.store.idle();
    expect(ctx.server.at(winnersAt(1, 3)).status).toBe("COMPLETED");
    expect(ctx.store.getState().queue).toEqual([]);
  });

  it("pauses when signed out and resumes after an in-page sign-in", async () => {
    const { store, server } = await queued();
    server.faults.push({ before: { kind: "SignedOutError" } });
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(store.getState().paused).toEqual({
      reason: "signedOut",
      count: 2,
      owner: "Alice",
      otherUser: false,
    });
    expect(statuses(store)).toEqual(expect.objectContaining({}));
    expect(store.getState().queue.every((r) => r.status === "queued")).toBe(true);

    // A resync while paused doesn't send.
    store.reportResync();
    await store.idle();
    expect(server.calls).toHaveLength(1);

    await store.resume();
    expect(store.getState().paused).toBeNull();
    expect(store.getState().queue).toEqual([]);
    expect(server.at(winnersAt(1, 2)).status).toBe("COMPLETED");
  });

  it("stays paused and sends nothing when a different User signed in, then resumes for the owner", async () => {
    const { store, server } = await queued();
    server.faults.push({ before: { kind: "SignedOutError" } });
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    const sent = server.calls.length;

    signedIn.user = { id: "u2", name: "Bob" };
    await store.resume();
    await store.sendNow();
    await store.idle();
    expect(store.getState().paused).toEqual({
      reason: "signedOut",
      count: 2,
      owner: "Alice",
      otherUser: true,
    });
    expect(server.calls).toHaveLength(sent);

    signedIn.user = null;
    await store.resume();
    expect(store.getState().paused).toMatchObject({ otherUser: false });
    expect(server.calls).toHaveLength(sent);

    signedIn.user = OWNER;
    await store.resume();
    expect(store.getState().paused).toBeNull();
    expect(store.getState().queue).toEqual([]);
    expect(server.at(winnersAt(1, 2)).status).toBe("COMPLETED");
  });

  it("stays paused when who is signed in can't be checked", async () => {
    const { store, server } = await queued();
    server.faults.push({ before: { kind: "SignedOutError" } });
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    const sent = server.calls.length;
    signedIn.user = null;
    await store.resume();
    expect(store.getState().paused).not.toBeNull();
    expect(server.calls).toHaveLength(sent);
  });

  it("marks reports Not allowed when access was removed, and keeps them until discarded", async () => {
    const { store, server } = await queued();
    server.faults.push({ before: { kind: "ForbiddenError", required: "ORGANIZER" } });
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(store.getState().queue.map((r) => r.status)).toEqual(["notAllowed", "notAllowed"]);
    const [first] = store.getState().queue;
    store.discard(first!.id);
    store.discard(store.getState().queue[0]!.id);
    expect(store.getState().queue).toEqual([]);
  });

  it("sends now, without waiting for the backoff", async () => {
    const { store, server } = await queued(1);
    server.faults.push(network);
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    expect(server.calls).toHaveLength(1);
    await store.sendNow();
    expect(server.calls).toHaveLength(2);
    expect(store.getState().queue).toEqual([]);
  });
});

describe("conflicts, edit and discard", () => {
  async function conflicted() {
    const ctx = await setup();
    goOffline(ctx.store);
    await ctx.report(winnersAt(1, 1));
    await ctx.report(winnersAt(1, 2));
    await ctx.report(winnersAt(2, 1));
    // Another Organizer got there first with the other winner.
    ctx.server.external(winnersAt(1, 1), bWins);
    return ctx;
  }

  it("holds dependents as blocked and sends the independent reports", async () => {
    const ctx = await conflicted();
    ctx.store.reportConnection("live");
    ctx.store.reportResync();
    await ctx.store.idle();
    const byPosition = Object.fromEntries(
      ctx.store.getState().queue.map((r) => [r.position.round + ":" + r.position.position, r.status]),
    );
    expect(byPosition["1:1"]).toBe("conflict");
    expect(byPosition["2:1"]).toBe("blocked");
    expect(ctx.server.at(winnersAt(1, 2)).status).toBe("COMPLETED");
    expect(
      ctx.store
        .getState()
        .queue.map((r) => r.status)
        .sort(),
    ).toEqual(["blocked", "conflict"]);
  });

  it("discarding the Conflict checks the held reports again, then sends the ones that still fit", async () => {
    const ctx = await conflicted();
    ctx.store.reportConnection("live");
    ctx.store.reportResync();
    await ctx.store.idle();
    const conflict = ctx.store.getState().queue.find((r) => r.status === "conflict")!;
    expect(ctx.store.previewDiscard(conflict.id)).toEqual([]);
    ctx.store.discard(conflict.id);
    await ctx.store.idle();
    // Winners round 2 now has the other Participant from Match 1: the held report no longer fits.
    const [rest] = ctx.store.getState().queue;
    expect(rest!.status).toBe("conflict");
  });

  it("recheck after a Correct instead: the correction saves, then the Conflict is discarded", async () => {
    const ctx = await setup();
    goOffline(ctx.store);
    await ctx.report(winnersAt(1, 1));
    ctx.server.external(winnersAt(1, 1), aWins);
    ctx.store.reportEvent({
      type: "match.updated",
      tournamentId: "t1",
      removed: false,
      match: ctx.server.at(winnersAt(1, 1)),
    });
    // Same result from elsewhere: it counts as sent rather than a Conflict.
    expect(ctx.store.getState().projection!.satisfied).toHaveLength(1);

    const second = await setup();
    goOffline(second.store);
    await second.report(winnersAt(1, 1));
    second.server.external(winnersAt(1, 1), bWins);
    second.store.reportEvent({
      type: "match.updated",
      tournamentId: "t1",
      removed: false,
      match: second.server.at(winnersAt(1, 1)),
    });
    expect(second.store.getState().queue[0]!.status).toBe("conflict");
    second.store.requestCorrection(second.store.getState().queue[0]!.id);
    expect(second.store.getState().correctionRequest).toMatchObject({
      matchId: second.store.getState().queue[0]!.matchId,
    });
    second.store.clearCorrectionRequest();
    expect(second.store.getState().correctionRequest).toBeNull();
    second.store.reportConnection("live");
    second.store.correctionSaved(second.store.getState().queue[0]!.matchId);
    await second.store.idle();
    expect(second.store.getState().queue).toEqual([]);
  });

  it("edits a queued report and clears the reports that depend on a changed winner", async () => {
    const { store, report } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    await report(winnersAt(1, 2));
    await report(winnersAt(2, 1));
    const [first, , third] = store.getState().queue;
    const preview = store.previewEdit(first!.id, bWins);
    expect(preview.map((r) => r.id)).toEqual([third!.id]);
    const outcome = store.edit(first!.id, bWins);
    expect(outcome.ok).toBe(true);
    expect(store.getState().queue).toHaveLength(2);
    expect(store.getState().queue[0]!.result).toEqual(bWins);
    expect(store.edit(first!.id, played(1, 1)).ok).toBe(false);
  });

  describe("while a run is sending", () => {
    /** Two reports; the first fails with a Conflict, and the second's send is held open until `release`. */
    async function midRun() {
      const ctx = await setup();
      goOffline(ctx.store);
      await ctx.report(winnersAt(1, 1));
      await ctx.report(winnersAt(1, 2));
      ctx.server.faults.push({
        before: { kind: "RuleViolationError", rule: "INVALID_SCORE", message: "No." },
      });
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let calls = 0;
      ctx.send.mockImplementation(async (input) => {
        if (++calls === 2) await gate;
        return ctx.server.send(input);
      });
      ctx.store.reportConnection("live");
      ctx.store.reportResync();
      await vi.waitFor(() => expect(Object.values(statuses(ctx.store))).toContain("sending"));
      return { ...ctx, release };
    }

    it("discards a report the list shows as a Conflict, and it is neither sent nor put back", async () => {
      const ctx = await midRun();
      const [first, second] = ctx.store.getState().queue;
      expect(ctx.store.getState().replaying).toBe(true);
      expect([first!.status, second!.status]).toEqual(["conflict", "sending"]);

      const out = ctx.store.discard(first!.id);
      expect(out.refused).toBeUndefined();
      expect(out.removed.map((r) => r.id)).toEqual([first!.id]);
      expect(ctx.store.getState().queue.map((r) => r.id)).toEqual([second!.id]);

      ctx.release();
      await ctx.store.idle();
      expect(ctx.store.getState().queue).toEqual([]);
      // One attempt at the first report (the Conflict) and the second's send; never a resend.
      expect(ctx.server.calls).toHaveLength(2);
    });

    it("refuses, with a reason, to discard a report that is being sent", async () => {
      const ctx = await midRun();
      const sending = ctx.store.getState().queue.find((r) => r.status === "sending")!;
      const out = ctx.store.discard(sending.id);
      expect(out.removed).toEqual([]);
      expect(out.refused).toBe("Reports are being sent. Try again in a moment.");
      expect(ctx.store.edit(sending.id, bWins)).toMatchObject({ ok: false, message: out.refused });
      ctx.release();
      await ctx.store.idle();
      // The second was sent; the first stays a Conflict for the Organizer to resolve.
      expect(ctx.store.getState().queue.map((r) => r.status)).toEqual(["conflict"]);
    });
  });

  it("discards a report with the reports that depend on it", async () => {
    const { store, report } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    await report(winnersAt(1, 2));
    await report(winnersAt(2, 1));
    const [first, second] = store.getState().queue;
    expect(store.previewDiscard(first!.id)).toHaveLength(1);
    expect(store.discard(first!.id).removed).toHaveLength(2);
    expect(store.getState().queue.map((r) => r.id)).toEqual([second!.id]);
  });

  it("does not say reports were sent when they were discarded", async () => {
    const { store, report } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    store.discard(store.getState().queue[0]!.id);
    expect(store.getState().lastDrained).toBeNull();
  });
});

describe("the stage boundary", () => {
  it("says so once every Pool is complete and the queue holds reports, not before", async () => {
    const snapshot = makeSnapshot({ seeds: 8, stages: [stageOf(2), stageOf(null)] });
    const { store, report } = await setup({ snapshot });
    // Nothing queued: no notice, even though nothing in the engine says otherwise.
    expect(store.getState().stageBoundaryReached).toBe(false);
    goOffline(store);
    for (const position of [winnersAt(1, 1), winnersAt(1, 2), winnersAt(1, 3), winnersAt(1, 4)]) {
      await report(position);
    }
    expect(store.getState().stageBoundaryReached).toBe(false);
    await report(winnersAt(2, 1));
    await report(winnersAt(2, 2));
    expect(store.getState().stageBoundaryReached).toBe(true);
    // The Pool is complete only provisionally.
    expect([...store.getState().projection!.pools.values()].some((p) => p.provisional)).toBe(true);
  });
});

describe("after a Tournament reset", () => {
  it("discards what was queued before it, says how many, and sends nothing", async () => {
    const { server, store, report, send, loadSnapshot } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    await report(winnersAt(1, 2));
    // Reset and started again: the same Bracket positions and Participants, new reset count.
    loadSnapshot.mockImplementation(async () => ({
      ok: true,
      value: { ...server.fetch(), resetCount: 1 },
    }));

    store.reportConnection("live");
    store.reportResync();
    await store.idle();

    expect(send).not.toHaveBeenCalled();
    expect(store.getState().queue).toEqual([]);
    expect(store.getState().resetDiscarded).toEqual({ count: 2, at: 1_000 });
  });

  it("discards them when the reset Tournament has no Matches", async () => {
    const { store, report, send, loadSnapshot } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    loadSnapshot.mockImplementation(async () => ({ ok: true, value: { resetCount: 1 } as never }));

    store.reportConnection("live");
    store.reportEvent({ type: "tournament.reset", tournamentId: "t1" });
    await store.idle();

    expect(send).not.toHaveBeenCalled();
    expect(store.getState().enabled).toBe(false);
    expect(store.getState().counts.notSent).toBe(0);
    expect(store.getState().resetDiscarded?.count).toBe(1);
  });

  it("reads again when the server refuses a report as made before a reset", async () => {
    const { server, store, report, send, loadSnapshot } = await setup();
    goOffline(store);
    await report(winnersAt(1, 1));
    send.mockImplementationOnce(async () => {
      loadSnapshot.mockImplementation(async () => ({
        ok: true,
        value: { ...server.fetch(), resetCount: 1 },
      }));
      return {
        ok: false,
        error: { kind: "RuleViolationError", rule: "TOURNAMENT_RESET", message: "reset" },
      };
    });

    store.reportConnection("live");
    await store.sendNow();
    await store.idle();

    expect(send).toHaveBeenCalledTimes(1);
    expect(store.getState().queue).toEqual([]);
    expect(store.getState().resetDiscarded?.count).toBe(1);
  });

  it("keeps what was queued since the reset, and sends it", async () => {
    const snapshot = { ...makeSnapshot({ seeds: 8 }), resetCount: 1 };
    const { store, report, send } = await setup({ snapshot });
    goOffline(store);
    await report(winnersAt(1, 1));

    store.reportConnection("live");
    await store.sendNow();
    await store.idle();

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ resetCount: 1 }));
    expect(store.getState().resetDiscarded).toBeNull();
  });
});
