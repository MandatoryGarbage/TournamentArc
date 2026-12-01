import { describe, expect, it } from "vitest";
import { treeRows } from "./tree";

describe("treeRows", () => {
  it("puts leaves on consecutive rows and each parent midway between its feeders", () => {
    const rows = treeRows([
      { key: "a", feeders: [] },
      { key: "b", feeders: [] },
      { key: "c", feeders: [] },
      { key: "d", feeders: [] },
      { key: "ab", feeders: ["a", "b"] },
      { key: "cd", feeders: ["c", "d"] },
      { key: "final", feeders: ["ab", "cd"] },
    ]);
    expect(Object.fromEntries(rows)).toEqual({ a: 0, b: 1, c: 2, d: 3, ab: 0.5, cd: 2.5, final: 1.5 });
  });

  it("leaves no empty row for a Bye: a node fed by one node lines up with it", () => {
    // Seed 1 has a Bye into "r2top", fed only by the Round 1 Match "x".
    const rows = treeRows([
      { key: "x", feeders: [] },
      { key: "y", feeders: [] },
      { key: "z", feeders: [] },
      { key: "r2top", feeders: ["x"] },
      { key: "r2bottom", feeders: ["y", "z"] },
      { key: "final", feeders: ["r2top", "r2bottom"] },
    ]);
    expect(Object.fromEntries(rows)).toEqual({ x: 0, r2top: 0, y: 1, z: 2, r2bottom: 1.5, final: 0.75 });
  });

  it("draws several roots top to bottom in the order given", () => {
    const rows = treeRows([
      { key: "m1", feeders: [] },
      { key: "m2", feeders: [] },
      { key: "q2", feeders: ["m2"] },
      { key: "q1", feeders: ["m1"] },
      { key: "q3", feeders: [] },
    ]);
    expect(rows.get("q2")).toBe(0);
    expect(rows.get("q1")).toBe(1);
    expect(rows.get("q3")).toBe(2);
  });

  it("ignores feeders that aren't nodes and counts a repeated feeder once", () => {
    const rows = treeRows([
      { key: "gf", feeders: ["elsewhere"] },
      { key: "reset", feeders: ["gf", "gf"] },
    ]);
    expect(Object.fromEntries(rows)).toEqual({ gf: 0, reset: 0 });
  });
});
