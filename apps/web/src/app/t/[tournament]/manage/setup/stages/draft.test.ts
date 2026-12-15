import { describe, expect, it } from "vitest";
import {
  coverageText,
  cutLabel,
  addStageAfter,
  draftChainName,
  draftFromSaved,
  enteringCounts,
  groupProblems,
  linkText,
  liveCheck,
  newKey,
  newStage,
  normalize,
  removeStage,
  stageContexts,
  qualifiersPerPool,
  qualifiersText,
  stageRoundsOf,
  toInput,
} from "./draft";

interface Saved {
  name: string;
  format?: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION" | "ROUND_ROBIN";
  qualifiersPerPool?: number | null;
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
  overrides?: [number, number][];
}

const saved = (stages: Saved[], format: Saved["format"] = "SINGLE_ELIMINATION") =>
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
      format: s.format ?? format,
      qualifiersPerPool: s.qualifiersPerPool ?? null,
      tieBreakers:
        (s.format ?? format) === "ROUND_ROBIN" ? ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"] : [],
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
    const draft = saved(
      [
        { name: "Pools", cut: 16, poolCount: 1, defaultFirstTo: 2 },
        { name: "Finals", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
      "DOUBLE_ELIMINATION",
    );
    const rounds = stageRoundsOf(24, draft)!;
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
    newStage("ROUND_ROBIN", [], 3);
    expect(keys(saved(stages))).toEqual(first);
  });

  it("keeps keys unique between saved and added Stages", () => {
    const all = [...saved(stages), newStage("ROUND_ROBIN", [], 3), newStage("SINGLE_ELIMINATION", [], 3)].map(
      (s) => s.key,
    );
    expect(new Set(all).size).toBe(all.length);
    const overrideKeys = saved(stages)[0]!.overrides.map((o) => o.key);
    expect(overrideKeys).not.toContain(newKey());
  });
});

describe("editing Stages", () => {
  it("gives the last Stage no Cut and one Pool, and the others a suggested Cut", () => {
    const draft = saved(
      [
        { name: "A", cut: null, poolCount: 4, defaultFirstTo: 2 },
        { name: "B", cut: 8, poolCount: 1, defaultFirstTo: 3 },
      ],
      "DOUBLE_ELIMINATION",
    );
    const result = normalize(24, draft);
    // The first valid Cut the editor suggests (ui-core §5.5): the largest.
    expect(result[0]!.cut).toBe("16");
    expect(result[1]!).toMatchObject({ cut: "", pools: "1" });
  });

  it("counts who enters each Stage", () => {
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
      {
        name: "A",
        format: "SINGLE_ELIMINATION",
        cut: 8,
        poolCount: 2,
        defaultFirstTo: 2,
        firstToOverrides: [{ top: 3, firstTo: 5 }],
      },
      {
        name: "B",
        format: "SINGLE_ELIMINATION",
        cut: null,
        poolCount: 1,
        defaultFirstTo: 3,
        firstToOverrides: [],
      },
    ]);
    expect(toInput([{ ...draft[0]!, pools: "" }, draft[1]!])).toBeNull();
  });
});

const roundRobinOnly = () =>
  saved([{ name: "Pools", format: "ROUND_ROBIN", cut: null, poolCount: 1, defaultFirstTo: 3 }]);

