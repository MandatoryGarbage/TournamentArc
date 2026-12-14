import { describe, expect, it } from "vitest";
import {
  checkRoundRobinStages,
  type EliminationStageDefinition,
  type RoundRobinStageDefinition,
} from "./round-robin-checks";
import { DEFAULT_TIE_BREAKERS } from "./round-robin-standings";

const seedsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

const robin = (
  pools: number,
  qualifiersPerPool: number | null,
  extra: Partial<RoundRobinStageDefinition> = {},
) =>
  ({
    format: "roundRobin",
    pools,
    qualifiersPerPool,
    firstTo: 2,
    tieBreakers: DEFAULT_TIE_BREAKERS,
    ...extra,
  }) satisfies RoundRobinStageDefinition;
const elimination = (
  cut: number | null,
  pools = 1,
  format: EliminationStageDefinition["format"] = "singleElimination",
): EliminationStageDefinition => ({ format, cut, pools, firstTo: 2 });

const check = (n: number, stages: Parameters<typeof checkRoundRobinStages>[0]["stages"]) =>
  checkRoundRobinStages({ seeds: seedsUpTo(n), stages });
const blocked = (n: number, stages: Parameters<typeof check>[1]) =>
  check(n, stages).blocked.map((p) => p.code);
const warnings = (n: number, stages: Parameters<typeof check>[1]) =>
  check(n, stages).warnings.map((p) => p.code);

describe("checkRoundRobinStages: round robin only", () => {
  it("accepts one Stage with one Pool of 3 to 8", () => {
    for (let n = 3; n <= 8; n++) expect(blocked(n, [robin(1, null)])).toEqual([]);
  });

  it("blocks a Pool under 3 and over 8", () => {
    expect(blocked(2, [robin(1, null)])).toEqual(["roundRobinPoolTooSmall"]);
    expect(blocked(9, [robin(1, null)])).toEqual(["roundRobinPoolTooLarge"]);
  });

  it("warns, without blocking, for a Pool of 7 or 8", () => {
    expect(warnings(6, [robin(1, null)])).toEqual([]);
    for (const n of [7, 8]) {
      expect(check(n, [robin(1, null)])).toMatchObject({
        blocked: [],
        warnings: [{ code: "roundRobinPoolLong", pool: 1 }],
      });
    }
  });

  it("blocks more than one Pool", () => {
    expect(blocked(12, [robin(2, null)])).toEqual(["roundRobinOnlyPools"]);
  });

  it("blocks a number of Pools that isn't a positive whole number", () => {
    expect(blocked(6, [robin(0, null)])).toEqual(["invalidPools"]);
    expect(blocked(6, [robin(1.5, null)])).toEqual(["invalidPools"]);
  });
});

