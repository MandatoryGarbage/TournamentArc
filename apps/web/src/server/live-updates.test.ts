import type { Match } from "@tournamentarc/db";
import { startRealtimeServer, type RealtimeServer } from "@tournamentarc/realtime";
import { liveUpdateEvent, type LiveUpdateEvent } from "@tournamentarc/shared";
import { io as connectClient, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { correctResult } from "./corrections";
import { StaleMatchVersionError } from "./errors";
import { redisPublisher, type LiveUpdatePublisher } from "./live-updates";
import { callMatch, reportResult } from "./matches";
import { startStage } from "./start-stage";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { setUpSeeded, setUpStartedStage } from "./testing/fixtures";
import type { Db } from "./operation";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

/** Records what an operation publishes, after checking each event is valid. */
function recordingPublisher() {
  const published: LiveUpdateEvent[] = [];
  const publisher: LiveUpdatePublisher = {
    async publish(events) {
      published.push(...events.map((e) => liveUpdateEvent.parse(e)));
    },
  };
  return { publisher, published };
}

const ref = (match: Match) => ({
  tournamentId: match.tournamentId,
  matchId: match.id,
  version: match.version,
});

describe("publishing live-update events", () => {
  it("publishes stage.started, then a match.updated for every Match the Stage starts with", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const { publisher, published } = recordingPublisher();

    const result = await startStage(
      db,
      admin.id,
      { tournamentId: tournament.id, stageId: stageIds[0]! },
      publisher,
    );

    expect(published[0]).toEqual({
      type: "stage.started",
      tournamentId: tournament.id,
      stage: { id: stageIds[0], position: 1, name: "Bracket", status: "STARTED" },
    });
    expect(published.slice(1).map((e) => e.type === "match.updated" && e.match.id)).toEqual(
      result.matches.map((m) => m.id),
    );
  });

  it("publishes match.updated for a called Match", async () => {
    const { organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: singleStage,
    });
    const { publisher, published } = recordingPublisher();

    const called = await callMatch(db, organizer.id, ref(await match("WINNERS", 1, 1)), publisher);

    expect(published).toEqual([
      expect.objectContaining({
        type: "match.updated",
        removed: false,
        match: expect.objectContaining({ id: called.id, status: "IN_PROGRESS", version: called.version }),
      }),
    ]);
  });

  it("publishes the Matches a report wrote, then the Pool, Stage and Tournament it completed", async () => {
    const { tournament, organizer, match, stageIds } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: singleStage,
    });
    const final = await match("WINNERS", 1, 1);
    const { publisher, published } = recordingPublisher();

    const result = await reportResult(db, organizer.id, { ...ref(final), scoreA: 2, scoreB: 1 }, publisher);

    expect(published.map((e) => e.type)).toEqual([
      "match.updated",
      "pool.completed",
      "stage.completed",
      "tournament.completed",
    ]);
    expect(published[0]).toMatchObject({
      match: { id: final.id, status: "COMPLETED", outcome: "PLAYED", scoreA: 2, scoreB: 1 },
    });
    expect(published[1]).toEqual({
      type: "pool.completed",
      tournamentId: tournament.id,
      poolId: final.poolId,
    });
    expect(published[2]).toMatchObject({ stage: { id: stageIds[0], status: "COMPLETED" } });
    expect(result.tournamentCompleted).toBe(true);
  });

  it("publishes one match.updated for every Match a correction affected", async () => {
    const { organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const report = async (m: Match, scoreA: number, scoreB: number) =>
      reportResult(db, organizer.id, { ...ref(m), scoreA, scoreB });
    await report(await match("WINNERS", 1, 1), 2, 0);
    await report(await match("WINNERS", 1, 2), 2, 0);
    const final = await match("WINNERS", 2, 1);
    const { publisher, published } = recordingPublisher();

    // The other Participant now wins the first semifinal, which clears the final it reached.
    const result = await correctResult(
      db,
      organizer.id,
      {
        ...ref(await match("WINNERS", 1, 1)),
        result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
        confirmedClears: [{ matchId: final.id, version: final.version }],
      },
      publisher,
    );

    expect(result.matches.length).toBeGreaterThan(1);
    expect(published.map((e) => e.type === "match.updated" && e.match.id)).toEqual(
      result.matches.map((m) => m.id),
    );
  });

  it("publishes the reopening events after a correction reopens a completed Tournament", async () => {
    const { tournament, organizer, stageIds, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    const report = async (m: Match, scoreA: number, scoreB: number) =>
      reportResult(db, organizer.id, { ...ref(m), scoreA, scoreB });
    await report(await match("WINNERS", 1, 1), 2, 0);
    await report(await match("WINNERS", 1, 2), 2, 0);
    const final = await match("WINNERS", 2, 1);
    expect((await report(final, 2, 0)).tournamentCompleted).toBe(true);
    const { publisher, published } = recordingPublisher();

    // The other Participant wins the first semifinal, which clears the played final.
    const semifinal = await match("WINNERS", 1, 1);
    const cleared = await match("WINNERS", 2, 1);
    const result = await correctResult(
      db,
      organizer.id,
      {
        ...ref(semifinal),
        result: { outcome: "PLAYED", scoreA: 0, scoreB: 2 },
        confirmedClears: [{ matchId: cleared.id, version: cleared.version }],
      },
      publisher,
    );

    expect(result.tournamentReopened).toBe(true);
    const types = published.map((e) => e.type);
    expect(types.slice(-3)).toEqual(["pool.reopened", "stage.reopened", "tournament.reopened"]);
    expect(types).not.toContain("pool.completed");
    expect(published.at(-3)).toEqual({
      type: "pool.reopened",
      tournamentId: tournament.id,
      poolId: semifinal.poolId,
    });
    expect(published.at(-2)).toMatchObject({
      type: "stage.reopened",
      stage: { id: stageIds[0], status: "STARTED" },
    });
    expect(published.at(-1)).toEqual({ type: "tournament.reopened", tournamentId: tournament.id });
  });

  it("publishes nothing when the operation is rejected", async () => {
    const { organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: singleStage,
    });
    const final = await match("WINNERS", 1, 1);
    const { publisher, published } = recordingPublisher();

    const error = await rejectionOf(
      reportResult(
        db,
        organizer.id,
        { ...ref(final), version: final.version + 1, scoreA: 2, scoreB: 0 },
        publisher,
      ),
    );

    expect(error).toBeInstanceOf(StaleMatchVersionError);
    expect(published).toEqual([]);
  });

  it("publishes nothing when the transaction rolls back after writing", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    // Start Stage writes every Match first, then fails on marking the Stage Started.
    const failing = db.$extends({
      query: {
        stage: {
          update() {
            throw new Error("database went away");
          },
        },
      },
    }) as unknown as Db;
    const { publisher, published } = recordingPublisher();

    await expect(
      startStage(failing, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! }, publisher),
    ).rejects.toThrow("database went away");

    expect(await db.match.count({ where: { tournamentId: tournament.id } })).toBe(0);
    expect(published).toEqual([]);
  });

  it("still succeeds, and logs, when publishing fails after commit", async () => {
    const { organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: singleStage,
    });
    const failing: LiveUpdatePublisher = { publish: () => Promise.reject(new Error("Redis is down")) };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const called = await callMatch(db, organizer.id, ref(await match("WINNERS", 1, 1)), failing);

      expect(called.status).toBe("IN_PROGRESS");
      expect((await db.match.findUniqueOrThrow({ where: { id: called.id } })).status).toBe("IN_PROGRESS");
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining("weren't published (match.updated)"),
        expect.objectContaining({ message: "Redis is down" }),
      );
    } finally {
      logged.mockRestore();
    }
  });
});

