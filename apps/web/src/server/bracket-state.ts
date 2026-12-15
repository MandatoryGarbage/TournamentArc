import {
  isVacantMatch,
  roundRobinEntrySeeding,
  tournamentLayout,
  withVacantMatches,
  type EntrySeeding,
  type BracketSide as EngineSide,
  type Correction,
  type MatchPosition,
  type MatchResult,
  type MatchState,
  type MatchStatus as EngineStatus,
  type Progression,
  type RunningTournament,
  type StageProblem,
  type TournamentLayout,
} from "@tournamentarc/bracket-engine";
import type { BracketSide, Match, MatchStatus, Prisma } from "@tournamentarc/db";
import { StaleMatchVersionError } from "./errors";
import type { Tx } from "./operation";
import { loadRoundRobin, type LoadedRoundRobin } from "./round-robin-state";
import { bracketSide, type BracketMatchSide } from "./tournament-format";
import {
  checkStored,
  storedStages,
  toEngineFormat,
  type SeededParticipant,
  type StoredStages,
} from "./stage-checks";

// The bridge between stored Matches and the bracket engine's Match states (spec §2, "The engine and
// the database"). The engine names Participants by stored Seed and Matches by position in the
// Bracket. The database names them by id. Operations that move Participants through the Bracket
// (Start Stage, reporting and correcting results, DQs) load a LoadedBracket, hand its states to the
// engine, and write the engine's changes back with saveProgression.

const sides: Record<EngineSide, BracketSide> = {
  winners: "WINNERS",
  losers: "LOSERS",
  grandFinals: "GRAND_FINALS",
};
const engineSides: Record<BracketMatchSide, EngineSide> = {
  WINNERS: "winners",
  LOSERS: "losers",
  GRAND_FINALS: "grandFinals",
};
const statuses: Record<EngineStatus, MatchStatus> = {
  pending: "PENDING",
  ready: "READY",
  inProgress: "IN_PROGRESS",
  completed: "COMPLETED",
};
const engineStatuses: Record<MatchStatus, EngineStatus> = {
  PENDING: "pending",
  READY: "ready",
  IN_PROGRESS: "inProgress",
  COMPLETED: "completed",
};

/** A Match's identity within the Tournament, as a string for lookups. */
export const positionKey = (p: MatchPosition): string => `${p.side}:${p.round}:${p.position}`;

/** Translates between stored Seeds, which the engine uses, and Participant ids. */
export interface SeedMap {
  seedOf(participantId: string): number;
  participantIdOf(seed: number): string;
}

export function seedMap(participants: readonly SeededParticipant[]): SeedMap {
  const seeds = new Map(participants.map((p) => [p.participantId, p.seed]));
  const ids = new Map(participants.map((p) => [p.seed, p.participantId]));
  return {
    seedOf(participantId) {
      const seed = seeds.get(participantId);
      if (seed === undefined) throw new Error(`Participant ${participantId} isn't in this Tournament`);
      return seed;
    },
    participantIdOf(seed) {
      const id = ids.get(seed);
      if (id === undefined) throw new Error(`No Participant has Seed ${seed}`);
      return id;
    },
  };
}

type MatchStateColumns = Pick<
  Match,
  | "side"
  | "round"
  | "position"
  | "participantAId"
  | "participantBId"
  | "status"
  | "firstTo"
  | "winnerId"
  | "outcome"
  | "scoreA"
  | "scoreB"
  | "dqParticipantId"
>;

/** A stored Match as the engine sees it. */
export function toMatchState(row: MatchStateColumns, seeds: SeedMap): MatchState {
  const seed = (id: string | null) => (id === null ? null : seeds.seedOf(id));
  let result: MatchResult | null = null;
  if (row.status === "COMPLETED") {
    const winner = seeds.seedOf(row.winnerId!);
    result =
      row.outcome === "DQ"
        ? { outcome: "dq", winner, dq: seeds.seedOf(row.dqParticipantId!) }
        : { outcome: "played", winner, scoreA: row.scoreA!, scoreB: row.scoreB! };
  }
  return {
    position: { side: engineSides[bracketSide(row.side)], round: row.round, position: row.position },
    participantA: seed(row.participantAId),
    participantB: seed(row.participantBId),
    status: engineStatuses[row.status],
    firstTo: row.firstTo,
    result,
  };
}

