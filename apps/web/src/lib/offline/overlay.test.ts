import type { MatchState } from "@tournamentarc/bracket-engine";
import { describe, expect, it } from "vitest";
import { positionKey, seedIndex, toMatchState } from "./engine-state";
import {
  hasProvisional,
  overlayBracketMatches,
  overlayMatchRefs,
  overlayQueueRows,
  panelMatchFromSnapshot,
  poolCompletion,
} from "./overlay";
import { projectQueue } from "./project";
import {
  GRAND_FINALS,
  GRAND_FINALS_RESET,
  aWins,
  bWins,
  makeSnapshot,
  queueReport,
  queueRowsOf,
  rowAt,
  stageOf,
  winnersAt,
} from "./testing";
import type { BracketSnapshot, QueuedReport } from "./types";

function queue(snapshot: BracketSnapshot, ...positions: number[]): QueuedReport[] {
  let q: QueuedReport[] = [];
  const spots = [winnersAt(1, 1), winnersAt(1, 2), winnersAt(2, 1)];
  for (const i of positions) q = queueReport(snapshot, q, spots[i - 1]!, aWins, `r${i}`);
  return q;
}

describe("the Match queue overlay", () => {
  it("is exactly the server's rows with an empty queue", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const rows = queueRowsOf(snapshot);
    const projection = projectQueue(snapshot, []);
    expect(overlayQueueRows(rows, snapshot, projection)).toBe(rows);
    expect(overlayQueueRows(rows, null, null)).toBe(rows);
    expect(hasProvisional(projection)).toBe(false);
  });

  it("keeps a reported Match in the list, flagged, and leaves other rows alone", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const rows = queueRowsOf(snapshot);
    const projection = projectQueue(snapshot, queue(snapshot, 1));
    const out = overlayQueueRows(rows, snapshot, projection);
    const reported = out.find((r) => r.matchId === rowAt(snapshot.matches, winnersAt(1, 1)).id)!;
    expect(reported).toMatchObject({ provisional: "reported", queueStatus: "queued", queuedReportId: "r1" });
    const other = out.find((r) => r.matchId === rowAt(snapshot.matches, winnersAt(1, 2)).id)!;
    expect(other).toBe(rows.find((r) => r.matchId === other.matchId));
    expect(other.provisional).toBeUndefined();
    // Nothing became Ready yet: Match 2:1 still waits for 1:2.
    expect(out.filter((r) => r.provisional === "ready")).toEqual([]);
  });

  it("adds the Match a report made Ready, built from the snapshot, and the chain's reported Match", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const rows = queueRowsOf(snapshot);
    const projection = projectQueue(snapshot, queue(snapshot, 1, 2));
    const out = overlayQueueRows(rows, snapshot, projection);
    const ready = out.filter((r) => r.provisional === "ready");
    expect(ready).toHaveLength(1);
    expect(ready[0]).toMatchObject({
      round: 2,
      position: 1,
      status: "READY",
      calledAt: null,
      stageName: "Stage 1",
      roundName: snapshot.roundNames["WINNERS:2"],
    });
    // Both Participants come from the reports: the winners (Seeds 1 and 3, A winning 2-0).
    expect([ready[0]!.participantA.seed, ready[0]!.participantB.seed].sort()).toEqual([1, 4]);
    expect(ready[0]!.participantA.entryName).toMatch(/^Player /);

    // One more report, on the Match that was made Ready: it is a reported row not in the server's list.
    const q = queueReport(snapshot, queue(snapshot, 1, 2), winnersAt(2, 1), aWins, "r3");
    const chained = overlayQueueRows(rows, snapshot, projectQueue(snapshot, q));
    expect(chained.find((r) => r.queuedReportId === "r3")).toMatchObject({
      provisional: "reported",
      round: 2,
    });
    expect(chained.filter((r) => r.provisional === "ready")).toEqual([]);
  });

  it("draws a Conflict on its own row without calling the Match reported", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const rows = queueRowsOf(snapshot);
    const q: QueuedReport[] = queue(snapshot, 1).map((r) => ({
      ...r,
      status: "conflict",
      conflictReason: "x",
    }));
    const out = overlayQueueRows(rows, snapshot, projectQueue(snapshot, q));
    const row = out.find((r) => r.queuedReportId === "r1")!;
    expect(row.queueStatus).toBe("conflict");
    expect(row.provisional).toBeUndefined();
  });
});

describe("the Match panel from the snapshot", () => {
  it("builds a Ready Match like the server's read", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const projection = projectQueue(snapshot, []);
    const match = rowAt(snapshot.matches, winnersAt(1, 1));
    expect(panelMatchFromSnapshot(snapshot, projection, match.id)).toMatchObject({
      matchId: match.id,
      version: 1,
      status: "READY",
      stageName: "Stage 1",
      poolNumber: 1,
      poolLabel: null,
      side: "WINNERS",
      round: 1,
      position: 1,
      firstTo: 2,
      participantA: { seed: 1, entryName: "Player 1" },
      result: null,
    });
    expect(panelMatchFromSnapshot(snapshot, projection, "nope")).toBeNull();
  });

  it("shows a queued result, and a Match that only the projection made Ready", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const projection = projectQueue(snapshot, queue(snapshot, 1, 2));
    const first = rowAt(snapshot.matches, winnersAt(1, 1));
    const panel = panelMatchFromSnapshot(snapshot, projection, first.id)!;
    expect(panel.status).toBe("COMPLETED");
    expect(panel.result).toMatchObject({ outcome: "PLAYED", scoreA: 2, scoreB: 0 });
    expect(panel.provisional).toEqual({ reportId: "r1", status: "queued" });

    const next = rowAt(projection.matches, winnersAt(2, 1));
    const ready = panelMatchFromSnapshot(snapshot, projection, next.id)!;
    expect(ready.status).toBe("READY");
    expect(ready.participantA).not.toBeNull();
    expect(ready.participantB).not.toBeNull();
    expect(ready.provisional).toBeUndefined();
  });
});

