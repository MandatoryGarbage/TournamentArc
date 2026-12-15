import type { MatchPosition } from "@tournamentarc/bracket-engine";
import { describe, expect, it } from "vitest";
import { positionKey, matchPosition } from "./engine-state";
import { enqueue } from "./enter";
import {
  BLOCKED_BY_CONFLICT,
  CHANGED_SINCE_QUEUED,
  dependentsOf,
  projectQueue,
  reportDependencies,
} from "./project";
import {
  FakeServer,
  GRAND_FINALS,
  GRAND_FINALS_RESET,
  aWins,
  bWins,
  dq,
  losersAt,
  makeSnapshot,
  participantId,
  played,
  queueReport,
  rowAt,
  stageOf,
  winnersAt,
} from "./testing";
import type { BracketSnapshot, QueuedReport } from "./types";

/** Reports every Match that's Ready in the projection, round after round, until none is left. */
function playOut(
  snapshot: BracketSnapshot,
  queue: QueuedReport[] = [],
  options: {
    result?: (a: string, b: string, key: string) => QueuedReport["result"];
    only?: (poolId: string) => boolean;
    skip?: MatchPosition;
  } = {},
): QueuedReport[] {
  const pick = options.result ?? (() => aWins);
  for (;;) {
    const ready = projectQueue(snapshot, queue).matches.find(
      (m) =>
        (m.status === "READY" || m.status === "IN_PROGRESS") &&
        (options.only?.(m.poolId) ?? true) &&
        (!options.skip || positionKey(matchPosition(m)) !== positionKey(options.skip)) &&
        !queue.some((r) => positionKey(r.position) === positionKey(matchPosition(m))),
    );
    if (!ready) return queue;
    queue = queueReport(
      snapshot,
      queue,
      matchPosition(ready),
      pick(ready.participantAId!, ready.participantBId!, positionKey(matchPosition(ready))),
    );
  }
}

const statusesOf = (queue: readonly QueuedReport[]) => queue.map((r) => r.status);

