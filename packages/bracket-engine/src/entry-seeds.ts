/**
 * Entry Seeds at a hand-over (stage sequences spec §3): a Qualifier's Seed in the Stage they enter,
 * derived from where they finished in the Stage they leave. Pure and framework-free.
 *
 * "Seed" in the lists below is the Participant's Seed in the Stage being left: their Tournament Seed
 * in a Stage before any hand-over, otherwise the Entry Seed they entered it with. The functions here
 * take and return Seeds of that kind and never look at Participants.
 */
import { snakePools } from "./round-robin";
import { bracketSize, standardSeedOrder } from "./seeding";

/**
 * The Qualifiers' Entry Seeds, both ways. A Participant's Tournament Seed never changes; the Entry
 * Seed is derived and is what the Stage they enter uses (and every later Stage of the same Bracket).
 */
export interface EntrySeeding {
  /** The Cut: how many Qualifiers enter the next Stage, vacancies included. */
  cut: number;
  /**
   * Seeds (in the Stage being left) in Entry Seed order: `order[0]` is Entry Seed 1. `null` is a
   * vacant Entry Seed: a Participant DQ'd from the Tournament in a qualifying place, who doesn't
   * qualify and isn't replaced.
   */
  order: (number | null)[];
  /** Seed in the Stage being left to Entry Seed (1…Cut). Only Qualifiers are in it. */
  toEntrySeed: Map<number, number>;
  /** Entry Seed (1…Cut) to Seed in the Stage being left. Vacant Entry Seeds aren't in it. */
  toSeed: Map<number, number>;
  /**
   * The vacant Entry Seeds, ascending. Nobody enters them. In a Bracket they play as Byes: the
   * Bracket keeps its size and the would-be opponent moves on. The elimination engine expresses a
   * vacancy by treating each as a Participant DQ'd from the Tournament (see `entryDqFromTournament`),
   * whose Matches (and any Losers Bracket Matches they'd drop into) complete by DQ at once. In a
   * round robin Stage they're left out of their Pool (see `entryPools`).
   */
  vacant: number[];
}

/**
 * One Finish of a Pool (or one side's place in a Bracket) as the Entry Seed functions take it: the
 * Qualifier's Seed, or `{ vacant }` holding the Seed of the Participant DQ'd from the Tournament who
 * would have qualified, which only decides where the vacant Entry Seed falls among that Finish.
 */
export type QualifierSlot = number | { vacant: number };

/** The Stage the Qualifiers enter: a Bracket (an elimination Stage of a new Bracket) or a round robin Stage with `pools` Pools. */
export type EntryTarget = { kind: "bracket" } | { kind: "roundRobin"; pools: number };

/** A pair's meeting cost in a Bracket: 0 in opposite halves, then 3, 15… for each level closer they sit. */
function bracketConflict(size: number, slotA: number, slotB: number): number {
  const rounds = Math.log2(size);
  const meetsIn = Math.floor(Math.log2(slotA ^ slotB)) + 1;
  return 4 ** (rounds - meetsIn) - 1;
}

/**
 * Entry Seeds for Qualifiers out of a round robin Stage (spec §3). `qualifiers[p]` is Pool p's
 * Qualifiers (Seeds in the Stage being left) in Finish order.
 *
 * 1. Order: all 1st Finishes by Seed, then all 2nd Finishes by Seed, and so on.
 * 2. Spread Pools apart: within one Finish, Qualifiers swap Entry Seeds so that Participants of the
 *    same Pool are apart in the Stage they enter. Into a Bracket that means as far apart as possible
 *    (opposite halves; with three or more from a Pool, different quarters, and so on down), counting
 *    the slots the Entry Seeds have in the Bracket, Byes included. Into a round robin Stage it
 *    means different Pools, where the Entry Seeds 1…Cut are snaked into the Stage's Pools. Finishes
 *    are settled in order, each with the cheapest assignment of its Qualifiers to its own Entry
 *    Seeds, preferring the Seed order when equal. A swap never crosses Finishes, and the same input
 *    always gives the same result.
 *
 * A vacant slot (a DQ'd Participant in a qualifying place) keeps the Entry Seed it would have had by
 * Seed within its Finish, empty, and the Cut still counts it. It has no Pool to spread.
 *
 * `next` defaults to a Bracket, which needs a Cut of at least 2.
 */
