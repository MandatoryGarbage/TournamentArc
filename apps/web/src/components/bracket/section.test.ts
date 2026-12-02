import { describe, expect, it } from "vitest";
import { GF, L, layoutFor, oneStage, Played, W } from "./fixtures";
import {
  grandFinalsResetSlot,
  matchName,
  matchStates,
  positionKey,
  qualifierSlots,
  resolveSource,
  sectionMatches,
} from "./section";

const keys = (ms: { position: Parameters<typeof positionKey>[0] }[]) =>
  ms.map((m) => positionKey(m.position));

describe("sectionMatches", () => {
  it("holds every Match for the whole Bracket, and none against a Bye", () => {
    const layout = layoutFor("singleElimination", 6, oneStage());
    // 6 in 8 slots: Seeds 1 and 2 have Byes, so Round 1 has 2 Matches, not 4.
    expect(keys(sectionMatches(layout, { kind: "bracket" }))).toEqual([
      "winners:1:2",
      "winners:1:4",
      "winners:2:1",
      "winners:2:2",
      "winners:3:1",
    ]);
  });

  it("holds only one Pool's Matches of one Stage", () => {
    const layout = layoutFor("doubleElimination", 16, [
      { cut: 8, pools: 2, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    expect(keys(sectionMatches(layout, { kind: "pool", stage: 1, pool: 2 }))).toEqual([
      "winners:1:5",
      "winners:1:6",
      "winners:1:7",
      "winners:1:8",
      "winners:2:3",
      "winners:2:4",
      "losers:1:3",
      "losers:1:4",
      "losers:2:3",
      "losers:2:4",
    ]);
    const last = sectionMatches(layout, { kind: "pool", stage: 2, pool: 1 });
    expect(last.every((m) => m.stage === 2)).toBe(true);
    expect(keys(last)).toContain("grandFinals:1:1");
  });

  it("rejects a Stage or Pool the layout doesn't have", () => {
    const layout = layoutFor("singleElimination", 8, oneStage());
    expect(() => sectionMatches(layout, { kind: "pool", stage: 2, pool: 1 })).toThrow(RangeError);
    expect(() => sectionMatches(layout, { kind: "pool", stage: 1, pool: 2 })).toThrow(RangeError);
  });
});

describe("qualifierSlots", () => {
  it("splits a Double Elimination Cut of W + W between the Winners Bracket and the Losers Bracket", () => {
    const layout = layoutFor("doubleElimination", 16, [
      { cut: 8, pools: 2, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    const slots = qualifierSlots(layout, { kind: "pool", stage: 1, pool: 1 });
    expect(slots.map((s) => [s.side, s.source])).toEqual([
      ["winners", { kind: "winner", of: W(2, 1) }],
      ["winners", { kind: "winner", of: W(2, 2) }],
      ["losers", { kind: "winner", of: L(2, 1) }],
      ["losers", { kind: "winner", of: L(2, 2) }],
    ]);
    expect(slots.every((s) => s.nextStage === 2)).toBe(true);
  });

  it("sends the last Winners Bracket Round's losers to the Losers Bracket for a Cut of W + 2W", () => {
    const layout = layoutFor("doubleElimination", 16, [
      { cut: 12, pools: 2, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    const slots = qualifierSlots(layout, { kind: "pool", stage: 1, pool: 1 });
    expect(slots.filter((s) => s.side === "winners")).toHaveLength(2);
    const losers = slots.filter((s) => s.side === "losers").map((s) => s.source);
    expect(losers).toHaveLength(4);
    expect(losers.filter((s) => s.kind === "loser")).toHaveLength(2);
    expect(losers.filter((s) => s.kind === "winner")).toHaveLength(2);
  });

  it("matches the Pool's Qualifier count, Byes included", () => {
    // 24 in 32 slots, 4 Pools, Top 8 (4 + 4): Byes leave Pools of different sizes.
    const layout = layoutFor("doubleElimination", 24, [
      { cut: 8, pools: 4, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    for (const pool of layout.stages[0]!.pools) {
      const slots = qualifierSlots(layout, { kind: "pool", stage: 1, pool: pool.pool });
      expect(slots.filter((s) => s.side === "winners")).toHaveLength(pool.qualifiers!.winners);
      expect(slots.filter((s) => s.side === "losers")).toHaveLength(pool.qualifiers!.losers);
    }
  });

  it("counts a Seed whose Byes carry them past the Cut", () => {
    // 6 in 8 slots, Top 4 after Round 1: Seeds 1 and 2 have Byes straight into Top 4.
    const layout = layoutFor("singleElimination", 6, [
      { cut: 4, pools: 1, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    const sources = qualifierSlots(layout, { kind: "pool", stage: 1, pool: 1 }).map((s) => s.source);
    expect(sources).toHaveLength(4);
    expect(sources).toContainEqual({ kind: "seed", seed: 1 });
    expect(sources).toContainEqual({ kind: "seed", seed: 2 });
  });

  it("is empty for the whole Bracket and for the last Stage", () => {
    const layout = layoutFor("doubleElimination", 16, [
      { cut: 8, pools: 2, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    expect(qualifierSlots(layout, { kind: "bracket" })).toEqual([]);
    expect(qualifierSlots(layout, { kind: "pool", stage: 2, pool: 1 })).toEqual([]);
  });
});

describe("resolveSource", () => {
  it("knows a Seed from the start and a winner or loser once their Match is Completed", () => {
    const played = new Played(layoutFor("doubleElimination", 4, oneStage())).start();
    let states = matchStates(played.matches);
    expect(resolveSource({ kind: "seed", seed: 3 }, states)).toBe(3);
    expect(resolveSource({ kind: "winner", of: W(1, 1) }, states)).toBeNull();
    played.win(W(1, 1), "B");
    states = matchStates(played.matches);
    expect(resolveSource({ kind: "winner", of: W(1, 1) }, states)).toBe(4);
    expect(resolveSource({ kind: "loser", of: W(1, 1) }, states)).toBe(1);
  });
});

describe("grandFinalsResetSlot", () => {
  const layout = layoutFor("doubleElimination", 4, oneStage());
  const toGrandFinals = () =>
    new Played(layout)
      .start()
      .win(W(1, 1), "A")
      .win(W(1, 2), "A")
      .win(W(2, 1), "A")
      .win(L(1, 1), "A")
      .win(L(2, 1), "A");
  const slot = (p: Played, reset = true) =>
    grandFinalsResetSlot(layout, { kind: "bracket" }, matchStates(p.matches), reset);

  it("is the faded slot until Grand Finals is decided", () => {
    expect(grandFinalsResetSlot(layout, { kind: "bracket" }, new Map(), true)).toBe("ifNeeded");
    expect(slot(toGrandFinals())).toBe("ifNeeded");
  });

  it("is gone once the Winners Bracket Participant wins Grand Finals", () => {
    expect(slot(toGrandFinals().win(GF, "A"))).toBe("none");
  });

  it("is a Match once the Losers Bracket Participant wins Grand Finals", () => {
    expect(slot(toGrandFinals().win(GF, "B"))).toBe("match");
  });

  it("isn't drawn while Reset is off, or outside the section holding Grand Finals", () => {
    expect(slot(toGrandFinals(), false)).toBe("none");
    const pools = layoutFor("doubleElimination", 16, [
      { cut: 8, pools: 2, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    expect(grandFinalsResetSlot(pools, { kind: "pool", stage: 1, pool: 1 }, new Map(), true)).toBe("none");
    expect(grandFinalsResetSlot(pools, { kind: "pool", stage: 2, pool: 1 }, new Map(), true)).toBe(
      "ifNeeded",
    );
  });
});

describe("matchName", () => {
  const naming = { format: "doubleElimination", size: 16, nameRoundsFrom: 8 } as const;

  it("names Matches in numbered Rounds by side, Round and position", () => {
    expect(matchName(naming, W(2, 3))).toBe("Winners Bracket Round 2 Match 3");
    expect(matchName(naming, L(1, 1))).toBe("Losers Bracket Round 1 Match 1");
  });

  it("names Matches in named Rounds by the Round's name and position", () => {
    expect(matchName(naming, W(3, 2))).toBe("Winners Semis Match 2");
    expect(matchName(naming, L(3, 1))).toBe("Losers Top 8 Match 1");
  });

  it("names Grand Finals and its Reset", () => {
    expect(matchName(naming, GF)).toBe("Grand Finals");
    expect(matchName(naming, { side: "grandFinals", round: 2, position: 1 })).toBe("Grand Finals Reset");
  });
});