describe("projecting Queued reports", () => {
  it("applies a single report and marks only the Matches it changed as Provisional", () => {
    const snapshot = makeSnapshot();
    const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
    const projection = projectQueue(snapshot, queue);

    const first = rowAt(projection.matches, winnersAt(1, 1));
    expect(first).toMatchObject({ status: "COMPLETED", outcome: "PLAYED", scoreA: 2, scoreB: 0 });
    expect(first.winnerId).toBe(first.participantAId);
    expect(first.version).toBe(rowAt(snapshot.matches, winnersAt(1, 1)).version);
    expect(first.reportedAt).toBeNull();

    // The winner moved on, but the next Match still waits for its other Participant.
    const next = rowAt(projection.matches, winnersAt(2, 1));
    expect(next.participantAId).toBe(first.winnerId);
    expect(next.status).toBe("PENDING");

    const provisional = [...projection.provisionalMatchIds];
    expect(provisional.sort()).toEqual([first.id, next.id].sort());
    expect(projection.queue).toEqual(queue);
    // Untouched Matches are the snapshot's own rows.
    expect(rowAt(projection.matches, winnersAt(1, 2))).toBe(rowAt(snapshot.matches, winnersAt(1, 2)));
  });

  it("does not touch the snapshot it is given", () => {
    const snapshot = makeSnapshot();
    const before = JSON.stringify(snapshot);
    projectQueue(snapshot, queueReport(snapshot, [], winnersAt(1, 1), aWins));
    expect(JSON.stringify(snapshot)).toBe(before);
  });

  it("chains through a whole Bracket: later Rounds become Ready and reportable", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const queue = playOut(snapshot);
    expect(queue).toHaveLength(7);
    expect(statusesOf(queue).every((s) => s === "queued")).toBe(true);

    const projection = projectQueue(snapshot, queue);
    expect(projection.matches.every((m) => m.status === "COMPLETED")).toBe(true);
    // The champion is the top Seed, who always sat in slot A.
    expect(rowAt(projection.matches, winnersAt(3, 1)).winnerId).toBe(participantId(1));
    expect(projection.queue).toEqual(queue);
    expect(projection.stageBoundaryReached).toBe(false);
  });

  it("makes the next Round reportable as soon as both feeders are reported", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
    expect(rowAt(projectQueue(snapshot, queue).matches, winnersAt(2, 1)).status).toBe("PENDING");
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins);
    expect(rowAt(projectQueue(snapshot, queue).matches, winnersAt(2, 1)).status).toBe("READY");
  });

  it("projects a DQ report: the other Participant wins and advances", () => {
    const snapshot = makeSnapshot();
    const match = rowAt(snapshot.matches, winnersAt(1, 1));
    const queue = queueReport(snapshot, [], winnersAt(1, 1), dq(match.participantAId!));
    const projection = projectQueue(snapshot, queue);
    const projected = rowAt(projection.matches, winnersAt(1, 1));
    expect(projected).toMatchObject({
      outcome: "DQ",
      dqParticipantId: match.participantAId,
      winnerId: match.participantBId,
    });
    expect(projected.scoreA).toBeNull();
    expect(rowAt(projection.matches, winnersAt(2, 1)).participantAId).toBe(match.participantBId);
  });

  it("drops a Winners Bracket loser into the Losers Bracket in Double Elimination", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4 });
    const loser = rowAt(snapshot.matches, winnersAt(1, 1)).participantBId;
    const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
    const projection = projectQueue(snapshot, queue);
    const dropped = projection.matches.filter(
      (m) => m.side === "LOSERS" && (m.participantAId === loser || m.participantBId === loser),
    );
    expect(dropped).toHaveLength(1);
    expect(projection.provisionalMatchIds.has(dropped[0]!.id)).toBe(true);
  });

  it("creates Grand Finals Reset with a synthetic id, marked Provisional", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4 });
    // Participant A wins everywhere except Grand Finals, which the Losers Bracket side (B) wins.
    const queue = playOut(snapshot, [], {
      result: (_a, _b, key) => (key === positionKey(GRAND_FINALS) ? bWins : aWins),
      skip: GRAND_FINALS_RESET,
    });
    expect(queue.some((r) => positionKey(r.position) === positionKey(GRAND_FINALS_RESET))).toBe(false);

    const projection = projectQueue(snapshot, queue);
    const reset = rowAt(projection.matches, GRAND_FINALS_RESET);
    expect(reset.id).toBe(`provisional:${positionKey(GRAND_FINALS_RESET)}`);
    expect(reset.status).toBe("READY");
    expect(reset.version).toBe(0);
    expect(projection.provisionalMatchIds.has(reset.id)).toBe(true);
    expect(snapshot.matches.some((m) => m.id === reset.id)).toBe(false);

    // It's reportable; the report stores the synthetic id and depends on the Grand Finals report.
    const withReset = queueReport(snapshot, queue, GRAND_FINALS_RESET, aWins);
    const added = withReset[withReset.length - 1]!;
    expect(added.matchId).toBe(reset.id);
    expect(reportDependencies(snapshot, withReset).get(added.id)).toContain(
      queue.find((r) => positionKey(r.position) === positionKey(GRAND_FINALS))!.id,
    );
    expect(projectQueue(snapshot, withReset).queue).toEqual(withReset);
  });

  it("doesn't create Grand Finals Reset when the Winners Bracket side wins Grand Finals", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4 });
    const projection = projectQueue(snapshot, playOut(snapshot));
    expect(
      projection.matches.some((m) => positionKey(matchPosition(m)) === positionKey(GRAND_FINALS_RESET)),
    ).toBe(false);
  });

  it("uses the snapshot's own Reset row, with its real id, once the server has it", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4 });
    const server = new FakeServer(snapshot);
    const queue = playOut(snapshot, [], {
      result: (_a, _b, key) => (key === positionKey(GRAND_FINALS) ? bWins : aWins),
      skip: GRAND_FINALS_RESET,
    });
    for (const r of queue) server.external(r.position, r.result);
    const synced = server.fetch();
    const projection = projectQueue(synced, queueReport(synced, [], GRAND_FINALS_RESET, aWins));
    const reset = rowAt(projection.matches, GRAND_FINALS_RESET);
    expect(reset.id).toBe(server.at(GRAND_FINALS_RESET).id);
    expect(reset.version).toBe(1);
  });

  describe("Stage boundary", () => {
    // 16 Participants in 2 Pools, then a final Stage. Nothing past Stage 1 exists on the server.
    const stages = [stageOf(8, 2), stageOf(null)];
    const snapshot = () => makeSnapshot({ seeds: 16, stages });

    it("stops the chain at the end of the Stage and says so", () => {
      const s = snapshot();
      expect(s.matches.every((m) => m.poolId.startsWith("pool-1-"))).toBe(true);
      const queue = playOut(s);
      const projection = projectQueue(s, queue);
      expect(projection.stageBoundaryReached).toBe(true);
      expect(projection.matches).toHaveLength(s.matches.length);
      // Every Match of Stage 1 is done and nothing of Stage 2 was invented.
      expect(projection.matches.every((m) => m.status === "COMPLETED")).toBe(true);
      expect(projection.matches.every((m) => m.poolId.startsWith("pool-1-"))).toBe(true);
      expect(projection.pools.get("pool-1-1")).toEqual({ complete: true, provisional: true });
      expect(projection.pools.get("pool-1-2")).toEqual({ complete: true, provisional: true });
    });

    it("reports Pool completion per Pool, Provisional until the server agrees", () => {
      const s = snapshot();
      const queue = playOut(s, [], { only: (poolId) => poolId === "pool-1-1" });
      const projection = projectQueue(s, queue);
      expect(projection.pools.get("pool-1-1")).toEqual({ complete: true, provisional: true });
      expect(projection.pools.get("pool-1-2")).toEqual({ complete: false, provisional: false });
      // One Pool done isn't the Stage boundary.
      expect(projection.stageBoundaryReached).toBe(false);
      expect(projection.pools.has("pool-2-1")).toBe(true);
      expect(projection.pools.get("pool-2-1")).toEqual({ complete: false, provisional: false });
    });

    it("computes no Qualifier slots or Placements: only Matches that exist on the server appear", () => {
      const s = snapshot();
      const projection = projectQueue(s, playOut(s));
      const serverIds = new Set(s.matches.map((m) => m.id));
      expect(projection.matches.every((m) => serverIds.has(m.id))).toBe(true);
      expect(projection).not.toHaveProperty("placements");
      expect(projection).not.toHaveProperty("qualifiers");
    });

    it("has no boundary when nothing is queued and the Stage is unfinished", () => {
      expect(projectQueue(snapshot(), []).stageBoundaryReached).toBe(false);
    });
  });

  describe("reports that no longer fit", () => {
    it("turns a report into a Conflict when another Organizer reported the Match first", () => {
      const snapshot = makeSnapshot();
      const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
      const server = new FakeServer(snapshot);
      server.external(winnersAt(1, 1), bWins);

      const projection = projectQueue(server.fetch(), queue);
      expect(projection.queue[0]).toMatchObject({ status: "conflict" });
      expect(projection.queue[0]!.conflictReason).toContain(CHANGED_SINCE_QUEUED);
      // The server's result is what's shown, and it isn't Provisional.
      const shown = rowAt(projection.matches, winnersAt(1, 1));
      expect(shown.winnerId).toBe(
        snapshot.matches.find((m) => m.position === 1 && m.round === 1 && m.side === "WINNERS")!
          .participantBId,
      );
      expect(projection.provisionalMatchIds.size).toBe(0);
    });

    it("blocks the reports that depended on the Conflict", () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "first");
      queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "second");
      queue = queueReport(snapshot, queue, winnersAt(2, 1), aWins, "dependent");
      queue = queueReport(snapshot, queue, winnersAt(1, 3), aWins, "independent");
      const server = new FakeServer(snapshot);
      server.external(winnersAt(1, 1), bWins);

      const projection = projectQueue(server.fetch(), queue);
      const byId = Object.fromEntries(projection.queue.map((r) => [r.id, r]));
      expect(byId.first!.status).toBe("conflict");
      expect(byId.second!.status).toBe("queued");
      expect(byId.dependent!.status).toBe("blocked");
      expect(byId.dependent!.conflictReason).toBe(BLOCKED_BY_CONFLICT);
      // The structured reasons, so nothing parses the messages.
      expect(byId.dependent!.rejection).toBe("blocked");
      expect(byId.first!.rejection).toBe("notReady");
      expect(byId.independent!.rejection).toBeUndefined();
      expect(byId.independent!.status).toBe("queued");
      // The Match the blocked report waits on isn't advanced by it.
      expect(rowAt(projection.matches, winnersAt(2, 1)).status).not.toBe("COMPLETED");
    });

    it("keeps a blocked report blocked on later projections, and a conflict a conflict", () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "first");
      queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "second");
      queue = queueReport(snapshot, queue, winnersAt(2, 1), aWins, "dependent");
      const server = new FakeServer(snapshot);
      server.external(winnersAt(1, 1), bWins);
      const once = projectQueue(server.fetch(), queue).queue;
      const twice = projectQueue(server.fetch(), once).queue;
      expect(twice).toEqual(once);
    });

    it("is a Conflict when the Match has different Participants than when queued", () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
      const tampered = [{ ...queue[0]!, participantBId: participantId(5) }];
      const projection = projectQueue(snapshot, tampered);
      expect(projection.queue[0]!.status).toBe("conflict");
      expect(projection.queue[0]!.conflictReason).toContain("different Participants");
    });

    it("is a Conflict when the Match is unknown or not Ready", () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      const base = queueReport(snapshot, [], winnersAt(1, 1), aWins)[0]!;
      const unknown = { ...base, position: winnersAt(9, 9) };
      expect(projectQueue(snapshot, [unknown]).queue[0]).toMatchObject({
        status: "conflict",
        conflictReason: CHANGED_SINCE_QUEUED,
      });
      const pending = { ...base, position: winnersAt(2, 1) };
      expect(projectQueue(snapshot, [pending]).queue[0]!.status).toBe("conflict");
    });

    it("is a Conflict, with the engine's message, for an invalid Score", () => {
      const snapshot = makeSnapshot();
      const match = rowAt(snapshot.matches, winnersAt(1, 1));
      const queue = enqueue([], {
        matchId: match.id,
        position: winnersAt(1, 1),
        participantAId: match.participantAId!,
        participantBId: match.participantBId!,
        result: played(3, 0),
      });
      const [report] = projectQueue(snapshot, queue).queue;
      expect(report!.status).toBe("conflict");
      expect(report!.conflictReason).toContain("isn't a valid Score");
    });

    it("counts a report as satisfied when the server already has exactly that result", () => {
      const snapshot = makeSnapshot();
      const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
      const server = new FakeServer(snapshot);
      server.external(winnersAt(1, 1), aWins);
      const projection = projectQueue(server.fetch(), queue);
      expect(projection.satisfied).toEqual([queue[0]!.id]);
      expect(projection.queue[0]!.status).toBe("queued");
      expect(projection.provisionalMatchIds.size).toBe(0);
    });

    it("applies held statuses as given and never projects them", () => {
      const snapshot = makeSnapshot();
      const [r] = queueReport(snapshot, [], winnersAt(1, 1), aWins);
      for (const status of ["conflict", "blocked", "notAllowed"] as const) {
        const projection = projectQueue(snapshot, [{ ...r!, status }]);
        expect(projection.queue[0]!.status).toBe(status);
        expect(projection.provisionalMatchIds.size).toBe(0);
      }
    });

    it("applies a report that is already sending, and drops sent ones", () => {
      const snapshot = makeSnapshot({ seeds: 8 });
      let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "a");
      queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "b");
      queue = queue.map((r) =>
        r.id === "a"
          ? { ...r, status: "sending" as const }
          : { ...r, status: r.id === "b" ? ("sent" as const) : r.status },
      );
      const projection = projectQueue(snapshot, queue);
      expect(projection.queue.map((r) => r.id)).toEqual(["a"]);
      expect(rowAt(projection.matches, winnersAt(1, 1)).status).toBe("COMPLETED");
      expect(rowAt(projection.matches, winnersAt(1, 2)).status).toBe("READY");
    });
  });

  it("re-projects on a snapshot a live event moved forward", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins);
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins);
    const server = new FakeServer(snapshot);
    // Another Organizer reports an unrelated Match: its row has a higher version.
    server.external(winnersAt(1, 4), aWins);
    const projection = projectQueue(server.fetch(), queue);
    expect(statusesOf(projection.queue)).toEqual(["queued", "queued"]);
    const other = rowAt(projection.matches, winnersAt(1, 4));
    expect(other.version).toBe(2);
    expect(projection.provisionalMatchIds.has(other.id)).toBe(false);
    expect(rowAt(projection.matches, winnersAt(2, 1)).status).toBe("READY");
    expect(rowAt(projection.matches, winnersAt(2, 2)).participantBId).toBe(other.winnerId);
  });
});

