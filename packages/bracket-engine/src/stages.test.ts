import { describe, expect, it } from "vitest";
import type { MatchPosition } from "./layout";
import { bracketSize } from "./seeding";
import {
  checkStages,
  tournamentLayout,
  type Format,
  type StageDefinition,
  type StageProblem,
  type TournamentLayout,
  type TournamentMatch,
} from "./stages";

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const seedsUpTo = (n: number) => range(1, n);

const stage = (
  cut: number | null,
  pools = 1,
  firstTo = 2,
  overrides: StageDefinition["firstToOverrides"] = [],
) => ({ cut, pools, firstTo, firstToOverrides: overrides }) satisfies StageDefinition;

function layoutOf(format: Format, participantCount: number, stages: StageDefinition[]): TournamentLayout {
  const result = tournamentLayout({ format, seeds: seedsUpTo(participantCount), stages });
  if (result.status !== "ok") throw new Error(`Blocked: ${result.blocked.map((p) => p.message).join("; ")}`);
  return result.layout;
}

const codes = (problems: StageProblem[]) => problems.map((p) => p.code);

function blockedCodes(format: Format, participantCount: number, stages: StageDefinition[]) {
  return codes(checkStages({ format, seeds: seedsUpTo(participantCount), stages }).blocked);
}

describe("tournamentLayout: spec examples", () => {
  it("cuts Top 32 in Double Elimination as 16 from the Winners Bracket + 16 from the Losers Bracket", () => {
    const layout = layoutOf("doubleElimination", 244, [stage(32), stage(null)]);
    const [pools, top32] = layout.stages;
    expect(pools!.qualifiers).toEqual({ winners: 16, losers: 16 });
    // 256 slots: 16 remain in the Winners Bracket after Round 4, and Losers Round 6 leaves 16.
    expect(pools!.winnersRounds).toEqual(range(1, 4));
    expect(pools!.losersRounds).toEqual(range(1, 6));
    expect(pools!.grandFinals).toBe(false);
    expect(top32!.winnersRounds).toEqual(range(5, 8));
    expect(top32!.losersRounds).toEqual(range(7, 14));
    expect(top32!.grandFinals).toBe(true);
    expect(top32!.qualifiers).toBeNull();
  });

  it("cuts Top 48 in Double Elimination as 16 from the Winners Bracket + 32 from the Losers Bracket", () => {
    const layout = layoutOf("doubleElimination", 244, [stage(48), stage(null)]);
    const [pools, top48] = layout.stages;
    expect(pools!.qualifiers).toEqual({ winners: 16, losers: 32 });
    // The losers of Winners Round 4 are Qualifiers before they play Losers Round 6.
    expect(pools!.winnersRounds).toEqual(range(1, 4));
    expect(pools!.losersRounds).toEqual(range(1, 5));
    expect(top48!.winnersRounds).toEqual(range(5, 8));
    expect(top48!.losersRounds).toEqual(range(6, 14));
  });

  it("gives each of 16 Pools 1 Winners Bracket and 2 Losers Bracket Qualifiers for Top 48", () => {
    const layout = layoutOf("doubleElimination", 244, [stage(48, 16), stage(8), stage(null)]);
    const pools = layout.stages[0]!.pools;
    expect(pools).toHaveLength(16);
    pools.forEach((pool, i) => {
      expect(pool.pool).toBe(i + 1);
      expect(pool.qualifiers).toEqual({ winners: 1, losers: 2 });
      expect(pool.slots).toEqual({ start: i * 16, end: (i + 1) * 16 });
    });
    // 244 Participants in 256 slots: 12 Byes, each in a different Pool.
    expect(pools.reduce((sum, p) => sum + p.participants, 0)).toBe(244);
    expect(pools.map((p) => p.participants).sort()).toEqual([...Array(12).fill(15), ...Array(4).fill(16)]);
    // Top 48 enters as 1 Pool of 48 and sends on 4 + 4.
    expect(layout.stages[1]!.pools).toEqual([
      { pool: 1, slots: { start: 0, end: 256 }, participants: 48, qualifiers: { winners: 4, losers: 4 } },
    ]);
    expect(layout.stages[2]!.pools[0]!.participants).toBe(8);
  });

  it("feeds each Stage's Pool count into the Double Elimination layout at its Winners Bracket Rounds", () => {
    const layout = layoutOf("doubleElimination", 244, [stage(48, 16), stage(8), stage(null)]);
    expect(layout.bracket.format).toBe("doubleElimination");
    if (layout.bracket.format !== "doubleElimination") return;
    // Rounds 1–4 are Pools (16), Rounds 5–6 Top 48 (1), Rounds 7–8 Top 8 (1).
    expect(layout.bracket.poolsPerRound).toEqual([16, 16, 16, 16, 1, 1, 1, 1]);
  });

  it("cuts a Single Elimination Bracket at a power of two", () => {
    const layout = layoutOf("singleElimination", 100, [stage(16, 4), stage(null)]);
    const [first, last] = layout.stages;
    expect(first!.winnersRounds).toEqual([1, 2, 3]);
    expect(first!.losersRounds).toEqual([]);
    expect(first!.qualifiers).toEqual({ winners: 16, losers: 0 });
    expect(first!.pools.map((p) => p.qualifiers)).toEqual(Array(4).fill({ winners: 4, losers: 0 }));
    expect(last!.winnersRounds).toEqual([4, 5, 6, 7]);
    expect(last!.grandFinals).toBe(false);
  });

  it("lays out a one-Stage Tournament as the whole Bracket", () => {
    const layout = layoutOf("doubleElimination", 6, [stage(null)]);
    expect(layout.stages).toHaveLength(1);
    expect(layout.stages[0]).toMatchObject({
      winnersRounds: [1, 2, 3],
      losersRounds: [1, 2, 3, 4],
      grandFinals: true,
      qualifiers: null,
      pools: [{ pool: 1, slots: { start: 0, end: 8 }, participants: 6, qualifiers: null }],
    });
  });

  it("allows a Stage that is only a Losers Bracket Round, from Top 48 to Top 32", () => {
    const layout = layoutOf("doubleElimination", 244, [stage(48), stage(32), stage(null)]);
    expect(layout.stages[1]).toMatchObject({ winnersRounds: [], losersRounds: [6] });
  });
});

