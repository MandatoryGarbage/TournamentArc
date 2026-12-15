import { describe, expect, it } from "vitest";
import {
  entryDqFromTournament,
  entryPools,
  entrySeedsFromBracket,
  entrySeedsFromRoundRobin,
  type QualifierSlot,
} from "./entry-seeds";
import { snakePools } from "./round-robin";
import { standardSeedOrder } from "./seeding";

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** Pool p's Qualifiers: 4 Pools of 4 snaked from Seeds 1…16, the top `q` of each by Seed. */
const poolsOf = (n: number, pools: number, q: number) =>
  snakePools(range(n), pools).map((pool) => pool.slice(0, q));

describe("entrySeedsFromRoundRobin into a Bracket", () => {
  it("orders by Finish, then Seed, with same-Pool Participants in opposite halves", () => {
    // 4 Pools of 4 sending 2 each: Pool 1 is 1, 8; Pool 2 is 2, 7; Pool 3 is 3, 6; Pool 4 is 4, 5.
    const seeding = entrySeedsFromRoundRobin(poolsOf(16, 4, 2));
    expect(seeding.cut).toBe(8);
    expect(seeding.order.slice(0, 4)).toEqual([1, 2, 3, 4]);
    expect(new Set(seeding.order.slice(4))).toEqual(new Set([5, 6, 7, 8]));
    const slots = standardSeedOrder(8);
    const half = (seed: number) => (slots.indexOf(seeding.toEntrySeed.get(seed)!) < 4 ? "top" : "bottom");
    for (const [a, b] of [
      [1, 8],
      [2, 7],
      [3, 6],
      [4, 5],
    ] as const) {
      expect(half(a)).not.toBe(half(b));
    }
  });

  it("maps both ways and leaves nobody vacant", () => {
    const seeding = entrySeedsFromRoundRobin(poolsOf(12, 3, 2));
    expect(seeding.vacant).toEqual([]);
    for (const [seed, entry] of seeding.toEntrySeed) expect(seeding.toSeed.get(entry)).toBe(seed);
    expect(seeding.toEntrySeed.size).toBe(6);
  });
});