describe("dependencies between reports", () => {
  it("depends on the reports whose winner or loser fills the Match", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r11");
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "r12");
    queue = queueReport(snapshot, queue, winnersAt(1, 3), aWins, "r13");
    queue = queueReport(snapshot, queue, winnersAt(2, 1), aWins, "r21");
    const deps = reportDependencies(snapshot, queue);
    expect(deps.get("r11")).toEqual([]);
    expect(deps.get("r21")).toEqual(["r11", "r12"]);
    expect(dependentsOf(deps, "r11", queue).map((r) => r.id)).toEqual(["r21"]);
    expect(dependentsOf(deps, "r13", queue)).toEqual([]);
  });

  it("is transitive", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const queue = playOut(snapshot);
    const deps = reportDependencies(snapshot, queue);
    const first = queue.find((r) => positionKey(r.position) === positionKey(winnersAt(1, 1)))!;
    const final = queue.find((r) => positionKey(r.position) === positionKey(winnersAt(3, 1)))!;
    expect(deps.get(final.id)).not.toContain(first.id);
    expect(dependentsOf(deps, first.id, queue).map((r) => positionKey(r.position))).toEqual([
      positionKey(winnersAt(2, 1)),
      positionKey(winnersAt(3, 1)),
    ]);
  });

  it("follows a Winners Bracket loser into the Losers Bracket", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "w11");
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "w12");
    queue = queueReport(snapshot, queue, losersAt(1, 1), aWins, "l11");
    const deps = reportDependencies(snapshot, queue);
    expect(deps.get("l11")).toEqual(["w11", "w12"]);
  });

  it("ignores a source Match the server already holds Completed", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const server = new FakeServer(snapshot);
    server.external(winnersAt(1, 1), aWins);
    const synced = server.fetch();
    let queue = queueReport(synced, [], winnersAt(1, 2), aWins, "r12");
    queue = queueReport(synced, queue, winnersAt(2, 1), aWins, "r21");
    expect(reportDependencies(synced, queue).get("r21")).toEqual(["r12"]);
  });

  it("leaves out sent reports", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r11");
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "r12");
    queue = queueReport(snapshot, queue, winnersAt(2, 1), aWins, "r21");
    queue = queue.map((r) => (r.id === "r11" ? { ...r, status: "sent" as const } : r));
    const deps = reportDependencies(snapshot, queue);
    expect(deps.has("r11")).toBe(false);
    expect(deps.get("r21")).toEqual(["r12"]);
  });

  it("projection exposes the direct dependencies of the reports it keeps", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    let queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r11");
    queue = queueReport(snapshot, queue, winnersAt(1, 2), aWins, "r12");
    queue = queueReport(snapshot, queue, winnersAt(2, 1), aWins, "r21");
    expect(projectQueue(snapshot, queue).dependsOn.get("r21")).toEqual(["r11", "r12"]);
  });
});