/** The columns that hold an engine Match state. Who reported the result isn't part of it. */
export function toMatchColumns(state: MatchState, seeds: SeedMap): MatchStateColumns {
  const id = (seed: number | null) => (seed === null ? null : seeds.participantIdOf(seed));
  const { result } = state;
  return {
    side: sides[state.position.side],
    round: state.position.round,
    position: state.position.position,
    participantAId: id(state.participantA),
    participantBId: id(state.participantB),
    status: statuses[state.status],
    firstTo: state.firstTo,
    winnerId: result ? id(result.winner) : null,
    outcome: result ? (result.outcome === "dq" ? "DQ" : "PLAYED") : null,
    scoreA: result?.outcome === "played" ? result.scoreA : null,
    scoreB: result?.outcome === "played" ? result.scoreB : null,
    dqParticipantId: result?.outcome === "dq" ? id(result.dq) : null,
  };
}

/** A Tournament's Bracket as stored, ready to hand to the engine. */
export interface LoadedBracket {
  tournamentId: string;
  /**
   * This Bracket's identity: the Stage that starts it (`Match.bracketId`, docs/specs/stage-sequences.md
   * §9). It's `stages[0]`, since a Bracket's Stages are the elimination ones.
   */
  bracketId: string;
  /** The layout, Grand Finals Reset setting and DQs from the Tournament. */
  running: RunningTournament;
  /** Every stored Match, as the engine sees it. */
  matches: MatchState[];
  /** Warnings from the Stage checks (spec §4.1 rule 6). */
  warnings: StageProblem[];
  /**
   * Every Participant in the Bracket, top Seed first. With Pools before it these are the Qualifiers, by
   * Bracket Seed (the engine's Seed in the Bracket, round-robin spec §2.6): `seed` is that.
   */
  participants: SeededParticipant[];
  /**
   * The Bracket's Stages in play order, each with its Pool ids in order: the engine's Stage `n` is
   * `stages[n - 1]`. With Pools before it these leave out the round robin Stage (`stageOffset`).
   */
  stages: StoredStages["stages"];
  /** Participant id ↔ the Seed the engine knows them by: the Bracket Seed, with Pools before the Bracket. */
  seeds: SeedMap;
  /** Each stored Match's row, by positionKey. A Match against a vacant Bracket Seed has none (`phantom`). */
  rows: ReadonlyMap<string, Match>;
  /**
   * How many Stages come before the Bracket's first: 1 when a round robin Stage does (the Bracket's
   * Stage `n` is the Tournament's Stage `n + 1`), else 0.
   */
  stageOffset: 0 | 1;
  /**
   * Pools before the Bracket: the round robin Stage as it was loaded, and the Bracket Seeds its
   * Qualifiers got (round-robin spec §2.6). `null` for an elimination Tournament.
   */
  pools: { roundRobin: LoadedRoundRobin; seeding: EntrySeeding } | null;
  /**
   * The vacant Bracket Seeds (round-robin spec §2.5, decision 19): a Participant DQ'd from the
   * Tournament in a qualifying place doesn't qualify and isn't replaced, so nobody holds their Bracket
   * Seed and it plays as a Bye. The engine expresses that with a Participant DQ'd from the Tournament,
   * so Matches involving one complete by DQ at once. They're hidden everywhere and never stored: the
   * states in `matches` have them, `rows` doesn't, and `saveProgression` never writes them.
   */
  phantom: ReadonlySet<number>;
}

