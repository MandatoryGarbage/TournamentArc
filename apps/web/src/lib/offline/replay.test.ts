import { describe, expect, it } from "vitest";
import { positionKey } from "./engine-state";
import { discard } from "./enter";
import { BLOCKED_BY_CONFLICT, CHANGED_SINCE_QUEUED } from "./project";
import { recheckAfterResolve, removeSent, replayQueue } from "./replay";
import {
  FakeServer,
  GRAND_FINALS,
  GRAND_FINALS_RESET,
  aWins,
  bWins,
  makeSnapshot,
  played,
  queueReport,
  rowAt,
  winnersAt,
  type Fault,
} from "./testing";
import type { BracketSnapshot, QueuedReport } from "./types";

const network: Fault = { before: { kind: "NetworkError" } };
const ids = (rs: readonly { id: string }[]) => rs.map((r) => r.id);
const statuses = (queue: readonly QueuedReport[]) => Object.fromEntries(queue.map((r) => [r.id, r.status]));

function setup(
  build: (snapshot: BracketSnapshot) => QueuedReport[],
  options: Parameters<typeof makeSnapshot>[0] = { seeds: 8 },
) {
  const snapshot = makeSnapshot(options);
  const server = new FakeServer(snapshot);
  const queue = build(snapshot);
  const updates: QueuedReport[][] = [];
  const run = (from: { snapshot?: BracketSnapshot; queue?: QueuedReport[] } = {}) =>
    replayQueue({
      snapshot: from.snapshot ?? snapshot,
      queue: from.queue ?? queue,
      send: server.send,
      loadMatch: server.loadMatch,
      onUpdate: (q) => updates.push(q),
    });
  return { snapshot, server, queue, updates, run };
}

/** r11, r12 → r21 (and r13 on its own): the shape most tests need. */
const chain = (snapshot: BracketSnapshot) => {
  let q = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r11");
  q = queueReport(snapshot, q, winnersAt(1, 2), aWins, "r12");
  q = queueReport(snapshot, q, winnersAt(2, 1), aWins, "r21");
  return queueReport(snapshot, q, winnersAt(1, 3), aWins, "r13");
};

