/**
 * Round robin Pools into a Bracket (spec shape 2): Qualifiers, Bracket Seeds, Placements and
 * Projection. The Bracket after the round robin Stage is the existing elimination engine, called
 * with the Cut as the number of Participants and the Bracket Seeds (1…Cut) as the Seeds (spec §9).
 * Everything in this file is pure and framework-free.
 */
import type { ParticipantPlacement } from "./placements";
import { tournamentPlacements } from "./placements";
import { projectRemaining, type ProjectedMatch, type Projection } from "./projection";
import { applyDqFromTournament, type MatchState, type RunningTournament } from "./progression";
import {
  projectRoundRobin,
  roundRobinProgress,
  roundRobinStandings,
  type RoundRobinMatchState,
  type RoundRobinProjection,
  type RoundRobinStage,
} from "./round-robin-play";
import type { StandingsRow } from "./round-robin-standings";
import { bracketSize, standardSeedOrder } from "./seeding";

/**
 * The Qualifiers' Bracket Seeds (spec §2.6), both ways. A Participant's Tournament Seed never
 * changes; the Bracket Seed is derived and is what the Bracket uses from Stage 2 on.
 */
export interface BracketSeeding {
  /** The Cut: how many Qualifiers enter the Bracket. */
  cut: number;
  /**
   * Tournament Seeds in Bracket Seed order: `order[0]` is Bracket Seed 1. `null` is a vacant
   * Bracket Seed: a Participant DQ'd from the Tournament in a qualifying place, who doesn't qualify
   * and isn't replaced.
   */
  order: (number | null)[];
  /** Tournament Seed to Bracket Seed (1…Cut). Only Qualifiers are in it. */
  toBracketSeed: Map<number, number>;
  /** Bracket Seed (1…Cut) to Tournament Seed. Vacant Bracket Seeds aren't in it. */
  toSeed: Map<number, number>;
  /**
   * The vacant Bracket Seeds, ascending. Nobody enters them, so they play as Byes: the Bracket keeps
   * its size and the would-be opponent moves on. The elimination engine expresses a vacancy by
   * treating each as a Participant DQ'd from the Tournament (see `bracketDqFromTournament`), whose
   * Matches (and any Losers Bracket Matches they'd drop into) complete by DQ at once.
   */
  vacant: number[];
}

/** The round robin Stage and the Bracket after it, projected through the Pools. */
export interface RoundRobinBracketProjection {
  /** The projected Pools: Matches and Standings (see `projectRoundRobin`). */
  roundRobin: RoundRobinProjection;
  /** The Bracket Seeds the projected (or, once every Pool is complete, actual) Qualifiers get. */
  seeding: BracketSeeding;
  /** Whether `seeding` follows from projected results: `false` once every Pool is complete. */
  seedingProjected: boolean;
  /**
   * The Bracket projected on from there, as `projectRemaining`, but with every Seed in it a
   * Tournament Seed (Bracket Seeds are mapped back). Its Participants are projected Qualifiers
   * while `seedingProjected`.
   */
  bracket: Projection;
}

/** What the elimination engine needs of the Bracket: its layout (built on Bracket Seeds) and Reset. */
export type RoundRobinBracket = Pick<RunningTournament, "layout" | "reset">;

function qualifiersPerPool(stage: RoundRobinStage): number {
  const q = stage.qualifiersPerPool;
  if (q === null || q === undefined)
    throw new Error("A round robin Stage without a Bracket has no Qualifiers");
  return q;
}

/**
 * Each Pool's Qualifiers (spec §2.5): the Participants (Tournament Seeds) with its top Finishes, in
 * Finish order, as soon as the Pool is complete. `null` for a Pool that isn't complete yet. A
 * Participant DQ'd from the Tournament never qualifies, even in a qualifying place: that place is
 * `null` in the list, and nobody is promoted into it.
 * The Stage needs `qualifiersPerPool`.
 */
export function roundRobinQualifiers(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): ((number | null)[] | null)[] {
  const q = qualifiersPerPool(stage);
  const { pools } = roundRobinProgress(stage, matches);
  const standings = roundRobinStandings(stage, matches);
  return standings.map((rows, i) =>
    pools[i]!.complete ? top(rows, q).map((s) => (typeof s === "number" ? s : null)) : null,
  );
}