export type BracketLoad =
  | ({ status: "ok" } & LoadedBracket)
  | {
      /**
       * Stage 1 is a round robin Stage, which isn't laid out as a Bracket (spec §2.2): round robin
       * Matches have their own operations (start-round-robin.ts). `blocked` and `warnings` are the
       * round robin Stage checks for the Participants so far, and `stored` what was read.
       */
      status: "roundRobin";
      blocked: StageProblem[];
      warnings: StageProblem[];
      participants: SeededParticipant[];
      stored: StoredStages;
      /**
       * With a Bracket after the round robin Stage and the Pools not complete yet: the Bracket laid out
       * for the Cut, which the Qualifiers fill in later (the Projected Bracket, round-robin spec §6).
       * `null` for a round robin-only Tournament, or while the Stages can't be laid out.
       */
      bracketLayout: TournamentLayout | null;
    }
  | {
      /** The Stages can't be laid out: only possible in Draft, since Start Stage needs them to pass. */
      status: "blocked";
      blocked: StageProblem[];
      warnings: StageProblem[];
      participants: SeededParticipant[];
    };

/**
 * Reads a Tournament's layout and stored Matches. Call it after lockTournament, in the same
 * transaction, so nothing changes underneath.
 *
 * In Draft, Participants without a Seed get placeholder Seeds (see storedStages). No Match exists
 * then, and Start Stage refuses to start Stage 1 until everyone is seeded, so a placeholder Seed is
 * never written to a Match.
 */
export async function loadBracket(tx: Tx, tournamentId: string): Promise<BracketLoad> {
  // One after another: a transaction has one connection, and pg warns about overlapping queries on it.
  const stored = await storedStages(tx, tournamentId);
  if (!stored.runnable) {
    // A sequence the app can't run yet (#301): it can be set up and checked, but not laid out.
    const check = checkStored(stored);
    return {
      status: "blocked",
      blocked: check.blocked,
      warnings: check.warnings,
      participants: stored.participants,
    };
  }
  if (stored.roundRobin) {
    // With a Bracket after it, the Bracket is built from the Qualifiers once every Pool is complete
    // (round-robin spec §2.6): until then there are no Qualifiers to hold its slots.
    if (stored.bracketInput && stored.stages[0]!.status === "COMPLETED")
      return loadPoolsBracket(tx, tournamentId, stored);
    const check = checkStored(stored);
    let bracketLayout: TournamentLayout | null = null;
    if (stored.bracketInput && stored.format && check.blocked.length === 0) {
      const result = tournamentLayout({ ...stored.bracketInput, format: toEngineFormat(stored.format) });
      if (result.status === "ok") bracketLayout = result.layout;
    }
    return {
      status: "roundRobin",
      blocked: check.blocked,
      warnings: check.warnings,
      participants: stored.participants,
      stored,
      bracketLayout,
    };
  }
  if (!stored.format) throw new Error(`Tournament ${tournamentId} has no Stages`);
  const tournament = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: {
      grandFinalsReset: true,
      participants: {
        where: { tournamentDqAt: { not: null } },
        select: { id: true },
        orderBy: [{ tournamentDqAt: "asc" }, { id: "asc" }],
      },
    },
  });
  // In Bracket order: the engine returns the Matches it changes in the order given, so this is the
  // order operations return them in. Without it, Postgres may return rows in any order.
  const rows = await tx.match.findMany({
    // Round robin Matches aren't part of the Bracket.
    where: { tournamentId, side: { not: "ROUND_ROBIN" } },
    orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
  });

  const result = tournamentLayout({ ...stored.input, format: toEngineFormat(stored.format) });
  if (result.status === "blocked") {
    return {
      status: "blocked",
      blocked: result.blocked,
      warnings: result.warnings,
      participants: stored.participants,
    };
  }

  const seeds = seedMap(stored.participants);
  const matches = rows.map((row) => toMatchState(row, seeds));
  return {
    status: "ok",
    tournamentId,
    bracketId: stored.stages[0]!.id,
    running: {
      layout: result.layout,
      reset: tournament.grandFinalsReset,
      dqFromTournament: tournament.participants.map((p) => seeds.seedOf(p.id)),
    },
    matches,
    warnings: result.warnings,
    participants: stored.participants,
    stages: stored.stages,
    seeds,
    rows: new Map(rows.map((row, i) => [positionKey(matches[i]!.position), row])),
    stageOffset: 0,
    pools: null,
    phantom: noPhantom,
  };
}

