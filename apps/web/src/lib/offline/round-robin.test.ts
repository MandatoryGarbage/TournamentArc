import { describe, expect, it } from "vitest";
import { roundRobinStandings } from "@tournamentarc/bracket-engine";
import { toRoundRobinState, seedIndex } from "./engine-state";
import { checkReport, discard, editQueued } from "./enter";
import { overlayQueueRows, panelMatchFromSnapshot } from "./overlay";
import { projectQueue, reportDependencies } from "./project";
import { recheckAfterResolve, removeSent, replayQueue } from "./replay";
import {
  FakeServer,
  aWins,
  bWins,
  dq,
  makeRoundRobinSnapshot,
  participantId,
  played,
  queueReport,
  queueRowsOf,
  roundRobinRowOf,
  type Fault,
} from "./testing";
import { queuedPosition } from "./engine-state";
import type { BracketSnapshot, QueuedReport, QueuedResult } from "./types";

// Offline reporting for a round robin Pool (round-robin spec §4.6, ADR-0003): reports queue and send
// as today, never chain, are drawn Provisional, and Standings come from confirmed results only.

const network: Fault = { before: { kind: "NetworkError" } };

/** Queues a report on the Match between Seeds `a` and `b`. */
function queueBetween(
  snapshot: BracketSnapshot,
  queue: readonly QueuedReport[],
  a: number,
  b: number,
  result: QueuedResult,
  id: string,
) {
  const row = roundRobinRowOf(snapshot.matches, a, b);
  return queueReport(snapshot, queue, queuedPosition(row), result, id);
}

describe("projecting Queued round robin reports", () => {
  it("completes only the reported Match, as Provisional, and leaves the rest alone", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 5 });
    const queue = queueBetween(snapshot, [], 1, 2, aWins, "r1");

    const projection = projectQueue(snapshot, queue);

    const row = roundRobinRowOf(snapshot.matches, 1, 2);
    const projected = projection.matches.find((m) => m.id === row.id)!;
    expect(projected).toMatchObject({ status: "COMPLETED", outcome: "PLAYED", version: row.version });
    expect([...projection.provisionalMatchIds]).toEqual([row.id]);
    expect(projection.matches.filter((m) => m.status === "READY")).toHaveLength(9);
    expect(projection.queue.map((r) => r.status)).toEqual(["queued"]);
  });

  it("never chains: reports have no dependencies on each other", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 5 });
    let queue = queueBetween(snapshot, [], 1, 2, aWins, "r1");
    queue = queueBetween(snapshot, queue, 1, 3, bWins, "r2");
    queue = queueBetween(snapshot, queue, 4, 5, aWins, "r3");

    expect([...reportDependencies(snapshot, queue).values()]).toEqual([[], [], []]);
    expect(projectQueue(snapshot, queue).queue.every((r) => r.status === "queued")).toBe(true);
  });

  it("takes a DQ in a Match and rejects an invalid Score at once", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 4 });
    const row = roundRobinRowOf(snapshot.matches, 1, 2);

    const dqd = queueBetween(snapshot, [], 1, 2, dq(participantId(1)), "d");
    const bad = checkReport(snapshot, [], {
      matchId: row.id,
      position: queuedPosition(row),
      participantAId: row.participantAId!,
      participantBId: row.participantBId!,
      result: played(1, 1),
    });

    expect(projectQueue(snapshot, dqd).matches.find((m) => m.id === row.id)).toMatchObject({
      outcome: "DQ",
      dqParticipantId: participantId(1),
    });
    expect(bad).toMatchObject({ ok: false, reason: "invalidScore" });
  });

  it("holds a second report on the same Match as a conflict", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 4 });
    let queue = queueBetween(snapshot, [], 1, 2, aWins, "first");
    const row = roundRobinRowOf(snapshot.matches, 1, 2);
    queue = [
      ...queue,
      {
        id: "second",
        seq: 2,
        matchId: row.id,
        position: queuedPosition(row),
        participantAId: row.participantAId!,
        participantBId: row.participantBId!,
        result: bWins,
        status: "queued",
      },
    ];

    const settled = projectQueue(snapshot, queue).queue;

    expect(settled.map((r) => [r.id, r.status])).toEqual([
      ["first", "queued"],
      ["second", "conflict"],
    ]);
  });

  it("knows a Pool completes provisionally with its last Queued report, never the Stage boundary", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 3 });
    let queue = queueBetween(snapshot, [], 1, 2, aWins, "a");
    queue = queueBetween(snapshot, queue, 1, 3, aWins, "b");
    expect(projectQueue(snapshot, queue).pools.get("pool-1-1")).toEqual({
      complete: false,
      provisional: false,
    });

    queue = queueBetween(snapshot, queue, 2, 3, aWins, "c");
    const projection = projectQueue(snapshot, queue);

    expect(projection.pools.get("pool-1-1")).toEqual({ complete: true, provisional: true });
    // A round robin-only Tournament has no later Stage to wait for.
    expect(projection.stageBoundaryReached).toBe(false);
  });

  it("edits and discards without dependents", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 4 });
    let queue = queueBetween(snapshot, [], 1, 2, aWins, "a");
    queue = queueBetween(snapshot, queue, 3, 4, aWins, "b");

    const edited = editQueued(snapshot, queue, "a", bWins);
    const gone = discard(snapshot, queue, "a");

    expect(edited).toMatchObject({ ok: true, cleared: [] });
    expect(gone.removed.map((r) => r.id)).toEqual(["a"]);
    expect(gone.queue.map((r) => r.id)).toEqual(["b"]);
  });
});

