import { describe, expect, it } from "vitest";
import {
  checkStageSequence,
  type EliminationStageDefinition,
  type RoundRobinStageDefinition,
} from "./stage-sequence";
import { DEFAULT_TIE_BREAKERS } from "./round-robin-standings";
import { formatChain, stageCut, stageSegments } from "./stage-sequence";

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

const check = (n: number, stages: Parameters<typeof checkStageSequence>[0]["stages"]) =>
  checkStageSequence({ seeds: seedsUpTo(n), stages });
const blocked = (n: number, stages: Parameters<typeof check>[1]) =>
  check(n, stages).blocked.map((p) => p.code);
const warnings = (n: number, stages: Parameters<typeof check>[1]) =>
  check(n, stages).warnings.map((p) => p.code);

describe("checkStageSequence: round robin only", () => {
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

describe("checkStageSequence: Pools into a Bracket", () => {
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

  it("lets the Stages after a round robin Stage change elimination Format", () => {
    expect(blocked(16, [robin(2, 4), elimination(4), elimination(null, 1, "doubleElimination")])).toEqual([]);
  });
});

describe("checkStageSequence: where round robin can be", () => {
  it("allows a round robin Stage after an elimination Stage or another round robin Stage", () => {
    expect(blocked(16, [elimination(8), robin(1, null)])).toEqual([]);
    expect(blocked(16, [robin(2, 4), robin(1, null)])).toEqual([]);
    expect(blocked(16, [robin(4, 2), robin(2, 2), elimination(null)])).toEqual([]);
  });

  it("leaves elimination-only Tournaments to the elimination checks", () => {
    expect(blocked(16, [elimination(8), elimination(null)])).toEqual([]);
    expect(blocked(16, [elimination(null)])).toEqual([]);
    expect(blocked(16, [])).toEqual(["noStages"]);
  });
});

describe("checkStageSequence: Tie-breakers and First To", () => {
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

const se = (cut: number | null, pools = 1) => elimination(cut, pools, "singleElimination");
const de = (cut: number | null, pools = 1) => elimination(cut, pools, "doubleElimination");

describe("stage sequences spec §4.3 rule 1: the first and last Stage, and every Cut", () => {
  it("gives the last Stage exactly 1 Pool and no Cut, whatever its Format", () => {
    expect(blocked(16, [se(8), se(4)])).toEqual(["lastStageHasCut"]);
    expect(blocked(16, [se(8), se(null, 2)])).toEqual(["lastStagePools"]);
    expect(blocked(16, [se(8), robin(2, null)])).toEqual(["lastStagePools"]);
    expect(blocked(16, [robin(2, 4), robin(2, null)])).toEqual(["lastStagePools"]);
    // A round robin Stage's own Pool count is blocked in the same way when it's the only Stage.
    expect(blocked(12, [robin(2, null)])).toEqual(["roundRobinOnlyPools"]);
  });

  it("gives every other Stage a Cut", () => {
    expect(blocked(16, [se(null), se(null)])).toEqual(["missingCut"]);
    expect(blocked(16, [robin(2, null), se(null)])).toEqual(["invalidQualifiersPerPool"]);
    expect(blocked(16, [se(8), robin(1, null), robin(1, null)])).toContain("invalidQualifiersPerPool");
    expect(blocked(16, [robin(4, 0), robin(1, null)])).toEqual(["invalidQualifiersPerPool"]);
  });

  it("needs at least one Stage", () => {
    expect(blocked(16, [])).toEqual(["noStages"]);
  });
});

describe("stage sequences spec §4.3 rule 2: each Bracket with the Participants entering it", () => {
  it("checks a Bracket that starts the Tournament with every Participant", () => {
    // 16 Participants: Top 8 is a Cut of a 16-slot Bracket; 7 isn't.
    expect(blocked(16, [se(8), robin(1, null)])).toEqual([]);
    expect(blocked(16, [se(7), robin(1, null)])).toEqual(["cutNotInBracket"]);
    expect(blocked(16, [de(8), robin(1, null)])).toEqual([]);
    // Double Elimination Cuts are W + L (or W + 2W): 11 isn't.
    expect(blocked(16, [de(11), robin(1, null)])).toContain("cutNotInBracket");
  });

  it("checks a later Bracket with the Cut of the Stage before as the number of Participants", () => {
    // Cut 8 enters a Double Elimination Bracket of 8: 6 = 2 + 4 is a Cut in it, 5 isn't.
    expect(blocked(16, [robin(2, 4), de(6), robin(1, null)])).toEqual([]);
    expect(check(16, [robin(2, 4), de(5), robin(1, null)]).blocked).toMatchObject([
      { code: "cutNotInBracket", stage: 2 },
    ]);
    // 12 Participants cut to 8 by Pools of 4: no Bracket of 16 is needed to cut to Top 4.
    expect(blocked(12, [robin(2, 4), se(4), de(null)])).toEqual([]);
  });

  it("checks a Bracket whose last Stage hands over like any other Stage, and an extension as part of it", () => {
    // Stage 1 and 2 are one Single Elimination Bracket, so Stage 2 can't have more Pools than Stage 1.
    expect(check(32, [se(16), se(8, 2), se(null)]).blocked).toMatchObject([
      { code: "poolsIncrease", stage: 2 },
    ]);
    expect(blocked(32, [se(16, 2), se(8, 2), se(null)])).toEqual([]);
    // After a change of Format the Pool count starts again: Stage 3 begins a new Bracket.
    expect(blocked(32, [se(16, 1), de(8, 2), de(null)])).toEqual([]);
  });

  it("numbers problems by the Stage's place in the whole sequence", () => {
    // Stages 1 and 2 are one Single Elimination Bracket; Stages 3 and 4 are a Double Elimination one.
    const result = check(32, [se(16), se(8), de(5), de(null)]);
    expect(result.blocked).toMatchObject([{ code: "cutNotInBracket", stage: 3 }]);
  });
});

describe("stage sequences spec §4.3 rule 3: each round robin Stage with the Participants entering it", () => {
  it("checks a later round robin Stage's Pools against the Cut that enters it", () => {
    // 16 Participants: 4 Pools of 4 send 8 on. 8 into 4 Pools is Pools of 2.
    expect(check(16, [robin(4, 2), robin(4, 1), de(null)]).blocked).toMatchObject([
      { code: "roundRobinPoolTooSmall", stage: 2, pool: 1 },
      { code: "roundRobinPoolTooSmall", stage: 2, pool: 2 },
      { code: "roundRobinPoolTooSmall", stage: 2, pool: 3 },
      { code: "roundRobinPoolTooSmall", stage: 2, pool: 4 },
    ]);
    expect(blocked(16, [robin(4, 2), robin(2, 2), de(null)])).toEqual([]);
  });

  it("checks a last round robin Stage as one Pool of 3 to 8", () => {
    expect(blocked(16, [se(8), robin(1, null)])).toEqual([]);
    expect(blocked(16, [se(8), robin(1, null)])).toEqual([]);
    // Top 16 into one Pool is too many.
    expect(blocked(32, [se(16), robin(1, null)])).toEqual(["roundRobinPoolTooLarge"]);
    expect(blocked(16, [robin(4, 1), robin(1, null)])).toEqual([]);
    expect(check(16, [robin(4, 2), robin(1, null)]).warnings).toMatchObject([
      { code: "roundRobinPoolLong", stage: 2 },
    ]);
  });

  it("applies the Qualifiers per Pool rules to a middle round robin Stage", () => {
    // 8 enter 2 Pools of 4: 3 Qualifiers a Pool is 6 of 8 (warns), 4 a Pool is no Cut at all.
    expect(check(16, [robin(4, 2), robin(2, 3), robin(1, null)]).warnings).toMatchObject([
      { code: "poolUnderTwiceQualifiers", stage: 2 },
      { code: "poolUnderTwiceQualifiers", stage: 2 },
    ]);
    expect(blocked(16, [robin(4, 2), robin(2, 4), robin(1, null)])).toContain("poolNotLargerThanQualifiers");
    expect(blocked(16, [robin(4, 2), robin(8, 1), robin(1, null)])).toContain("roundRobinPoolTooSmall");
  });

  it("blocks a middle round robin Stage whose Cut is under 2", () => {
    expect(blocked(12, [robin(2, 3), robin(1, 1), robin(1, null)])).toEqual(["cutTooSmall"]);
  });

  it("checks the Tie-breakers and First To of every round robin Stage", () => {
    expect(
      check(16, [robin(4, 2), robin(1, null, { tieBreakers: ["headToHead"], firstTo: 0 })]).blocked,
    ).toMatchObject([
      { code: "invalidFirstTo", stage: 2 },
      { code: "invalidTieBreakers", stage: 2 },
    ]);
  });
});

describe("stage sequences spec §4.3 rule 4: Cuts get strictly smaller", () => {
  it("blocks a round robin Stage that doesn't cut below the number entering it", () => {
    // 12 into 2 Pools of 6, 3 each: 6 enter the next Stage, whose Pools of 3 can't cut 3.
    expect(blocked(12, [robin(2, 3), robin(2, 3), robin(1, null)])).toContain("poolNotLargerThanQualifiers");
  });

  it("blocks an elimination Stage that doesn't cut below the number entering it", () => {
    // Cut 8 into a Bracket of 8.
    expect(check(16, [robin(2, 4), se(8), se(null)]).blocked).toMatchObject([
      { code: "cutTooLarge", stage: 2 },
    ]);
    // The same two Stages of one Bracket.
    expect(check(16, [se(8), se(8), se(null)]).blocked).toMatchObject([{ code: "cutTooLarge", stage: 2 }]);
    // Into a Bracket of the other Format.
    expect(check(16, [se(8), de(8), robin(1, null)]).blocked).toMatchObject([
      { code: "cutTooLarge", stage: 2 },
    ]);
  });

  it("doesn't pile up problems after a Cut that can't be used", () => {
    expect(blocked(16, [se(7), de(null)])).toEqual(["cutNotInBracket"]);
    expect(blocked(16, [robin(2, null), de(4), robin(1, null)])).toEqual(["invalidQualifiersPerPool"]);
  });
});

describe("stage sequences spec §4.3: Single Elimination into Double Elimination starts a new Bracket", () => {
  it("accepts Single Elimination into Double Elimination and back", () => {
    expect(blocked(32, [se(16), de(null)])).toEqual([]);
    expect(blocked(32, [de(16), se(null)])).toEqual([]);
    expect(blocked(32, [se(16, 2), de(8), robin(1, null)])).toEqual([]);
  });

  it("checks the Double Elimination Bracket with the Cut of the Single Elimination Stage entering it", () => {
    // 32 → Top 16 → Double Elimination of 16: Top 8 is 4 + 4 there. 10 isn't a Cut of it.
    expect(blocked(32, [se(16), de(8), de(null)])).toEqual([]);
    expect(check(32, [se(16), de(10), de(null)]).blocked).toMatchObject([
      { code: "cutNotInBracket", stage: 2 },
    ]);
  });

  it("splits a sequence into round robin Stages and Brackets by Format", () => {
    const stages = [robin(4, 2), se(4), se(2), de(null)];
    expect(stageSegments(stages)).toEqual([
      {
        kind: "roundRobin",
        format: "roundRobin",
        stages: [1],
        startsTournament: true,
        endsTournament: false,
      },
      {
        kind: "bracket",
        format: "singleElimination",
        stages: [2, 3],
        startsTournament: false,
        endsTournament: false,
      },
      {
        kind: "bracket",
        format: "doubleElimination",
        stages: [4],
        startsTournament: false,
        endsTournament: true,
      },
    ]);
    expect(formatChain(stages)).toEqual(["roundRobin", "singleElimination", "doubleElimination"]);
    expect(formatChain([de(8, 2), de(null)])).toEqual(["doubleElimination"]);
    expect(formatChain([robin(2, 2), robin(1, null)])).toEqual(["roundRobin", "roundRobin"]);
  });

  it("reads the Cut of a Stage", () => {
    expect(stageCut(robin(3, 2))).toBe(6);
    expect(stageCut(robin(1, null))).toBeNull();
    expect(stageCut(se(8))).toBe(8);
    expect(stageCut(se(null))).toBeNull();
  });
});
