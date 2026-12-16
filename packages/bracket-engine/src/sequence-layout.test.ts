import { describe, expect, it } from "vitest";
import { segmentOfStage, sequenceLayout } from "./sequence-layout";
import { de, layoutOf, robin, se, seedsUpTo } from "./sequence-test-utils";

describe("sequenceLayout", () => {
  it("lays out every round robin Stage and Bracket from its own entering Participants", () => {
    // 16 in 4 Pools top 2 (8), a Single Elimination Bracket of 8 cut to 4 over 2 Stages, then Double Elimination.
    const layout = layoutOf(16, [robin(4, 2), se(4), se(2), de(null)]);
    expect(layout.segments.map((s) => [s.kind, s.stages, s.seeds.length])).toEqual([
      ["roundRobin", [1], 16],
      ["bracket", [2, 3], 8],
      ["bracket", [4], 2],
    ]);
  });

  it("keeps the stored Seeds, gaps and all, in the first segment, and Entry Seeds 1…Cut after it", () => {
    const seeds = [1, 2, 5, 9, 10, 11, 12, 13];
    const result = sequenceLayout({ seeds, stages: [de(4), robin(1, null)] });
    if (result.status !== "ok") throw new Error("blocked");
    const [first, second] = result.layout.segments;
    expect(first!.seeds).toEqual(seeds);
    expect(second!.seeds).toEqual([1, 2, 3, 4]);
    if (first!.kind !== "bracket" || second!.kind !== "roundRobin") throw new Error("wrong kinds");
    expect(first!.layout.bracket.slots.filter((s) => s !== null).sort((a, b) => a! - b!)).toEqual(seeds);
    expect(second!.pools).toEqual([[1, 2, 3, 4]]);
  });

  it("snakes a later round robin Stage's Entry Seeds into its Pools", () => {
    const layout = layoutOf(16, [robin(4, 2), robin(2, 2), de(null)]);
    const second = layout.segments[1]!;
    if (second.kind !== "roundRobin") throw new Error("expected round robin");
    expect(second.pools).toEqual([
      [1, 4, 5, 8],
      [2, 3, 6, 7],
    ]);
  });

  it("gives each Bracket its own layout, numbered from its first Stage", () => {
    const layout = layoutOf(32, [se(16, 2), de(8), de(null)]);
    const [first, second] = layout.segments;
    if (first!.kind !== "bracket" || second!.kind !== "bracket") throw new Error("expected Brackets");
    expect(first!.layout.stages.map((s) => s.stage)).toEqual([1]);
    expect(second!.layout.stages.map((s) => s.stage)).toEqual([1, 2]);
    expect(first!.layout.bracket.format).toBe("singleElimination");
    expect(second!.layout.bracket.format).toBe("doubleElimination");
    expect(second!.layout.bracket.participantCount).toBe(16);
    // The first Bracket stops at its Cut: Round 1 of 32 leaves 16.
    expect(first!.layout.matches.every((m) => m.position.round === 1)).toBe(true);
  });

  it("finds the segment of a Stage in the sequence", () => {
    const layout = layoutOf(16, [robin(4, 2), se(4), se(2), de(null)]);
    expect(segmentOfStage(layout, 3)).toMatchObject({ stageInSegment: 2, segment: { index: 1 } });
    expect(segmentOfStage(layout, 4)).toMatchObject({ stageInSegment: 1, segment: { index: 2 } });
    expect(segmentOfStage(layout, 5)).toBeNull();
  });

  it("comes back blocked with the problems, and the warnings, when the Stages are", () => {
    const blocked = sequenceLayout({ seeds: seedsUpTo(16), stages: [se(7), robin(1, null)] });
    expect(blocked).toMatchObject({ status: "blocked", blocked: [{ code: "cutNotInBracket", stage: 1 }] });
    const warned = sequenceLayout({ seeds: seedsUpTo(16), stages: [robin(4, 2), robin(1, null)] });
    expect(warned).toMatchObject({ status: "ok", warnings: [{ code: "roundRobinPoolLong", stage: 2 }] });
  });
});
