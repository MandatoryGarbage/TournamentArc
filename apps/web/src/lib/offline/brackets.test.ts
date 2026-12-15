import { describe, expect, it } from "vitest";
import { overlayBracketMatches, overlayMatchRefs } from "./overlay";
import { projectQueue } from "./project";
import { sameBracket, seedIndex, toMatchState } from "./engine-state";
import { aWins, makeSnapshot, queueReport, winnersAt } from "./testing";
import type { BracketSnapshot, QueuedReport } from "./types";

// Positions repeat across Brackets (stage-sequences spec §9), so Queued reports and the overlay must
// never match a Match of another Bracket by position alone.

const inBracket = (snapshot: BracketSnapshot, bracketId: string): BracketSnapshot => ({
  ...snapshot,
  bracketId,
});

describe("Queued reports and Brackets", () => {
  it("treats a snapshot or a report with no Bracket as the only Bracket, so older queues are still read", () => {
    const snapshot = makeSnapshot({ seeds: 8 });
    expect(snapshot.bracketId).toBeUndefined();
    expect(sameBracket(snapshot, undefined)).toBe(true);
    expect(sameBracket(snapshot, "b1")).toBe(true);
    expect(sameBracket(inBracket(snapshot, "b1"), undefined)).toBe(true);
    expect(sameBracket(inBracket(snapshot, "b1"), "b1")).toBe(true);
    expect(sameBracket(inBracket(snapshot, "b1"), "b2")).toBe(false);
  });

  it("keeps a report stamped with its Bracket's id, and a queue saved without one projects as before", () => {
    const snapshot = inBracket(makeSnapshot({ seeds: 8 }), "b1");
    const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r1");
    const old: QueuedReport[] = queue.map(({ bracketId: _gone, ...rest }) => rest);
    expect(projectQueue(snapshot, old).matches).toEqual(projectQueue(snapshot, queue).matches);
  });

  it("holds a report whose Bracket isn't the snapshot's Bracket instead of matching a same-position Match", () => {
    const first = inBracket(makeSnapshot({ seeds: 8 }), "b1");
    const queue = queueReport(first, [], winnersAt(1, 1), aWins, "r1");
    // The snapshot has moved on to the next Bracket, whose Matches sit at the same positions.
    const next = inBracket(makeSnapshot({ seeds: 8 }), "b2");
    const moved = projectQueue(
      next,
      queue.map((r) => ({ ...r, bracketId: "b1", matchId: "gone" })),
    );
    const row = moved.matches.find((m) => m.round === 1 && m.position === 1 && m.side === "WINNERS")!;
    expect(row.status).not.toBe("COMPLETED");
    expect(moved.queue[0]).toMatchObject({ status: "conflict" });
  });
});

describe("the Bracket overlay", () => {
  it("applies Queued reports only to the Bracket the snapshot is of", () => {
    const snapshot = inBracket(makeSnapshot({ seeds: 8 }), "b1");
    const queue = queueReport(snapshot, [], winnersAt(1, 1), aWins, "r1");
    const projection = projectQueue(snapshot, queue);
    const index = seedIndex(snapshot.seeds);
    const matches = snapshot.matches
      .filter((m) => m.side !== "ROUND_ROBIN")
      .map((m) => toMatchState(m, index));

    const own = overlayBracketMatches(matches, snapshot, projection, "b1");
    expect(own.provisional.size).toBeGreaterThan(0);
    // The same positions in another Bracket are left alone.
    const other = overlayBracketMatches(matches, snapshot, projection, "b2");
    expect(other.matches).toBe(matches);
    expect(other.provisional.size).toBe(0);
    // And a page that doesn't say which Bracket it draws keeps today's behaviour.
    expect(overlayBracketMatches(matches, snapshot, projection).provisional.size).toBeGreaterThan(0);
  });

  it("adds Matches only the projection has to the right Bracket only", () => {
    const snapshot = inBracket(makeSnapshot({ seeds: 8 }), "b1");
    const projection = projectQueue(snapshot, queueReport(snapshot, [], winnersAt(1, 1), aWins, "r1"));
    const stored: {
      matchId: string;
      position: { side: "winners"; round: number; position: number };
      version: number;
    }[] = [];
    expect(overlayMatchRefs(stored, projection, snapshot, "b2")).toBe(stored);
  });
});