/** A Pool's top `q` Finishes: a Qualifier's Seed, or `{ vacant }` (the DQ'd Participant's Seed). */
const top = (rows: readonly StandingsRow[], q: number): QualifierSlot[] =>
  rows.slice(0, q).map((r) => (r.dqFromTournament ? { vacant: r.seed } : r.seed));

/**
 * One Finish of a Pool as `bracketSeeding` takes it: the Qualifier's Seed, or `{ vacant }` holding
 * the Seed of the Participant DQ'd from the Tournament who would have qualified, which only decides
 * where the vacant Bracket Seed falls among that Finish.
 */
export type QualifierSlot = number | { vacant: number };

/** A pair's meeting cost: 0 in opposite halves, then 3, 15… for each level closer they sit. */
function penalty(size: number, slotA: number, slotB: number): number {
  const rounds = Math.log2(size);
  const meetsIn = Math.floor(Math.log2(slotA ^ slotB)) + 1;
  return 4 ** (rounds - meetsIn) - 1;
}

/**
 * Bracket Seeds for the Qualifiers (spec §2.6). `qualifiers[p]` is Pool p's Qualifiers (Tournament
 * Seeds) in Finish order.
 *
 * 1. Bracket order: all 1st Finishes by Seed, then all 2nd Finishes by Seed, and so on.
 * 2. Spread Pools apart: within one Finish, Qualifiers swap Bracket Seeds so that Participants of
 *    the same Pool sit as far apart in the Bracket as possible (opposite halves; with three or more
 *    from a Pool, different quarters, and so on down), counting the slots the Bracket Seeds have in
 *    the Bracket, Byes included. Finishes are settled in order, each with the cheapest assignment of
 *    its Qualifiers to its own Bracket Seeds, preferring the Bracket order when equal. A swap never
 *    crosses Finishes, and the same input always gives the same result.
 *
 * A vacant slot (a DQ'd Participant in a qualifying place) keeps the Bracket Seed it would have had
 * by Seed within its Finish, empty, and the Cut still counts it. It has no Pool to spread.
 *
 * Needs a Cut (total Qualifiers and vacancies) of at least 2.
 */
export function bracketSeeding(qualifiers: readonly (readonly QualifierSlot[])[]): BracketSeeding {
  const cut = qualifiers.reduce((sum, pool) => sum + pool.length, 0);
  const size = bracketSize(cut);
  const slotOf = new Map<number, number>();
  standardSeedOrder(size).forEach((seed, slot) => slotOf.set(seed, slot));

  const order: (number | null)[] = [];
  const slotsByPool: number[][] = qualifiers.map(() => []);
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
    // Vacancies keep their Bracket Seed; the Qualifiers are assigned to the rest.
    const open = group.map((_, j) => j).filter((j) => group[j]!.vacant === false);
    const people = open.map((i) => group[i]!);
    const K = n * n + 1;
    const cost = people.map((entry, a) =>
      open.map((j) => {
        const slot = slotOf.get(first + j + 1)!;
        const conflict = slotsByPool[entry.pool]!.reduce((sum, s) => sum + penalty(size, s, slot), 0);
        return conflict * K + Math.abs(open[a]! - j);
      }),
    );
    const assigned = assign(cost);
    const placed: (number | null)[] = Array.from({ length: n }, () => null);
    people.forEach((entry, a) => {
      const j = open[assigned[a]!]!;
      placed[j] = entry.seed;
      slotsByPool[entry.pool]!.push(slotOf.get(first + j + 1)!);
    });
    order.push(...placed);
  }

  return {
    cut,
    order,
    toBracketSeed: new Map(order.flatMap((seed, i) => (seed === null ? [] : [[seed, i + 1] as const]))),
    toSeed: new Map(order.flatMap((seed, i) => (seed === null ? [] : [[i + 1, seed] as const]))),
    vacant: order.flatMap((seed, i) => (seed === null ? [i + 1] : [])),
  };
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

/**
 * The Bracket Seeds of the Qualifiers, once every Pool is complete (the Bracket is built when the
 * second Stage starts); `null` before that.
 */
