import { describe, expect, it } from "vitest";
import { overrideCoverage, validCuts } from "./cuts";
import { checkStages, type Format, type StageDefinition } from "./stages";

const seedsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** Whether the engine's own check accepts `cut` as a first Stage's Cut for `n` Participants. */
function engineAccepts(format: Format, n: number, cut: number): boolean {
  const stages: StageDefinition[] = [
    { cut, pools: 1, firstTo: 1 },
    { cut: null, pools: 1, firstTo: 1 },
  ];
  return !checkStages({ format, seeds: seedsUpTo(n), stages }).blocked.some(
    (p) => p.code === "cutNotInBracket" || p.code === "cutTooLarge" || p.code === "missingCut",
  );
}

describe("validCuts", () => {
  it("lists Double Elimination Cuts for 24 Participants as Winners + Losers, largest first", () => {
    expect(validCuts("doubleElimination", 24)).toEqual([
      { cut: 16, winners: 8, losers: 8 },
      { cut: 12, winners: 4, losers: 8 },
      { cut: 8, winners: 4, losers: 4 },
      { cut: 6, winners: 2, losers: 4 },
      { cut: 4, winners: 2, losers: 2 },
      { cut: 3, winners: 1, losers: 2 },
      { cut: 2, winners: 1, losers: 1 },
    ]);
  });

  it("includes W + 2W Cuts such as Top 48 (16 + 32) for a large Tournament", () => {
    const cuts = validCuts("doubleElimination", 100);
    expect(cuts).toContainEqual({ cut: 48, winners: 16, losers: 32 });
    expect(cuts).toContainEqual({ cut: 64, winners: 32, losers: 32 });
  });

  it("lists powers of two below the Participant count in Single Elimination", () => {
    expect(validCuts("singleElimination", 24)).toEqual([
      { cut: 16, winners: 16, losers: 0 },
      { cut: 8, winners: 8, losers: 0 },
      { cut: 4, winners: 4, losers: 0 },
      { cut: 2, winners: 2, losers: 0 },
    ]);
  });

  it("only offers Cuts smaller than the Participants entering the Stage", () => {
    expect(validCuts("singleElimination", 24, 8).map((c) => c.cut)).toEqual([4, 2]);
    expect(validCuts("doubleElimination", 24, 8).map((c) => c.cut)).toEqual([6, 4, 3, 2]);
  });

  it("has none for fewer than 3 entering", () => {
    expect(validCuts("doubleElimination", 2)).toEqual([]);
    expect(validCuts("singleElimination", 2)).toEqual([]);
  });

  it.each<[Format, number]>([
    ["doubleElimination", 24],
    ["doubleElimination", 100],
    ["singleElimination", 24],
    ["singleElimination", 40],
  ])("agrees with the engine's checks for %s with %i Participants", (format, n) => {
    const offered = new Set(validCuts(format, n).map((c) => c.cut));
    for (let cut = 1; cut < n; cut++) {
      expect(offered.has(cut), `cut ${cut}`).toBe(engineAccepts(format, n, cut));
    }
  });
});

describe("overrideCoverage", () => {
  it("covers winners finals, losers finals and Grand Finals for Top 3 in Double Elimination", () => {
    expect(overrideCoverage("doubleElimination", 24, 3)).toEqual({
      winnersRounds: [5],
      losersRounds: [8],
      grandFinals: true,
    });
  });

  it("covers the last Rounds of both sides for Top 8 in Double Elimination", () => {
    // Bracket of 32: placements by Losers Bracket Round 8..4 are 3, 4, 5, 7, 9.
    expect(overrideCoverage("doubleElimination", 24, 8)).toEqual({
      winnersRounds: [4, 5],
      losersRounds: [5, 6, 7, 8],
      grandFinals: true,
    });
  });

  it("covers only Grand Finals for Top 2", () => {
    expect(overrideCoverage("doubleElimination", 24, 2)).toEqual({
      winnersRounds: [],
      losersRounds: [],
      grandFinals: true,
    });
  });

  it("counts Rounds from the final in Single Elimination", () => {
    expect(overrideCoverage("singleElimination", 8, 2)).toEqual({
      winnersRounds: [3],
      losersRounds: [],
      grandFinals: false,
    });
    expect(overrideCoverage("singleElimination", 8, 3)).toEqual({
      winnersRounds: [2, 3],
      losersRounds: [],
      grandFinals: false,
    });
  });

  it("covers nothing for a Top below 2", () => {
    expect(overrideCoverage("doubleElimination", 24, 1)).toEqual({
      winnersRounds: [],
      losersRounds: [],
      grandFinals: false,
    });
  });
});
