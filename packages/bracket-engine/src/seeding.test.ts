import { describe, expect, it } from "vitest";
import { bracketSize, standardSeedOrder } from "./seeding";

describe("bracketSize", () => {
  it.each([
    [2, 2],
    [3, 4],
    [4, 4],
    [5, 8],
    [16, 16],
    [17, 32],
  ])("fits %i participants in %i slots", (count, size) => {
    expect(bracketSize(count)).toBe(size);
  });

  it("rejects fewer than 2 participants", () => {
    expect(() => bracketSize(1)).toThrow(RangeError);
    expect(() => bracketSize(2.5)).toThrow(RangeError);
  });
});

describe("standardSeedOrder", () => {
  it("orders a 4-slot bracket", () => {
    expect(standardSeedOrder(4)).toEqual([1, 4, 2, 3]);
  });

  it("orders an 8-slot bracket", () => {
    expect(standardSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it("pairs seeds that sum to size + 1 in round one", () => {
    const size = 64;
    const order = standardSeedOrder(size);
    for (let i = 0; i < size; i += 2) {
      expect(order[i]! + order[i + 1]!).toBe(size + 1);
    }
  });

  it("keeps seeds 1 and 2 in opposite halves", () => {
    const order = standardSeedOrder(32);
    expect(order.indexOf(1)).toBeLessThan(16);
    expect(order.indexOf(2)).toBeGreaterThanOrEqual(16);
  });

  it("rejects sizes that are not powers of two", () => {
    expect(() => standardSeedOrder(6)).toThrow(RangeError);
  });
});
