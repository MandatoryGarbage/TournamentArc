import type { Match, Participant, Stage } from "@tournamentarc/db";
import {
  liveUpdatesChannel,
  type LiveMatch,
  type LiveParticipant,
  type LiveStage,
  type LiveUpdateEvent,
} from "@tournamentarc/shared";
import { createClient } from "redis";
import type { CorrectResultResult } from "./corrections";
import type { DqFromTournamentResult, UndoDqFromTournamentResult } from "./dq-from-tournament";
import type { ReportResultResult } from "./matches";
import type { StartStageResult } from "./start-stage";
import { bracketSide } from "./tournament-format";

// Live-update events (spec §3.4, ADR-0001 "Live-update flow"). An operation that changes a running
// Tournament commits its transaction, then publishes the events its result lists to Redis, where
// apps/realtime picks them up and emits them to the Tournament's room.
//
// Publishing only after `db.$transaction` resolves means nothing is published for a transaction
// that rolled back. A failed publish never fails the operation: its changes are already committed,
// so the failure is logged and clients catch up on their next read.

export interface LiveUpdatePublisher {
  publish(events: readonly LiveUpdateEvent[]): Promise<void>;
}

/** Publishes an operation's events once its transaction has committed. Never throws. */
export async function publishAfterCommit(
  publisher: LiveUpdatePublisher,
  events: readonly LiveUpdateEvent[],
): Promise<void> {
  if (events.length === 0) return;
  try {
    await publisher.publish(events);
  } catch (error) {
    const types = [...new Set(events.map((e) => e.type))].join(", ");
    console.error(
      `Live updates for Tournament ${events[0]!.tournamentId} weren't published (${types})`,
      error,
    );
  }
}

/** After a failed connect, publishes fail at once for this long instead of waiting on Redis. */
const retryConnectAfterMs = 5_000;

/**
 * Publishes to `liveUpdatesChannel` in Redis, one JSON event per message, in order. Connects on the
 * first publish. While Redis is unreachable, a publish fails within about a second rather than
 * queueing or holding up the operation, and after a failed connect it fails at once for a few
 * seconds before trying again.
 */
export function redisPublisher(url: string): LiveUpdatePublisher & { close(): Promise<void> } {
  let connecting: Promise<RedisClient | undefined> | undefined;
  let retryAt = 0;

  async function connect(): Promise<RedisClient> {
    const client = newClient(url);
    client.on("error", (error: unknown) => console.error("Redis live-update publisher:", error));
    await client.connect();
    // Never keep a process alive just for this connection.
    client.unref();
    return client;
  }

  /** The open connection, or a new one. Calls are chained, so concurrent publishes share one. */
  function connection(): Promise<RedisClient | undefined> {
    const previous = connecting;
    connecting = (async () => {
      const current = await previous?.catch(() => undefined);
      if (current?.isOpen) return current;
      if (Date.now() < retryAt) return undefined;
      try {
        return await connect();
      } catch (error) {
        retryAt = Date.now() + retryConnectAfterMs;
        throw error;
      }
    })();
    return connecting;
  }

  return {
    async publish(events) {
      const client = await connection();
      if (!client) throw new Error("Redis is unreachable; not retrying yet");
      await Promise.all(events.map((event) => client.publish(liveUpdatesChannel, JSON.stringify(event))));
    },
    async close() {
      const current = await connecting?.catch(() => undefined);
      connecting = undefined;
      if (current?.isOpen) await current.close();
    },
  };
}

function newClient(url: string) {
  let ready = false;
  const client = createClient({
    url,
    disableOfflineQueue: true,
    socket: {
      connectTimeout: 1_000,
      // A connection that was working gets a few quick tries. A first connect gets none.
      reconnectStrategy: (retries, cause) => (!ready || retries >= 3 ? cause : 100 * 2 ** retries),
    },
  });
  client.on("ready", () => (ready = true));
  return client;
}
type RedisClient = ReturnType<typeof newClient>;

let defaultPublisher: LiveUpdatePublisher | undefined;

/** The publisher operations use unless given another: Redis at REDIS_URL (see .env.example). */
export function livePublisher(): LiveUpdatePublisher {
  defaultPublisher ??= redisPublisher(process.env.REDIS_URL ?? "redis://localhost:6379");
  return defaultPublisher;
}

// Mapping operation results to events. Each takes what the operation returned, never recomputing.