describe("tournamentLayout: Matches", () => {
  const layout = layoutOf("doubleElimination", 244, [stage(48, 16), stage(8, 1, 3), stage(null, 1, 3)]);

  it("annotates every Match of the Double Elimination layout, in the same order", () => {
    expect(layout.matches.map((m) => key(m.position))).toEqual(
      layout.bracket.matches.map((m) => key(m.position)),
    );
    expect(layout.grandFinalsReset).toMatchObject({ position: { side: "grandFinals", round: 2 }, stage: 3 });
  });

  it("puts each Match in the Stage that holds its Round", () => {
    for (const m of layout.matches) {
      const stageLayout = layout.stages[m.stage - 1]!;
      const rounds =
        m.position.side === "winners"
          ? stageLayout.winnersRounds
          : m.position.side === "losers"
            ? stageLayout.losersRounds
            : stageLayout.grandFinals
              ? [1, 2]
              : [];
      expect(rounds).toContain(m.position.round);
    }
  });

  it("puts each Match in the Pool whose slots it covers", () => {
    const m = layout.matches.find((x) => key(x.position) === "winners:2:5")!;
    // Winners Round 2 position 5 covers slots 16–19: the second Pool of 16.
    expect(m).toMatchObject({ stage: 1, pool: 2 });
    const l = layout.matches.find((x) => key(x.position) === "losers:5:8")!;
    // Losers Round 5 position 8 covers slots 112–127: the eighth Pool.
    expect(l).toMatchObject({ stage: 1, pool: 8 });
  });

  it("gives Single Elimination no Grand Finals Reset", () => {
    expect(layoutOf("singleElimination", 8, [stage(null)]).grandFinalsReset).toBeNull();
  });
});