describe("checkRoundRobinStages: Pools into a Bracket", () => {
  it("accepts any number of Pools, not only powers of two", () => {
    expect(check(15, [robin(3, 2), elimination(null)]).blocked.map((p) => p.code)).toEqual([]);
  });

  it("checks each Pool's size against its own Participants", () => {
    // 10 into 3 Pools: 4, 3, 3.
    expect(blocked(10, [robin(3, 1), elimination(null)])).toEqual([]);
    // 11 into 4: 3, 3, 3, 2.
    const result = check(11, [robin(4, 1), elimination(null)]);
    expect(result.blocked).toMatchObject([{ code: "roundRobinPoolTooSmall", pool: 4 }]);
    expect(blocked(18, [robin(2, 2), elimination(null)])).toEqual([
      "roundRobinPoolTooLarge",
      "roundRobinPoolTooLarge",
    ]);
  });

  it("blocks Qualifiers per Pool under 1 or not whole", () => {
    expect(blocked(8, [robin(2, 0), elimination(null)])).toEqual(["invalidQualifiersPerPool"]);
    expect(blocked(8, [robin(2, null), elimination(null)])).toEqual(["invalidQualifiersPerPool"]);
    expect(blocked(8, [robin(2, 1.5), elimination(null)])).toEqual(["invalidQualifiersPerPool"]);
  });

  it("blocks a Pool with no more Participants than Qualifiers", () => {
    // 6 into 2 Pools of 3, 3 Qualifiers each.
    expect(blocked(6, [robin(2, 3), elimination(null)])).toContain("poolNotLargerThanQualifiers");
    expect(blocked(6, [robin(2, 4), elimination(null)])).toContain("poolNotLargerThanQualifiers");
  });

  it("warns about a Pool with fewer than twice as many Participants as Qualifiers", () => {
    // Pools of 3 with 2 Qualifiers each: 3 < 4.
    const result = check(6, [robin(2, 2), elimination(null)]);
    expect(result.blocked).toEqual([]);
    expect(result.warnings.map((p) => p.code)).toEqual([
      "poolUnderTwiceQualifiers",
      "poolUnderTwiceQualifiers",
    ]);
    expect(warnings(8, [robin(2, 2), elimination(null)])).toEqual([]);
  });

  it("blocks a Cut under 2", () => {
    expect(blocked(4, [robin(1, 1), elimination(null)])).toEqual(["cutTooSmall"]);
  });

  it("accepts a Cut that isn't a power of two, since the Bracket gets Byes", () => {
    // 3 Pools x 2 = 6 into a Single Elimination Bracket.
    expect(check(12, [robin(3, 2), elimination(null)]).blocked).toEqual([]);
    expect(check(12, [robin(3, 2, {}), elimination(null, 1, "doubleElimination")]).blocked).toEqual([]);
  });

  it("checks the Bracket Stages with the Cut as the number of Participants, numbered after Stage 1", () => {
    // Cut 8: a Stage cutting to 8 is as big as the Bracket, so it's too large.
    const result = check(16, [robin(2, 4), elimination(8), elimination(null)]);
    expect(result.blocked).toMatchObject([{ code: "cutTooLarge", stage: 2 }]);
    // Cut 8 -> Top 4 is fine.
    expect(check(16, [robin(2, 4), elimination(4), elimination(null)]).blocked).toEqual([]);
    expect(blocked(16, [robin(2, 4), elimination(5), elimination(null)])).toEqual(["cutNotInBracket"]);
  });

  it("blocks Stages after the Bracket's first that mix elimination Formats", () => {
    expect(blocked(16, [robin(2, 4), elimination(4), elimination(null, 1, "doubleElimination")])).toEqual([
      "mixedEliminationFormats",
    ]);
  });
});

describe("checkRoundRobinStages: where round robin can be", () => {
  it("blocks a round robin Stage after the first", () => {
    const result = check(16, [elimination(8), robin(1, null)]);
    expect(result.blocked).toMatchObject([{ code: "roundRobinNotFirst", stage: 2 }]);
    expect(blocked(16, [robin(2, 4), robin(1, null)])).toContain("roundRobinNotFirst");
  });

  it("leaves elimination-only Tournaments to the elimination checks", () => {
    expect(blocked(16, [elimination(8), elimination(null)])).toEqual([]);
    expect(blocked(16, [elimination(null)])).toEqual([]);
    expect(blocked(16, [])).toEqual(["noStages"]);
  });
});

describe("checkRoundRobinStages: Tie-breakers and First To", () => {
  it("accepts the default list and any order or subset of the chosen Tie-breakers", () => {
    expect(blocked(6, [robin(1, null, { tieBreakers: ["gamesWon", "headToHead", "seed"] })])).toEqual([]);
    expect(blocked(6, [robin(1, null, { tieBreakers: ["seed"] })])).toEqual([]);
  });

  it("blocks a list that repeats one, doesn't end in Seed or has Seed elsewhere", () => {
    for (const tieBreakers of [
      ["headToHead", "headToHead", "seed"],
      ["headToHead", "gameDifference"],
      ["seed", "headToHead"],
      [],
    ] as const) {
      expect(blocked(6, [robin(1, null, { tieBreakers })])).toEqual(["invalidTieBreakers"]);
    }
  });

  it("blocks a First To that isn't a positive whole number", () => {
    expect(blocked(6, [robin(1, null, { firstTo: 0 })])).toEqual(["invalidFirstTo"]);
  });
});
