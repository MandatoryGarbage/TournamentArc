import { describe, expect, it } from "vitest";
import type { MatchPosition } from "./layout";
import { reportResult, startStage, type MatchState, type RunningTournament } from "./progression";
import { snakePools } from "./round-robin";
import { entrySeedsFromRoundRobin } from "./entry-seeds";
import {
  isVacantMatch,
  projectRoundRobinBracket,
  roundRobinBracketPlacements,
  roundRobinEntryDq,
  roundRobinEntrySeeding,
  roundRobinQualifiers,
  withVacantMatches,
} from "./round-robin-bracket";
import {
  applyRoundRobinDqFromTournament,
  reportRoundRobinResult,
  startRoundRobinStage,
  type RoundRobinMatchState,
  type RoundRobinStage,
} from "./round-robin-play";
import { DEFAULT_TIE_BREAKERS } from "./round-robin-standings";
import { bracketSize, standardSeedOrder } from "./seeding";
import { tournamentLayout, type Format } from "./stages";

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** A round robin Stage with `participants` Seeds 1…n snaked into `pools` Pools. */
function stageOf(participants: number, pools: number, q: number, extra: Partial<RoundRobinStage> = {}) {
  return {
    pools: snakePools(range(participants), pools),
    firstTo: 2,
    tieBreakers: DEFAULT_TIE_BREAKERS,
    qualifiersPerPool: q,
    dqFromTournament: [],
    ...extra,
  } satisfies RoundRobinStage;
}

function started(stage: RoundRobinStage): RoundRobinMatchState[] {
  const result = startRoundRobinStage(stage, []);
  if (result.status !== "ok") throw new Error(result.message);
  return result.matches;
}

/**
 * Plays every Match of the given Pools (all when omitted): the Participant with the better rank
 * wins, where `rank` defaults to the Seed (so the higher Seed wins).
 */
function play(
  stage: RoundRobinStage,
  matches: RoundRobinMatchState[],
  pools?: number[],
  rank: (seed: number) => number = (s) => s,
): RoundRobinMatchState[] {
  let current = matches;
  for (const m of matches) {
    if (pools && !pools.includes(m.position.pool)) continue;
    if (current.find((c) => c.position === m.position)?.status === "completed") continue;
    const target = current.find(
      (c) =>
        c.position.pool === m.position.pool &&
        c.position.round === m.position.round &&
        c.position.position === m.position.position,
    )!;
    if (target.status === "completed") continue;
    const aWins = rank(target.participantA) < rank(target.participantB);
    const r = reportRoundRobinResult(stage, current, target.position, {
      outcome: "played",
      scoreA: aWins ? target.firstTo : 0,
      scoreB: aWins ? 0 : target.firstTo,
    });
    if (r.status !== "ok") throw new Error(r.message);
    current = r.matches;
  }
  return current;
}

function bracketOf(format: Format, cut: number, reset = true): RunningTournament {
  const result = tournamentLayout({
    format,
    seeds: range(cut),
    stages: [{ cut: null, pools: 1, firstTo: 2 }],
  });
  if (result.status !== "ok") throw new Error(result.blocked.map((p) => p.message).join("; "));
  return { layout: result.layout, reset, dqFromTournament: [] };
}

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;

/** Plays out the Bracket (in Entry Seeds): the lower Entry Seed wins every Match. */
function playBracket(t: RunningTournament, matches: MatchState[] = []): MatchState[] {
  const started = startStage(t, matches, 1);
  if (started.status !== "ok") throw new Error(started.message);
  let current = started.matches;
  for (;;) {
    const ready = current.find((m) => m.status === "ready");
    if (!ready) return current;
    const a = ready.participantA!;
    const b = ready.participantB!;
    const r = reportResult(t, current, ready.position, {
      outcome: "played",
      scoreA: a < b ? ready.firstTo : 0,
      scoreB: a < b ? 0 : ready.firstTo,
    });
    if (r.status !== "ok") throw new Error(`${key(ready.position)}: ${r.message}`);
    current = r.matches;
  }
}

/** The slot index (0-based) of each Entry Seed. */
function slots(cut: number): Map<number, number> {
  const map = new Map<number, number>();
  standardSeedOrder(bracketSize(cut)).forEach((seed, slot) => map.set(seed, slot));
  return map;
}

/** Qualifiers of every Pool as the Standings by Seed give them (higher Seed finishes better). */
function qualifiersBySeed(participants: number, pools: number, q: number) {
  return snakePools(range(participants), pools).map((pool) => pool.slice(0, q));
}

/** How close the Qualifiers of one Pool sit: 0 in opposite halves, higher the sooner they could meet. */
function cost(order: (number | null)[], qualifiers: number[][]): number {
  const cut = order.length;
  const size = bracketSize(cut);
  const slot = slots(cut);
  const where = (seed: number) => slot.get(order.indexOf(seed) + 1)!;
  let total = 0;
  for (const pool of qualifiers) {
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const meetsIn = Math.floor(Math.log2(where(pool[i]!) ^ where(pool[j]!))) + 1;
        total += 4 ** (Math.log2(size) - meetsIn) - 1;
      }
    }
  }
  return total;
}

