import { describe, expect, it } from "vitest";
import { doubleEliminationLayout } from "./double-elimination";
import type { DoubleEliminationLayout, LayoutMatch, MatchPosition, MatchSource } from "./layout";
import { bracketSize } from "./seeding";

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;
const winners = (round: number, position: number): MatchPosition => ({ side: "winners", round, position });
const losers = (round: number, position: number): MatchPosition => ({ side: "losers", round, position });
const grandFinals = (round: number): MatchPosition => ({ side: "grandFinals", round, position: 1 });

function byPosition(matches: LayoutMatch[]): Map<string, LayoutMatch> {
  return new Map(matches.map((m) => [key(m.position), m]));
}

function onSide(layout: DoubleEliminationLayout, side: MatchPosition["side"]): LayoutMatch[] {
  return layout.matches.filter((m) => m.position.side === side);
}

/** The first Bracket slot, and the number of slots, covered by a Winners or Losers Bracket position. */
function slotBlock({ side, round, position }: MatchPosition): { start: number; width: number } {
  const width = side === "winners" ? 2 ** round : 2 ** (Math.ceil(round / 2) + 1);
  return { start: (position - 1) * width, width };
}

/** The Pool, numbered from 0, that a block of slots lies in when `pools` Pools split `size` slots. */
function poolOf(position: MatchPosition, pools: number, size: number): number {
  const { start, width } = slotBlock(position);
  const poolWidth = size / pools;
  const pool = Math.floor(start / poolWidth);
  // The whole block lies inside that one Pool.
  expect(Math.floor((start + width - 1) / poolWidth)).toBe(pool);
  return pool;
}

/** The Pool count in force at each Winners Bracket Round when an Admin asks for `pools` Pools. */
function cappedPools(n: number, pools: number): number[] {
  const size = bracketSize(n);
  const rounds = Math.log2(size);
  return Array.from({ length: rounds }, (_, i) => {
    const round = i + 1;
    const max = round === 1 ? Math.max(1, size / 4) : size / 2 ** round;
    return Math.min(pools, max);
  });
}

const participantCounts = Array.from({ length: 242 }, (_, i) => i + 3);