describe("Standings come from confirmed results only", () => {
  it("leaves Queued reports out of the Standings the engine works out from the snapshot", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 3 });
    const queue = queueBetween(snapshot, [], 1, 2, bWins, "r");
    const index = seedIndex(snapshot.seeds);
    const poolIds = snapshot.stages[0]!.poolIds;
    const states = (matches: typeof snapshot.matches) =>
      matches.map((m) => toRoundRobinState(m, poolIds.indexOf(m.poolId) + 1, index));

    const confirmed = roundRobinStandings(snapshot.roundRobin!.stage, states(snapshot.matches))[0]!;
    const provisional = roundRobinStandings(
      snapshot.roundRobin!.stage,
      states(projectQueue(snapshot, queue).matches),
    )[0]!;

    // Nothing is played on the server, so nobody has a win; the projection alone would move Player 2 up.
    expect(confirmed.every((r) => r.matchesWon === 0)).toBe(true);
    expect(provisional.find((r) => r.seed === 2)!.matchesWon).toBe(1);
  });
});

describe("drawing round robin Matches as Provisional", () => {
  it("keeps the Match in the queue as reported-not-sent, and the Match panel says so", () => {
    const snapshot = makeRoundRobinSnapshot({ players: 4 });
    const row = roundRobinRowOf(snapshot.matches, 1, 2);
    const queue = queueBetween(snapshot, [], 1, 2, aWins, "r");
    const projection = projectQueue(snapshot, queue);

    const rows = overlayQueueRows(queueRowsOf(snapshot), snapshot, projection);
    const panel = panelMatchFromSnapshot(snapshot, projection, row.id)!;

    expect(rows.find((r) => r.matchId === row.id)).toMatchObject({
      provisional: "reported",
      queuedReportId: "r",
      side: "ROUND_ROBIN",
      roundName: expect.stringMatching(/^Round \d$/),
    });
    expect(rows.filter((r) => r.provisional)).toHaveLength(1);
    expect(panel).toMatchObject({
      status: "COMPLETED",
      side: "ROUND_ROBIN",
      provisional: { reportId: "r", status: "queued" },
      result: { outcome: "PLAYED" },
    });
  });
});