describe("tournamentLayout: rule 5, Losers Bracket drops stay inside their Pool", () => {
  const configs: [number, StageDefinition[]][] = [
    [244, [stage(48, 16), stage(8), stage(null)]],
    [244, [stage(32, 16), stage(null)]],
    [256, [stage(96, 32), stage(12, 4), stage(null)]],
    [200, [stage(64, 8), stage(24, 4), stage(6, 2), stage(null)]],
    [64, [stage(12, 4), stage(3), stage(null)]],
    [33, [stage(16, 8), stage(2), stage(null)]],
    [17, [stage(6, 2), stage(null)]],
  ];

  it.each(configs)("keeps every Match's Participants inside its Pool with %i Participants", (n, stages) => {
    const layout = layoutOf("doubleElimination", n, stages);
    const size = bracketSize(n);
    const byKey = new Map(layout.matches.map((m) => [key(m.position), m]));
    const poolOfSlot = (slot: number, pools: number) => Math.floor(slot / (size / pools)) + 1;

    for (const m of layout.matches) {
      const pools = stages[m.stage - 1]!.pools;
      for (const source of [m.participantA, m.participantB]) {
        if (source.kind === "seed") {
          // A Seed starts in Stage 1, in the Pool holding its slot.
          expect(m.stage).toBe(1);
          expect(poolOfSlot(layout.bracket.slots.indexOf(source.seed), pools)).toBe(m.pool);
          continue;
        }
        const from: TournamentMatch = byKey.get(key(source.of))!;
        // Within a Stage, nobody moves between Pools, as winner or as a Losers Bracket drop.
        if (from.stage === m.stage) expect(from.pool).toBe(m.pool);
        // A Qualifier starts the next Stage inside the Pool they left.
        else expect(Math.ceil(from.pool / (stages[from.stage - 1]!.pools / pools))).toBe(m.pool);
      }
    }
  });
});

describe("tournamentLayout: First To", () => {
  const firstToIn = (layout: TournamentLayout) => (side: MatchPosition["side"], round: number) =>
    [...layout.matches, ...(layout.grandFinalsReset ? [layout.grandFinalsReset] : [])]
      .filter((m) => m.position.side === side && m.position.round === round)
      .map((m) => m.firstTo);

  // 16 Participants. Worst Placements: Winners Rounds 1–4 → 13, 9, 5, 3; Losers Rounds 1–6 →
  // 13, 9, 7, 5, 4, 3; Grand Finals → 2.
  const firstTo = firstToIn(
    layoutOf("doubleElimination", 16, [
      stage(null, 1, 2, [
        { top: 8, firstTo: 3 },
        { top: 3, firstTo: 4 },
      ]),
    ]),
  );

  it("uses the Stage default outside every override's Top", () => {
    expect(firstTo("winners", 1)).toEqual(Array(8).fill(2));
    expect(firstTo("winners", 2)).toEqual(Array(4).fill(2));
    expect(firstTo("losers", 1)).toEqual(Array(4).fill(2));
    expect(firstTo("losers", 2)).toEqual(Array(4).fill(2));
  });

  it("applies Top 3 to winners finals, losers finals, Grand Finals and its Reset", () => {
    expect(firstTo("winners", 4)).toEqual([4]);
    expect(firstTo("losers", 6)).toEqual([4]);
    expect(firstTo("grandFinals", 1)).toEqual([4]);
    expect(firstTo("grandFinals", 2)).toEqual([4]);
    // Losers semifinals: the loser finishes 4th.
    expect(firstTo("losers", 5)).toEqual([3]);
  });

  it("applies Top 8 across both sides of the Bracket", () => {
    expect(firstTo("winners", 3)).toEqual([3, 3]);
    expect(firstTo("losers", 3)).toEqual([3, 3]);
    expect(firstTo("losers", 4)).toEqual([3, 3]);
  });

  it("applies Top 3 to Single Elimination semifinals and the final", () => {
    const se = firstToIn(layoutOf("singleElimination", 8, [stage(null, 1, 2, [{ top: 3, firstTo: 3 }])]));
    expect(se("winners", 1)).toEqual([2, 2, 2, 2]);
    expect(se("winners", 2)).toEqual([3, 3]);
    expect(se("winners", 3)).toEqual([3]);
  });

  it("applies each Stage's own default and overrides to its own Matches", () => {
    // Stage 1 ends at 2 + 2: Winners Rounds 1–3 and Losers Rounds 1–4.
    const staged = firstToIn(
      layoutOf("doubleElimination", 16, [
        stage(4, 2, 2, [{ top: 8, firstTo: 3 }]),
        stage(null, 1, 3, [{ top: 3, firstTo: 5 }]),
      ]),
    );
    expect(staged("winners", 2)).toEqual(Array(4).fill(2));
    expect(staged("winners", 3)).toEqual([3, 3]);
    expect(staged("losers", 4)).toEqual([3, 3]);
    expect(staged("losers", 5)).toEqual([3]);
    expect(staged("winners", 4)).toEqual([5]);
    expect(staged("grandFinals", 1)).toEqual([5]);
  });
});

