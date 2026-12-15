import type {
  BracketSide,
  MatchPosition,
  MatchResult,
  MatchState,
  MatchStatus,
  ReportedResult,
  RoundRobinMatchState,
} from "@tournamentarc/bracket-engine";
import type { LiveMatch } from "@tournamentarc/shared";
import type { QueuedPosition, QueuedResult } from "./types";

// The client-side twin of the server's `bracket-state.ts` (ADR-0003): stored Matches (Participant
// ids) to the engine's Match states (Seeds) and back. It is reimplemented here, not imported,
// because client code must not pull in server code. It only has to cover what a projection needs.

const engineSides: Record<Exclude<LiveMatch["side"], "ROUND_ROBIN">, BracketSide> = {
  WINNERS: "winners",
  LOSERS: "losers",
  GRAND_FINALS: "grandFinals",
};
const sides: Record<BracketSide, Exclude<LiveMatch["side"], "ROUND_ROBIN">> = {
  winners: "WINNERS",
  losers: "LOSERS",
  grandFinals: "GRAND_FINALS",
};
const engineStatuses: Record<LiveMatch["status"], MatchStatus> = {
  PENDING: "pending",
  READY: "ready",
  IN_PROGRESS: "inProgress",
  COMPLETED: "completed",
};
const statuses: Record<MatchStatus, LiveMatch["status"]> = {
  pending: "PENDING",
  ready: "READY",
  inProgress: "IN_PROGRESS",
  completed: "COMPLETED",
};

/** A Match's identity within the Tournament, as a string for lookups. */
export const positionKey = (p: QueuedPosition): string =>
  p.side === "roundRobin"
    ? `roundRobin:${p.poolId}:${p.round}:${p.position}`
    : `${p.side}:${p.round}:${p.position}`;

/** A stored Match's identity: its place in the Bracket, or its Pool, Round and position in a round robin Pool. */
export function queuedPosition(
  row: Pick<LiveMatch, "side" | "round" | "position" | "poolId">,
): QueuedPosition {
  if (row.side === "ROUND_ROBIN") {
    return { side: "roundRobin", poolId: row.poolId, round: row.round, position: row.position };
  }
  return { side: engineSides[row.side], round: row.round, position: row.position };
}

/** A stored Bracket Match's place in the Bracket. A round robin Match has none (`queuedPosition`). */
export function matchPosition(row: Pick<LiveMatch, "side" | "round" | "position">): MatchPosition {
  if (row.side === "ROUND_ROBIN") throw new Error("A round robin Match isn't in the Bracket");
  return { side: engineSides[row.side], round: row.round, position: row.position };
}

/** The key of a round robin state's Match, given its Pool's id (Pool 1 is `poolIds[0]`): the key `matchPosition` gives its row. */
export const roundRobinStateKey = (poolIds: readonly string[], state: RoundRobinMatchState): string =>
  positionKey({
    side: "roundRobin",
    poolId: poolIds[state.position.pool - 1]!,
    round: state.position.round,
    position: state.position.position,
  });

/** Participant id ↔ stored Seed. The engine names Participants by Seed. */
export interface SeedIndex {
  seedOf(participantId: string): number | undefined;
  idOf(seed: number): string;
}

export function seedIndex(seeds: Record<string, number>): SeedIndex {
  const ids = new Map(Object.entries(seeds).map(([id, seed]) => [seed, id]));
  return {
    seedOf: (id) => seeds[id],
    idOf(seed) {
      const id = ids.get(seed);
      if (id === undefined) throw new Error(`No Participant has Seed ${seed}`);
      return id;
    },
  };
}

function requireSeed(index: SeedIndex, id: string): number {
  const seed = index.seedOf(id);
  if (seed === undefined) throw new Error(`Participant ${id} isn't in this Tournament`);
  return seed;
}

