import { describe, expect, it } from "vitest";
import { firstStagePools } from "./first-stage-pools";
import { tournamentLayout } from "./stages";

const stage = (cut: number | null, pools: number) => ({ cut, pools, firstTo: 2 });

function layoutOf(seeds: number[], pools: number) {
  const result = tournamentLayout({
    format: "singleElimination",
    seeds,
    stages: [stage(2, pools), stage(null, 1)],
  });
  if (result.status !== "ok") throw new Error("blocked");
  return result.layout;
}

describe("firstStagePools", () => {
  it("puts everyone in Pool 1 when the first Stage has one Pool", () => {
    const pools = firstStagePools(layoutOf([1, 2, 3, 4, 5, 6, 7, 8], 1));
    expect([...pools.values()]).toEqual(Array(8).fill(1));
  });

  it("splits the Bracket slots between Pools: with 2 Pools, 1 meets 8 in Pool 1 and 2 meets 7 in Pool 2", () => {
    const layout = layoutOf([1, 2, 3, 4, 5, 6, 7, 8], 2);
    const pools = firstStagePools(layout);
    // Slots 0-3 are Pool 1: seeds 1, 8, 4, 5. Slots 4-7 are Pool 2: seeds 2, 7, 3, 6.
    expect([1, 8, 4, 5].map((s) => pools.get(s))).toEqual([1, 1, 1, 1]);
    expect([2, 7, 3, 6].map((s) => pools.get(s))).toEqual([2, 2, 2, 2]);
  });

  it("names Participants by their stored Seed, gaps included, and skips Byes", () => {
    const pools = firstStagePools(layoutOf([1, 2, 5, 9, 12], 2));
    expect([...pools.keys()].sort((a, b) => a - b)).toEqual([1, 2, 5, 9, 12]);
  });
});
