/**
 * Round robin Pools into a Bracket (spec shape 2): Qualifiers, Entry Seeds, Placements and
 * Projection. The Bracket after the round robin Stage is the existing elimination engine, called
 * with the Cut as the number of Participants and the Entry Seeds (1…Cut) as the Seeds (spec §9).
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
import {
  entryDqFromTournament,
  entrySeedsFromRoundRobin,
  type EntrySeeding,
  type QualifierSlot,
} from "./entry-seeds";

/** The round robin Stage and the Bracket after it, projected through the Pools. */
export interface RoundRobinBracketProjection {
  /** The projected Pools: Matches and Standings (see `projectRoundRobin`). */
  roundRobin: RoundRobinProjection;
  /** The Entry Seeds the projected (or, once every Pool is complete, actual) Qualifiers get. */
  seeding: EntrySeeding;
  /** Whether `seeding` follows from projected results: `false` once every Pool is complete. */
  seedingProjected: boolean;
  /**
   * The Bracket projected on from there, as `projectRemaining`, but with every Seed in it a
   * Tournament Seed (Entry Seeds are mapped back). Its Participants are projected Qualifiers
   * while `seedingProjected`.
   */
  bracket: Projection;
}

/** What the elimination engine needs of the Bracket: its layout (built on Entry Seeds) and Reset. */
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
export const roundRobinQualifierSlots = (rows: readonly StandingsRow[], q: number): QualifierSlot[] =>
  rows.slice(0, q).map((r) => (r.dqFromTournament ? { vacant: r.seed } : r.seed));
const top = roundRobinQualifierSlots;

/**
 * The Entry Seeds of the Qualifiers, once every Pool is complete (the Bracket is built when the
 * second Stage starts); `null` before that.
 */
export function roundRobinEntrySeeding(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
): EntrySeeding | null {
  const q = qualifiersPerPool(stage);
  const { pools } = roundRobinProgress(stage, matches);
  if (!pools.every((p) => p.complete)) return null;
  return entrySeedsFromRoundRobin(roundRobinStandings(stage, matches).map((rows) => top(rows, q)));
}

/**
 * What the Bracket's `RunningTournament.dqFromTournament` holds (Entry Seeds): the vacant Entry
 * Seeds first, so the Participant they play (or drop to meet) moves on by DQ as at a Bye, then the
 * Qualifiers DQ'd from the Tournament, in the order the DQs were applied. Matches that involve a
 * vacant Entry Seed (`seeding.vacant`) complete by DQ and aren't real Matches: the server hides
 * them and gives them no Placement.
 */
export function roundRobinEntryDq(stage: RoundRobinStage, seeding: EntrySeeding): number[] {
  return entryDqFromTournament(stage.dqFromTournament, seeding);
}

/** Whether a Match is against a vacant Entry Seed: a Bye, not a Match, so it is never stored, shown or counted. */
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
 * Every Match state of a Bracket with vacant Entry Seeds, rebuilt from the stored ones. The Matches
 * against a vacant Entry Seed aren't stored, so the Bracket can't run on the stored Matches alone:
 * every Match of the Stages that have started (by number, in the Bracket) that isn't stored is added
 * as Pending, after the stored ones, and settled, which completes by DQ the ones a vacant Entry Seed
 * is in. `t.dqFromTournament` holds the vacant Entry Seeds (see `entryDqFromTournament`). Without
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
 * Placements of a round robin Stage followed by a Bracket (spec §5, shape 2). The general rule for
 * any sequence of Stages is `sequencePlacements`, which gives the same Placements for this shape.
 * Listed by Placement, then Seed, with Participants who get no Placement last. Seeds are Tournament
 * Seeds.
 *
 * - **Qualifiers** get their Placement from the Bracket, as `tournamentPlacements`, so far as it's
 *   known. `bracketMatches` are the Bracket's Match states with Entry Seeds as Participants.
 * - **Everyone else** shares a Placement with everyone else of the same Finish, across Pools:
 *   1 + the Cut + the number of non-Qualifiers with a better Finish. With Pools of different sizes
 *   only the larger Pools have the last Finish. A Participant DQ'd from the Tournament never
 *   qualifies, even in a qualifying place (the vacant Entry Seed plays as a Bye). They count as a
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
  const seeding = roundRobinEntrySeeding(stage, matches);
  if (!seeding) return [];
  checkBracket(seeding, bracket);

  const placements: ParticipantPlacement[] = tournamentPlacements(
    { ...bracket, dqFromTournament: [] },
    bracketMatches,
  )
    // A vacant Entry Seed plays as a DQ'd Participant, who is nobody.
    .filter((p) => seeding.toSeed.has(p.seed))
    .map((p) => ({ ...p, seed: seeding.toSeed.get(p.seed)! }));

  placements.push(...roundRobinOutPlacements(stage, matches, q, seeding.cut));

  const rank = (p: ParticipantPlacement) => p.placement ?? Number.MAX_SAFE_INTEGER;
  return placements.sort((a, b) => rank(a) - rank(b) || a.seed - b.seed);
}

