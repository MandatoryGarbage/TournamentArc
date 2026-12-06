// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { indexedDbPersistence, type StoredQueue } from "./persistence";

const record = (tournamentId: string, ownerId: string): StoredQueue => ({
  tournamentId,
  owner: { id: ownerId, name: ownerId.toUpperCase() },
  queue: [],
  savedAt: 1,
});

describe("indexedDbPersistence", () => {
  it("keeps a record per Tournament and owner, across opens", async () => {
    const factory = new IDBFactory();
    const a = indexedDbPersistence("t1", "u1", factory);
    await a.save(record("t1", "u1"));

    expect(await indexedDbPersistence("t1", "u1", factory).load()).toEqual(record("t1", "u1"));
    // Another User, and another Tournament, find nothing: and don't disturb it.
    expect(await indexedDbPersistence("t1", "u2", factory).load()).toBeNull();
    expect(await indexedDbPersistence("t2", "u1", factory).load()).toBeNull();
    await indexedDbPersistence("t1", "u2", factory).save(null);
    expect(await a.load()).toEqual(record("t1", "u1"));
  });

  it("removes a record when saving null", async () => {
    const factory = new IDBFactory();
    const p = indexedDbPersistence("t1", "u1", factory);
    await p.save(record("t1", "u1"));
    await p.save(null);
    expect(await p.load()).toBeNull();
  });

  it("reads as empty and doesn't throw when IndexedDB is missing", async () => {
    const p = indexedDbPersistence("t1", "u1", undefined);
    await p.save(record("t1", "u1"));
    expect(await p.load()).toBeNull();
  });
});
