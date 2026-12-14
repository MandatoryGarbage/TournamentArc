import { describe, expect, it } from "vitest";
import {
  matchCount,
  poolSizes,
  roundCount,
  roundRobinRounds,
  roundRobinSchedule,
  snakePools,
} from "./round-robin";

const seedsUpTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

describe("snakePools", () => {
  it("snakes Seeds 1..P into Pools 1..P, then P..1", () => {
    expect(snakePools(seedsUpTo(12), 3)).toEqual([
      [1, 6, 7, 12],
      [2, 5, 8, 11],
      [3, 4, 9, 10],
    ]);
  });

  it("puts everyone in one Pool when there is one", () => {
    expect(snakePools([4, 2, 9], 1)).toEqual([[2, 4, 9]]);
  });

  it("does not need a power of two number of Pools", () => {
    expect(snakePools(seedsUpTo(15), 5).map((p) => p.length)).toEqual([3, 3, 3, 3, 3]);
  });

  it("keeps the larger Pools low-numbered when the last row runs backwards", () => {
    // 7 into 2: the 7th Seed would snake into Pool 2, which would make it the larger one.
    expect(snakePools(seedsUpTo(7), 2)).toEqual([
      [1, 4, 5, 7],
      [2, 3, 6],
    ]);
    expect(snakePools(seedsUpTo(10), 3)).toEqual([
      [1, 6, 7, 10],
      [2, 5, 8],
      [3, 4, 9],
    ]);
    expect(snakePools(seedsUpTo(11), 3)).toEqual([
      [1, 6, 7, 11],
      [2, 5, 8, 10],
      [3, 4, 9],
    ]);
  });

  it("fills a forwards last row into the low-numbered Pools", () => {
    expect(snakePools(seedsUpTo(9), 4)).toEqual([
      [1, 8, 9],
      [2, 7],
      [3, 6],
      [4, 5],
    ]);
  });

  it("gives sizes that differ by at most one, larger first, for any count", () => {
    for (let pools = 1; pools <= 6; pools++) {
      for (let n = pools * 3; n <= pools * 8; n++) {
        const sizes = snakePools(seedsUpTo(n), pools).map((p) => p.length);
        expect(sizes).toEqual(poolSizes(n, pools));
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
        expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
      }
    }
  });

  it("places every Seed once, ranking by Seed with gaps", () => {
    const pools = snakePools([40, 3, 17, 9, 100, 5], 2);
    expect(pools).toEqual([
      [3, 17, 40],
      [5, 9, 100],
    ]);
  });
});

describe("roundRobinRounds", () => {
  for (const size of [3, 4, 5, 6, 7, 8]) {
    describe(`a Pool of ${size}`, () => {
      const seeds = seedsUpTo(size).map((s) => s * 10);
      const rounds = roundRobinRounds(seeds);

      it("has N-1 Rounds when even and N when odd", () => {
        expect(rounds).toHaveLength(roundCount(size));
        expect(rounds).toHaveLength(size % 2 === 0 ? size - 1 : size);
      });

      it("plays each pair exactly once", () => {
        const pairs = rounds.flatMap((r) => r.matches.map((m) => [m.participantA, m.participantB].join("-")));
        expect(pairs).toHaveLength(matchCount(size));
        expect(new Set(pairs).size).toBe(pairs.length);
        for (const a of seeds) {
          for (const b of seeds) {
            if (a < b) expect(pairs).toContain(`${a}-${b}`);
          }
        }
      });

      it("never has anyone play twice in a Round, and sits out exactly one when odd", () => {
        for (const round of rounds) {
          const playing = round.matches.flatMap((m) => [m.participantA, m.participantB]);
          expect(new Set(playing).size).toBe(playing.length);
          if (size % 2 === 0) {
            expect(round.sitsOut).toBeNull();
            expect(playing).toHaveLength(size);
          } else {
            expect(playing).toHaveLength(size - 1);
            expect(playing).not.toContain(round.sitsOut);
            expect(seeds).toContain(round.sitsOut);
          }
        }
        if (size % 2 === 1) {
          // Everyone sits out exactly once.
          expect(rounds.map((r) => r.sitsOut).sort()).toEqual(seeds);
        }
      });

      it("makes Participant A the higher Seed and numbers Rounds and positions from 1", () => {
        rounds.forEach((round, i) => {
          expect(round.round).toBe(i + 1);
          round.matches.forEach((m, j) => {
            expect(m.participantA).toBeLessThan(m.participantB);
            expect(m.position).toBe(j + 1);
            expect(m.round).toBe(i + 1);
          });
        });
      });

      it("is deterministic and doesn't depend on the order Seeds are given", () => {
        expect(roundRobinRounds(seeds)).toEqual(rounds);
        expect(roundRobinRounds([...seeds].reverse())).toEqual(rounds);
      });
    });
  }

  it("is fixed for a Pool of 4", () => {
    expect(
      roundRobinRounds([1, 2, 3, 4]).map((r) => r.matches.map((m) => `${m.participantA}v${m.participantB}`)),
    ).toEqual([
      ["1v4", "2v3"],
      ["1v3", "2v4"],
      ["1v2", "3v4"],
    ]);
  });

  it("is fixed for a Pool of 3, where one Participant sits out each Round", () => {
    expect(
      roundRobinRounds([1, 2, 3]).map((r) => ({
        sitsOut: r.sitsOut,
        matches: r.matches.map((m) => `${m.participantA}v${m.participantB}`),
      })),
    ).toEqual([
      { sitsOut: 1, matches: ["2v3"] },
      { sitsOut: 2, matches: ["1v3"] },
      { sitsOut: 3, matches: ["1v2"] },
    ]);
  });

  it("has no Rounds for fewer than two Participants", () => {
    expect(roundRobinRounds([])).toEqual([]);
    expect(roundRobinRounds([1])).toEqual([]);
  });
});

describe("roundRobinSchedule", () => {
  it("lists every Pool's Matches with their Pool, Round and position", () => {
    const pools = snakePools(seedsUpTo(8), 2);
    const schedule = roundRobinSchedule(pools);
    expect(schedule).toHaveLength(12);
    expect(schedule.filter((m) => m.pool === 1)).toHaveLength(6);
    expect(new Set(schedule.map((m) => `${m.pool}:${m.round}:${m.position}`)).size).toBe(12);
    expect(schedule[0]).toMatchObject({ pool: 1, round: 1, position: 1 });
  });
});