describe("replaying the queue", () => {
  it("sends one report at a time in the order they were entered", async () => {
    const { server, run } = setup(chain);
    const result = await run();
    expect(result.outcome).toBe("done");
    expect(result.sent).toEqual(["r11", "r12", "r21", "r13"]);
    expect(Object.values(statuses(result.queue)).every((s) => s === "sent")).toBe(true);
    expect(server.calls.map((c) => c.matchId)).toEqual(
      [winnersAt(1, 1), winnersAt(1, 2), winnersAt(2, 1), winnersAt(1, 3)].map((p) => server.at(p).id),
    );
    expect(server.at(winnersAt(2, 1)).status).toBe("COMPLETED");
    expect(removeSent(result.queue)).toEqual([]);
  });

  it("never has two sends in flight", async () => {
    const { snapshot, queue, server } = setup(chain);
    let inFlight = 0;
    let max = 0;
    const result = await replayQueue({
      snapshot,
      queue,
      send: async (input) => {
        inFlight += 1;
        max = Math.max(max, inFlight);
        await Promise.resolve();
        const out = await server.send(input);
        inFlight -= 1;
        return out;
      },
      loadMatch: server.loadMatch,
    });
    expect(result.outcome).toBe("done");
    expect(max).toBe(1);
  });

  it("rebases each send on the version from the previous response", async () => {
    const { snapshot, server, run } = setup(chain);
    const firstSeen = rowAt(snapshot.matches, winnersAt(2, 1)).version;
    const result = await run();
    // Round 2's Match was written by both Round 1 reports before r21 was sent.
    const sentVersion = server.calls[2]!.version;
    expect(firstSeen).toBe(1);
    expect(sentVersion).toBe(3);
    expect(rowAt(result.snapshot.matches, winnersAt(2, 1)).version).toBe(4);
    expect(result.snapshot.matches).toEqual(server.fetch().matches);
  });

  it("calls onUpdate with `sending` before each send and after each status change", async () => {
    const { run, updates } = setup(chain);
    await run();
    const seen = updates.map((q) => `${q.find((r) => r.status === "sending")?.id ?? "-"}`);
    expect(updates.length).toBe(8);
    expect(seen).toEqual(["r11", "-", "r12", "-", "r21", "-", "r13", "-"]);
    expect(statuses(updates[0]!)).toMatchObject({ r11: "sending", r12: "queued" });
    expect(statuses(updates[1]!)).toMatchObject({ r11: "sent", r12: "queued" });
  });

  it("doesn't send when the Match has different Participants on the server than when queued", async () => {
    const { server, run } = setup((snapshot) => {
      const q = chain(snapshot);
      // r21 was entered when the Match held another Participant in slot A.
      return q.map((r) => (r.id === "r21" ? { ...r, participantAId: "p8" } : r));
    });
    const result = await run();
    expect(statuses(result.queue)).toMatchObject({ r11: "sent", r12: "sent", r21: "conflict", r13: "sent" });
    expect(result.queue.find((r) => r.id === "r21")!.conflictReason).toContain(CHANGED_SINCE_QUEUED);
    expect(server.calls).toHaveLength(3);
  });

  it("checks the guard against the latest server copy, not the one first seen", async () => {
    // The snapshot's Match (2,1) was empty when queued; only the responses fill it in. If the guard used
    // the first copy every chained report would be a Conflict.
    const { run, snapshot } = setup(chain);
    expect(rowAt(snapshot.matches, winnersAt(2, 1)).participantAId).toBeNull();
    expect(statuses((await run()).queue).r21).toBe("sent");
  });

  describe("lost responses", () => {
    it("counts a report as sent when the server already has exactly that result", async () => {
      const { server, run } = setup(chain);
      server.external(winnersAt(1, 1), aWins);
      const result = await run();
      expect(statuses(result.queue)).toMatchObject({ r11: "sent", r12: "sent", r21: "sent", r13: "sent" });
      // The stale send of r11 was the only one rejected.
      expect(server.calls[0]!.version).toBe(1);
      expect(server.at(winnersAt(1, 1)).version).toBe(2);
    });

    it("recovers from a timeout whose save landed, then carries on with the dependents", async () => {
      const { server, run } = setup(chain);
      server.faults.push({ lostResponse: { kind: "TimeoutError" } });
      const first = await run();
      expect(first.outcome).toBe("offline");
      expect(statuses(first.queue)).toMatchObject({
        r11: "queued",
        r12: "queued",
        r21: "queued",
        r13: "queued",
      });
      expect(server.at(winnersAt(1, 1)).status).toBe("COMPLETED");

      const second = await run({ snapshot: first.snapshot, queue: first.queue });
      expect(second.outcome).toBe("done");
      expect(second.sent).toEqual(["r11", "r12", "r21", "r13"]);
      expect(server.at(winnersAt(2, 1)).status).toBe("COMPLETED");
    });

    it("recovers when a stale-version rejection hides a save that landed", async () => {
      const { server, run } = setup(chain);
      server.faults.push({ lostResponse: { kind: "NetworkError" } });
      const first = await run();
      expect(first.outcome).toBe("offline");
      const second = await run({ snapshot: first.snapshot, queue: first.queue });
      expect(second.sent).toEqual(["r11", "r12", "r21", "r13"]);
    });

    it("needs the same Participants as well as the same result", async () => {
      const { server, run } = setup(chain);
      // The server has r11's Match completed identically, but with the other Participant as winner's opponent
      // changed: simulate by queueing a report whose Participants differ from the server's.
      server.external(winnersAt(1, 1), aWins);
      const result = await run({
        queue: chain(setup(chain).snapshot).map((r) => (r.id === "r11" ? { ...r, participantBId: "p7" } : r)),
      });
      expect(statuses(result.queue).r11).toBe("conflict");
    });
  });

  describe("a rejection", () => {
    it("makes a stale report with a different server result a Conflict, blocks its dependents, and sends the independent ones", async () => {
      const { server, run } = setup(chain);
      server.external(winnersAt(1, 1), bWins);
      const result = await run();
      expect(result.outcome).toBe("done");
      expect(statuses(result.queue)).toEqual({ r11: "conflict", r12: "sent", r21: "blocked", r13: "sent" });
      const conflict = result.queue.find((r) => r.id === "r11")!;
      expect(conflict.conflictReason).toContain("This Match has changed since you opened it");
      expect(result.queue.find((r) => r.id === "r21")!.conflictReason).toBe(BLOCKED_BY_CONFLICT);
      // r21 was never sent, and the working snapshot has the server's Match.
      expect(server.calls.map((c) => c.matchId)).not.toContain(server.at(winnersAt(2, 1)).id);
      expect(rowAt(result.snapshot.matches, winnersAt(1, 1)).winnerId).toBe(
        server.at(winnersAt(1, 1)).winnerId,
      );
    });

    it("holds the dependents at once, in the update that reports the Conflict", async () => {
      const { server, run, updates } = setup(chain);
      server.external(winnersAt(1, 1), bWins);
      await run();
      const conflictUpdate = updates.find((q) => q.some((r) => r.status === "conflict"))!;
      expect(statuses(conflictUpdate)).toMatchObject({ r11: "conflict", r21: "blocked" });
    });

    it("makes a Match that isn't Ready a Conflict", async () => {
      const { server, run } = setup(chain);
      server.external(winnersAt(1, 1), aWins);
      server.external(winnersAt(1, 2), bWins);
      // r12 is stale and the server's result differs; r11's was already there.
      const result = await run();
      expect(statuses(result.queue)).toMatchObject({
        r11: "sent",
        r12: "conflict",
        r21: "blocked",
        r13: "sent",
      });
    });

    it("makes an invalid Score a Conflict with the server's message", async () => {
      const { run } = setup((snapshot) => {
        const q = queueReport(snapshot, [], winnersAt(1, 1), aWins, "bad");
        return q.map((r) => ({ ...r, result: played(3, 0) }));
      });
      const result = await run();
      expect(statuses(result.queue).bad).toBe("conflict");
      expect(result.queue[0]!.conflictReason).toContain("isn't a valid Score");
    });

    it("makes a Match that no longer exists a Conflict", async () => {
      const { run } = setup((snapshot) => queueReport(snapshot, [], winnersAt(1, 1), aWins, "gone"));
      const snapshot = makeSnapshot({ seeds: 8 });
      const result = await replayQueue({
        snapshot,
        queue: queueReport(snapshot, [], winnersAt(1, 1), aWins, "gone"),
        send: async ({ matchId }) => ({
          ok: false,
          error: { kind: "NotFoundError", entity: "Match", id: matchId },
        }),
        loadMatch: async () => null,
      });
      expect(statuses(result.queue).gone).toBe("conflict");
      expect(result.queue[0]!.conflictReason).toContain("doesn't exist any more");
    });

    it("makes a stale report a Conflict when the Match can't be read again", async () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      const result = await replayQueue({
        snapshot,
        queue: queueReport(snapshot, [], winnersAt(1, 1), aWins, "x"),
        send: async ({ matchId }) => ({
          ok: false,
          error: { kind: "StaleMatchVersionError", matchId, currentVersion: 4 },
        }),
        loadMatch: async () => null,
      });
      expect(statuses(result.queue).x).toBe("conflict");
    });

    it("stops and keeps the report queued if the fresh read itself fails", async () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      const result = await replayQueue({
        snapshot,
        queue: queueReport(snapshot, [], winnersAt(1, 1), aWins, "x"),
        send: async ({ matchId }) => ({
          ok: false,
          error: { kind: "StaleMatchVersionError", matchId, currentVersion: 4 },
        }),
        loadMatch: async () => {
          throw new Error("offline");
        },
      });
      expect(result.outcome).toBe("offline");
      expect(statuses(result.queue).x).toBe("queued");
    });

    it("skips a queued report that depends on a report already in Conflict, and never sends it", async () => {
      const { server, run, queue } = setup(chain);
      const held = queue.map((r) => (r.id === "r11" ? { ...r, status: "conflict" as const } : r));
      const result = await run({ queue: held });
      expect(statuses(result.queue)).toEqual({ r11: "conflict", r12: "sent", r21: "blocked", r13: "sent" });
      expect(server.calls).toHaveLength(2);
    });
  });

  describe("connection and access", () => {
    it("keeps the order after a network error and resumes where it stopped", async () => {
      const { server, run } = setup(chain);
      server.faults.push(null, network);
      const first = await run();
      expect(first.outcome).toBe("offline");
      expect(statuses(first.queue)).toEqual({ r11: "sent", r12: "queued", r21: "queued", r13: "queued" });
      expect(first.sent).toEqual(["r11"]);
      expect(server.calls).toHaveLength(2);

      const second = await run({ snapshot: first.snapshot, queue: removeSent(first.queue) });
      expect(second.outcome).toBe("done");
      expect(second.sent).toEqual(["r12", "r21", "r13"]);
    });

    it("retries the report after a request that never reached the server", async () => {
      const { server, run } = setup(chain);
      server.faults.push({ before: { kind: "TimeoutError" } });
      const first = await run();
      expect(first.outcome).toBe("offline");
      expect(first.sent).toEqual([]);
      const second = await run({ snapshot: first.snapshot, queue: first.queue });
      expect(second.outcome).toBe("done");
      // The retry used the same, still-correct version.
      expect(server.calls.map((c) => c.version)).toEqual([1, 1, 1, 3, 1]);
    });

    it("pauses when signed out and keeps every report queued", async () => {
      const { server, run } = setup(chain);
      server.faults.push({ before: { kind: "SignedOutError" } });
      const result = await run();
      expect(result.outcome).toBe("paused");
      expect(result.reason).toBe("signedOut");
      expect(Object.values(statuses(result.queue)).every((s) => s === "queued")).toBe(true);
      expect(server.calls).toHaveLength(1);

      const resumed = await run({ snapshot: result.snapshot, queue: result.queue });
      expect(resumed.outcome).toBe("done");
    });

    it("holds every report, in order and unharmed, while results are paused, and sends them after republish", async () => {
      const { server, run } = setup(chain);
      const paused: Fault = {
        before: {
          kind: "RuleViolationError",
          rule: "RESULTS_PAUSED",
          message: "Unpublished, results paused",
        },
      };
      server.faults.push(null, paused);
      const result = await run();

      // r11 was sent before the Tournament was Unpublished. The refused r12 and everything behind it are
      // held as they were: not a Conflict, and nothing discarded.
      expect(result.outcome).toBe("resultsPaused");
      expect(statuses(result.queue)).toEqual({ r11: "sent", r12: "queued", r21: "queued", r13: "queued" });
      expect(result.queue.every((r) => r.conflictReason === undefined)).toBe(true);
      expect(server.calls).toHaveLength(2);

      // Published again: the same queue goes through.
      const resumed = await run({ snapshot: result.snapshot, queue: result.queue });
      expect(resumed.outcome).toBe("done");
      expect(resumed.sent).toEqual(["r12", "r21", "r13"]);
      expect(server.at(winnersAt(2, 1)).status).toBe("COMPLETED");
    });

    it("marks that report and every remaining one Not allowed when access was removed, and stops", async () => {
      const { server, run } = setup(chain);
      server.faults.push(null, { before: { kind: "ForbiddenError", required: "ORGANIZER" } });
      const result = await run();
      expect(result.outcome).toBe("notAllowed");
      expect(statuses(result.queue)).toEqual({
        r11: "sent",
        r12: "notAllowed",
        r21: "notAllowed",
        r13: "notAllowed",
      });
      expect(server.calls).toHaveLength(2);
    });
  });

  it("sends a report on Grand Finals Reset under the real id from the response", async () => {
    const options = { format: "doubleElimination" as const, seeds: 4 };
    const snapshot = makeSnapshot(options);
    const server = new FakeServer(snapshot);
    let queue: QueuedReport[] = [];
    // Play the whole Bracket on the queue: A wins everywhere but Grand Finals, then Reset.
    const order = [
      winnersAt(1, 1),
      winnersAt(1, 2),
      winnersAt(2, 1),
      { side: "losers" as const, round: 1, position: 1 },
      { side: "losers" as const, round: 2, position: 1 },
    ];
    for (const p of order) queue = queueReport(snapshot, queue, p, aWins, positionKey(p));
    queue = queueReport(snapshot, queue, GRAND_FINALS, bWins, "gf");
    queue = queueReport(snapshot, queue, GRAND_FINALS_RESET, played(0, 2), "reset");
    const synthetic = queue.find((r) => r.id === "reset")!.matchId;
    expect(synthetic).toMatch(/^provisional:/);

    const result = await replayQueue({ snapshot, queue, send: server.send, loadMatch: server.loadMatch });
    expect(result.outcome).toBe("done");
    expect(result.sent).toHaveLength(7);
    const realId = server.at(GRAND_FINALS_RESET).id;
    expect(realId).not.toBe(synthetic);
    expect(server.calls[6]).toMatchObject({ matchId: realId, version: 1 });
    expect(result.queue.find((r) => r.id === "reset")!.matchId).toBe(realId);
    expect(server.at(GRAND_FINALS_RESET).status).toBe("COMPLETED");
  });

  it("makes a Grand Finals Reset report a Conflict when the server never created one", async () => {
    const options = { format: "doubleElimination" as const, seeds: 4 };
    const snapshot = makeSnapshot(options);
    const server = new FakeServer(snapshot);
    let queue: QueuedReport[] = [];
    for (const p of [winnersAt(1, 1), winnersAt(1, 2), winnersAt(2, 1)]) {
      queue = queueReport(snapshot, queue, p, aWins, positionKey(p));
    }
    queue = queueReport(snapshot, queue, { side: "losers", round: 1, position: 1 }, aWins, "l1");
    queue = queueReport(snapshot, queue, { side: "losers", round: 2, position: 1 }, aWins, "l2");
    queue = queueReport(snapshot, queue, GRAND_FINALS, bWins, "gf");
    queue = queueReport(snapshot, queue, GRAND_FINALS_RESET, aWins, "reset");
    // Another Organizer corrected the Grand Finals to the Winners Bracket side first.
    for (const r of queue.slice(0, 5)) server.external(r.position, r.result);
    server.external(GRAND_FINALS, aWins);
    const result = await replayQueue({
      snapshot: server.fetch(),
      queue,
      send: server.send,
      loadMatch: server.loadMatch,
    });
    expect(statuses(result.queue)).toMatchObject({ gf: "conflict", reset: "blocked" });
  });
});