export function toLiveMatch(match: Match): LiveMatch {
  return {
    id: match.id,
    poolId: match.poolId,
    side: bracketSide(match.side),
    round: match.round,
    position: match.position,
    participantAId: match.participantAId,
    participantBId: match.participantBId,
    status: match.status,
    firstTo: match.firstTo,
    winnerId: match.winnerId,
    outcome: match.outcome,
    scoreA: match.scoreA,
    scoreB: match.scoreB,
    dqParticipantId: match.dqParticipantId,
    reportedAt: match.reportedAt?.toISOString() ?? null,
    version: match.version,
  };
}

function toLiveStage(stage: Stage): LiveStage {
  return { id: stage.id, position: stage.position, name: stage.name, status: stage.status };
}

function toLiveParticipant(participant: Participant): LiveParticipant {
  return {
    id: participant.id,
    entryName: participant.entryName,
    seed: participant.seed,
    tournamentDqAt: participant.tournamentDqAt?.toISOString() ?? null,
  };
}

function matchUpdated(tournamentId: string, matches: readonly Match[], removed = false): LiveUpdateEvent[] {
  // Round robin Matches have no Bracket side to carry yet: their live updates come with running Pools (#269).
  return matches
    .filter((m) => m.side !== "ROUND_ROBIN")
    .map((m) => ({ type: "match.updated", tournamentId, match: toLiveMatch(m), removed }));
}

function completions(
  tournamentId: string,
  result: Pick<ReportResultResult, "completedPoolIds" | "completedStages" | "tournamentCompleted">,
): LiveUpdateEvent[] {
  return [
    ...result.completedPoolIds.map((poolId): LiveUpdateEvent => ({
      type: "pool.completed",
      tournamentId,
      poolId,
    })),
    ...result.completedStages.map((stage): LiveUpdateEvent => ({
      type: "stage.completed",
      tournamentId,
      stage: toLiveStage(stage),
    })),
    ...(result.tournamentCompleted ? [{ type: "tournament.completed", tournamentId } as const] : []),
  ];
}

function reopenings(
  tournamentId: string,
  result: Pick<CorrectResultResult, "reopenedPoolIds" | "reopenedStages" | "tournamentReopened">,
): LiveUpdateEvent[] {
  return [
    ...result.reopenedPoolIds.map((poolId): LiveUpdateEvent => ({
      type: "pool.reopened",
      tournamentId,
      poolId,
    })),
    ...result.reopenedStages.map((stage): LiveUpdateEvent => ({
      type: "stage.reopened",
      tournamentId,
      stage: toLiveStage(stage),
    })),
    ...(result.tournamentReopened ? [{ type: "tournament.reopened", tournamentId } as const] : []),
  ];
}

function participantUpdated(tournamentId: string, participant: Participant): LiveUpdateEvent {
  return { type: "participant.updated", tournamentId, participant: toLiveParticipant(participant) };
}

/** Adding, removing and checking in Participants, and opening or closing check-in. */
export function participantsChangedEvents(tournamentId: string): LiveUpdateEvent[] {
  return [{ type: "participants.changed", tournamentId }];
}

export function startStageEvents(tournamentId: string, result: StartStageResult): LiveUpdateEvent[] {
  return [
    { type: "stage.started", tournamentId, stage: toLiveStage(result.stage) },
    ...matchUpdated(tournamentId, result.matches),
  ];
}

/** Call Match and Uncall Match. */
export function matchEvents(tournamentId: string, match: Match): LiveUpdateEvent[] {
  return matchUpdated(tournamentId, [match]);
}

/** Report result and DQ in a Match. */
export function reportResultEvents(tournamentId: string, result: ReportResultResult): LiveUpdateEvent[] {
  return [...matchUpdated(tournamentId, result.matches), ...completions(tournamentId, result)];
}

/** Correct result, including undoing a DQ in a Match: one `match.updated` per affected Match. */
export function correctResultEvents(tournamentId: string, result: CorrectResultResult): LiveUpdateEvent[] {
  return [
    ...matchUpdated(tournamentId, result.matches),
    ...matchUpdated(tournamentId, result.removedMatches, true),
    ...completions(tournamentId, result),
    ...reopenings(tournamentId, result),
  ];
}

export function dqFromTournamentEvents(
  tournamentId: string,
  result: DqFromTournamentResult,
): LiveUpdateEvent[] {
  return [
    participantUpdated(tournamentId, result.participant),
    ...matchUpdated(tournamentId, result.matches),
    ...completions(tournamentId, result),
  ];
}

export function undoDqFromTournamentEvents(
  tournamentId: string,
  result: UndoDqFromTournamentResult,
): LiveUpdateEvent[] {
  return [
    participantUpdated(tournamentId, result.participant),
    ...matchUpdated(tournamentId, result.matches),
    ...matchUpdated(tournamentId, result.removedMatches, true),
    ...completions(tournamentId, result),
    ...reopenings(tournamentId, result),
  ];
}
