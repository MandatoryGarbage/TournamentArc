import {
  roundRobinPlacements,
  roundRobinProgress,
  snakePools,
  type MatchResult,
  type RoundRobinMatchState,
  type RoundRobinPosition,
  type RoundRobinStage,
} from "@tournamentarc/bracket-engine";
import type { Match, MatchStatus, Stage } from "@tournamentarc/db";
import { seedMap, writeMatch, type SeedMap } from "./bracket-state";
import type { Tx } from "./operation";
import { toEngineTieBreakers } from "./tournament-format";

// The bridge between stored round robin Matches and the engine's round robin states (the round robin
// twin of bracket-state.ts). The engine names Participants by stored Seed and Matches by (Pool number,
// Round, position). The database names them by id, and Pools by id. Operations that run a round robin
// Pool (reporting, DQ, corrections) load a LoadedRoundRobin, hand its states to the engine and write
// the engine's changes back with saveRoundRobin.

/** A round robin Match's identity, as a string for lookups. */
export const roundRobinKey = (p: RoundRobinPosition): string => `${p.pool}:${p.round}:${p.position}`;

type RoundRobinColumns = Pick<
  Match,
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

/** A stored round robin Match as the engine sees it. `poolNumber` is its Pool's number within the Stage. */
export function toRoundRobinState(
  row: Pick<Match, "round" | "position" | "participantAId" | "participantBId" | "status" | "firstTo"> &
    Pick<Match, "winnerId" | "outcome" | "scoreA" | "scoreB" | "dqParticipantId">,
  poolNumber: number,
  seeds: SeedMap,
): RoundRobinMatchState {
  let result: MatchResult | null = null;
  if (row.status === "COMPLETED") {
    const winner = seeds.seedOf(row.winnerId!);
    result =
      row.outcome === "DQ"
        ? { outcome: "dq", winner, dq: seeds.seedOf(row.dqParticipantId!) }
        : { outcome: "played", winner, scoreA: row.scoreA!, scoreB: row.scoreB! };
  }
  // A round robin Match always has both Participants, and is never Pending.
  const status = row.status === "PENDING" ? "ready" : engineStatus[row.status];
  return {
    position: { pool: poolNumber, round: row.round, position: row.position },
    participantA: seeds.seedOf(row.participantAId!),
    participantB: seeds.seedOf(row.participantBId!),
    status,
    firstTo: row.firstTo,
    result,
  };
}

const engineStatus: Record<Exclude<MatchStatus, "PENDING">, RoundRobinMatchState["status"]> = {
  READY: "ready",
  IN_PROGRESS: "inProgress",
  COMPLETED: "completed",
};

/** The result columns of an engine state: all empty unless it's Completed. */
function resultColumns(state: RoundRobinMatchState, seeds: SeedMap) {
  const { result } = state;
  return {
    status:
      state.status === "completed"
        ? ("COMPLETED" as const)
        : state.status === "inProgress"
          ? ("IN_PROGRESS" as const)
          : ("READY" as const),
    winnerId: result ? seeds.participantIdOf(result.winner) : null,
    outcome: result ? (result.outcome === "dq" ? ("DQ" as const) : ("PLAYED" as const)) : null,
    scoreA: result?.outcome === "played" ? result.scoreA : null,
    scoreB: result?.outcome === "played" ? result.scoreB : null,
    dqParticipantId: result?.outcome === "dq" ? seeds.participantIdOf(result.dq) : null,
  } satisfies Partial<RoundRobinColumns>;
}

/** A Tournament's round robin Stage as stored, ready to hand to the engine. */
export interface LoadedRoundRobin {
  tournamentId: string;
  /** Pools, First To, Tie-breakers, Qualifiers per Pool and the Participants DQ'd from the Tournament. */
  stage: RoundRobinStage;
  /** The stored round robin Stage (Stage 1). */
  stageRow: Stage;
  /** Its Pool ids, Pool 1 first. */
  poolIds: string[];
  /** Whether no Stage follows it: a round robin-only Tournament, whose Standings are its Placements. */
  roundRobinOnly: boolean;
  /** Whether a Stage after it has started (shape 2): a Finish can no longer change. */
  laterStageStarted: boolean;
  /**
   * When the Bracket's first Stage started, or `null`. A Participant DQ'd from the Tournament after it
   * isn't in `stage.dqFromTournament`: the Finishes stay as they were, and the DQ applies in the Bracket.
   */
  bracketStartedAt: Date | null;
  /** Participant id ↔ stored Seed. */
  seeds: SeedMap;
  /** Every stored Match, as the engine sees it, in schedule order (Pool, Round, position). */
  matches: RoundRobinMatchState[];
  /** Each stored Match's row, by `roundRobinKey`. */
  rows: ReadonlyMap<string, Match>;
}