function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length <= 1) {
    yield items;
    return;
  }
  for (let i = 0; i < items.length; i++) {
    for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)]))
      yield [items[i]!, ...rest];
  }
}

/** The lowest cost over every assignment that only swaps within a Finish. */
function bestCost(qualifiers: number[][]): number {
  const finishes = Math.max(...qualifiers.map((p) => p.length));
  const groups = range(finishes).map((f) =>
    qualifiers.flatMap((p) => (p[f - 1] === undefined ? [] : [p[f - 1]!])).sort((a, b) => a - b),
  );
  let best = Infinity;
  const search = (index: number, order: number[]) => {
    if (index === groups.length) {
      best = Math.min(best, cost(order, qualifiers));
      return;
    }
    for (const perm of permutations(groups[index]!)) search(index + 1, [...order, ...perm]);
  };
  search(0, []);
  return best;
}

describe("entrySeedsFromRoundRobin", () => {
  it("orders all 1st Finishes by Seed, then all 2nd Finishes by Seed (no swaps needed with one Qualifier)", () => {
    // Seeds 1..8 in 4 Pools: Pool 1 = 1, 8; Pool 2 = 2, 7; Pool 3 = 3, 6; Pool 4 = 4, 5.
    const seeding = entrySeedsFromRoundRobin(qualifiersBySeed(8, 4, 1));
    expect(seeding.order).toEqual([1, 2, 3, 4]);
    expect(seeding.cut).toBe(4);
    expect(seeding.toEntrySeed.get(3)).toBe(3);
    expect(seeding.toSeed.get(4)).toBe(4);
  });

  it("works from the Seeds as stored, with gaps, and maps both ways", () => {
    const seeding = entrySeedsFromRoundRobin([
      [10, 40],
      [20, 30],
    ]);
    // 1st Finishes 10, 20; 2nd Finishes 30, 40 by Seed would be 30 then 40, but spreading may swap them.
    expect(seeding.order.slice(0, 2)).toEqual([10, 20]);
    expect([...seeding.order.slice(2)].sort((a, b) => a! - b!)).toEqual([30, 40]);
    for (const [seed, bracketSeed] of seeding.toEntrySeed) {
      expect(seeding.toSeed.get(bracketSeed)).toBe(seed);
    }
  });

  it("puts two Qualifiers of one Pool in opposite halves, swapping 2nd Finishes", () => {
    // Pools 1 and 2, top 2: by Seed 1, 2 | 3, 4 and Pool 1 = (1, 4)? Make the 2nds clash by default.
    // Pool A: 1st Seed 1, 2nd Seed 3. Pool B: 1st Seed 2, 2nd Seed 4.
    // Default Bracket order 1, 2, 3, 4: Seed 3 is Entry Seed 3, in the same half as Entry Seed 2? Size 4:
    // order 1 4 2 3, so Entry Seeds 1 and 4 are in the top half and 2, 3 in the bottom.
    const seeding = entrySeedsFromRoundRobin([
      [1, 3],
      [2, 4],
    ]);
    expect(seeding.order.slice(0, 2)).toEqual([1, 2]);
    // Pool A has Entry Seed 1 (top half) so its 2nd needs the bottom half: Entry Seed 3.
    expect(seeding.toEntrySeed.get(3)).toBe(3);
    // Pool B has Entry Seed 2 (bottom half) so its 2nd takes the top half: Entry Seed 4.
    expect(seeding.toEntrySeed.get(4)).toBe(4);
  });

  it("swaps when the default would put a Pool's Qualifiers in the same half", () => {
    // 2 Pools, top 2, Pool A = Seeds 1 and 4, Pool B = Seeds 2 and 3.
    // Default: Entry Seeds 1, 2, 3, 4 = Seeds 1, 2, 3, 4. Seeds 1 and 4 hold Entry Seeds 1 and 4: same half.
    const seeding = entrySeedsFromRoundRobin([
      [1, 4],
      [2, 3],
    ]);
    expect(seeding.order).toEqual([1, 2, 4, 3]);
    expect(
      cost(seeding.order, [
        [1, 4],
        [2, 3],
      ]),
    ).toBe(0);
  });

  it("never moves a Qualifier to another Finish's Entry Seeds", () => {
    for (const pools of [2, 3, 4, 5, 6, 8]) {
      for (const q of [1, 2, 3]) {
        const qualifiers = qualifiersBySeed(pools * 4, pools, q);
        const { order } = entrySeedsFromRoundRobin(qualifiers);
        for (let finish = 0; finish < q; finish++) {
          const block = order.slice(finish * pools, (finish + 1) * pools);
          expect([...block].sort((a, b) => a! - b!)).toEqual(
            qualifiers.map((p) => p[finish]!).sort((a, b) => a - b),
          );
        }
      }
    }
  });

  it("is deterministic", () => {
    const qualifiers = qualifiersBySeed(24, 6, 3);
    expect(entrySeedsFromRoundRobin(qualifiers).order).toEqual(entrySeedsFromRoundRobin(qualifiers).order);
    expect(entrySeedsFromRoundRobin(qualifiers.map((p) => [...p])).order).toEqual(
      entrySeedsFromRoundRobin(qualifiers).order,
    );
  });

  describe("separation where possible", () => {
    it.each([2, 3, 4])(
      "matches the best possible for %i Pools with 1-3 Qualifiers (Seed order by Finish)",
      (pools) => {
        for (const q of [1, 2, 3]) {
          if (pools * q < 2) continue;
          const qualifiers = qualifiersBySeed(pools * 4, pools, q);
          const { order } = entrySeedsFromRoundRobin(qualifiers);
          expect(cost(order, qualifiers)).toBe(bestCost(qualifiers));
        }
      },
    );

    it.each([2, 3, 4, 6, 8])(
      "%i Pools, 2 Qualifiers each: both of every Pool are in opposite halves",
      (pools) => {
        const qualifiers = qualifiersBySeed(pools * 4, pools, 2);
        const { order } = entrySeedsFromRoundRobin(qualifiers);
        const half = bracketSize(order.length) / 2;
        const slot = slots(order.length);
        for (const [first, second] of qualifiers) {
          const a = slot.get(order.indexOf(first!) + 1)!;
          const b = slot.get(order.indexOf(second!) + 1)!;
          expect(a < half).not.toBe(b < half);
        }
      },
    );

    it.each([2, 4, 6, 8])("%i Pools, 3 Qualifiers each: spread across 3 different quarters", (pools) => {
      const qualifiers = qualifiersBySeed(pools * 4, pools, 3);
      const { order } = entrySeedsFromRoundRobin(qualifiers);
      const quarter = bracketSize(order.length) / 4;
      const slot = slots(order.length);
      for (const pool of qualifiers) {
        const quarters = pool.map((seed) => Math.floor(slot.get(order.indexOf(seed) + 1)! / quarter));
        expect(new Set(quarters).size).toBe(3);
      }
    });

    it("1 Qualifier per Pool leaves the Bracket order alone", () => {
      for (const pools of [2, 3, 4, 6, 8]) {
        const qualifiers = qualifiersBySeed(pools * 4, pools, 1);
        expect(entrySeedsFromRoundRobin(qualifiers).order).toEqual(
          qualifiers.map((p) => p[0]!).sort((a, b) => a - b),
        );
      }
    });
  });

  describe("uneven Pools", () => {
    it("handles Pools of different sizes: every Pool still sends the same number", () => {
      // 14 Participants in 4 Pools: sizes 4, 4, 3, 3. Top 2 from each.
      const qualifiers = qualifiersBySeed(14, 4, 2);
      const { order, cut } = entrySeedsFromRoundRobin(qualifiers);
      expect(cut).toBe(8);
      expect([...order].sort((a, b) => a! - b!)).toEqual(qualifiers.flat().sort((a, b) => a - b));
      expect(cost(order, qualifiers)).toBe(0);
    });
  });

  describe("Byes when the Cut isn't a power of two", () => {
    it("counts a Qualifier's real slot, Byes included, when separating", () => {
      // 3 Pools, top 2: a Cut of 6 in an 8-slot Bracket with Byes for Entry Seeds 7 and 8.
      const qualifiers = qualifiersBySeed(12, 3, 2);
      const seeding = entrySeedsFromRoundRobin(qualifiers);
      expect(seeding.cut).toBe(6);
      expect(cost(seeding.order, qualifiers)).toBe(bestCost(qualifiers));
      expect(cost(seeding.order, qualifiers)).toBe(0);
    });

    it.each([
      [3, 1],
      [3, 3],
      [5, 1],
      [5, 2],
      [6, 1],
      [6, 3],
    ])("%i Pools with %i Qualifiers: every Entry Seed up to the Cut is used once", (pools, q) => {
      const qualifiers = qualifiersBySeed(pools * 4, pools, q);
      const seeding = entrySeedsFromRoundRobin(qualifiers);
      expect(seeding.cut).toBe(pools * q);
      expect([...seeding.toSeed.keys()].sort((a, b) => a - b)).toEqual(range(pools * q));
    });

    it("rejects a Cut under 2", () => {
      expect(() => entrySeedsFromRoundRobin([[1]])).toThrow(RangeError);
    });
  });
});

