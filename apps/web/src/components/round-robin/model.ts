import {
  poolStandings,
  projectRoundRobin,
  roundRobinSchedule,
  type RoundRobinMatchState,
  type RoundRobinPosition,
  type RoundRobinStage,
  type StandingsRow,
  type TieBreaker,
} from "@tournamentarc/bracket-engine";

// What the round robin views (Standings, match grid, By Round) draw from, and what they work out
// from it (round-robin spec §7.1). Pure and plain data, so a page read hands it over as it is, the
// browser runs the engine on it (clients work the Standings out from the Pool's Matches, §4.7), and
// the tests build it without a database.

/** One Participant as the round robin views draw them. The engine names Participants by stored Seed. */
export interface RoundRobinParticipant {
  /** The stored Seed (a placeholder Seed for someone not seeded yet, in Draft). */
  seed: number;
  entryName: string;
  /** DQ'd from the Tournament: they get a "DQ'd" tag wherever their Entry Name appears. */
  dqFromTournament?: boolean;
}

/** A round robin Match the page knows: the engine's state, plus what staff need to act on it. */
export interface RoundRobinMatch extends RoundRobinMatchState {
  /** `null` before the Stage starts, when the schedule is drawn from the engine and no Match exists. */
  matchId: string | null;
  /** Pass it back to any operation on the Match (ADR-0001). `0` before the Stage starts. */
  version: number;
}

/** Whether the Match exists on the server, which is what a tap on it needs. */
export const isStored = (match: RoundRobinMatch): boolean => match.matchId !== null;

/** Everything a round robin Stage's views draw from. */
export interface RoundRobinData {
  /** Pools (stored Seeds), First To, Tie-breakers, Qualifiers per Pool and the Participants DQ'd from the Tournament. */
  stage: RoundRobinStage;
  participants: readonly RoundRobinParticipant[];
  /** Every stored Match, as confirmed by the server. Empty until the Stage starts. */
  matches: readonly RoundRobinMatch[];
  /** The Stage's Cut (Pools × Qualifiers per Pool) when a Bracket follows. `null` for a round robin-only Tournament. */
  cut: number | null;
}

/** A round robin Match's identity as a string for lookups. */
export const matchKey = (p: RoundRobinPosition): string => `${p.pool}:${p.round}:${p.position}`;

/** What a changed Match flashes by on a live page (see `useFlashing`): distinct from a Bracket position key. */
export const flashKey = (p: RoundRobinPosition): string => `rr:${matchKey(p)}`;

/** The Tie-breaker's note next to a Participant it placed (round-robin spec §2.4). */
export const tieBreakerNotes: Record<TieBreaker, string> = {
  headToHead: "by head-to-head",
  gameDifference: "by game difference",
  gamesWon: "by games won",
  seed: "by Seed",
};

/** One Pool of the Stage, ready to draw. */
export interface PoolModel {
  /** From 1. */
  number: number;
  /** The Pool's Participants' Seeds, top Seed first. */
  seeds: number[];
  /** Every Match of the Pool in schedule order: the stored ones, or the scheduled ones before the Stage starts. */
  matches: RoundRobinMatch[];
  played: number;
  total: number;
  /** Every Match is Completed. */
  complete: boolean;
  /** Whether any Match is Completed: until one is, the Standings have nothing to say about ties. */
  anyPlayed: boolean;
  /** The Standings from confirmed results (so far, until `complete`). */
  standings: StandingsRow[];
  /** The Standings with every undecided Match won by the higher Seed (round-robin spec §6). */
  projectedStandings: StandingsRow[];
  /** The projected winner (a Seed) of each Match without a result yet, by `matchKey`. */
  projectedWinners: ReadonlyMap<string, number>;
}

/** The Matches the Stage's schedule gives before it starts, drawn as Ready. */
export function scheduledMatches(stage: RoundRobinStage): RoundRobinMatch[] {
  return roundRobinSchedule(stage.pools).map((m) => ({
    position: { pool: m.pool, round: m.round, position: m.position },
    participantA: m.participantA,
    participantB: m.participantB,
    status: "ready",
    firstTo: stage.firstTo,
    result: null,
    matchId: null,
    version: 0,
  }));
}