/** The result a stored Match holds, as the engine sees it. */
function stateResult(row: LiveMatch, index: SeedIndex): MatchResult | null {
  if (row.status !== "COMPLETED") return null;
  const winner = requireSeed(index, row.winnerId!);
  return row.outcome === "DQ"
    ? { outcome: "dq", winner, dq: requireSeed(index, row.dqParticipantId!) }
    : { outcome: "played", winner, scoreA: row.scoreA!, scoreB: row.scoreB! };
}

/**
 * A stored round robin Match as the engine sees it. `poolNumber` is its Pool's number within the
 * Stage. A round robin Match is never Pending.
 */
export function toRoundRobinState(
  row: LiveMatch,
  poolNumber: number,
  index: SeedIndex,
): RoundRobinMatchState {
  return {
    position: { pool: poolNumber, round: row.round, position: row.position },
    participantA: requireSeed(index, row.participantAId!),
    participantB: requireSeed(index, row.participantBId!),
    status: row.status === "IN_PROGRESS" ? "inProgress" : row.status === "COMPLETED" ? "completed" : "ready",
    firstTo: row.firstTo,
    result: stateResult(row, index),
  };
}

/** A stored Bracket Match as the engine sees it. */
export function toMatchState(row: LiveMatch, index: SeedIndex): MatchState {
  const seed = (id: string | null) => (id === null ? null : requireSeed(index, id));
  const result = stateResult(row, index);
  if (row.side === "ROUND_ROBIN") throw new Error("A round robin Match isn't in the Bracket");
  return {
    position: { side: engineSides[row.side], round: row.round, position: row.position },
    participantA: seed(row.participantAId),
    participantB: seed(row.participantBId),
    status: engineStatuses[row.status],
    firstTo: row.firstTo,
    result,
  };
}

/**
 * The stored Match with the engine state's participants, status and result written over it.
 * Identity, Pool, First To and `version` stay: a projection never invents a new version.
 * `reportedAt` is cleared when the result is new, since nobody has reported it to the server.
 */
export function withState(
  base: LiveMatch,
  state: Pick<MatchState, "participantA" | "participantB" | "status" | "result">,
  index: SeedIndex,
): LiveMatch {
  const id = (seed: number | null) => (seed === null ? null : index.idOf(seed));
  const { result } = state;
  const changed = !sameResult(stateResult(base, index), result);
  return {
    ...base,
    participantAId: id(state.participantA),
    participantBId: id(state.participantB),
    status: statuses[state.status],
    winnerId: result ? id(result.winner) : null,
    outcome: result ? (result.outcome === "dq" ? "DQ" : "PLAYED") : null,
    scoreA: result?.outcome === "played" ? result.scoreA : null,
    scoreB: result?.outcome === "played" ? result.scoreB : null,
    dqParticipantId: result?.outcome === "dq" ? id(result.dq) : null,
    reportedAt: changed ? null : base.reportedAt,
  };
}

/** Grand Finals Reset can be created by a projection before the server has a row for it. */
const SYNTHETIC_PREFIX = "provisional:";
export const syntheticMatchId = (p: QueuedPosition): string => `${SYNTHETIC_PREFIX}${positionKey(p)}`;
export const isSyntheticMatchId = (id: string): boolean => id.startsWith(SYNTHETIC_PREFIX);

/** A Match the engine created that the snapshot has no row for, under its synthetic id. */
export function newMatch(state: MatchState, poolId: string, index: SeedIndex): LiveMatch {
  const blank: LiveMatch = {
    id: syntheticMatchId(state.position),
    poolId,
    side: sides[state.position.side],
    round: state.position.round,
    position: state.position.position,
    participantAId: null,
    participantBId: null,
    status: "PENDING",
    firstTo: state.firstTo,
    winnerId: null,
    outcome: null,
    scoreA: null,
    scoreB: null,
    dqParticipantId: null,
    reportedAt: null,
    version: 0,
  };
  return withState(blank, state, index);
}