describe("roundRobinQualifiers and roundRobinEntrySeeding", () => {
  it("know a Pool's Qualifiers only once the Pool completes", () => {
    const stage = stageOf(8, 2, 2);
    let matches = started(stage);
    expect(roundRobinQualifiers(stage, matches)).toEqual([null, null]);
    expect(roundRobinEntrySeeding(stage, matches)).toBeNull();
    matches = play(stage, matches, [1]);
    // Pool 1 = Seeds 1, 4, 5, 8; the higher Seed wins every Match.
    expect(roundRobinQualifiers(stage, matches)).toEqual([[1, 4], null]);
    expect(roundRobinEntrySeeding(stage, matches)).toBeNull();
    matches = play(stage, matches);
    expect(roundRobinQualifiers(stage, matches)).toEqual([
      [1, 4],
      [2, 3],
    ]);
    const seeding = roundRobinEntrySeeding(stage, matches)!;
    expect(seeding.order).toEqual([1, 2, 4, 3]);
  });

  it("ranks Qualifiers by Finish, not Seed, when the results upset the Seeds", () => {
    const stage = stageOf(8, 2, 1);
    // Pool 1 = 1, 4, 5, 8: Seed 8 finishes first. Pool 2 = 2, 3, 6, 7.
    const matches = play(stage, started(stage), undefined, (s) => (s === 8 ? 0 : s));
    expect(roundRobinQualifiers(stage, matches)).toEqual([[8], [2]]);
    expect(roundRobinEntrySeeding(stage, matches)!.order).toEqual([2, 8]);
  });

  it("needs Qualifiers per Pool", () => {
    const stage = stageOf(4, 1, 1, { qualifiersPerPool: null });
    expect(() => roundRobinQualifiers(stage, started(stage))).toThrow();
  });
});