describe("checkStages: blocked", () => {
  it("passes a valid set of Stages", () => {
    expect(
      checkStages({
        format: "doubleElimination",
        seeds: seedsUpTo(244),
        stages: [stage(48, 16), stage(null)],
      }),
    ).toEqual({
      blocked: [],
      warnings: [],
    });
  });

  it("rejects no Stages", () => {
    expect(blockedCodes("doubleElimination", 32, [])).toEqual(["noStages"]);
  });

  it("rejects fewer than 2 Participants", () => {
    expect(blockedCodes("singleElimination", 1, [stage(null)])).toEqual(["tooFewParticipants"]);
    expect(blockedCodes("singleElimination", 0, [stage(null)])).toEqual(["tooFewParticipants"]);
  });

  it("rejects a last Stage with a Cut", () => {
    expect(blockedCodes("singleElimination", 32, [stage(8)])).toEqual(["lastStageHasCut"]);
  });

  it("rejects a last Stage with more than 1 Pool", () => {
    expect(blockedCodes("singleElimination", 32, [stage(8, 2), stage(null, 2)])).toEqual(["lastStagePools"]);
  });

  it("rejects a Stage before the last without a Cut", () => {
    expect(blockedCodes("singleElimination", 32, [stage(null), stage(null)])).toEqual(["missingCut"]);
  });

  it("rejects a Cut that isn't smaller than the Participants entering the Stage", () => {
    expect(blockedCodes("singleElimination", 16, [stage(16), stage(null)])).toEqual(["cutTooLarge"]);
    expect(blockedCodes("doubleElimination", 40, [stage(48), stage(null)])).toEqual(["cutTooLarge"]);
  });

  it("rejects Cuts that don't get strictly smaller", () => {
    expect(blockedCodes("singleElimination", 64, [stage(16), stage(16), stage(null)])).toEqual([
      "cutTooLarge",
    ]);
    expect(blockedCodes("doubleElimination", 64, [stage(24), stage(32), stage(null)])).toEqual([
      "cutTooLarge",
    ]);
  });

  it.each([
    ["singleElimination", 12],
    ["singleElimination", 1],
    ["doubleElimination", 40],
    ["doubleElimination", 36],
    ["doubleElimination", 1],
    ["doubleElimination", 20],
  ] as [Format, number][])("rejects a %s Cut of %i that the Bracket doesn't pass through", (format, cut) => {
    expect(blockedCodes(format, 64, [stage(cut), stage(null)])).toEqual(["cutNotInBracket"]);
  });

  it("rejects a non-integer Cut", () => {
    expect(blockedCodes("singleElimination", 64, [stage(8.5), stage(null)])).toEqual(["cutNotInBracket"]);
  });

  it.each([0, 3, 6, 1.5])("rejects %d Pools", (pools) => {
    expect(blockedCodes("singleElimination", 64, [stage(16, pools), stage(null)])).toEqual([
      "poolsNotPowerOfTwo",
    ]);
  });

  it("rejects Pools that don't each get a whole number of Qualifiers on each side", () => {
    // Top 48 = 16 + 32: 32 Pools would get half a Winners Bracket Qualifier each.
    expect(blockedCodes("doubleElimination", 244, [stage(48, 32), stage(null)])).toEqual([
      "unevenQualifiers",
    ]);
    expect(blockedCodes("singleElimination", 64, [stage(4, 8), stage(null)])).toEqual(["unevenQualifiers"]);
  });

  it("rejects more Pools in a later Stage than an earlier one", () => {
    expect(blockedCodes("doubleElimination", 244, [stage(96, 4), stage(24, 8), stage(null)])).toEqual([
      "poolsIncrease",
    ]);
  });

  it("doesn't carry a nonsense Cut on as the next Stage's Participants", () => {
    const { blocked } = checkStages({
      format: "singleElimination",
      seeds: seedsUpTo(64),
      stages: [stage(-5), stage(4), stage(null)],
    });
    expect(codes(blocked)).toEqual(["cutNotInBracket"]);
  });
  it("rejects an invalid First To or override", () => {
    expect(blockedCodes("singleElimination", 8, [stage(null, 1, 0)])).toEqual(["invalidFirstTo"]);
    expect(blockedCodes("singleElimination", 8, [stage(null, 1, 2, [{ top: 4, firstTo: 1.5 }])])).toEqual([
      "invalidFirstTo",
    ]);
    expect(blockedCodes("singleElimination", 8, [stage(null, 1, 2, [{ top: 0, firstTo: 3 }])])).toEqual([
      "invalidOverride",
    ]);
  });

  it("rejects an override whose Top no Match in its Stage reaches", () => {
    // Stage 1's last Matches (winners semifinals, Losers Round 4) are Top 5.
    const stages = [stage(4, 1, 2, [{ top: 3, firstTo: 3 }]), stage(null)];
    expect(blockedCodes("doubleElimination", 16, stages)).toEqual(["overrideOutsideStage"]);
    expect(
      blockedCodes("doubleElimination", 16, [stage(4, 1, 2, [{ top: 5, firstTo: 3 }]), stage(null)]),
    ).toEqual([]);
    // Nobody is sure of 1st before the final is played.
    expect(blockedCodes("singleElimination", 16, [stage(null, 1, 2, [{ top: 1, firstTo: 3 }])])).toEqual([
      "overrideOutsideStage",
    ]);
  });

  it("rejects two overrides for the same Top", () => {
    const overrides = [
      { top: 3, firstTo: 3 },
      { top: 3, firstTo: 4 },
    ];
    expect(blockedCodes("singleElimination", 8, [stage(null, 1, 2, overrides)])).toEqual([
      "duplicateOverride",
    ]);
  });

  it("names the Stage each problem is in", () => {
    const { blocked } = checkStages({
      format: "singleElimination",
      seeds: seedsUpTo(64),
      stages: [stage(16), stage(12), stage(null)],
    });
    expect(blocked).toEqual([{ code: "cutNotInBracket", stage: 2, message: expect.any(String) }]);
  });

  it("reports every problem it finds, not just the first", () => {
    expect(blockedCodes("singleElimination", 64, [stage(12, 3), stage(null, 2)])).toEqual([
      "cutNotInBracket",
      "poolsNotPowerOfTwo",
      "lastStagePools",
    ]);
  });

  it("returns blocked results from tournamentLayout instead of throwing", () => {
    const result = tournamentLayout({ format: "singleElimination", seeds: seedsUpTo(16), stages: [] });
    expect(result).toEqual({
      status: "blocked",
      blocked: [{ code: "noStages", message: expect.any(String) }],
      warnings: [],
    });
  });
});