const noPhantom: ReadonlySet<number> = new Set();

/**
 * The Seeds the Bracket's engine uses, with Pools before it: a Qualifier's Bracket Seed (the Tournament
 * Seed's, via `seeding`). Anyone who didn't qualify isn't in the Bracket, and asking for them throws.
 */
export function bracketSeedMap(tournamentSeeds: SeedMap, seeding: EntrySeeding): SeedMap {
  return {
    seedOf(participantId) {
      const bracketSeed = seeding.toEntrySeed.get(tournamentSeeds.seedOf(participantId));
      if (bracketSeed === undefined) throw new Error(`Participant ${participantId} isn't in the Bracket`);
      return bracketSeed;
    },
    participantIdOf(bracketSeed) {
      const seed = seeding.toSeed.get(bracketSeed);
      if (seed === undefined) throw new Error(`No Participant has Bracket Seed ${bracketSeed}`);
      return tournamentSeeds.participantIdOf(seed);
    },
  };
}

/**
 * The Bracket of a Tournament with Pools before it, once every Pool is complete: laid out for the Cut
 * with the Qualifiers' Bracket Seeds as its Seeds (round-robin spec §2.6, §9). The Bracket Seeds are
 * derived from the Standings, never stored: the Standings can't change once the Bracket has started
 * (corrections that would change a Finish are refused, and a Participant DQ'd later isn't counted in
 * them, see loadRoundRobin), so they always come out the same.
 *
 * The Matches stored are the Bracket's real ones. A Match against a vacant Bracket Seed is never
 * stored, so the engine's full set of Match states is rebuilt here: every Match of the Stages that have
 * started that isn't stored is added as Pending and the engine settles them, which completes the ones
 * a vacant Bracket Seed is in (it's treated as DQ'd from the Tournament, `phantom`).
 */
async function loadPoolsBracket(tx: Tx, tournamentId: string, stored: StoredStages): Promise<BracketLoad> {
  const roundRobin = await loadRoundRobin(tx, tournamentId);
  const seeding = roundRobin && roundRobinEntrySeeding(roundRobin.stage, roundRobin.matches);
  if (!roundRobin || !seeding) {
    throw new Error(`Tournament ${tournamentId}'s round robin Stage is Completed but its Pools aren't`);
  }
  const result = tournamentLayout({ ...stored.bracketInput!, format: toEngineFormat(stored.format!) });
  if (result.status === "blocked") {
    throw new Error(`Started Tournament ${tournamentId}'s Bracket can't be laid out`);
  }

  const tournament = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { grandFinalsReset: true },
  });
  const rows = await tx.match.findMany({
    where: { tournamentId, side: { not: "ROUND_ROBIN" } },
    orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
  });
  const marked = await tx.participant.findMany({
    where: { tournamentId, tournamentDqAt: { not: null } },
    select: { id: true, tournamentDqAt: true },
    orderBy: [{ tournamentDqAt: "asc" }, { id: "asc" }],
  });

  const byTournamentSeed = new Map(stored.participants.map((p) => [p.seed, p]));
  const participants: SeededParticipant[] = seeding.order.flatMap((seed, i) =>
    seed === null ? [] : [{ ...byTournamentSeed.get(seed)!, seed: i + 1 }],
  );
  const seeds = bracketSeedMap(roundRobin.seeds, seeding);
  // Before the Bracket started, a Participant DQ'd is vacant (above); after, they're in it.
  const lateDq = marked.flatMap((p) =>
    roundRobin.bracketStartedAt !== null && p.tournamentDqAt! > roundRobin.bracketStartedAt
      ? (seeding.toEntrySeed.get(roundRobin.seeds.seedOf(p.id)) ?? [])
      : [],
  );
  const running: RunningTournament = {
    layout: result.layout,
    reset: tournament.grandFinalsReset,
    // The vacant Bracket Seeds first, then the Qualifiers DQ'd since, in the order it happened.
    dqFromTournament: [...seeding.vacant, ...lateDq],
  };

  const states = rows.map((row) => toMatchState(row, seeds));
  const bracketStages = stored.stages.slice(1);
  const vacant: ReadonlySet<number> = new Set(seeding.vacant);
  const started = new Set(bracketStages.flatMap((s, i) => (s.status === "DRAFT" ? [] : [i + 1])));
  const matches = withVacantMatches(running, states, started, vacant);

  return {
    status: "ok",
    tournamentId,
    bracketId: bracketStages[0]!.id,
    running,
    matches,
    warnings: result.warnings,
    participants,
    stages: bracketStages,
    seeds,
    rows: new Map(rows.map((row, i) => [positionKey(states[i]!.position), row])),
    stageOffset: 1,
    pools: { roundRobin, seeding },
    phantom: vacant,
  };
}