describe("roundRobinBracketPlacements", () => {
  it("shares non-Qualifier Placements by Finish across Pools (spec §5: 4 Pools of 4, top 2 into Top 8)", () => {
    const stage = stageOf(16, 4, 2);
    const matches = play(stage, started(stage));
    const placements = roundRobinBracketPlacements(stage, matches, bracketOf("singleElimination", 8), []);
    const placementOf = (seed: number) => placements.find((p) => p.seed === seed)?.placement;
    const pools = stage.pools;
    // Qualifiers' Placements come from the Bracket, which hasn't started.
    for (const pool of pools) {
      expect(placementOf(pool[0]!)).toBeUndefined();
      expect(placementOf(pool[1]!)).toBeUndefined();
      expect(placementOf(pool[2]!)).toBe(9);
      expect(placementOf(pool[3]!)).toBe(13);
    }
    expect(placements).toHaveLength(8);
    expect(placements.map((p) => p.placement)).toEqual([9, 9, 9, 9, 13, 13, 13, 13]);
  });

  it("maps Qualifier Placements back from Entry Seeds to Tournament Seeds", () => {
    const stage = stageOf(16, 4, 2);
    const matches = play(stage, started(stage));
    const seeding = roundRobinEntrySeeding(stage, matches)!;
    const t = bracketOf("singleElimination", 8);
    const bracketMatches = playBracket(t);
    const placements = roundRobinBracketPlacements(stage, matches, t, bracketMatches);
    // The lowest Entry Seed wins everything: Entry Seed 1 is champion and 2 is 2nd, 3 and 4 share 3rd...
    const placementOf = (bracketSeed: number) =>
      placements.find((p) => p.seed === seeding.toSeed.get(bracketSeed))!.placement;
    expect(placementOf(1)).toBe(1);
    expect(placementOf(2)).toBe(2);
    expect([placementOf(3), placementOf(4)]).toEqual([3, 3]);
    for (const b of [5, 6, 7, 8]) expect(placementOf(b)).toBe(5);
    // Everyone is listed once, in Placement order.
    expect(placements).toHaveLength(16);
    expect(new Set(placements.map((p) => p.seed)).size).toBe(16);
    const ranks = placements.map((p) => p.placement!);
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
    expect(placements.filter((p) => p.placement === 9)).toHaveLength(4);
    expect(placements.filter((p) => p.placement === 13)).toHaveLength(4);
  });

  it("lists nobody until every Pool has completed", () => {
    const stage = stageOf(16, 4, 2);
    let matches = started(stage);
    const t = bracketOf("singleElimination", 8);
    expect(roundRobinBracketPlacements(stage, matches, t, [])).toEqual([]);
    matches = play(stage, matches, [1, 2, 3]);
    expect(roundRobinBracketPlacements(stage, matches, t, [])).toEqual([]);
    matches = play(stage, matches);
    expect(roundRobinBracketPlacements(stage, matches, t, [])).toHaveLength(8);
  });

  it("with uneven Pools only the larger Pools have the last Finish", () => {
    // 14 in 4 Pools: sizes 4, 4, 3, 3; top 2 into Top 8. Four 3rd Finishes share 9th and
    // the two 4th Finishes share 13th.
    const stage = stageOf(14, 4, 2);
    expect(stage.pools.map((p) => p.length)).toEqual([4, 4, 3, 3]);
    const matches = play(stage, started(stage));
    const placements = roundRobinBracketPlacements(stage, matches, bracketOf("singleElimination", 8), []);
    expect(placements.map((p) => p.placement)).toEqual([9, 9, 9, 9, 13, 13]);
    expect(placements.filter((p) => p.placement === 13).map((p) => p.seed)).toEqual(
      [stage.pools[0]![3]!, stage.pools[1]![3]!].sort((a, b) => a - b),
    );
  });

  it("counts better-Finished non-Qualifiers only: 7 in 2 Pools with 1 Qualifier each", () => {
    // Pool 1 = 1, 4, 5, 7; Pool 2 = 2, 3, 6. Cut 2: 2nds share 3rd, 3rds share 5th, the one 4th is 7th.
    const stage = stageOf(7, 2, 1);
    const matches = play(stage, started(stage));
    const placements = roundRobinBracketPlacements(stage, matches, bracketOf("singleElimination", 2), []);
    expect(placements).toEqual([
      { seed: 3, placement: 3, byDq: false },
      { seed: 4, placement: 3, byDq: false },
      { seed: 5, placement: 5, byDq: false },
      { seed: 6, placement: 5, byDq: false },
      { seed: 7, placement: 7, byDq: false },
    ]);
  });

  it("works with a Cut that isn't a power of two", () => {
    // 3 Pools of 4, top 2 into a Top 6 (Byes for Entry Seeds 7 and 8): 3rds share 7th, 4ths 10th.
    const stage = stageOf(12, 3, 2);
    const matches = play(stage, started(stage));
    const placements = roundRobinBracketPlacements(stage, matches, bracketOf("singleElimination", 6), []);
    expect(placements.map((p) => p.placement)).toEqual([7, 7, 7, 10, 10, 10]);
  });

  describe("DQ from the Tournament", () => {
    it("gives a DQ'd non-Qualifier who played the Placement of their Finish", () => {
      // Seed 16 is Pool 1's last Finish anyway; DQ'd after all its Matches were played.
      const base = stageOf(16, 4, 2);
      const matches = play(base, started(base));
      const stage = { ...base, dqFromTournament: [16] };
      const placements = roundRobinBracketPlacements(stage, matches, bracketOf("singleElimination", 8), []);
      expect(placements.find((p) => p.seed === 16)).toEqual({ seed: 16, placement: 13, byDq: true });
    });

    it("moves a Participant DQ'd mid-Pool to the bottom of their Pool's Finishes, keeping their played Matches", () => {
      const base = stageOf(16, 4, 2);
      // Pool 1 = 1, 8, 9, 16.
      // Complete everything except Seed 1's Matches, then DQ Seed 1.
      let matches = started(base);
      const nonOne = matches.filter((m) => m.participantA !== 1 && m.participantB !== 1);
      for (const m of nonOne) {
        const r = reportRoundRobinResult(base, matches, m.position, {
          outcome: "played",
          scoreA: m.firstTo,
          scoreB: 0,
        });
        if (r.status !== "ok") throw new Error(r.message);
        matches = r.matches;
      }
      const stage = { ...base, dqFromTournament: [1] };
      const dq = applyRoundRobinDqFromTournament(stage, matches);
      if (dq.status !== "ok") throw new Error(dq.message);
      const placements = roundRobinBracketPlacements(
        stage,
        dq.matches,
        bracketOf("singleElimination", 8),
        [],
      );
      // Seed 1 never played a Match (all were DQ losses): no Placement.
      expect(placements.find((p) => p.seed === 1)).toEqual({ seed: 1, placement: null, byDq: true });
      // Pool 1: 8 and 9 qualify, 16 is 3rd; Seed 1 is last, 4th, but unplaced, still counted as a 4th Finish.
      expect(placements.find((p) => p.seed === 16)?.placement).toBe(9);
      // The unplaced Participant doesn't take a Placement number, but still counts as a non-Qualifier
      // with that Finish: the other three 4th Finishes share 13th.
      expect(placements.filter((p) => p.placement === 13)).toHaveLength(3);
      // Unplaced Participants come last.
      expect(placements.at(-1)).toEqual({ seed: 1, placement: null, byDq: true });
    });
  });
});