describe("checkStages: Pool sizes (rule 6)", () => {
  it("blocks a Pool with no more Participants than Qualifiers", () => {
    // 5 Participants in 8 slots, 2 Pools, Cut 2 + 2: Pool 2 holds Seeds 2 and 3 only, with 2 Qualifiers.
    const { blocked } = checkStages({
      format: "doubleElimination",
      seeds: seedsUpTo(5),
      stages: [stage(4, 2), stage(null)],
    });
    expect(blocked).toEqual([{ code: "poolTooSmall", stage: 1, pool: 2, message: expect.any(String) }]);
  });

  it("warns about a Pool with fewer than twice as many Participants as Qualifiers", () => {
    // 9 Participants in 16 slots, 2 Pools, Cut 2 + 4: 5 and 4 Participants for 3 Qualifiers each.
    const result = tournamentLayout({
      format: "doubleElimination",
      seeds: seedsUpTo(9),
      stages: [stage(6, 2), stage(null)],
    });
    expect(result.status).toBe("ok");
    expect(result.warnings).toEqual([
      { code: "poolUnderTwiceQualifiers", stage: 1, pool: 1, message: expect.any(String) },
      { code: "poolUnderTwiceQualifiers", stage: 1, pool: 2, message: expect.any(String) },
    ]);
  });

  it("warns about a later Stage entered by fewer than twice its Cut", () => {
    const { blocked, warnings } = checkStages({
      format: "singleElimination",
      seeds: seedsUpTo(64),
      stages: [stage(16), stage(8), stage(null)],
    });
    expect(blocked).toEqual([]);
    expect(codes(warnings)).toEqual([]);
    expect(
      codes(
        checkStages({
          format: "doubleElimination",
          seeds: seedsUpTo(64),
          stages: [stage(12), stage(8), stage(null)],
        }).warnings,
      ),
    ).toEqual(["poolUnderTwiceQualifiers"]);
  });

  it("doesn't warn about a Pool with exactly twice as many Participants as Qualifiers", () => {
    expect(
      checkStages({ format: "singleElimination", seeds: seedsUpTo(64), stages: [stage(32), stage(null)] }),
    ).toEqual({ blocked: [], warnings: [] });
  });
});