export function entrySeedsFromRoundRobin(
  qualifiers: readonly (readonly QualifierSlot[])[],
  next: EntryTarget = { kind: "bracket" },
): EntrySeeding {
  const cut = qualifiers.reduce((sum, pool) => sum + pool.length, 0);
  let conflict: (a: number, b: number) => number;
  if (next.kind === "bracket") {
    const size = bracketSize(cut);
    const slotOf = new Map<number, number>();
    standardSeedOrder(size).forEach((seed, slot) => slotOf.set(seed, slot));
    conflict = (a, b) => bracketConflict(size, slotOf.get(a)!, slotOf.get(b)!);
  } else {
    const poolOf = new Map<number, number>();
    snakePools(
      Array.from({ length: cut }, (_, i) => i + 1),
      next.pools,
    ).forEach((seeds, pool) => seeds.forEach((seed) => poolOf.set(seed, pool)));
    conflict = (a, b) => (poolOf.get(a) === poolOf.get(b) ? 1 : 0);
  }

  const order: (number | null)[] = [];
  // The Entry Seeds each Pool's Qualifiers have been given so far.
  const seedsByPool: number[][] = qualifiers.map(() => []);
  const finishes = Math.max(0, ...qualifiers.map((pool) => pool.length));
  for (let finish = 0; finish < finishes; finish++) {
    const group = qualifiers
      .map((pool, index) => ({ pool: index, slot: pool[finish] }))
      .filter((e): e is { pool: number; slot: QualifierSlot } => e.slot !== undefined)
      .map((e) => ({
        pool: e.pool,
        seed: typeof e.slot === "number" ? e.slot : e.slot.vacant,
        vacant: typeof e.slot !== "number",
      }))
      .sort((a, b) => a.seed - b.seed);
    const n = group.length;
    const first = order.length;
    // Vacancies keep their Entry Seed; the Qualifiers are assigned to the rest.
    const open = group.map((_, j) => j).filter((j) => group[j]!.vacant === false);
    const people = open.map((i) => group[i]!);
    const K = n * n + 1;
    const cost = people.map((entry, a) =>
      open.map((j) => {
        const clashes = seedsByPool[entry.pool]!.reduce((sum, s) => sum + conflict(s, first + j + 1), 0);
        return clashes * K + Math.abs(open[a]! - j);
      }),
    );
    const assigned = assign(cost);
    const placed: (number | null)[] = Array.from({ length: n }, () => null);
    people.forEach((entry, a) => {
      const j = open[assigned[a]!]!;
      placed[j] = entry.seed;
      seedsByPool[entry.pool]!.push(first + j + 1);
    });
    order.push(...placed);
  }
  return seeding(cut, order);
}

/**
 * Entry Seeds for Qualifiers out of a Bracket, into a round robin Stage or a Bracket of the other
 * Format (spec §3): Winners-side Qualifiers first, then Losers-side ones, each by Seed (in the
 * Bracket being left). There's no spreading step. A Single Elimination Bracket has only a Winners
 * side. A vacant slot keeps the Entry Seed it would have had by Seed within its side, empty.
 */
export function entrySeedsFromBracket(
  winners: readonly QualifierSlot[],
  losers: readonly QualifierSlot[] = [],
): EntrySeeding {
  const seedOf = (slot: QualifierSlot) => (typeof slot === "number" ? slot : slot.vacant);
  const side = (slots: readonly QualifierSlot[]) =>
    [...slots].sort((a, b) => seedOf(a) - seedOf(b)).map((s) => (typeof s === "number" ? s : null));
  const order = [...side(winners), ...side(losers)];
  return seeding(order.length, order);
}

function seeding(cut: number, order: (number | null)[]): EntrySeeding {
  return {
    cut,
    order,
    toEntrySeed: new Map(order.flatMap((seed, i) => (seed === null ? [] : [[seed, i + 1] as const]))),
    toSeed: new Map(order.flatMap((seed, i) => (seed === null ? [] : [[i + 1, seed] as const]))),
    vacant: order.flatMap((seed, i) => (seed === null ? [i + 1] : [])),
  };
}

/**
 * What a Bracket's `RunningTournament.dqFromTournament` holds in Entry Seeds: the vacant Entry Seeds
 * first, so the Participant they play (or drop to meet) moves on by DQ as at a Bye, then the
 * Qualifiers DQ'd from the Tournament, in the order the DQs were applied. `dqSeeds` are in the Seeds
 * of the Stage being left. Matches that involve a vacant Entry Seed complete by DQ and aren't real
 * Matches: the server hides them and gives them no Placement.
 */
export function entryDqFromTournament(dqSeeds: readonly number[], seeding: EntrySeeding): number[] {
  const qualifiers = dqSeeds
    .map((seed) => seeding.toEntrySeed.get(seed))
    .filter((b): b is number => b !== undefined);
  return [...seeding.vacant, ...qualifiers];
}

/**
 * The Pools of a round robin Stage entered at a hand-over: Entry Seeds 1…Cut snaked into `pools`
 * Pools (spec round robin §2.3), with the vacant Entry Seeds left out, so a Pool that held one plays
 * with one fewer Participant.
 */
export function entryPools(seeding: EntrySeeding, pools: number): number[][] {
  const vacant = new Set(seeding.vacant);
  return snakePools(
    Array.from({ length: seeding.cut }, (_, i) => i + 1),
    pools,
  ).map((pool) => pool.filter((seed) => !vacant.has(seed)));
}

/**
 * Minimum-cost assignment of rows to columns of a square matrix (Hungarian algorithm): returns the
 * column chosen for each row. Deterministic.
 */
function assign(cost: readonly (readonly number[])[]): number[] {
  const n = cost.length;
  const u = Array.from({ length: n + 1 }, () => 0);
  const v = Array.from({ length: n + 1 }, () => 0);
  const p = Array.from({ length: n + 1 }, () => 0);
  const way = Array.from({ length: n + 1 }, () => 0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = Array.from({ length: n + 1 }, () => Infinity);
    const used = Array.from({ length: n + 1 }, () => false);
    do {
      used[j0] = true;
      const i0 = p[j0]!;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[i0 - 1]![j - 1]! - u[i0]! - v[j]!;
        if (cur < minv[j]!) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j]! < delta) {
          delta = minv[j]!;
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]!] = u[p[j]!]! + delta;
          v[j] = v[j]! - delta;
        } else {
          minv[j] = minv[j]! - delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0]!;
      p[j0] = p[j1]!;
      j0 = j1;
    } while (j0 !== 0);
  }
  const result = Array.from({ length: n }, () => 0);
  for (let j = 1; j <= n; j++) result[p[j]! - 1] = j - 1;
  return result;
}