describe("projectRoundRobinBracket", () => {
  it.each(["singleElimination", "doubleElimination"] as const)(
    "projects from Draft to a projected %s winner",
    (format) => {
      const stage = stageOf(16, 4, 2);
      const result = projectRoundRobinBracket(stage, [], bracketOf(format, 8));
      expect(result.seedingProjected).toBe(true);
      // Pools = [1,8,9,16] [2,7,10,15] [3,6,11,14] [4,5,12,13]: projected Qualifiers are the top 2 Seeds.
      expect(result.roundRobin.matches).toHaveLength(24);
      expect(result.seeding.order.slice(0, 4)).toEqual([1, 2, 3, 4]);
      expect([...result.seeding.order].sort((a, b) => a! - b!)).toEqual(
        stage.pools.flatMap((p) => p.slice(0, 2)).sort((a, b) => a - b),
      );
      expect(result.bracket.winner).toBe(1);
      expect(result.bracket.winnerProjected).toBe(true);
      // The Bracket's Matches use Tournament Seeds: Seed 1 plays in Round 1 against the Entry Seed 8 Participant.
      const seed8 = result.seeding.toSeed.get(8)!;
      const first = result.bracket.matches[0]!;
      expect([first.participantA, first.participantB]).toEqual([1, seed8]);
    },
  );

  it("takes Participants from the projected Standings: an upset in the Pools changes the Bracket", () => {
    const stage = stageOf(8, 2, 1);
    // Pool 1 = 1, 4, 5, 8; Pool 2 = 2, 3, 6, 7. Seed 4 beats Seed 1 (the rest go by Seed): both on 2-1... Seed 4 wins everything.
    let matches = started(stage);
    const m = matches.find((x) => x.participantA === 1 && x.participantB === 4)!;
    const r = reportRoundRobinResult(stage, matches, m.position, { outcome: "played", scoreA: 0, scoreB: 2 });
    if (r.status !== "ok") throw new Error(r.message);
    matches = r.matches;
    // Projected: 1 beats 5, 8; 4 beats 1, 5, 8 → 4 wins the Pool.
    const result = projectRoundRobinBracket(stage, matches, bracketOf("singleElimination", 2));
    expect(result.roundRobin.standings[0]!.map((row) => row.seed)).toEqual([4, 1, 5, 8]);
    expect(result.seeding.order).toEqual([2, 4]);
    expect(result.bracket.matches).toHaveLength(1);
    expect(result.bracket.matches[0]).toMatchObject({ participantA: 2, participantB: 4, winner: 2 });
    expect(result.bracket.winner).toBe(2);
  });

  it("marks the Bracket's Seeding as actual once every Pool is complete, and keeps real Bracket results", () => {
    const stage = stageOf(16, 4, 2);
    const matches = play(stage, started(stage));
    const t = bracketOf("singleElimination", 8);
    let bracketMatches = startStage(t, [], 1);
    if (bracketMatches.status !== "ok") throw new Error(bracketMatches.message);
    const pre = projectRoundRobinBracket(stage, matches, t, bracketMatches.matches);
    expect(pre.seedingProjected).toBe(false);
    expect(pre.bracket.matches).toHaveLength(7);
    // Play the first Match for the Entry Seed 8 Participant (an upset).
    const first = bracketMatches.matches.find((m) => m.status === "ready" && m.participantB === 8)!;
    const played = reportResult(t, bracketMatches.matches, first.position, {
      outcome: "played",
      scoreA: 0,
      scoreB: first.firstTo,
    });
    if (played.status !== "ok") throw new Error(played.message);
    bracketMatches = played;
    const post = projectRoundRobinBracket(stage, matches, t, played.matches);
    expect(post.bracket.matches).toHaveLength(6);
    const upset = pre.seeding.toSeed.get(8)!;
    expect(post.bracket.winnerProjected).toBe(true);
    expect(post.bracket.matches.some((m) => m.participantA === upset || m.participantB === upset)).toBe(true);
    expect(post.bracket.winner).toBe(pre.seeding.toSeed.get(2));
  });

  it("projects a completed Bracket as known", () => {
    const stage = stageOf(16, 4, 2);
    const matches = play(stage, started(stage));
    const t = bracketOf("doubleElimination", 8);
    const bracketMatches = playBracket(t);
    const result = projectRoundRobinBracket(stage, matches, t, bracketMatches);
    expect(result.bracket.matches).toEqual([]);
    expect(result.bracket.winnerProjected).toBe(false);
    expect(result.bracket.winner).toBe(1);
  });

  it("makes a DQ'd Participant lose the projected Matches, by Tournament Seed", () => {
    // 2 Pools of 4, 2 Qualifiers: Seed 1 DQ'd from the Tournament drops to the bottom of Pool 1.
    const stage = stageOf(8, 2, 2, { dqFromTournament: [1] });
    const result = projectRoundRobinBracket(stage, [], bracketOf("singleElimination", 4));
    // Pool 1 = 1, 4, 5, 8 → 4, 5, 8, 1. Qualifiers 4, 5. Pool 2: 2, 3.
    expect(result.seeding.order.slice(0, 2)).toEqual([2, 4]);
    expect(result.roundRobin.standings[0]!.map((r) => r.seed)).toEqual([4, 5, 8, 1]);
    expect(result.bracket.winner).toBe(2);
  });

  it("projects with a Cut that isn't a power of two", () => {
    const stage = stageOf(12, 3, 2);
    const result = projectRoundRobinBracket(stage, [], bracketOf("doubleElimination", 6));
    expect(result.seeding.cut).toBe(6);
    expect(result.bracket.winner).toBe(1);
    expect(result.bracket.matches.length).toBeGreaterThan(0);
  });

  it("rejects a Bracket laid out for another Cut", () => {
    const stage = stageOf(16, 4, 2);
    expect(() => projectRoundRobinBracket(stage, [], bracketOf("singleElimination", 16))).toThrow(/Cut/);
  });
});