describe("tournamentLayout: stored Seeds", () => {
  const stored = [9, 2, 30, 5, 1, 12];

  it("ranks stored Seeds with gaps and lays them out like 1..N", () => {
    const result = tournamentLayout({ format: "doubleElimination", seeds: stored, stages: [stage(null)] });
    if (result.status !== "ok") throw new Error("blocked");
    const plain = layoutOf("doubleElimination", 6, [stage(null)]);
    const byRank = [1, 2, 5, 9, 12, 30];
    const toStored = (rank: number | null) => (rank === null ? null : byRank[rank - 1]);
    expect(result.layout.bracket.slots).toEqual(plain.bracket.slots.map(toStored));
    // Seed 1 (rank 1) faces a Bye; Seed 5 (rank 3) meets Seed 30 (rank 6) in Round 1.
    expect(result.layout.matches.map((m) => [m.participantA, m.participantB])).toEqual(
      plain.matches.map((m) =>
        [m.participantA, m.participantB].map((s) =>
          s.kind === "seed" ? { kind: "seed", seed: toStored(s.seed) } : s,
        ),
      ),
    );
    expect(
      result.layout.matches.find((m) => m.participantA.kind === "seed" && m.participantA.seed === 5),
    ).toMatchObject({
      participantB: { kind: "seed", seed: 30 },
    });
  });

  it.each([
    [[1, 2, 2, 4], "repeated"],
    [[1, 2, 0], "zero"],
    [[1, 2.5, 3], "fractional"],
  ])("blocks Seeds %j (%s)", (seeds) => {
    expect(codes(checkStages({ format: "singleElimination", seeds, stages: [stage(null)] }).blocked)).toEqual(
      ["invalidSeeds"],
    );
  });
});