describe("redisPublisher", () => {
  it("fails fast while Redis is unreachable, and at once on the next try", async () => {
    const unreachable = redisPublisher("redis://127.0.0.1:1");
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const event: LiveUpdateEvent = { type: "tournament.completed", tournamentId: "t" };
    try {
      let started = Date.now();
      await expect(unreachable.publish([event])).rejects.toThrow();
      expect(Date.now() - started).toBeLessThan(2_000);

      started = Date.now();
      await expect(unreachable.publish([event])).rejects.toThrow("not retrying yet");
      expect(Date.now() - started).toBeLessThan(100);
    } finally {
      logged.mockRestore();
      await unreachable.close();
    }
  });
});

describe("live updates end to end", () => {
  let realtime: RealtimeServer;
  const publisher = redisPublisher(redisUrl);
  const clients: Socket[] = [];

  beforeAll(async () => {
    realtime = await startRealtimeServer({ port: 0, redisUrl, webOrigins: ["http://localhost:3000"] });
  });

  afterAll(async () => {
    for (const client of clients) client.disconnect();
    await publisher.close();
    await realtime?.close();
  });

  /** A Socket.IO client that has joined the Tournament's room. */
  async function joinedClient(tournamentId: string): Promise<Socket> {
    const client = connectClient(`http://localhost:${realtime.port}`, { transports: ["websocket"] });
    clients.push(client);
    await client.timeout(5_000).emitWithAck("tournament:join", { tournamentId });
    return client;
  }

  /** The first event of `type` the client receives that satisfies `matches`. */
  function nextEvent(client: Socket, type: string, matches: (event: LiveUpdateEvent) => boolean) {
    return new Promise<LiveUpdateEvent>((resolve) => {
      const listener = (event: LiveUpdateEvent) => {
        if (!matches(event)) return;
        client.off(type, listener);
        resolve(event);
      };
      client.on(type, listener);
    });
  }

  it("delivers a reported result to a client in the Tournament's room, and not to other rooms", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 2,
      stages: singleStage,
    });
    const other = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 2, stages: singleStage });
    const watcher = await joinedClient(tournament.id);
    const otherWatcher = await joinedClient(other.tournament.id);
    const leaked: LiveUpdateEvent[] = [];
    otherWatcher.onAny((_type: string, event: LiveUpdateEvent) => {
      if (event.tournamentId !== other.tournament.id) leaked.push(event);
    });

    const final = await match("WINNERS", 1, 1);
    // Setting up started the Stage, so earlier match.updated events can still be on their way.
    const received = nextEvent(
      watcher,
      "match.updated",
      (e) => e.type === "match.updated" && e.match.id === final.id && e.match.status === "COMPLETED",
    );
    const completed = nextEvent(watcher, "tournament.completed", () => true);
    await reportResult(db, organizer.id, { ...ref(final), scoreA: 2, scoreB: 0 }, publisher);

    expect(await received).toMatchObject({
      type: "match.updated",
      tournamentId: tournament.id,
      removed: false,
      match: { id: final.id, status: "COMPLETED", winnerId: final.participantAId, scoreA: 2, scoreB: 0 },
    });
    expect(await completed).toEqual({ type: "tournament.completed", tournamentId: tournament.id });
    expect(leaked).toEqual([]);
  });
});