describe("doubleEliminationLayout", () => {
  it("lays out 2 Participants as one Winners Bracket Match and Grand Finals", () => {
    const layout = doubleEliminationLayout(2);
    expect(layout.format).toBe("doubleElimination");
    expect(layout.rounds).toBe(1);
    expect(layout.losersRounds).toBe(0);
    expect(layout.matches).toEqual([
      {
        position: winners(1, 1),
        participantA: { kind: "seed", seed: 1 },
        participantB: { kind: "seed", seed: 2 },
        winnerTo: { match: grandFinals(1), participant: "A" },
        loserTo: { match: grandFinals(1), participant: "B" },
      },
      {
        position: grandFinals(1),
        participantA: { kind: "winner", of: winners(1, 1) },
        participantB: { kind: "loser", of: winners(1, 1) },
        winnerTo: null,
      },
    ]);
  });

  it("lays out 4 Participants with no Byes", () => {
    const layout = doubleEliminationLayout(4);
    expect(layout.losersRounds).toBe(2);
    expect(onSide(layout, "losers")).toEqual([
      {
        position: losers(1, 1),
        participantA: { kind: "loser", of: winners(1, 1) },
        participantB: { kind: "loser", of: winners(1, 2) },
        winnerTo: { match: losers(2, 1), participant: "B" },
      },
      {
        position: losers(2, 1),
        participantA: { kind: "loser", of: winners(2, 1) },
        participantB: { kind: "winner", of: losers(1, 1) },
        winnerTo: { match: grandFinals(1), participant: "B" },
      },
    ]);
    const index = byPosition(layout.matches);
    expect(index.get(key(winners(1, 2)))!.loserTo).toEqual({ match: losers(1, 1), participant: "B" });
    expect(index.get(key(winners(2, 1)))!.winnerTo).toEqual({ match: grandFinals(1), participant: "A" });
    expect(index.get(key(winners(2, 1)))!.loserTo).toEqual({ match: losers(2, 1), participant: "A" });
  });

  it("leaves an empty Losers Bracket slot behind a Winners Bracket Bye with 3 Participants", () => {
    const layout = doubleEliminationLayout(3);
    // Seed 1 has a Bye, so only 2v3 is played in Winners Round 1. Its loser has nobody to
    // face in Losers Round 1 and waits for the loser of the Winners final.
    expect(onSide(layout, "losers")).toEqual([
      {
        position: losers(2, 1),
        participantA: { kind: "loser", of: winners(2, 1) },
        participantB: { kind: "loser", of: winners(1, 2) },
        winnerTo: { match: grandFinals(1), participant: "B" },
      },
    ]);
    expect(layout.matches).toHaveLength(4);
  });

  it("drops the losers of 8 Participants' Winners semifinals in reverse order", () => {
    const layout = doubleEliminationLayout(8);
    const index = byPosition(layout.matches);
    expect(index.get(key(winners(2, 1)))!.loserTo).toEqual({ match: losers(2, 2), participant: "A" });
    expect(index.get(key(winners(2, 2)))!.loserTo).toEqual({ match: losers(2, 1), participant: "A" });
  });

  it("drops the losers of 8 Participants' Winners semifinals straight down in 2 Pools", () => {
    const layout = doubleEliminationLayout(8, [2, 2, 1]);
    const index = byPosition(layout.matches);
    expect(index.get(key(winners(2, 1)))!.loserTo).toEqual({ match: losers(2, 1), participant: "A" });
    expect(index.get(key(winners(2, 2)))!.loserTo).toEqual({ match: losers(2, 2), participant: "A" });
  });

  it("feeds Grand Finals from the Winners and Losers Bracket winners, with a Reset after it", () => {
    const layout = doubleEliminationLayout(13);
    const gf = onSide(layout, "grandFinals");
    expect(gf).toHaveLength(1);
    expect(gf[0]).toEqual({
      position: grandFinals(1),
      participantA: { kind: "winner", of: winners(layout.rounds, 1) },
      participantB: { kind: "winner", of: losers(layout.losersRounds, 1) },
      winnerTo: null,
    });
    // The Reset is played only if the Losers Bracket's Participant wins Grand Finals, so its
    // position is in the layout but it isn't one of the Matches that are always created.
    expect(layout.grandFinalsReset).toEqual({
      position: grandFinals(2),
      participantA: { kind: "loser", of: grandFinals(1) },
      participantB: { kind: "winner", of: grandFinals(1) },
      winnerTo: null,
    });
  });

  it("orders Matches by side, then Round, then position", () => {
    const layout = doubleEliminationLayout(27, cappedPools(27, 4));
    const sides = ["winners", "losers", "grandFinals"];
    const keys = layout.matches.map((m) => [
      sides.indexOf(m.position.side),
      m.position.round,
      m.position.position,
    ]);
    const sorted = [...keys].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!);
    expect(keys).toEqual(sorted);
  });

  describe.each([1, 2, 4, 16])("with %i Pools", (pools) => {
    it.each(participantCounts)("keeps every Losers Bracket drop inside its Pool for %i Participants", (n) => {
      const poolsPerRound = cappedPools(n, pools);
      const layout = doubleEliminationLayout(n, poolsPerRound);
      const poolsAt = (p: MatchPosition) =>
        p.side === "winners" ? poolsPerRound[p.round - 1]! : poolsPerRound[Math.ceil(p.round / 2)]!;

      for (const m of onSide(layout, "winners")) {
        const drop = m.loserTo!;
        if (drop.match.side === "grandFinals") continue;
        expect(drop.match.side).toBe("losers");
        const from = poolsAt(m.position);
        const to = poolsAt(drop.match);
        // A drop that lands behind an empty slot can wait for a later Round, which may belong
        // to a later Stage with fewer Pools. Within the same Pool count it never changes Pool.
        expect(to).toBeLessThanOrEqual(from);
        if (to === from) {
          expect(poolOf(drop.match, to, layout.size)).toBe(poolOf(m.position, from, layout.size));
        }
      }
      // Pairing Losers Bracket survivors never crosses a Pool either, within the same Pool count.
      for (const m of onSide(layout, "losers")) {
        if (m.winnerTo === null || m.winnerTo.match.side !== "losers") continue;
        const from = poolsAt(m.position);
        const to = poolsAt(m.winnerTo.match);
        if (to === from) {
          expect(poolOf(m.winnerTo.match, to, layout.size)).toBe(poolOf(m.position, from, layout.size));
        }
      }
    });
  });

  it.each(participantCounts)("satisfies the layout invariants for %i Participants", (n) => {
    const layout = doubleEliminationLayout(n, cappedPools(n, 4));
    const size = bracketSize(n);

    expect(layout.participantCount).toBe(n);
    expect(layout.size).toBe(size);
    expect(layout.rounds).toBe(Math.log2(size));
    expect(layout.losersRounds).toBe(2 * (layout.rounds - 1));

    // Every Participant but the winner loses twice, and every Match hands out one loss:
    // N − 1 Winners Bracket Matches, N − 2 Losers Bracket Matches and Grand Finals.
    expect(onSide(layout, "winners")).toHaveLength(n - 1);
    expect(onSide(layout, "losers")).toHaveLength(n - 2);
    expect(onSide(layout, "grandFinals")).toHaveLength(1);

    const index = byPosition([...layout.matches, layout.grandFinalsReset]);
    expect(index.size).toBe(2 * n - 1);

    // No Match is created against a Bye on either side: every source is a Seed or an existing Match.
    const sourced = new Set<string>();
    for (const m of index.values()) {
      for (const source of [m.participantA, m.participantB]) {
        if (source.kind === "seed") {
          expect(m.position.side).toBe("winners");
          continue;
        }
        expect(index.has(key(source.of))).toBe(true);
        const id = `${source.kind}:${key(source.of)}`;
        expect(sourced.has(id)).toBe(false);
        sourced.add(id);
      }
    }

    // Winner and loser destinations agree with the sources of the Match they point to.
    const check = (m: LayoutMatch, to: LayoutMatch["winnerTo"], kind: MatchSource["kind"]) => {
      if (to === null) return;
      const next = index.get(key(to.match));
      expect(next).toBeDefined();
      const source = to.participant === "A" ? next!.participantA : next!.participantB;
      expect(source).toEqual({ kind, of: m.position });
    };
    for (const m of layout.matches) {
      check(m, m.winnerTo, "winner");
      if (m.position.side === "winners") {
        expect(m.loserTo).toBeDefined();
        check(m, m.loserTo!, "loser");
      } else {
        expect(m.loserTo).toBeUndefined();
      }
    }

    // Every Winners and Losers Bracket Match leads to Grand Finals.
    for (const m of layout.matches) {
      if (m.position.side === "grandFinals") expect(m.winnerTo).toBeNull();
      else expect(m.winnerTo).not.toBeNull();
    }
  });

  it("uses one Pool at every Round by default", () => {
    expect(doubleEliminationLayout(13)).toEqual(doubleEliminationLayout(13, [1, 1, 1, 1]));
  });

  it("rejects Pool counts that don't fit the Bracket", () => {
    // 16 slots: 4 Winners Bracket Rounds.
    expect(() => doubleEliminationLayout(13, [1, 1, 1])).toThrow(RangeError);
    expect(() => doubleEliminationLayout(13, [3, 1, 1, 1])).toThrow(RangeError);
    expect(() => doubleEliminationLayout(13, [2, 4, 1, 1])).toThrow(RangeError);
    expect(() => doubleEliminationLayout(13, [8, 4, 2, 1])).toThrow(RangeError);
    expect(() => doubleEliminationLayout(13, [4, 4, 2, 2])).toThrow(RangeError);
    expect(() => doubleEliminationLayout(13, [4, 4, 2, 1])).not.toThrow();
  });

  it("rejects fewer than 2 Participants", () => {
    expect(() => doubleEliminationLayout(1)).toThrow(RangeError);
  });
});