export interface SaveOptions {
  /**
   * The Match whose result a User just reported. It's recorded as reported by them. Any other Match
   * the engine completed (a DQ from the Tournament) is recorded with no reporter.
   */
  reportedBy?: { position: MatchPosition; userId: string };
  /** Collects the rows deleted because a vacant Bracket Seed reached them (a Bye isn't a Match). */
  removed?: Match[];
}

/** The Pool a Match at `position` is stored in, as the layout places it. */
export function poolIdOf(bracket: LoadedBracket, position: MatchPosition): string {
  const key = positionKey(position);
  const reset = bracket.running.layout.grandFinalsReset;
  const layout =
    reset && positionKey(reset.position) === key
      ? reset
      : bracket.running.layout.matches.find((m) => positionKey(m.position) === key);
  if (!layout) throw new Error(`${key} isn't in the Bracket layout`);
  const poolId = bracket.stages[layout.stage - 1]?.poolIds[layout.pool - 1];
  if (!poolId) throw new Error(`Stage ${layout.stage} has no stored Pool ${layout.pool}`);
  return poolId;
}

/**
 * Writes the engine's changes back: inserts every Match it created, in the Pool the layout puts it
 * in, and updates every Match it changed, checking and incrementing its version (ADR-0001).
 * Returns the written rows: created ones first, then updated ones, each in the engine's order.
 *
 * A Match given a new result gets `reportedAt` now (and no reporter, unless it's `reportedBy`'s). A
 * Match whose result is unchanged keeps who reported it. A Match that's no longer completed has its
 * whole result cleared.
 */
export async function saveProgression(
  tx: Tx,
  bracket: LoadedBracket,
  progression: Extract<Progression, { status: "ok" }>,
  options: SaveOptions = {},
): Promise<Match[]> {
  const now = new Date();
  const states = new Map(progression.matches.map((m) => [positionKey(m.position), m]));
  const reportedKey = options.reportedBy && positionKey(options.reportedBy.position);

  /** Who reported the result and when, given the columns being written and the row before (if any). */
  const reporting = (state: MatchState, columns: MatchStateColumns, before: Match | null) => {
    if (state.status !== "completed") return { reportedById: null, reportedAt: null };
    if (positionKey(state.position) === reportedKey) {
      return { reportedById: options.reportedBy!.userId, reportedAt: now };
    }
    const sameResult =
      before?.status === "COMPLETED" &&
      (["winnerId", "outcome", "scoreA", "scoreB", "dqParticipantId"] as const).every(
        (column) => before[column] === columns[column],
      );
    return sameResult ? {} : { reportedById: null, reportedAt: now };
  };

  const stateAt = (position: MatchPosition) => {
    const state = states.get(positionKey(position));
    if (!state) throw new Error(`The engine changed ${positionKey(position)} but didn't return it`);
    return state;
  };

  // A Match against a vacant Bracket Seed is a Bye, not a Match: it's never stored.
  const phantom = (state: MatchState) => isVacantMatch(state, bracket.phantom);
  const real = progression.created.filter((position) => !phantom(stateAt(position)));

  const created: Prisma.MatchCreateManyInput[] = real.map((position) => {
    const state = stateAt(position);
    const poolId = poolIdOf(bracket, position);
    const columns = toMatchColumns(state, bracket.seeds);
    return {
      tournamentId: bracket.tournamentId,
      bracketId: bracket.bracketId,
      poolId,
      ...columns,
      ...reporting(state, columns, null),
    };
  });
  const inserted =
    created.length === 0
      ? []
      : await tx.match.createManyAndReturn({ data: created }).then((rows) => {
          // createManyAndReturn doesn't promise to keep the input order.
          const byKey = new Map(rows.map((r) => [positionKey(toMatchState(r, bracket.seeds).position), r]));
          return real.map((p) => byKey.get(positionKey(p))!);
        });

  const updated: Match[] = [];
  for (const position of progression.updated) {
    const state = stateAt(position);
    const row = bracket.rows.get(positionKey(position));
    if (phantom(state)) {
      // Stored while it was waiting on someone, and a vacant Bracket Seed has since reached it: it's a Bye now.
      if (row) options.removed?.push(await deleteMatch(tx, row));
      continue;
    }
    if (!row) throw new Error(`${positionKey(position)} isn't stored, so it can't be updated`);
    const columns = toMatchColumns(state, bracket.seeds);
    updated.push(await writeMatch(tx, row, { ...columns, ...reporting(state, columns, row) }));
  }

  return [...inserted, ...updated];
}

