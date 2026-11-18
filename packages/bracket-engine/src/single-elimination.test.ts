import { describe, expect, it } from "vitest";
import type { LayoutMatch, MatchPosition, MatchSource } from "./layout";
import { singleEliminationLayout } from "./single-elimination";
import { bracketSize } from "./seeding";

const key = (p: MatchPosition) => `${p.side}:${p.round}:${p.position}`;

function byPosition(matches: LayoutMatch[]): Map<string, LayoutMatch> {
  return new Map(matches.map((m) => [key(m.position), m]));
}

function seedOf(source: MatchSource): number | undefined {
  return source.kind === "seed" ? source.seed : undefined;
}

describe("singleEliminationLayout", () => {
  it("lays out 2 Participants as a single final Match", () => {
    const layout = singleEliminationLayout(2);
    expect(layout.size).toBe(2);
    expect(layout.rounds).toBe(1);
    expect(layout.slots).toEqual([1, 2]);
    expect(layout.matches).toEqual([
      {
        position: { side: "winners", round: 1, position: 1 },
        participantA: { kind: "seed", seed: 1 },
        participantB: { kind: "seed", seed: 2 },
        winnerTo: null,
      },
    ]);
  });

  it("sends Seed 1 past a Bye straight into the final with 3 Participants", () => {
    const layout = singleEliminationLayout(3);
    expect(layout.slots).toEqual([1, null, 2, 3]);
    expect(layout.matches).toEqual([
      {
        position: { side: "winners", round: 1, position: 2 },
        participantA: { kind: "seed", seed: 2 },
        participantB: { kind: "seed", seed: 3 },
        winnerTo: { match: { side: "winners", round: 2, position: 1 }, participant: "B" },
      },
      {
        position: { side: "winners", round: 2, position: 1 },
        participantA: { kind: "seed", seed: 1 },
        participantB: { kind: "winner", of: { side: "winners", round: 1, position: 2 } },
        winnerTo: null,
      },
    ]);
  });

  it("lays out 5 Participants with one first-Round Match", () => {
    const layout = singleEliminationLayout(5);
    expect(layout.slots).toEqual([1, null, 4, 5, 2, null, 3, null]);
    const round1 = layout.matches.filter((m) => m.position.round === 1);
    expect(round1.map((m) => [seedOf(m.participantA), seedOf(m.participantB)])).toEqual([[4, 5]]);
    const round2 = layout.matches.filter((m) => m.position.round === 2);
    expect(round2.map((m) => m.position.position)).toEqual([1, 2]);
    expect(seedOf(round2[1]!.participantA)).toBe(2);
    expect(seedOf(round2[1]!.participantB)).toBe(3);
  });

  it("lays out 8 Participants with no Byes", () => {
    const layout = singleEliminationLayout(8);
    expect(layout.slots).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
    expect(layout.matches.filter((m) => m.position.round === 1)).toHaveLength(4);
    expect(layout.rounds).toBe(3);
  });

  it("orders Matches by Round, then position", () => {
    const layout = singleEliminationLayout(13);
    const keys = layout.matches.map((m) => [m.position.round, m.position.position]);
    const sorted = [...keys].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]!);
    expect(keys).toEqual(sorted);
  });

  it.each([2, 3, 5, 8, 13, 244])("satisfies the layout invariants for %i Participants", (n) => {
    const layout = singleEliminationLayout(n);
    const size = bracketSize(n);
    const byes = size - n;

    expect(layout.participantCount).toBe(n);
    expect(layout.size).toBe(size);
    expect(layout.rounds).toBe(Math.log2(size));
    expect(layout.slots).toHaveLength(size);

    // Every Seed holds exactly one slot.
    expect(layout.slots.filter((s): s is number => s !== null).sort((a, b) => a - b)).toEqual(
      Array.from({ length: n }, (_, i) => i + 1),
    );

    // size − N Byes, each facing one of the top size − N Seeds.
    const byeOpponents: number[] = [];
    for (let i = 0; i < size; i += 2) {
      const [a, b] = [layout.slots[i]!, layout.slots[i + 1]!];
      expect(a === null && b === null).toBe(false);
      if (a === null) byeOpponents.push(b!);
      if (b === null) byeOpponents.push(a!);
    }
    expect(byeOpponents).toHaveLength(byes);
    expect(byeOpponents.sort((a, b) => a - b)).toEqual(Array.from({ length: byes }, (_, i) => i + 1));

    // Exactly N − 1 Matches, all in the Winners Bracket.
    expect(layout.matches).toHaveLength(n - 1);
    expect(layout.matches.every((m) => m.position.side === "winners")).toBe(true);

    const index = byPosition(layout.matches);
    expect(index.size).toBe(n - 1);

    // No Match is created against a Bye: every source is a Seed or an existing Match.
    for (const m of layout.matches) {
      for (const source of [m.participantA, m.participantB]) {
        if (source.kind === "seed") expect(source.seed).toBeGreaterThanOrEqual(1);
        else {
          expect(source.kind).toBe("winner");
          expect(index.has(key(source.of))).toBe(true);
        }
      }
    }

    // Seeds facing a Bye enter in Round 2, never Round 1.
    const round1Seeds = layout.matches
      .filter((m) => m.position.round === 1)
      .flatMap((m) => [seedOf(m.participantA), seedOf(m.participantB)]);
    for (const seed of byeOpponents) expect(round1Seeds).not.toContain(seed);

    // Winner destinations agree with the sources of the Match they point to.
    for (const m of layout.matches) {
      if (m.winnerTo === null) continue;
      const next = index.get(key(m.winnerTo.match));
      expect(next).toBeDefined();
      const source = m.winnerTo.participant === "A" ? next!.participantA : next!.participantB;
      expect(source).toEqual({ kind: "winner", of: m.position });
    }

    // Following winner destinations from any Match reaches the final Match.
    const finals = layout.matches.filter((m) => m.winnerTo === null);
    expect(finals).toHaveLength(1);
    const final = finals[0]!;
    expect(final.position).toEqual({ side: "winners", round: layout.rounds, position: 1 });
    for (const start of layout.matches) {
      let current = start;
      let steps = 0;
      while (current.winnerTo !== null) {
        current = index.get(key(current.winnerTo.match))!;
        steps++;
        expect(steps).toBeLessThanOrEqual(layout.rounds);
      }
      expect(current).toBe(final);
    }
  });

  it("numbers each Match by the block of Bracket slots it covers", () => {
    const layout = singleEliminationLayout(13);
    for (const m of layout.matches) {
      const { round, position } = m.position;
      const width = 2 ** round;
      const covered = layout.slots
        .slice((position - 1) * width, position * width)
        .filter((s): s is number => s !== null);
      // Every Seed that can reach this Match sits in its block of slots.
      const reachable: number[] = [];
      const collect = (source: MatchSource) => {
        if (source.kind === "seed") reachable.push(source.seed);
        else {
          const earlier = layout.matches.find((e) => key(e.position) === key(source.of))!;
          collect(earlier.participantA);
          collect(earlier.participantB);
        }
      };
      collect(m.participantA);
      collect(m.participantB);
      expect(reachable.sort((a, b) => a - b)).toEqual(covered.sort((a, b) => a - b));
    }
  });

  it("rejects fewer than 2 Participants", () => {
    expect(() => singleEliminationLayout(1)).toThrow(RangeError);
    expect(() => singleEliminationLayout(0)).toThrow(RangeError);
  });
});
