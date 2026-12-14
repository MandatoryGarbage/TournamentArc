import { describe, expect, it } from "vitest";
import {
  coverageText,
  cutLabel,
  draftFromSaved,
  enteringCounts,
  groupProblems,
  liveCheck,
  move,
  newKey,
  newStage,
  normalize,
  qualifiersPerPool,
  qualifiersText,
  stageRoundsOf,
  toInput,
} from "./draft";

interface Saved {
  name: string;
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
  overrides?: [number, number][];
}

const saved = (stages: Saved[]) =>
  draftFromSaved(
    stages.map((s, i) => ({
      stageId: `s${i}`,
      number: i + 1,
      name: s.name,
      slug: s.name.toLowerCase(),
      cut: s.cut,
      poolCount: s.poolCount,
      defaultFirstTo: s.defaultFirstTo,
      firstToOverrides: (s.overrides ?? []).map(([top, firstTo]) => ({ top, firstTo })),
      format: "SINGLE_ELIMINATION" as const,
      qualifiersPerPool: null,
      tieBreakers: [],
    })),
  );

describe("cutLabel", () => {
  it("writes Double Elimination Cuts as Winners + Losers", () => {
    expect(cutLabel("doubleElimination", { cut: 48, winners: 16, losers: 32 })).toBe("Top 48 (16 + 32)");
    expect(cutLabel("singleElimination", { cut: 16, winners: 16, losers: 0 })).toBe("Top 16");
  });
});

describe("qualifiersPerPool", () => {
  it("splits each side across the Pools", () => {
    expect(qualifiersPerPool("doubleElimination", 100, 48, 4)).toEqual({ winners: 4, losers: 8 });
    expect(qualifiersText("doubleElimination", { winners: 4, losers: 8 })).toBe(
      "4 from the Winners Bracket and 8 from the Losers Bracket per Pool",
    );
    expect(qualifiersText("singleElimination", { winners: 4, losers: 0 })).toBe("4 Qualifiers per Pool");
  });

  it("is null when it doesn't split evenly or the Cut isn't valid", () => {
    expect(qualifiersPerPool("doubleElimination", 100, 48, 32)).toBeNull();
    expect(qualifiersPerPool("doubleElimination", 100, 47, 1)).toBeNull();
    expect(qualifiersPerPool("doubleElimination", 100, 48, 0)).toBeNull();
  });
});