describe("replaying Queued round robin reports", () => {
  function setup(build: (snapshot: BracketSnapshot) => QueuedReport[]) {
    const snapshot = makeRoundRobinSnapshot({ players: 5 });
    const server = new FakeServer(snapshot);
    const queue = build(snapshot);
    const run = (from: { snapshot?: BracketSnapshot; queue?: QueuedReport[] } = {}) =>
      replayQueue({
        snapshot: from.snapshot ?? snapshot,
        queue: from.queue ?? queue,
        send: server.send,
        loadMatch: server.loadMatch,
      });
    return { snapshot, server, queue, run };
  }

  const three = (snapshot: BracketSnapshot) => {
    let q = queueBetween(snapshot, [], 3, 4, aWins, "r34");
    q = queueBetween(snapshot, q, 1, 2, bWins, "r12");
    return queueBetween(snapshot, q, 1, 5, dq(participantId(5)), "r15");
  };

  it("sends them in the order they were entered and settles them", async () => {
    const { server, run, snapshot } = setup(three);

    const result = await run();

    expect(result.outcome).toBe("done");
    expect(result.sent).toEqual(["r34", "r12", "r15"]);
    expect(server.calls.map((c) => c.matchId)).toEqual(
      ["r34", "r12", "r15"].map((id) => {
        const [a, b] = [Number(id[1]), Number(id[2])] as const;
        return roundRobinRowOf(snapshot.matches, a, b).id;
      }),
    );
    expect(removeSent(result.queue)).toEqual([]);
    const completed = [...server.matches.values()].filter((m) => m.status === "COMPLETED");
    expect(completed.map((m) => m.version)).toEqual([2, 2, 2]);
    // Only those Matches changed on the server.
    expect([...server.matches.values()].filter((m) => m.status === "READY")).toHaveLength(7);
  });

  it("stops at the first network failure, keeping the order, then continues", async () => {
    const { server, run } = setup(three);
    server.faults.push(null, network);

    const first = await run();
    expect(first.outcome).toBe("offline");
    expect(first.sent).toEqual(["r34"]);
    expect(first.queue.map((r) => r.status)).toEqual(["sent", "queued", "queued"]);

    const second = await run({ snapshot: first.snapshot, queue: removeSent(first.queue) });
    expect(second.outcome).toBe("done");
    expect(second.sent).toEqual(["r12", "r15"]);
  });

  it("makes a report a Conflict when someone else reported the Match differently, without holding the others", async () => {
    const { server, run, snapshot } = setup(three);
    server.external(queuedPosition(roundRobinRowOf(snapshot.matches, 1, 2)), aWins);

    const result = await run();

    const byId = Object.fromEntries(result.queue.map((r) => [r.id, r.status]));
    expect(byId).toEqual({ r34: "sent", r12: "conflict", r15: "sent" });
  });

  it("recognises a report whose response was lost as already saved", async () => {
    const { server, run, snapshot } = setup(three);
    server.faults.push({ lostResponse: { kind: "TimeoutError" } });

    const first = await run();
    expect(first.outcome).toBe("offline");
    const second = await run({ snapshot: first.snapshot, queue: first.queue });

    expect(second.outcome).toBe("done");
    expect(second.sent).toEqual(["r34", "r12", "r15"]);
    // Saved once, even though it was sent twice: the second send found it already there.
    expect(server.at(queuedPosition(roundRobinRowOf(snapshot.matches, 3, 4))).version).toBe(2);
  });

  it("re-checks nothing after a Conflict is resolved when no report was blocked", async () => {
    const { run, snapshot, server } = setup(three);
    server.external(queuedPosition(roundRobinRowOf(snapshot.matches, 1, 2)), aWins);
    const result = await run();

    const after = await recheckAfterResolve({
      snapshot: result.snapshot,
      queue: discard(result.snapshot, result.queue, "r12").queue,
      loadMatch: server.loadMatch,
    });

    expect(after.offline).toBe(false);
  });
});