describe("after a Conflict is resolved", () => {
  /** r11 conflicts (another Organizer reported it); r21 and r31 depend on it. */
  const build = (snapshot: BracketSnapshot) => {
    let q = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r11");
    q = queueReport(snapshot, q, winnersAt(1, 2), aWins, "r12");
    q = queueReport(snapshot, q, winnersAt(2, 1), aWins, "r21");
    q = queueReport(snapshot, q, winnersAt(1, 3), aWins, "r13");
    q = queueReport(snapshot, q, winnersAt(1, 4), aWins, "r14");
    q = queueReport(snapshot, q, winnersAt(2, 2), aWins, "r22");
    return queueReport(snapshot, q, winnersAt(3, 1), aWins, "r31");
  };

  it("sends the held reports that still fit, and the rest become Conflicts of their own", async () => {
    // Another Organizer reports (1,1) with a different Score but the same winner, and (1,3) with the other winner.
    const { snapshot, server, queue, run } = setup(build);
    server.external(winnersAt(1, 1), played(2, 1));
    server.external(winnersAt(1, 3), bWins);
    const first = await run();
    expect(statuses(first.queue)).toEqual({
      r11: "conflict",
      r12: "sent",
      r21: "blocked",
      r13: "conflict",
      r14: "sent",
      r22: "blocked",
      r31: "blocked",
    });

    // The Organizer discards both Conflicts.
    let remaining = removeSent(first.queue);
    for (const id of ["r11", "r13"]) remaining = discard(first.snapshot, remaining, id).queue;
    expect(ids(remaining)).toEqual(["r21", "r22", "r31"]);

    const rechecked = await recheckAfterResolve({
      snapshot: first.snapshot,
      queue: remaining,
      loadMatch: server.loadMatch,
    });
    expect(rechecked.offline).toBe(false);
    // r21 still fits: its winner is the same Participant. r22 doesn't: (1,3)'s winner changed.
    // r31 depended on r22, so it is held again.
    expect(statuses(rechecked.queue)).toEqual({ r21: "queued", r22: "conflict", r31: "blocked" });
    expect(rechecked.queue.find((r) => r.id === "r22")!.conflictReason).toContain(CHANGED_SINCE_QUEUED);
    expect(rechecked.queue.find((r) => r.id === "r21")!.conflictReason).toBeUndefined();

    const resumed = await run({ snapshot: rechecked.snapshot, queue: rechecked.queue });
    expect(resumed.sent).toEqual(["r21"]);
    expect(server.at(winnersAt(2, 1)).status).toBe("COMPLETED");
  });

  it("resumes a chain of held reports when they still fit, because their upstream report is queued again", async () => {
    const { server, run } = setup(build);
    server.external(winnersAt(1, 1), played(2, 1));
    const first = await run();
    expect(statuses(first.queue)).toMatchObject({ r11: "conflict", r21: "blocked" });
    const remaining = discard(first.snapshot, removeSent(first.queue), "r11").queue;
    const rechecked = await recheckAfterResolve({
      snapshot: first.snapshot,
      queue: remaining,
      loadMatch: server.loadMatch,
    });
    expect(statuses(rechecked.queue)).toEqual({ r21: "queued", r31: "queued" });
    const resumed = await run({ snapshot: rechecked.snapshot, queue: rechecked.queue });
    expect(resumed.sent).toEqual(["r21", "r31"]);
    expect(server.at(winnersAt(3, 1)).status).toBe("COMPLETED");
  });

  it("keeps a report blocked while another Conflict still holds it", async () => {
    const { server, run } = setup(build);
    server.external(winnersAt(1, 1), played(2, 1));
    server.external(winnersAt(1, 2), played(2, 1));
    const first = await run();
    expect(statuses(first.queue)).toMatchObject({ r11: "conflict", r12: "conflict", r21: "blocked" });
    const remaining = discard(first.snapshot, removeSent(first.queue), "r11").queue;
    const rechecked = await recheckAfterResolve({
      snapshot: first.snapshot,
      queue: remaining,
      loadMatch: server.loadMatch,
    });
    expect(statuses(rechecked.queue).r21).toBe("blocked");
    expect(statuses(rechecked.queue).r12).toBe("conflict");
  });

  it("re-reads the Matches upstream of a held report before checking it", async () => {
    const { snapshot, server, run } = setup(build);
    server.external(winnersAt(1, 1), played(2, 1));
    const first = await run();
    const remaining = discard(first.snapshot, removeSent(first.queue), "r11").queue;
    // The page's snapshot is the original one: it still shows (1,2) as Ready, though r12 was sent.
    const rechecked = await recheckAfterResolve({ snapshot, queue: remaining, loadMatch: server.loadMatch });
    expect(rowAt(rechecked.snapshot.matches, winnersAt(1, 2)).status).toBe("COMPLETED");
    expect(statuses(rechecked.queue).r21).toBe("queued");
  });

  it("reports offline and changes nothing if the fresh read fails", async () => {
    const { server, run } = setup(build);
    server.external(winnersAt(1, 1), played(2, 1));
    const first = await run();
    const remaining = discard(first.snapshot, removeSent(first.queue), "r11").queue;
    const result = await recheckAfterResolve({
      snapshot: first.snapshot,
      queue: remaining,
      loadMatch: async () => {
        throw new Error("offline");
      },
    });
    expect(result.offline).toBe(true);
    expect(result.queue).toEqual(remaining);
  });

  it("does nothing when no report is blocked", async () => {
    const { server, snapshot, queue } = setup(build);
    const result = await recheckAfterResolve({ snapshot, queue, loadMatch: server.loadMatch });
    expect(result).toEqual({ queue, snapshot, offline: false });
  });
});