describe("coverageText", () => {
  it("describes Top 3 in Double Elimination", () => {
    expect(coverageText("doubleElimination", 24, 3, 8)).toBe(
      "Top 3: Winners Finals, Losers Finals, Grand Finals",
    );
  });

  it("describes Top 8 in Double Elimination with the Round names", () => {
    expect(coverageText("doubleElimination", 24, 8, 8)).toBe(
      "Top 8: Winners Semis, Winners Finals, Losers Top 8, Losers Quarters, Losers Semis, Losers Finals, Grand Finals",
    );
  });

  it("numbers the Rounds when Name Rounds from is Off", () => {
    expect(coverageText("doubleElimination", 24, 8, 0)).toBe(
      "Top 8: Round 4, Round 5, Losers Round 5, Losers Round 6, Losers Round 7, Losers Round 8, Grand Finals",
    );
  });

  it("describes a Bracket big enough to fill the Top N before 2 Participants register", () => {
    for (const participants of [0, 1]) {
      expect(coverageText("doubleElimination", participants, 3, 8)).toBe(
        "Top 3: Winners Finals, Losers Finals, Grand Finals",
      );
      expect(coverageText("doubleElimination", participants, 8, 8)).toBe(
        "Top 8: Winners Semis, Winners Finals, Losers Top 8, Losers Quarters, Losers Semis, Losers Finals, Grand Finals",
      );
      expect(coverageText("singleElimination", participants, 4, 8)).toBe("Top 4: Semis, Finals");
    }
  });

  it("describes the real Bracket once there are 2 Participants: it has no Losers Bracket", () => {
    expect(coverageText("doubleElimination", 2, 3, 8)).toBe("Top 3: Winners Finals, Grand Finals");
  });

  it("limits to the Rounds the Stage plays", () => {
    const draft = saved([
      { name: "Pools", cut: 16, poolCount: 1, defaultFirstTo: 2 },
      { name: "Finals", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    const rounds = stageRoundsOf("doubleElimination", 24, draft)!;
    expect(coverageText("doubleElimination", 24, 3, 8, rounds[0])).toBe("Top 3: no Matches in this Stage");
    expect(coverageText("doubleElimination", 24, 3, 8, rounds[1])).toBe(
      "Top 3: Winners Finals, Losers Finals, Grand Finals",
    );
  });

  it("names Single Elimination Rounds without a side", () => {
    expect(coverageText("singleElimination", 8, 3, 8)).toBe("Top 3: Semis, Finals");
  });
});

describe("draft keys", () => {
  const stages: Saved[] = [
    {
      name: "A",
      cut: 8,
      poolCount: 2,
      defaultFirstTo: 2,
      overrides: [
        [3, 5],
        [2, 4],
      ],
    },
    { name: "B", cut: null, poolCount: 1, defaultFirstTo: 3, overrides: [[2, 5]] },
  ];
  const keys = (draft: ReturnType<typeof saved>) =>
    draft.flatMap((s) => [s.key, ...s.overrides.map((o) => `${s.key}/${o.key}`)]);

  // Keys go into DOM ids, so the server and the client must derive the same ones for saved Stages.
  it("gives saved Stages the same keys every time, however many were made before", () => {
    const first = keys(saved(stages));
    newStage("Added");
    expect(keys(saved(stages))).toEqual(first);
  });

  it("keeps keys unique between saved and added Stages", () => {
    const all = [...saved(stages), newStage("X"), newStage("Y")].map((s) => s.key);
    expect(new Set(all).size).toBe(all.length);
    const overrideKeys = saved(stages)[0]!.overrides.map((o) => o.key);
    expect(overrideKeys).not.toContain(newKey());
  });
});

describe("editing Stages", () => {
  it("gives the last Stage no Cut and one Pool, and the others a suggested Cut", () => {
    const draft = saved([
      { name: "A", cut: null, poolCount: 4, defaultFirstTo: 2 },
      { name: "B", cut: 8, poolCount: 1, defaultFirstTo: 3 },
    ]);
    const result = normalize("doubleElimination", 24, draft);
    expect(result[0]!.cut).toBe("12");
    expect(result[1]!).toMatchObject({ cut: "", pools: "1" });
  });

  it("moves Stages and counts who enters each", () => {
    expect(move([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(move([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    const draft = saved([
      { name: "A", cut: 16, poolCount: 1, defaultFirstTo: 2 },
      { name: "B", cut: 8, poolCount: 1, defaultFirstTo: 2 },
      { name: "C", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    expect(enteringCounts(24, draft)).toEqual([24, 16, 8]);
  });

  it("builds the input, or null while a field isn't a number", () => {
    const draft = saved([
      { name: " A ", cut: 8, poolCount: 2, defaultFirstTo: 2, overrides: [[3, 5]] },
      { name: "B", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    expect(toInput(draft)).toEqual([
      { name: "A", cut: 8, poolCount: 2, defaultFirstTo: 2, firstToOverrides: [{ top: 3, firstTo: 5 }] },
      { name: "B", cut: null, poolCount: 1, defaultFirstTo: 3, firstToOverrides: [] },
    ]);
    expect(toInput([{ ...draft[0]!, pools: "" }, draft[1]!])).toBeNull();
  });
});

describe("problems", () => {
  it("puts each problem with its Stage and field, blocking apart from warnings", () => {
    const draft = saved([
      { name: "A", cut: 4, poolCount: 2, defaultFirstTo: 2 },
      { name: "B", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    const check = liveCheck("doubleElimination", 5, draft)!;
    const grouped = groupProblems(check.blocked, check.warnings);
    const pools = grouped.byStage.get(1)?.get("pools");
    expect(pools?.blocked.map((p) => p.code)).toEqual(["poolTooSmall"]);
    expect(pools?.blocked[0]!.message).toContain("Pool 2 has 2 Participants for 2 Qualifiers");
  });

  it("keeps Tournament-wide problems apart", () => {
    const check = liveCheck("doubleElimination", 24, [])!;
    expect(groupProblems(check.blocked, check.warnings).general.blocked.map((p) => p.code)).toEqual([
      "noStages",
    ]);
  });
});
