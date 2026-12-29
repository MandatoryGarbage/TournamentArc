import { z } from "zod";

/** Socket.IO room name for everyone watching one tournament. */
export function tournamentRoom(tournamentId: string): string {
  return `tournament:${tournamentId}`;
}

/** Sent by a client to start receiving a tournament's live updates. */
export const joinTournamentPayload = z.object({
  tournamentId: z.string().min(1),
});
export type JoinTournamentPayload = z.infer<typeof joinTournamentPayload>;

// Live-update events (docs/specs/tournament-core.md §3.4, ADR-0001 "Live-update flow"). The web app
// publishes each one to `liveUpdatesChannel` in Redis after its transaction commits. The realtime
// service validates it with `liveUpdateEvent` and emits it to `tournamentRoom(tournamentId)` under
// its `type` as the Socket.IO event name. Rooms are public, so events carry no User ids.

/** The Redis channel the web app publishes live-update events to, one JSON event per message. */
export const liveUpdatesChannel = "tournamentarc:live-updates";

const id = z.string().min(1);
const timestamp = z.iso.datetime();

/** A Match as live updates carry it. */
export const liveMatch = z.object({
  id,
  poolId: id,
  /** ROUND_ROBIN Matches are identified by their Pool (`poolId`), Round and position instead. */
  side: z.enum(["WINNERS", "LOSERS", "GRAND_FINALS", "ROUND_ROBIN"]),
  round: z.number().int(),
  position: z.number().int(),
  participantAId: id.nullable(),
  participantBId: id.nullable(),
  status: z.enum(["PENDING", "READY", "IN_PROGRESS", "COMPLETED"]),
  firstTo: z.number().int().positive(),
  winnerId: id.nullable(),
  outcome: z.enum(["PLAYED", "DQ"]).nullable(),
  scoreA: z.number().int().nonnegative().nullable(),
  scoreB: z.number().int().nonnegative().nullable(),
  dqParticipantId: id.nullable(),
  reportedAt: timestamp.nullable(),
  /**
   * The Match's optimistic-locking version (ADR-0001). Events from different operations can arrive
   * out of order, so a client keeps whichever copy of a Match has the highest version.
   */
  version: z.number().int().nonnegative(),
});
export type LiveMatch = z.infer<typeof liveMatch>;

/** A Stage as live updates carry it. */
export const liveStage = z.object({
  id,
  position: z.number().int().positive(),
  name: z.string(),
  status: z.enum(["DRAFT", "STARTED", "COMPLETED"]),
});
export type LiveStage = z.infer<typeof liveStage>;

/** A Participant as live updates carry it. */
export const liveParticipant = z.object({
  id,
  entryName: z.string(),
  seed: z.number().int().positive().nullable(),
  /** When they were DQ'd from the Tournament, or null if they aren't. */
  tournamentDqAt: timestamp.nullable(),
});
export type LiveParticipant = z.infer<typeof liveParticipant>;

/**
 * A Match's Participants, status or result changed. A correction emits one for every Match it
 * affected. `removed` is set when the Match no longer exists: Grand Finals Reset, once a correction
 * means Grand Finals no longer calls for it. `match` is then the Match as it was, at the version a
 * client already has, so a removal applies whatever the version.
 */
export const matchUpdatedEvent = z.object({
  type: z.literal("match.updated"),
  tournamentId: id,
  match: liveMatch,
  removed: z.boolean(),
});

/**
 * A Pool's Qualifiers are known: in a round robin Pool, its last Match is Completed. A correction that
 * changes the Qualifiers while the Pool stays complete emits no new `pool.completed`, only
 * `match.updated` (round-robin spec §4.7).
 */
export const poolCompletedEvent = z.object({
  type: z.literal("pool.completed"),
  tournamentId: id,
  poolId: id,
});

/** A Stage started. Its Matches follow as `match.updated` events. */
export const stageStartedEvent = z.object({
  type: z.literal("stage.started"),
  tournamentId: id,
  stage: liveStage,
});

/** Every Pool in a Stage is complete. */
export const stageCompletedEvent = z.object({
  type: z.literal("stage.completed"),
  tournamentId: id,
  stage: liveStage,
});

/** The Tournament's last Stage completed. */
export const tournamentCompletedEvent = z.object({
  type: z.literal("tournament.completed"),
  tournamentId: id,
});

/** A correction (or an undone DQ) made a completed Pool incomplete again: it is Started once more. */
export const poolReopenedEvent = z.object({
  type: z.literal("pool.reopened"),
  tournamentId: id,
  poolId: id,
});

/** A completed Stage is Started again. `stage.status` is STARTED. */
export const stageReopenedEvent = z.object({
  type: z.literal("stage.reopened"),
  tournamentId: id,
  stage: liveStage,
});

/** The completed Tournament is Started again. */
export const tournamentReopenedEvent = z.object({
  type: z.literal("tournament.reopened"),
  tournamentId: id,
});

/** DQ from the Tournament was applied to a Participant, or undone. */
export const participantUpdatedEvent = z.object({
  type: z.literal("participant.updated"),
  tournamentId: id,
  participant: liveParticipant,
});

/** A setting that changes how a running Tournament is shown changed: its "Name Rounds from". */
export const tournamentUpdatedEvent = z.object({
  type: z.literal("tournament.updated"),
  tournamentId: id,
  nameRoundsFrom: z.enum(["TOP_8", "TOP_16", "TOP_32", "OFF"]),
});

/**
 * The Tournament's Participants, or check-in, changed: one was added, removed or checked in, or check-in
 * was turned on, off, opened or closed. The Participants screen and the Projected Bracket are derived on
 * the server, so like the other events this one only says the page is stale.
 */
export const participantsChangedEvent = z.object({
  type: z.literal("participants.changed"),
  tournamentId: id,
});

/**
 * An Admin reset the Tournament to Draft: every Match, result, DQ and Placement is gone, and every
 * Stage is in Draft. Queued reports made before it are discarded.
 */
export const tournamentResetEvent = z.object({
  type: z.literal("tournament.reset"),
  tournamentId: id,
});

export const liveUpdateEvent = z.discriminatedUnion("type", [
  matchUpdatedEvent,
  poolCompletedEvent,
  stageStartedEvent,
  stageCompletedEvent,
  tournamentCompletedEvent,
  poolReopenedEvent,
  stageReopenedEvent,
  tournamentReopenedEvent,
  participantUpdatedEvent,
  tournamentUpdatedEvent,
  participantsChangedEvent,
  tournamentResetEvent,
]);
export type LiveUpdateEvent = z.infer<typeof liveUpdateEvent>;
export type LiveUpdateEventType = LiveUpdateEvent["type"];