/**
 * Reads a started round robin Stage and its Matches, or `null` when the Tournament's first Stage isn't
 * round robin. Call it after lockTournament, in the same transaction, so nothing changes underneath.
 */
export async function loadRoundRobin(tx: Tx, tournamentId: string): Promise<LoadedRoundRobin | null> {
  const stages = await tx.stage.findMany({
    where: { tournamentId },
    orderBy: { position: "asc" },
    include: { pools: { orderBy: { number: "asc" } } },
  });
  const first = stages[0];
  if (!first || first.format !== "ROUND_ROBIN") return null;

  // One after another: a transaction has one connection, and pg warns about overlapping queries on it.
  const participants = await tx.participant.findMany({
    where: { tournamentId, seed: { not: null } },
    select: { id: true, entryName: true, seed: true, tournamentDqAt: true },
    orderBy: { seed: "asc" },
  });
  const rows = await tx.match.findMany({
    where: { tournamentId, side: "ROUND_ROBIN" },
    orderBy: [{ round: "asc" }, { position: "asc" }],
  });

  const seeds = seedMap(
    participants.map((p) => ({
      participantId: p.id,
      entryName: p.entryName,
      seed: p.seed!,
      seeded: true,
    })),
  );
  const poolNumber = new Map(first.pools.map((p) => [p.id, p.number]));
  const states = rows
    .map((row) => ({ row, state: toRoundRobinState(row, poolNumber.get(row.poolId)!, seeds) }))
    .sort(
      (a, b) =>
        a.state.position.pool - b.state.position.pool ||
        a.state.position.round - b.state.position.round ||
        a.state.position.position - b.state.position.position,
    );

  // Once the next Stage has started the Finishes are final (spec §4.5), so a Participant DQ'd after
  // that doesn't change the Standings: they're DQ'd in the Bracket instead (round-robin spec §4.4).
  const bracketStartedAt = stages.slice(1).find((s) => s.startedAt !== null)?.startedAt ?? null;
  const dqd = participants
    .filter(
      (p) => p.tournamentDqAt !== null && (bracketStartedAt === null || p.tournamentDqAt <= bracketStartedAt),
    )
    .sort((a, b) => a.tournamentDqAt!.getTime() - b.tournamentDqAt!.getTime() || a.id.localeCompare(b.id));

  return {
    tournamentId,
    stage: {
      pools: snakePools(
        participants.map((p) => p.seed!),
        first.poolCount,
      ),
      firstTo: first.defaultFirstTo,
      tieBreakers: toEngineTieBreakers(first.tieBreakers),
      qualifiersPerPool: first.qualifiersPerPool,
      dqFromTournament: dqd.map((p) => p.seed!),
    },
    stageRow: first,
    poolIds: first.pools.map((p) => p.id),
    roundRobinOnly: stages.length === 1,
    laterStageStarted: stages.slice(1).some((s) => s.status !== "DRAFT"),
    bracketStartedAt,
    seeds,
    matches: states.map((s) => s.state),
    rows: new Map(states.map((s) => [roundRobinKey(s.state.position), s.row])),
  };
}

export interface RoundRobinSaveOptions {
  /** The Match whose result a User just reported: recorded as reported by them. Others have no reporter. */
  reportedBy?: { position: RoundRobinPosition; userId: string };
}

/**
 * Writes the engine's changes back: updates every Match it changed, checking and incrementing its
 * version (ADR-0001). Returns the written rows in the engine's order.
 *
 * A Match given a new result gets `reportedAt` now, and no reporter unless it's `reportedBy`'s (a DQ
 * from the Tournament is applied automatically, so it has none, which is how its Undo finds it). A
 * Match whose result is unchanged keeps who reported it. A Match that's no longer Completed has its
 * whole result cleared.
 */
export async function saveRoundRobin(
  tx: Tx,
  loaded: LoadedRoundRobin,
  progression: { matches: readonly RoundRobinMatchState[]; updated: readonly RoundRobinPosition[] },
  options: RoundRobinSaveOptions = {},
): Promise<Match[]> {
  const now = new Date();
  const states = new Map(progression.matches.map((m) => [roundRobinKey(m.position), m]));
  const reportedKey = options.reportedBy && roundRobinKey(options.reportedBy.position);
  const written: Match[] = [];
  for (const position of progression.updated) {
    const key = roundRobinKey(position);
    const state = states.get(key);
    const row = loaded.rows.get(key);
    if (!state || !row) throw new Error(`Round robin Match ${key} isn't stored, so it can't be updated`);
    const columns = resultColumns(state, loaded.seeds);

    let reporting: { reportedById?: string | null; reportedAt?: Date | null };
    if (state.status !== "completed") reporting = { reportedById: null, reportedAt: null };
    else if (key === reportedKey) reporting = { reportedById: options.reportedBy!.userId, reportedAt: now };
    else {
      const same =
        row.status === "COMPLETED" &&
        (["winnerId", "outcome", "scoreA", "scoreB", "dqParticipantId"] as const).every(
          (column) => row[column] === columns[column],
        );
      reporting = same ? {} : { reportedById: null, reportedAt: now };
    }
    written.push(await writeMatch(tx, row, { ...columns, ...reporting }));
  }
  return written;
}