describe("a Participant DQ'd from the Tournament in a qualifying place", () => {
  // 8 in 2 Pools, top 2: Pool 1 = Seeds 1, 4, 5, 8; Pool 2 = Seeds 2, 3, 6, 7. The higher Seed wins
  // every Match, then Seeds 4, 5 and 8 are DQ'd from the Tournament (results already played stand).
  function pool1Dq() {
    const base = stageOf(8, 2, 2);
    const matches = play(base, started(base));
    const stage = { ...base, dqFromTournament: [4, 5, 8] };
    const dq = applyRoundRobinDqFromTournament(stage, matches);
    if (dq.status !== "ok") throw new Error(dq.message);
    return { stage, matches: dq.matches };
  }

  it("is not a Qualifier, and nobody is promoted: the place is null", () => {
    const { stage, matches } = pool1Dq();
    // Pool 1's Standings: Seed 1, then the three DQ'd (4, 5, 8) below.
    expect(roundRobinQualifiers(stage, matches)).toEqual([
      [1, null],
      [2, 3],
    ]);
  });

  it("leaves the Entry Seed they'd have had empty, and the Cut unchanged", () => {
    const { stage, matches } = pool1Dq();
    const seeding = roundRobinEntrySeeding(stage, matches)!;
    expect(seeding.cut).toBe(4);
    expect(seeding.order).toEqual([1, 2, 3, null]);
    expect(seeding.vacant).toEqual([4]);
    expect(seeding.toEntrySeed.has(4)).toBe(false);
    expect(seeding.toSeed.has(4)).toBe(false);
  });

  it("gives the would-be first opponent a Bye: the vacant Entry Seed's Matches complete by DQ", () => {
    const { stage, matches } = pool1Dq();
    const seeding = roundRobinEntrySeeding(stage, matches)!;
    const t = {
      ...bracketOf("singleElimination", 4),
      dqFromTournament: roundRobinEntryDq(stage, seeding),
    };
    expect(t.dqFromTournament).toEqual([4]);
    const started = startStage(t, [], 1);
    if (started.status !== "ok") throw new Error(started.message);
    const first = started.matches.find((m) => m.position.round === 1 && m.position.position === 1)!;
    expect(first).toMatchObject({ participantA: 1, participantB: 4, status: "completed" });
    expect(first.result).toMatchObject({ outcome: "dq", winner: 1, dq: 4 });
  });

  it("gets the Placement of their Finish as a non-Qualifier, counted like any other (none if never played)", () => {
    const { stage, matches } = pool1Dq();
    const seeding = roundRobinEntrySeeding(stage, matches)!;
    const t = bracketOf("singleElimination", 4);
    const bracketMatches = playBracket({ ...t, dqFromTournament: roundRobinEntryDq(stage, seeding) });
    const placements = roundRobinBracketPlacements(stage, matches, t, bracketMatches);
    const of = (seed: number) => placements.find((p) => p.seed === seed);
    // Qualifiers from the Bracket; the vacant Entry Seed is nobody.
    expect(of(1)?.placement).toBe(1);
    expect(of(2)?.placement).toBe(2);
    expect(of(3)?.placement).toBe(3);
    // Non-Qualifiers: Finish 2 = {4}, Finish 3 = {5, 6}, Finish 4 = {8, 7}, after the Cut of 4.
    expect(of(4)).toEqual({ seed: 4, placement: 5, byDq: true });
    expect(of(5)).toEqual({ seed: 5, placement: 6, byDq: true });
    expect(of(6)).toEqual({ seed: 6, placement: 6, byDq: false });
    expect(of(7)).toEqual({ seed: 7, placement: 8, byDq: false });
    expect(of(8)).toEqual({ seed: 8, placement: 8, byDq: true });
    expect(placements).toHaveLength(8);
  });

  it("gives no Placement to one who never played a Match", () => {
    // Seeds 4, 5 and 8 DQ'd before any Match: every Match of theirs is a DQ loss.
    const base = stageOf(8, 2, 2, { dqFromTournament: [4, 5, 8] });
    const dq = applyRoundRobinDqFromTournament(base, started(base));
    if (dq.status !== "ok") throw new Error(dq.message);
    const matches = play(base, dq.matches);
    const placements = roundRobinBracketPlacements(base, matches, bracketOf("singleElimination", 4), []);
    expect(placements.find((p) => p.seed === 4)).toEqual({ seed: 4, placement: null, byDq: true });
    // Seed 1 also never played (it won three DQs), but is a Qualifier: the Bracket decides.
    expect(placements.find((p) => p.seed === 6)?.placement).toBe(6);
  });

  it("keeps Entry Seeds by Seed within a Finish, with the vacancy in place", () => {
    expect(
      entrySeedsFromRoundRobin([
        [1, { vacant: 4 }],
        [2, 3],
      ]).order,
    ).toEqual([1, 2, 3, null]);
    // The vacancy holds its place even if a Qualifier of the same Finish would rather move.
    const seeding = entrySeedsFromRoundRobin([
      [1, 2, { vacant: 5 }],
      [3, 4, 6],
    ]);
    expect(seeding.order.slice(0, 2)).toEqual([1, 3]);
    expect(seeding.vacant).toHaveLength(1);
    expect(seeding.cut).toBe(6);
  });

  it("projects the vacancy as a Bye: its Matches are not Matches, and the Bracket still has a winner", () => {
    const stage = stageOf(8, 2, 2, { dqFromTournament: [4, 5, 8] });
    const result = projectRoundRobinBracket(stage, [], bracketOf("singleElimination", 4));
    // The DQ'd go below Seed 1; among them the one DQ'd first loses every projected Match.
    expect(result.roundRobin.standings[0]!.map((r) => r.seed)).toEqual([1, 8, 5, 4]);
    expect(result.seeding.order).toEqual([1, 2, 3, null]);
    expect(result.seeding.vacant).toEqual([4]);
    // Entry Seed 1 (Seed 1) faces the vacancy in Round 1: no Match. Round 1's other Match and the final remain.
    expect(result.bracket.matches).toHaveLength(2);
    expect(result.bracket.matches[0]).toMatchObject({ participantA: 2, participantB: 3, winner: 2 });
    expect(result.bracket.matches[1]).toMatchObject({ participantA: 1, participantB: 2, winner: 1 });
    expect(result.bracket.winner).toBe(1);
  });

  it("works with a Cut that's already not a power of two, in Double Elimination too", () => {
    // 12 in 3 Pools, top 2: Pool 1 = 1, 6, 7, 12; Pool 2 = 2, 5, 8, 11; Pool 3 = 3, 4, 9, 10. Seeds 6, 7
    // and 12 are DQ'd after playing everything: Pool 1's 2nd Finish (Seed 6) is vacant. Cut 6 in 8 slots.
    const base = stageOf(12, 3, 2);
    const played = play(base, started(base));
    const stage = { ...base, dqFromTournament: [6, 7, 12] };
    const dq = applyRoundRobinDqFromTournament(stage, played);
    if (dq.status !== "ok") throw new Error(dq.message);
    const seeding = roundRobinEntrySeeding(stage, dq.matches)!;
    expect(seeding.cut).toBe(6);
    // 2nd Finishes by Seed: 4, 5, then the vacancy for Seed 6.
    expect(seeding.vacant).toEqual([6]);
    expect(seeding.order[5]).toBeNull();
    expect(seeding.order.slice(0, 3)).toEqual([1, 2, 3]);
    expect(seeding.order.filter((s) => s !== null).sort((a, b) => a! - b!)).toEqual([1, 2, 3, 4, 5]);
    // Pools 2 and 3 are still spread across the halves.
    const slot = slots(6);
    const half = (seed: number) => slot.get(seeding.toEntrySeed.get(seed)!)! < 4;
    expect(half(2)).not.toBe(half(5));
    expect(half(3)).not.toBe(half(4));
    for (const format of ["singleElimination", "doubleElimination"] as const) {
      const projection = projectRoundRobinBracket(stage, dq.matches, bracketOf(format, 6));
      expect(projection.bracket.winner).toBe(1);
      const involved = projection.bracket.matches.flatMap((m) => [m.participantA, m.participantB]);
      expect(involved).not.toContain(6);
      expect(involved).not.toContain(undefined);
    }
  });
});