/**
 * Projects a round robin Stage through its Pools into the Bracket (spec §6). The general rule for any
 * sequence of Stages is `projectSequence`, which gives the same projection for this shape.
 * It runs from Draft (no Matches
 * yet) to a projected Tournament winner: unplayed round robin Matches go to the higher Seed, the
 * projected Standings give projected Qualifiers, those get Entry Seeds by §2.6, and the Bracket
 * is projected on from there with `projectRemaining` (the higher Entry Seed wins).
 *
 * `bracket.layout` is the Bracket laid out with the Cut as Participant count and Seeds 1…Cut, and
 * `bracketMatches` are its Match states, if it has started, with Entry Seeds as Participants.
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
  const seeding = entrySeedsFromRoundRobin(roundRobin.standings.map((rows) => top(rows, q)));
  checkBracket(seeding, bracket);
  const seedingProjected = !roundRobinProgress(stage, matches).complete;

  const projection = projectRemaining(
    { ...bracket, dqFromTournament: roundRobinEntryDq(stage, seeding) },
    bracketMatches,
  );
  const seedOf = (b: number) => seeding.toSeed.get(b)!;
  // Matches against a vacant Entry Seed are Byes, not Matches.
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

function checkBracket(seeding: EntrySeeding, bracket: RoundRobinBracket) {
  if (bracket.layout.bracket.participantCount !== seeding.cut) {
    throw new Error(
      `The Bracket is laid out for ${bracket.layout.bracket.participantCount} Participants, but the Cut is ${seeding.cut}`,
    );
  }
}

/**
 * The Placements of the Participants who don't qualify out of a round robin Stage, once every Pool
 * is complete (round robin §5, stage sequences §6): everyone of the same Finish shares one across
 * Pools, 1 + `cut` (everyone who qualified, vacancies included, finishes above) + the number of
 * non-Qualifiers with a better Finish. With Pools of different sizes only the larger Pools have the
 * last Finish. A Participant DQ'd from the Tournament never qualifies, even in a qualifying place:
 * they count as a non-Qualifier of their Finish like anyone else and get that Placement, unless
 * they never played a Match, who get `null`. Seeds are the Stage's own.
 *
 * Nobody is listed before every Pool is complete, since the shared number depends on every Pool's
 * size and Finishes.
 */
export function roundRobinOutPlacements(
  stage: RoundRobinStage,
  matches: readonly RoundRobinMatchState[],
  qualifiersPerPool: number,
  cut: number,
): ParticipantPlacement[] {
  if (!roundRobinProgress(stage, matches).complete) return [];
  const q = qualifiersPerPool;
  const placements: ParticipantPlacement[] = [];
  const played = new Set<number>();
  for (const m of matches) {
    if (m.result?.outcome === "played") {
      played.add(m.participantA);
      played.add(m.participantB);
    }
  }
  const standings = roundRobinStandings(stage, matches);
  const longest = Math.max(...standings.map((rows) => rows.length));
  let above = cut;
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
  return placements;
}