export interface RoundRobinCompletion {
  completedPoolIds: string[];
  completedStages: Stage[];
  tournamentCompleted: boolean;
  reopenedPoolIds: string[];
  reopenedStages: Stage[];
  tournamentReopened: boolean;
}

/**
 * Stores what a change completed or reopened (the round robin twin of saveCompletion and
 * saveReopening). Pool completion is derived, so only the Stage and the Tournament have a status to
 * update. A round robin-only Tournament completes with its one Stage, and goes back to Started if a
 * Pool reopens. Its Placements are kept in step whenever it was or is complete: stored when it
 * completes, deleted when it reopens, recomputed when a correction leaves it complete.
 */
export async function saveRoundRobinCompletion(
  tx: Tx,
  loaded: LoadedRoundRobin,
  before: readonly RoundRobinMatchState[],
  after: readonly RoundRobinMatchState[],
): Promise<RoundRobinCompletion> {
  const was = roundRobinProgress(loaded.stage, before);
  const now = roundRobinProgress(loaded.stage, after);
  const result: RoundRobinCompletion = {
    completedPoolIds: [],
    completedStages: [],
    tournamentCompleted: false,
    reopenedPoolIds: [],
    reopenedStages: [],
    tournamentReopened: false,
  };
  now.pools.forEach((pool, i) => {
    const id = loaded.poolIds[i]!;
    if (pool.complete && !was.pools[i]!.complete) result.completedPoolIds.push(id);
    if (!pool.complete && was.pools[i]!.complete) result.reopenedPoolIds.push(id);
  });

  if (now.complete && !was.complete) {
    const [completed] = await tx.stage.updateManyAndReturn({
      where: { id: loaded.stageRow.id, status: "STARTED" },
      data: { status: "COMPLETED" },
    });
    if (!completed) throw new Error(`${loaded.stageRow.name} completed but wasn't stored as Started`);
    result.completedStages.push(completed);
    if (loaded.roundRobinOnly) {
      const { count } = await tx.tournament.updateMany({
        where: { id: loaded.tournamentId, status: "STARTED" },
        data: { status: "COMPLETED" },
      });
      if (count === 0) {
        throw new Error(`Tournament ${loaded.tournamentId} completed but wasn't stored as Started`);
      }
      result.tournamentCompleted = true;
    }
  }
  if (was.complete && !now.complete) {
    const [reopened] = await tx.stage.updateManyAndReturn({
      where: { id: loaded.stageRow.id, status: "COMPLETED" },
      data: { status: "STARTED" },
    });
    if (!reopened) throw new Error(`${loaded.stageRow.name} was complete but wasn't stored as Completed`);
    result.reopenedStages.push(reopened);
    if (loaded.roundRobinOnly) {
      const { count } = await tx.tournament.updateMany({
        where: { id: loaded.tournamentId, status: "COMPLETED" },
        data: { status: "STARTED" },
      });
      if (count === 0) {
        throw new Error(`Tournament ${loaded.tournamentId} was complete but wasn't stored as Completed`);
      }
      result.tournamentReopened = true;
    }
  }

  if (loaded.roundRobinOnly && (was.complete || now.complete))
    await storeRoundRobinPlacements(tx, loaded, after);
  return result;
}

/**
 * Replaces a round robin-only Tournament's stored Placements with its Standings' (spec §5, shape 1):
 * none until its Pool completes. Participants who never played a Match get no row.
 */
export async function storeRoundRobinPlacements(
  tx: Tx,
  loaded: LoadedRoundRobin,
  matches: readonly RoundRobinMatchState[],
): Promise<void> {
  await tx.placement.deleteMany({ where: { participant: { tournamentId: loaded.tournamentId } } });
  const data = roundRobinPlacements(loaded.stage, matches).flatMap((p) =>
    p.placement === null
      ? []
      : [{ participantId: loaded.seeds.participantIdOf(p.seed), number: p.placement, byDq: p.byDq }],
  );
  if (data.length > 0) await tx.placement.createMany({ data });
}