describe("withVacantMatches", () => {
  // Double Elimination for 8 with Entry Seeds 5 and 8 vacant: WB Round 1 is 1 v 8 and 4 v 5, so both
  // their losers are nobody and they meet in the Losers Bracket too.
  const vacant = new Set([5, 8]);
  const t = { ...bracketOf("doubleElimination", 8), dqFromTournament: [5, 8] };
  const full = () => {
    const result = startStage(t, [], 1);
    if (result.status !== "ok") throw new Error(result.message);
    return result.matches;
  };
  const byPosition = (matches: readonly MatchState[]) =>
    new Map(matches.map((m) => [`${m.position.side}:${m.position.round}:${m.position.position}`, m]));

  it("rebuilds the Matches against a vacant Entry Seed, which nobody stores", () => {
    const stored = full().filter((m) => !isVacantMatch(m, vacant));
    expect(stored.length).toBeLessThan(full().length);

    const rebuilt = withVacantMatches(t, stored, new Set([1]), vacant);

    expect(byPosition(rebuilt)).toEqual(byPosition(full()));
    expect(rebuilt.slice(0, stored.length)).toEqual(stored);
  });

  it("rebuilds only the Stages that have started", () => {
    expect(withVacantMatches(t, [], new Set(), vacant)).toEqual([]);
  });

  it("gives back the stored Matches when no Entry Seed is vacant", () => {
    const stored = full().slice(0, 3);
    expect(withVacantMatches(t, stored, new Set([1]), new Set())).toEqual(stored);
  });
});