describe("Add Stage", () => {
  it("gives a new last Stage 1 Pool and no Cut, and the Stage before it 2 Qualifiers per Pool when it's round robin", () => {
    const next = addStageAfter(roundRobinOnly(), 0, "DOUBLE_ELIMINATION", 13, 3);
    expect(next.map((s) => [s.name, s.format, s.pools, s.cut, s.qualifiers])).toEqual([
      ["Pools", "ROUND_ROBIN", "1", "", "2"],
      ["Bracket", "DOUBLE_ELIMINATION", "1", "", ""],
    ]);
    expect(next[1]!.firstTo).toBe("3");
  });

  it("starts a round robin Stage with the default Tie-breakers and the Title's First To", () => {
    const next = addStageAfter(roundRobinOnly(), 0, "ROUND_ROBIN", 13, 5);
    expect(next[1]).toMatchObject({
      name: "Pools 2",
      format: "ROUND_ROBIN",
      pools: "1",
      firstTo: "5",
      tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
    });
  });

  it("clears Qualifiers per Pool and keeps one Pool when a round robin Stage is added after it and then removed", () => {
    const two = addStageAfter(roundRobinOnly(), 0, "SINGLE_ELIMINATION", 13, 3);
    const back = removeStage(two, 1, 13);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ pools: "1", qualifiers: "", cut: "" });
  });

  it("gives an elimination Stage that stops being last the first suggested Cut", () => {
    const one = saved([{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }]);
    const next = addStageAfter(one, 0, "ROUND_ROBIN", 13, 3);
    // 13 Participants: Top 8 is the largest Cut a Single Elimination Bracket of 16 passes through.
    expect(next[0]!.cut).toBe("8");
    expect(next[1]).toMatchObject({ format: "ROUND_ROBIN", pools: "1", qualifiers: "" });
  });

  it("adds between Stages: the new Stage gets a Cut and the others keep theirs", () => {
    const two = saved([
      { name: "Bracket", cut: 8, poolCount: 1, defaultFirstTo: 3 },
      { name: "Finals", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    const next = addStageAfter(two, 0, "SINGLE_ELIMINATION", 13, 3);
    expect(next.map((s) => [s.name, s.cut])).toEqual([
      ["Bracket", "8"],
      ["Bracket 2", "4"],
      ["Finals", ""],
    ]);
  });

  it("removes a Stage and renumbers the rest", () => {
    const three = saved([
      { name: "A", cut: 8, poolCount: 1, defaultFirstTo: 3 },
      { name: "B", cut: 4, poolCount: 1, defaultFirstTo: 3 },
      { name: "C", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);
    expect(removeStage(three, 1, 13).map((s) => s.name)).toEqual(["A", "C"]);
    // Removing the last Stage makes the one before it the last: no Cut.
    expect(removeStage(three, 2, 13)[1]!).toMatchObject({ name: "B", cut: "", pools: "1" });
  });

  it.each([12, 13, 14, 15])(
    "a round robin Tournament with %i Participants gets an elimination Stage and its checks pass once Pools are set",
    (participants) => {
      const added = addStageAfter(roundRobinOnly(), 0, "DOUBLE_ELIMINATION", participants, 3);
      // 1 Pool of 12 to 15 is too big (a Pool has at most 8): the checks say so.
      const crowded = liveCheck(participants, added)!;
      expect(crowded.blocked.map((p) => p.code)).toContain("roundRobinPoolTooLarge");

      const [pools, bracket] = added;
      const check = liveCheck(participants, [{ ...pools!, pools: "3", qualifiers: "2" }, bracket!])!;
      expect(check.blocked).toEqual([]);
    },
  );
});

describe("the Format chain and how a Stage follows the one before", () => {
  const stage = (
    format: "ROUND_ROBIN" | "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION",
    cut: number | null,
  ) => ({
    name: format,
    format,
    cut,
    poolCount: 1,
    defaultFirstTo: 3,
  });

  it.each([
    [["ROUND_ROBIN", "DOUBLE_ELIMINATION"], "Round robin → Double Elimination"],
    [["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"], "Round robin → Round robin → Double Elimination"],
    [["SINGLE_ELIMINATION", "ROUND_ROBIN"], "Single Elimination → Round robin"],
    [["SINGLE_ELIMINATION", "SINGLE_ELIMINATION"], "Single Elimination"],
    [["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"], "Single Elimination → Double Elimination"],
    [["ROUND_ROBIN", "DOUBLE_ELIMINATION", "ROUND_ROBIN"], "Round robin → Double Elimination → Round robin"],
  ] as const)("reads %j as %s", (formats, name) => {
    const draft = saved(formats.map((format, i) => stage(format, i === formats.length - 1 ? null : 8)));
    expect(draftChainName(draft)).toBe(name);
  });

  it("joins an elimination Stage of the same Format to the Bracket, and starts a new one for the other Format", () => {
    const draft = saved([
      stage("SINGLE_ELIMINATION", 16),
      stage("SINGLE_ELIMINATION", 8),
      stage("DOUBLE_ELIMINATION", 4),
      stage("ROUND_ROBIN", null),
    ]);
    const links = stageContexts(32, draft).map((c) => c.link);
    expect(links).toEqual(["first", "joins", "newBracket", "roundRobin"]);
    expect(linkText("joins", draft[0], draft[1]!)).toMatch(/joins that Single Elimination Bracket/);
    expect(linkText("newBracket", draft[1], draft[2]!)).toMatch(
      /starts a new Double Elimination Bracket at a hand-over/,
    );
  });

  it("gives a Bracket after round robin the Qualifiers as its Participants", () => {
    const draft = saved([stage("ROUND_ROBIN", null), stage("DOUBLE_ELIMINATION", null)]);
    const [pools, bracket] = [{ ...draft[0]!, pools: "3", qualifiers: "2" }, draft[1]!];
    const contexts = stageContexts(13, [pools, bracket]);
    expect(contexts[1]).toMatchObject({ entering: 6, bracketEntering: 6, link: "afterRoundRobin" });
  });
});

describe("problems", () => {
  it("puts each problem with its Stage and field, blocking apart from warnings", () => {
    const draft = saved(
      [
        { name: "A", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "B", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
      "DOUBLE_ELIMINATION",
    );
    const check = liveCheck(5, draft)!;
    const grouped = groupProblems(check.blocked, check.warnings);
    const pools = grouped.byStage.get(1)?.get("pools");
    expect(pools?.blocked.map((p) => p.code)).toEqual(["poolTooSmall"]);
    expect(pools?.blocked[0]!.message).toContain("Pool 2 has 2 Participants for 2 Qualifiers");
  });

  it("keeps Tournament-wide problems apart", () => {
    const check = liveCheck(24, [])!;
    expect(groupProblems(check.blocked, check.warnings).general.blocked.map((p) => p.code)).toEqual([
      "noStages",
    ]);
  });
});