/**
 * Writes one Match only if its version is still `row.version`, and increments it (ADR-0001).
 * Throws StaleMatchVersionError, writing nothing, if the Match has changed since `row` was read.
 *
 * Every operation that writes Matches holds its Tournament's lock (lockTournament) from before it
 * reads them, so between operations this can't fail. It guards the rule "never overwrite a Match
 * you haven't seen" in the database itself, so a write that skips the lock can't silently lose
 * another Organizer's report.
 */
export async function writeMatch(
  tx: Tx,
  row: Pick<Match, "id" | "version">,
  data: Omit<Prisma.MatchUncheckedUpdateManyInput, "version">,
): Promise<Match> {
  const [written] = await tx.match.updateManyAndReturn({
    where: { id: row.id, version: row.version },
    data: { ...data, version: { increment: 1 } },
  });
  if (written) return written;
  const current = await tx.match.findUnique({ where: { id: row.id }, select: { version: true } });
  if (!current) throw new Error(`Match ${row.id} was deleted while it was being written`);
  throw new StaleMatchVersionError(row.id, row.version, current.version);
}

/**
 * Writes a correction back (spec §4.4) the way saveProgression writes a report, every changed Match
 * version-checked, and also deletes each Match the correction removed: Grand Finals Reset, once
 * Grand Finals no longer calls for it. Each delete is version-checked too. Returns the written rows
 * as saveProgression does, and the rows that were deleted, as they were.
 */
export async function saveCorrection(
  tx: Tx,
  bracket: LoadedBracket,
  correction: Extract<Correction, { status: "ok" }>,
  options: SaveOptions = {},
): Promise<{ written: Match[]; removed: Match[] }> {
  const removed: Match[] = [];
  // Deleted first, so a Match the correction removes never blocks one it creates in its place.
  for (const position of correction.removed) {
    const row = bracket.rows.get(positionKey(position));
    if (!row) throw new Error(`${positionKey(position)} isn't stored, so it can't be removed`);
    removed.push(await deleteMatch(tx, row));
  }
  const written = await saveProgression(tx, bracket, correction, { ...options, removed });
  return { written, removed };
}

/** Deletes one Match only if its version is still `row.version` (ADR-0001), like writeMatch. */
async function deleteMatch(tx: Tx, row: Match): Promise<Match> {
  const { count } = await tx.match.deleteMany({ where: { id: row.id, version: row.version } });
  if (count === 1) return row;
  const current = await tx.match.findUnique({ where: { id: row.id }, select: { version: true } });
  if (!current) throw new Error(`Match ${row.id} was deleted while it was being removed`);
  throw new StaleMatchVersionError(row.id, row.version, current.version);
}