/**
 * Works out what each Pool of the Stage draws. `matches` are the confirmed Matches (the Standings
 * and the projection come from these only); `display` replaces them for drawing the grid and By
 * Round when Queued reports are applied (offline reporting, round-robin spec §4.6), so a Provisional
 * result is drawn but never counts.
 */
export function poolModels(data: RoundRobinData, display?: readonly RoundRobinMatch[]): PoolModel[] {
  const { stage } = data;
  const confirmed = data.matches.length > 0 ? data.matches : scheduledMatches(stage);
  const drawn = display && data.matches.length > 0 ? display : confirmed;
  const projection = projectRoundRobin(stage, confirmed);
  const projectedWinners = new Map(projection.matches.map((m) => [matchKey(m), m.winner]));

  return stage.pools.map((seeds, i) => {
    const number = i + 1;
    const inPool = (m: RoundRobinMatch) => m.position.pool === number;
    const mine = confirmed.filter(inPool);
    const played = mine.filter((m) => m.status === "completed").length;
    const total = (seeds.length * (seeds.length - 1)) / 2;
    return {
      number,
      seeds: [...seeds].sort((a, b) => a - b),
      matches: drawn.filter(inPool),
      played,
      total,
      complete: data.matches.length > 0 && played === total,
      anyPlayed: played > 0,
      standings: poolStandings(seeds, mine, stage.tieBreakers, stage.dqFromTournament),
      projectedStandings: projection.standings[i]!,
      projectedWinners,
    };
  });
}

/** The Match between two Participants of a Pool, if there is one. */
export function matchBetween(
  matches: readonly RoundRobinMatch[],
  a: number,
  b: number,
): RoundRobinMatch | undefined {
  return matches.find(
    (m) => (m.participantA === a && m.participantB === b) || (m.participantA === b && m.participantB === a),
  );
}

/** A Pool's Matches by Round, in schedule order, with whoever sits out each Round of an odd-sized Pool. */
export interface PoolRound {
  round: number;
  matches: RoundRobinMatch[];
  /** The Seed of the Participant without a Match this Round, or `null`. */
  sitsOut: number | null;
}

export function poolRounds(pool: Pick<PoolModel, "seeds" | "matches">): PoolRound[] {
  const rounds = new Map<number, RoundRobinMatch[]>();
  for (const m of pool.matches) rounds.set(m.position.round, [...(rounds.get(m.position.round) ?? []), m]);
  return [...rounds.entries()]
    .sort(([a], [b]) => a - b)
    .map(([round, matches]) => {
      const playing = new Set(matches.flatMap((m) => [m.participantA, m.participantB]));
      const out = pool.seeds.filter((s) => !playing.has(s));
      return {
        round,
        matches: [...matches].sort((a, b) => a.position.position - b.position.position),
        sitsOut: out.length === 1 ? out[0]! : null,
      };
    });
}

/** How a Match reads from one Participant's side: the cell of the grid, and a line of By Round. */
export type SideResult =
  | { kind: "played"; won: boolean; games: number; opponentGames: number }
  /** Decided by a DQ in the Match: the DQ'd Participant is `dq`. */
  | { kind: "dq"; won: boolean; dq: boolean };

export function sideResult(match: RoundRobinMatch, seed: number): SideResult | null {
  const { result } = match;
  if (match.status !== "completed" || !result) return null;
  const isA = match.participantA === seed;
  if (result.outcome === "dq") return { kind: "dq", won: result.winner === seed, dq: result.dq === seed };
  return {
    kind: "played",
    won: result.winner === seed,
    games: isA ? result.scoreA : result.scoreB,
    opponentGames: isA ? result.scoreB : result.scoreA,
  };
}

/** Whether a Match is decided: Completed, with a result. */
export const isDecided = (match: RoundRobinMatch): boolean => match.status === "completed";