export const sameResult = (a: MatchResult | null, b: MatchResult | null): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

export const sameState = (
  a: Pick<MatchState, "participantA" | "participantB" | "status" | "firstTo" | "result">,
  b: Pick<MatchState, "participantA" | "participantB" | "status" | "firstTo" | "result">,
): boolean =>
  a.participantA === b.participantA &&
  a.participantB === b.participantB &&
  a.status === b.status &&
  a.firstTo === b.firstTo &&
  sameResult(a.result, b.result);

/** A queued result in the engine's terms. Throws for a Participant that isn't in the Tournament. */
export function toReportedResult(result: QueuedResult, index: SeedIndex): ReportedResult {
  return result.outcome === "PLAYED"
    ? { outcome: "played", scoreA: result.scoreA, scoreB: result.scoreB }
    : { outcome: "dq", dq: requireSeed(index, result.dqParticipantId) };
}

/** The result a Completed stored Match holds, as a queued result would state it. */
export function resultOf(match: LiveMatch): QueuedResult | null {
  if (match.status !== "COMPLETED") return null;
  if (match.outcome === "DQ" && match.dqParticipantId) {
    return { outcome: "DQ", dqParticipantId: match.dqParticipantId };
  }
  if (match.outcome === "PLAYED" && match.scoreA !== null && match.scoreB !== null) {
    return { outcome: "PLAYED", scoreA: match.scoreA, scoreB: match.scoreB };
  }
  return null;
}

export function sameQueuedResult(a: QueuedResult, b: QueuedResult): boolean {
  if (a.outcome === "PLAYED") return b.outcome === "PLAYED" && a.scoreA === b.scoreA && a.scoreB === b.scoreB;
  return b.outcome === "DQ" && a.dqParticipantId === b.dqParticipantId;
}

/** The winner of a queued result between two Participants. */
export function winnerOfQueued(result: QueuedResult, participantAId: string, participantBId: string): string {
  if (result.outcome === "PLAYED") return result.scoreA > result.scoreB ? participantAId : participantBId;
  return result.dqParticipantId === participantAId ? participantBId : participantAId;
}

/** Keeps the highest `version` of each Match (the live-update rule) and adds Matches not held yet. */
export function mergeMatches(held: readonly LiveMatch[], incoming: readonly LiveMatch[]): LiveMatch[] {
  const byId = new Map(held.map((m) => [m.id, m]));
  const added: LiveMatch[] = [];
  for (const m of incoming) {
    const current = byId.get(m.id);
    if (!current) {
      byId.set(m.id, m);
      added.push(m);
    } else if (m.version > current.version) {
      byId.set(m.id, m);
    }
  }
  const merged = held.map((m) => byId.get(m.id)!);
  return added.length === 0 ? merged : [...merged, ...added].sort(bracketOrder);
}

const sideOrder: Record<LiveMatch["side"], number> = {
  ROUND_ROBIN: 0,
  WINNERS: 1,
  LOSERS: 2,
  GRAND_FINALS: 3,
};
/** Bracket order, as the server returns Matches: side, round, position. Round robin Matches go by Round, then Pool. */
export const bracketOrder = (a: LiveMatch, b: LiveMatch): number =>
  sideOrder[a.side] - sideOrder[b.side] ||
  a.round - b.round ||
  (a.side === "ROUND_ROBIN" ? a.poolId.localeCompare(b.poolId) : 0) ||
  a.position - b.position;

/**
 * Whether a Bracket (`undefined` when not told: a queue or snapshot from before Brackets were told apart,
 * which means "the only Bracket") is the snapshot's. Positions repeat across Brackets, so a report is
 * never matched by position to a Match of another Bracket.
 */
export function sameBracket(
  snapshot: { bracketId?: string | null },
  bracketId: string | null | undefined,
): boolean {
  return snapshot.bracketId === undefined || bracketId === undefined || snapshot.bracketId === bracketId;
}