export function roundRobinBracketSeeding(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): BracketSeeding | null {
  const q = qualifiersPerPool(stage);
  const { pools } = roundRobinProgress(stage, matches);
  if (!pools.every((p) => p.complete)) return null;
  return bracketSeeding(roundRobinStandings(stage, matches).map((rows) => top(rows, q)));
}

/**
 * What the Bracket's `RunningTournament.dqFromTournament` holds (Bracket Seeds): the vacant Bracket
 * Seeds first, so the Participant they play (or drop to meet) moves on by DQ as at a Bye, then the
 * Qualifiers DQ'd from the Tournament, in the order the DQs were applied. Matches that involve a
 * vacant Bracket Seed (`seeding.vacant`) complete by DQ and aren't real Matches: the server hides
 * them and gives them no Placement.
 */
export function bracketDqFromTournament(stage: RoundRobinStage, seeding: BracketSeeding): number[] {
  const qualifiers = stage.dqFromTournament
    .map((seed) => seeding.toBracketSeed.get(seed))
    .filter((b): b is number => b !== undefined);
  return [...seeding.vacant, ...qualifiers];
}

/** Whether a Match is against a vacant Bracket Seed: a Bye, not a Match, so it is never stored, shown or counted. */
export function isVacantMatch(
  state: Pick<MatchState, "participantA" | "participantB">,
  vacant: ReadonlySet<number>,
): boolean {
  return (
    (state.participantA !== null && vacant.has(state.participantA)) ||
    (state.participantB !== null && vacant.has(state.participantB))
  );
}

/**
 * Every Match state of a Bracket with vacant Bracket Seeds, rebuilt from the stored ones. The Matches
 * against a vacant Bracket Seed aren't stored, so the Bracket can't run on the stored Matches alone:
 * every Match of the Stages that have started (by number, in the Bracket) that isn't stored is added
 * as Pending, after the stored ones, and settled, which completes by DQ the ones a vacant Bracket Seed
 * is in. `t.dqFromTournament` holds the vacant Bracket Seeds (see `bracketDqFromTournament`). Without
 * a vacancy the stored Matches are all there is. The server runs this on load, and the browser on the
 * offline snapshot (ADR-0003).
 */
export function withVacantMatches(
  t: RunningTournament,
  stored: readonly MatchState[],
  started: ReadonlySet<number>,
  vacant: ReadonlySet<number>,
): MatchState[] {
  if (vacant.size === 0) return [...stored];
  const have = new Set(stored.map((m) => matchKey(m.position)));
  const missing: MatchState[] = t.layout.matches
    .filter((m) => started.has(m.stage) && !have.has(matchKey(m.position)))
    .map((m) => ({
      position: m.position,
      participantA: null,
      participantB: null,
      status: "pending",
      firstTo: m.firstTo,
      result: null,
    }));
  const settled = applyDqFromTournament(t, [...stored, ...missing]);
  if (settled.status === "rejected") throw new Error(`The engine refused to settle: ${settled.message}`);
  return settled.matches;
}

const matchKey = (p: MatchState["position"]) => `${p.side}:${p.round}:${p.position}`;

/**
 * Placements of a round robin Stage followed by a Bracket (spec §5, shape 2), listed by Placement,
 * then Seed, with Participants who get no Placement last. Seeds are Tournament Seeds.
 *
 * - **Qualifiers** get their Placement from the Bracket, as `tournamentPlacements`, so far as it's
 *   known. `bracketMatches` are the Bracket's Match states with Bracket Seeds as Participants.
 * - **Everyone else** shares a Placement with everyone else of the same Finish, across Pools:
 *   1 + the Cut + the number of non-Qualifiers with a better Finish. With Pools of different sizes
 *   only the larger Pools have the last Finish. A Participant DQ'd from the Tournament never
 *   qualifies, even in a qualifying place (the vacant Bracket Seed plays as a Bye). They count as a
 *   non-Qualifier of their Finish like anyone else and get that Placement, unless they never played
 *   a Match, who get `null`.
 *
 * These are listed only once every Pool is complete: the shared number depends on every Pool's size
 * and Finishes. Before that nobody is listed (and the Bracket hasn't started).
 */
