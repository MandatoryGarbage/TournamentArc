// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryPersistence, type StoredQueue } from "./persistence";
import { createOfflineStore, type OfflineDeps } from "./store";
import { FakeServer, aWins, makeSnapshot, rowAt, winnersAt } from "./testing";
import type { BracketSnapshot, SendQueuedReport } from "./types";

// Offline reporting's saved queue (ui-core §6.9, issue #134).

const OWNER = { id: "u1", name: "Alice" };
const BOB = { id: "u2", name: "Bob" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function mount({
  persistence = memoryPersistence(),
  owner = OWNER,
  snapshot = makeSnapshot({ seeds: 8 }),
  server = new FakeServer(snapshot),
  loadSnapshot,
}: {
  persistence?: ReturnType<typeof memoryPersistence>;
  owner?: typeof OWNER;
  snapshot?: BracketSnapshot;
  server?: FakeServer;
  loadSnapshot?: OfflineDeps["loadSnapshot"];
} = {}) {
  const send = vi.fn<SendQueuedReport>(server.send);
  const store = createOfflineStore({
    tournamentId: "t1",
    owner,
    persistence,
    currentUser: async () => owner,
    loadSnapshot: loadSnapshot ?? (async () => ({ ok: true as const, value: server.fetch() })),
    send,
    loadMatch: server.loadMatch,
    isOnline: () => true,
    now: () => 1_000,
    random: () => 0,
  });
  return { store, server, send, persistence };
}

async function mountOffline(options: Parameters<typeof mount>[0] = {}) {
  const m = mount(options);
  await m.store.load();
  await m.store.idle();
  m.store.reportConnection("reconnecting");
  return m;
}

const reportAt = (store: ReturnType<typeof mount>["store"], position = winnersAt(1, 1)) =>
  store.submitReport({
    matchId: rowAt(store.getState().projection!.matches, position).id,
    result: aWins,
    version: 1,
  });

describe("saving", () => {
  it("writes the queue and its owner on every change, and removes it when it empties", async () => {
    const { store, persistence } = await mountOffline();
    await reportAt(store);
    await reportAt(store, winnersAt(1, 2));
    await store.saved();

    const saved = persistence.current()!;
    expect(saved.tournamentId).toBe("t1");
    expect(saved.owner).toEqual(OWNER);
    expect(saved.queue.map((r) => r.status)).toEqual(["queued", "queued"]);

    // Back online: the reports are sent and the record goes.
    store.reportConnection("live");
    store.reportResync();
    await store.idle();
    await store.saved();
    expect(persistence.current()).toBeNull();
  });

  it("saves nothing before the restore has been tried, so an empty page can't wipe the record", async () => {
    const stored: StoredQueue = { tournamentId: "t1", owner: OWNER, queue: [], savedAt: 1 };
    const persistence = memoryPersistence(stored);
    const { store } = mount({ persistence });
    store.start();
    await store.saved();
    expect(persistence.current()).toBe(stored);
  });
});

describe("restoring", () => {
  it("brings the owner's queue back after a reload and sends it", async () => {
    const first = await mountOffline();
    await reportAt(first.store);
    await reportAt(first.store, winnersAt(1, 2));
    await first.store.saved();

    // A reload: a new store on the same storage and the same server.
    const second = mount({ persistence: first.persistence, server: first.server });
    await second.store.load();
    await second.store.idle();
    await second.store.saved();

    expect(second.send).toHaveBeenCalledTimes(2);
    expect(first.server.fetch().matches.filter((m) => m.status === "COMPLETED")).toHaveLength(2);
    expect(second.persistence.current()).toBeNull();
  });

  it("shows the restored reports as not sent while offline, projected over the fresh snapshot", async () => {
    const first = await mountOffline();
    await reportAt(first.store);
    await first.store.saved();

    const second = mount({ persistence: first.persistence, server: first.server });
    second.store.reportConnection("reconnecting");
    await second.store.load();
    await second.store.idle();

    const state = second.store.getState();
    expect(state.counts.notSent).toBe(1);
    expect(state.queue[0]!.status).toBe("queued");
    expect(state.projection!.provisionalMatchIds.size).toBeGreaterThan(0);
    expect(second.send).not.toHaveBeenCalled();
  });

  it("makes a report that no longer fits a Conflict", async () => {
    const first = await mountOffline();
    await reportAt(first.store);
    await first.store.saved();

    // Meanwhile somebody else reported that Match, the other way.
    const server = first.server;
    const target = rowAt(server.fetch().matches, winnersAt(1, 1));
    await server.send({
      tournamentId: "t1",
      matchId: target.id,
      version: target.version,
      result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
    });

    const second = mount({ persistence: first.persistence, server });
    second.store.reportConnection("reconnecting");
    await second.store.load();
    await second.store.idle();
    expect(second.store.getState().queue.map((r) => r.status)).toEqual(["conflict"]);
    expect(second.send).not.toHaveBeenCalled();
  });

  it("doesn't load or show a queue saved for another User, and leaves it stored", async () => {
    const first = await mountOffline();
    await reportAt(first.store);
    await first.store.saved();
    const alices = first.persistence.current()!;

    // Bob opens the page on the same device. (The record sits in his slot, as if the key had been wrong.)
    const second = mount({ persistence: memoryPersistence(alices), owner: BOB, server: first.server });
    second.store.reportConnection("reconnecting");
    await second.store.load();
    await second.store.idle();
    expect(second.store.getState().counts.notSent).toBe(0);
    expect(second.store.getState().queue).toEqual([]);
    expect(second.send).not.toHaveBeenCalled();

    // Bob's own empty queue never clears it, and his reports never overwrite it under Alice's name.
    expect(second.persistence.current()).toBe(alices);
  });

  it("ignores a record for another Tournament", async () => {
    const first = await mountOffline();
    await reportAt(first.store);
    await first.store.saved();
    const other = { ...first.persistence.current()!, tournamentId: "t2" };
    const second = mount({ persistence: memoryPersistence(other), server: first.server });
    await second.store.load();
    await second.store.idle();
    expect(second.store.getState().counts.notSent).toBe(0);
  });
});

describe("clearing", () => {
  it("drops the saved queue when the Tournament is not found", async () => {
    const first = await mountOffline();
    await reportAt(first.store);
    await first.store.saved();

    const second = mount({
      persistence: first.persistence,
      loadSnapshot: async () => ({
        ok: false as const,
        error: { kind: "NotFoundError" as const, entity: "Tournament" as const, id: "t1" },
      }),
    });
    await second.store.load();
    await second.store.idle();
    await second.store.saved();

    expect(second.persistence.current()).toBeNull();
    expect(second.store.getState().counts.notSent).toBe(0);
  });
});