describe("a Bracket with a vacant Bracket Seed (round-robin spec decision 19)", () => {
  // Double Elimination for 8 with Bracket Seeds 5 and 8 vacant. Winners Round 1 is 1 v 8 and 4 v 5,
  // both Byes, so Losers Round 1 Match 1 is nobody v nobody. 2 v 7 and 3 v 6 are played.
  const vacancies = () => makeSnapshot({ format: "doubleElimination", seeds: 8, vacant: [5, 8] });

  it("moves a loser past the Bye, with no Match against it", () => {
    // Seed 8 alone vacant: the loser of 4 v 5 has nobody to play in Losers Round 1.
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 8, vacant: [8] });
    const queue = queueReport(snapshot, [], winnersAt(1, 2), aWins, "w12");

    const projection = projectQueue(snapshot, queue);

    expect(statusesOf(projection.queue)).toEqual(["queued"]);
    const loser = rowAt(snapshot.matches, winnersAt(1, 2)).participantBId;
    const next = rowAt(projection.matches, losersAt(2, 1));
    expect([next.participantAId, next.participantBId]).toContain(loser);
    expect(projection.matches.map((m) => m.id).sort()).toEqual(snapshot.matches.map((m) => m.id).sort());
  });

  it("depends on a report through a Match against a Bye that is still waiting", () => {
    // Seed 8 alone vacant: Losers Round 1 Match 1 waits on the loser of 4 v 5, who then moves on.
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 8, vacant: [8] });
    let queue = queueReport(snapshot, [], winnersAt(1, 2), aWins, "w12");
    queue = queueReport(snapshot, queue, winnersAt(1, 3), aWins, "w13");
    queue = queueReport(snapshot, queue, winnersAt(1, 4), aWins, "w14");
    queue = queueReport(snapshot, queue, winnersAt(2, 2), aWins, "w22");
    // The loser of Winners Round 2 Match 2 drops into Losers Round 2 Match 1 against the loser of 4 v 5.
    queue = queueReport(snapshot, queue, losersAt(2, 1), aWins, "l21");

    expect(reportDependencies(snapshot, queue).get("l21")).toEqual(["w12", "w22"]);
  });

  it("plays out the whole Bracket as the server would, Grand Finals Reset included", () => {
    const snapshot = vacancies();
    const queue = playOut(snapshot, [], { result: () => bWins });
    const server = new FakeServer(snapshot);
    for (const r of queue) server.external(r.position as MatchPosition, r.result);

    const projection = projectQueue(snapshot, queue);

    expect(queue.map((r) => positionKey(r.position))).toContain(positionKey(GRAND_FINALS_RESET));
    expect(statusesOf(projection.queue)).toEqual(queue.map(() => "queued"));
    const shown = (matches: typeof projection.matches) =>
      matches
        .map((m) => [positionKey(matchPosition(m)), m.participantAId, m.participantBId, m.status, m.winnerId])
        .sort();
    expect(shown(projection.matches)).toEqual(shown(server.fetch().matches));
    expect(projection.pools.get("pool-1-1")).toEqual({ complete: true, provisional: true });
  });
});