export function roundRobinBracketPlacements(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  bracket: RoundRobinBracket,
  bracketMatches: readonly MatchState[],
): ParticipantPlacement[] {
  const q = qualifiersPerPool(stage);
  const seeding = roundRobinBracketSeeding(stage, matches);
  if (!seeding) return [];
  checkBracket(seeding, bracket);

  const placements: ParticipantPlacement[] = tournamentPlacements(
    { ...bracket, dqFromTournament: [] },
    bracketMatches,
  )
    // A vacant Bracket Seed plays as a DQ'd Participant, who is nobody.
    .filter((p) => seeding.toSeed.has(p.seed))
    .map((p) => ({ ...p, seed: seeding.toSeed.get(p.seed)! }));

  const played = new Set<number>();
  for (const m of matches) {
    if (m.result?.outcome === "played") {
      played.add(m.participantA);
      played.add(m.participantB);
    }
  }
  const standings = roundRobinStandings(stage, matches);
  const longest = Math.max(...standings.map((rows) => rows.length));
  let above = seeding.cut;
  for (let finish = 1; finish <= longest; finish++) {
    // Everyone who isn't a Qualifier: a Finish past the Qualifiers, or DQ'd from the Tournament.
    const rows = standings.flatMap((pool) =>
      pool.filter((r) => r.position === finish && (finish > q || r.dqFromTournament)),
    );
    for (const row of rows) {
      placements.push({
        seed: row.seed,
        placement: played.has(row.seed) ? above + 1 : null,
        byDq: row.dqFromTournament,
      });
    }
    above += rows.length;
  }

  const rank = (p: ParticipantPlacement) => p.placement ?? Number.MAX_SAFE_INTEGER;
  return placements.sort((a, b) => rank(a) - rank(b) || a.seed - b.seed);
}

/**
 * Projects a round robin Stage through its Pools into the Bracket (spec §6), from Draft (no Matches
 * yet) to a projected Tournament winner: unplayed round robin Matches go to the higher Seed, the
 * projected Standings give projected Qualifiers, those get Bracket Seeds by §2.6, and the Bracket
 * is projected on from there with `projectRemaining` (the higher Bracket Seed wins).
 *
 * `bracket.layout` is the Bracket laid out with the Cut as Participant count and Seeds 1…Cut, and
 * `bracketMatches` are its Match states, if it has started, with Bracket Seeds as Participants.
 * `stage.dqFromTournament` (Tournament Seeds) applies to the Bracket too. The Participants in the
 * returned Bracket Projection are Tournament Seeds.
 */
export function projectRoundRobinBracket(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  bracket: RoundRobinBracket,
  bracketMatches: readonly MatchState[] = [],
): RoundRobinBracketProjection {
  const q = qualifiersPerPool(stage);
  const roundRobin = projectRoundRobin(stage, matches);
  const seeding = bracketSeeding(roundRobin.standings.map((rows) => top(rows, q)));
  checkBracket(seeding, bracket);
  const seedingProjected = !roundRobinProgress(stage, matches).complete;

  const projection = projectRemaining(
    { ...bracket, dqFromTournament: bracketDqFromTournament(stage, seeding) },
    bracketMatches,
  );
  const seedOf = (b: number) => seeding.toSeed.get(b)!;
  // Matches against a vacant Bracket Seed are Byes, not Matches.
  const real = projection.matches.filter(
    (m) => seeding.toSeed.has(m.participantA) && seeding.toSeed.has(m.participantB),
  );
  return {
    roundRobin,
    seeding,
    seedingProjected,
    bracket: {
      matches: real.map((m): ProjectedMatch => ({
        ...m,
        participantA: seedOf(m.participantA),
        participantB: seedOf(m.participantB),
        winner: seedOf(m.winner),
      })),
      winner: seedOf(projection.winner),
      winnerProjected: projection.winnerProjected,
    },
  };
}

function checkBracket(seeding: BracketSeeding, bracket: RoundRobinBracket) {
  if (bracket.layout.bracket.participantCount !== seeding.cut) {
    throw new Error(
      `The Bracket is laid out for ${bracket.layout.bracket.participantCount} Participants, but the Cut is ${seeding.cut}`,
    );
  }
}
