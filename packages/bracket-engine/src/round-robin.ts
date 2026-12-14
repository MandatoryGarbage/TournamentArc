/**
 * Round robin Pools (spec §2.3): which Participants are in each Pool, and the Rounds and Matches
 * each Pool is split into. Everything here is derived from Seeds and the number of Pools, and
 * Participants are stored Seeds, as everywhere in the engine.
 */

/** Where a round robin Match sits: its identity within the Tournament (spec §8). All from 1. */
export interface RoundRobinPosition {
  pool: number;
  /** The Round within the Pool. */
  round: number;
  /** The position within the Round. */
  position: number;
}

/** One round robin Match as scheduled, before it has a status or result. */
export interface ScheduledMatch extends RoundRobinPosition {
  /** The higher Seed (the lower stored Seed). */
  participantA: number;
  participantB: number;
}

/** One Round of a Pool. */
export interface ScheduledRound {
  /** From 1. */
  round: number;
  /** The Round's Matches, in position order. */
  matches: Omit<ScheduledMatch, "pool">[];
  /** The Participant who sits out this Round (not a Bye, not a Match), or `null` in an even Pool. */
  sitsOut: number | null;
}

/** The smallest and largest round robin Pool (spec §3.3). */
export const MIN_POOL_SIZE = 3;
export const MAX_POOL_SIZE = 8;
/** Pools above this size get a warning that they'll be long. */
export const LONG_POOL_SIZE = 6;

/**
 * How many Participants each of `pools` Pools holds, Pool 1 first. Sizes differ by at most one and
 * the larger Pools are the low-numbered ones.
 */
export function poolSizes(participants: number, pools: number): number[] {
  const base = Math.floor(participants / pools);
  const larger = participants % pools;
  return Array.from({ length: pools }, (_, i) => base + (i < larger ? 1 : 0));
}

/**
 * Snakes Participants into `pools` Pools by Seed (spec §2.3): Seeds 1…P go into Pools 1…P, the next
 * P into Pools P…1, and so on. Pool sizes follow `poolSizes`: when a last, partial row of the
 * snake would fill the high-numbered Pools, it goes to the highest-numbered Pools that still have
 * room instead, so the larger Pools stay the low-numbered ones.
 *
 * `seeds` are the stored Seeds in any order; gaps don't matter. Returns each Pool's Seeds, Pool 1
 * first, each in Seed order (best first).
 */
export function snakePools(seeds: readonly number[], pools: number): number[][] {
  const sorted = [...seeds].sort((a, b) => a - b);
  const room = poolSizes(sorted.length, pools);
  const result: number[][] = Array.from({ length: pools }, () => []);
  sorted.forEach((seed, i) => {
    const row = Math.floor(i / pools);
    const column = i % pools;
    // Down the Pools on even rows, back up on odd ones.
    let pool = row % 2 === 0 ? column : pools - 1 - column;
    if (result[pool]!.length >= room[pool]!) {
      // Only the last, partial row can meet a full Pool.
      const open = Array.from({ length: pools }, (_, p) => p).filter((p) => result[p]!.length < room[p]!);
      pool = row % 2 === 0 ? Math.min(...open) : Math.max(...open);
    }
    result[pool]!.push(seed);
  });
  return result;
}

/** How many Rounds a Pool of `size` has: N − 1 if N is even, N if it's odd. */
export const roundCount = (size: number) => (size % 2 === 0 ? size - 1 : size);

/** How many Matches a Pool of `size` has: N × (N − 1) / 2. */
export const matchCount = (size: number) => (size * (size - 1)) / 2;

/**
 * Splits a Pool into Rounds by the circle method, so everyone plays everyone else once and at most
 * once per Round. A Pool of N has N − 1 Rounds when N is even; when N is odd, N Rounds with one
 * Participant sitting out each.
 *
 * Deterministic: it only depends on the Participants' Seed order. The Participants are ranked by
 * Seed; with M = N rounded up to even (an odd Pool gets an empty slot), rank 1 stays put and the
 * rest rotate one place a Round, and in each Round slot i plays slot M − 1 − i. Whoever meets the
 * empty slot sits out. Matches are numbered in slot order, Participant A being the higher Seed.
 */
export function roundRobinRounds(participants: readonly number[]): ScheduledRound[] {
  const ranked = [...participants].sort((a, b) => a - b);
  const n = ranked.length;
  if (n < 2) return [];
  const m = n % 2 === 0 ? n : n + 1;
  // Index n (odd Pools only) is the empty slot.
  const rounds: ScheduledRound[] = [];
  for (let r = 0; r < m - 1; r++) {
    const slots = [0, ...Array.from({ length: m - 1 }, (_, i) => 1 + ((i + (m - 1) - r) % (m - 1)))];
    const matches: ScheduledRound["matches"] = [];
    let sitsOut: number | null = null;
    for (let i = 0; i < m / 2; i++) {
      const x = slots[i]!;
      const y = slots[m - 1 - i]!;
      if (x >= n || y >= n) {
        sitsOut = ranked[Math.min(x, y)]!;
        continue;
      }
      const [a, b] = x < y ? [x, y] : [y, x];
      matches.push({
        round: r + 1,
        position: matches.length + 1,
        participantA: ranked[a]!,
        participantB: ranked[b]!,
      });
    }
    rounds.push({ round: r + 1, matches, sitsOut });
  }
  return rounds;
}

/**
 * Every Match of the Stage's Pools (`pools` as from `snakePools`), Pool by Pool, Round by Round, in
 * position order.
 */
export function roundRobinSchedule(pools: readonly (readonly number[])[]): ScheduledMatch[] {
  return pools.flatMap((participants, i) =>
    roundRobinRounds(participants).flatMap((round) =>
      round.matches.map((match) => ({ ...match, pool: i + 1 })),
    ),
  );
}