describe("entrySeedsFromRoundRobin into a round robin Stage", () => {
  it("spreads same-Pool Qualifiers into different Pools of the next Stage", () => {
    // 4 Pools of 4 send 2 each into 2 Pools: Entry Seeds 1…8 are snaked into 1, 4, 5, 8 and 2, 3, 6, 7.
    const seeding = entrySeedsFromRoundRobin(poolsOf(16, 4, 2), { kind: "roundRobin", pools: 2 });
    expect(seeding.order).toEqual([1, 2, 3, 4, 6, 5, 8, 7]);
    const poolOf = new Map<number, number>();
    snakePools(range(8), 2).forEach((pool, p) => pool.forEach((entry) => poolOf.set(entry, p)));
    for (const pool of poolsOf(16, 4, 2)) {
      const places = pool.map((seed) => poolOf.get(seeding.toEntrySeed.get(seed as number)!));
      expect(new Set(places).size).toBe(pool.length);
    }
  });

  it("only ever swaps within a Finish", () => {
    const seeding = entrySeedsFromRoundRobin(poolsOf(24, 4, 3), { kind: "roundRobin", pools: 3 });
    // 1st Finishes are Seeds 1 to 4, 2nd are 5 to 8 (snaked: 5 is Pool 4's), 3rd are 9 to 12.
    const firsts = seeding.order.slice(0, 4) as number[];
    expect([...firsts].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    const seconds = seeding.order.slice(4, 8) as number[];
    expect([...seconds].sort((a, b) => a - b)).toEqual([5, 6, 7, 8]);
    const thirds = seeding.order.slice(8, 12) as number[];
    expect([...thirds].sort((a, b) => a - b)).toEqual([9, 10, 11, 12]);
  });

  it("is just Finish, then Seed when the next Stage has one Pool", () => {
    // Nothing to spread into: it's just Finish, then Seed.
    const seeding = entrySeedsFromRoundRobin(poolsOf(12, 3, 2), { kind: "roundRobin", pools: 1 });
    expect(seeding.order).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("is deterministic", () => {
    const a = entrySeedsFromRoundRobin(poolsOf(20, 4, 2), { kind: "roundRobin", pools: 2 });
    const b = entrySeedsFromRoundRobin(poolsOf(20, 4, 2), { kind: "roundRobin", pools: 2 });
    expect(a.order).toEqual(b.order);
  });
});

describe("entrySeedsFromBracket", () => {
  it("puts the Winners side first, then the Losers side, each by Seed", () => {
    // Seed 2 lost its way into the Losers side, so it follows Seeds 1, 3, 4 and 7 of the Winners side.
    const seeding = entrySeedsFromBracket([7, 1, 4, 3], [8, 2, 6, 5]);
    expect(seeding.order).toEqual([1, 3, 4, 7, 2, 5, 6, 8]);
    expect(seeding.toEntrySeed.get(2)).toBe(5);
    expect(seeding.toSeed.get(5)).toBe(2);
  });

  it("has only a Winners side in Single Elimination", () => {
    expect(entrySeedsFromBracket([4, 2, 3, 1]).order).toEqual([1, 2, 3, 4]);
  });

  it("does no spreading", () => {
    // Two Participants who met in the same Pool of the old Bracket stay in Seed order.
    expect(entrySeedsFromBracket([1, 2, 3, 4], []).order).toEqual([1, 2, 3, 4]);
  });
});

describe("vacant Entry Seeds (spec §2.2)", () => {
  it("keeps the Entry Seed a DQ'd Qualifier would have had, empty, out of a round robin Stage", () => {
    // Seed 3 is DQ'd from the Tournament in the 1st place of Pool 3.
    const qualifiers: QualifierSlot[][] = [
      [1, 8],
      [2, 7],
      [{ vacant: 3 }, 6],
      [4, 5],
    ];
    const seeding = entrySeedsFromRoundRobin(qualifiers);
    expect(seeding.cut).toBe(8);
    expect(seeding.order[2]).toBeNull();
    expect(seeding.vacant).toEqual([3]);
    expect(seeding.toEntrySeed.has(3)).toBe(false);
    expect(seeding.toSeed.has(3)).toBe(false);
    // Nobody is promoted: the others keep the Entry Seeds they'd have had.
    expect(seeding.order.slice(0, 4)).toEqual([1, 2, null, 4]);
  });

  it("keeps it empty out of a Bracket too, on its own side", () => {
    const seeding = entrySeedsFromBracket([1, { vacant: 2 }, 3], [4, 5]);
    expect(seeding.order).toEqual([1, null, 3, 4, 5]);
    expect(seeding.vacant).toEqual([2]);
    expect(seeding.cut).toBe(5);
  });

  it("plays as a Bye in a Bracket: the vacant Entry Seeds are DQ'd first, then the Qualifiers DQ'd since", () => {
    const seeding = entrySeedsFromBracket([1, { vacant: 2 }, 3], [4, 5]);
    // Seeds 5, 9 and 3 were DQ'd since, in that order: 9 isn't a Qualifier. Entry Seed 2 is vacant.
    expect(entryDqFromTournament([5, 9, 3], seeding)).toEqual([2, 5, 3]);
  });

  it("is left out of the Pool in a round robin Stage, so it plays with one fewer Participant", () => {
    const seeding = entrySeedsFromBracket([1, { vacant: 2 }, 3, 4], [5, 6, 7, 8]);
    expect(seeding.vacant).toEqual([2]);
    // 8 Entry Seeds into 2 Pools: 1, 4, 5, 8 and 2, 3, 6, 7 without the vacant Entry Seed 2.
    expect(entryPools(seeding, 2)).toEqual([
      [1, 4, 5, 8],
      [3, 6, 7],
    ]);
    expect(entryPools(seeding, 1)).toEqual([[1, 3, 4, 5, 6, 7, 8]]);
  });
});