describe("the Bracket overlay", () => {
  const states = (snapshot: BracketSnapshot): MatchState[] => {
    const index = seedIndex(snapshot.seeds);
    return snapshot.matches.map((m) => toMatchState(m, index));
  };

  it("is the page's own matches with an empty queue", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const page = states(snapshot);
    const out = overlayBracketMatches(page, snapshot, projectQueue(snapshot, []));
    expect(out.matches).toBe(page);
    expect(out.provisional.size).toBe(0);
    const refs = snapshot.matches.map((m) => ({
      matchId: m.id,
      position: toMatchState(m, seedIndex(snapshot.seeds)).position,
      version: m.version,
    }));
    expect(overlayMatchRefs(refs, projectQueue(snapshot, []))).toBe(refs);
  });

  it("replaces provisional Matches with the projected state and flags them", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    const page = states(snapshot);
    const out = overlayBracketMatches(page, snapshot, projectQueue(snapshot, queue(snapshot, 1, 2)));
    const byKey = new Map(out.matches.map((m) => [positionKey(m.position), m]));
    expect(byKey.get(positionKey(winnersAt(1, 1)))!.status).toBe("completed");
    expect(byKey.get(positionKey(winnersAt(2, 1)))!.status).toBe("ready");
    expect([...out.provisional].sort()).toEqual(
      [winnersAt(1, 1), winnersAt(1, 2), winnersAt(2, 1)].map(positionKey).sort(),
    );
    // Matches no report touched are the page's own objects.
    expect(byKey.get(positionKey(winnersAt(1, 3)))).toBe(
      page.find((m) => positionKey(m.position) === positionKey(winnersAt(1, 3))),
    );
  });

  it("adds a Grand Finals Reset that only reports created, with a provisional id the panel can open", () => {
    const snapshot = makeSnapshot({ format: "doubleElimination", seeds: 4, reset: true });
    // Play the whole bracket through Grand Finals in the queue, with the Losers Bracket finalist winning it.
    let q: QueuedReport[] = [];
    const play = (position: ReturnType<typeof winnersAt>, result = aWins) => {
      q = queueReport(snapshot, q, position, result);
    };
    const losers = (round: number, position: number) => ({ side: "losers" as const, round, position });
    play(winnersAt(1, 1));
    play(winnersAt(1, 2));
    play(losers(1, 1));
    play(winnersAt(2, 1));
    play(losers(2, 1));
    play(GRAND_FINALS, bWins);
    const projection = projectQueue(snapshot, q);
    expect(projection.queue.every((r) => r.status === "queued")).toBe(true);
    const page = states(snapshot);
    const out = overlayBracketMatches(page, snapshot, projection);
    expect(out.matches.some((m) => positionKey(m.position) === positionKey(GRAND_FINALS_RESET))).toBe(true);
    const refs = overlayMatchRefs(
      snapshot.matches.map((m) => ({
        matchId: m.id,
        position: toMatchState(m, seedIndex(snapshot.seeds)).position,
        version: m.version,
      })),
      projection,
    );
    expect(refs.find((r) => positionKey(r.position) === positionKey(GRAND_FINALS_RESET))!.matchId).toBe(
      "provisional:grandFinals:2:1",
    );
    // And the panel can be built for it.
    const panel = panelMatchFromSnapshot(snapshot, projection, "provisional:grandFinals:2:1");
    expect(panel).toMatchObject({ status: "READY", side: "GRAND_FINALS", round: 2 });
  });
});

describe("Pool completion", () => {
  it("is provisional when only Queued reports complete it, and never touches what the server says", () => {
    const snapshot = makeSnapshot({ seeds: 8, stages: [stageOf(2), stageOf(null)] });
    let q: QueuedReport[] = [];
    for (const p of [
      winnersAt(1, 1),
      winnersAt(1, 2),
      winnersAt(1, 3),
      winnersAt(1, 4),
      winnersAt(2, 1),
      winnersAt(2, 2),
    ]) {
      q = queueReport(snapshot, q, p, aWins);
    }
    const projection = projectQueue(snapshot, q);
    expect(poolCompletion("pool-1-1", false, projection)).toEqual({ complete: true, provisional: true });
    expect(poolCompletion("pool-1-1", true, projection)).toEqual({ complete: true, provisional: false });
    expect(poolCompletion("pool-1-1", false, null)).toEqual({ complete: false, provisional: false });
    expect(poolCompletion("pool-1-1", false, projectQueue(snapshot, []))).toEqual({
      complete: false,
      provisional: false,
    });
  });

  it("draws no Qualifier slots: the projection leaves the Stage's later Matches out", () => {
    const snapshot = makeSnapshot({ seeds: 8, stages: [stageOf(2), stageOf(null)] });
    let q: QueuedReport[] = [];
    for (const p of [
      winnersAt(1, 1),
      winnersAt(1, 2),
      winnersAt(1, 3),
      winnersAt(1, 4),
      winnersAt(2, 1),
      winnersAt(2, 2),
    ]) {
      q = queueReport(snapshot, q, p, aWins);
    }
    const projection = projectQueue(snapshot, q);
    const stage2 = projection.matches.filter(
      (m) => snapshot.pools.find((p) => p.id === m.poolId)!.stageId === "stage-2",
    );
    expect(stage2).toEqual([]);
  });
});
