import type { MatchPosition, RoundRobinStage, RunningTournament } from "@tournamentarc/bracket-engine";
import type { LiveMatch } from "@tournamentarc/shared";
import type { LocalRejectionReason, OperationFailure } from "@/lib/operations/result";

// Offline reporting (ui-core spec §6.9, ADR-0003, CONTEXT.md "Queued report", "Provisional").
// The shared contract between the server snapshot, the pure queue core (projection, edits, replay)
// and the `manage` provider. Everything here is plain data that can cross from a Server Action to
// the browser.

/**
 * A snapshot of a started Tournament's full Bracket, as the server stores it. Fetched on entering
 * `manage` and replaced on every resync. The browser runs the bracket engine on it.
 */
export interface BracketSnapshot {
  tournamentId: string;
  /** How many times the Tournament has been reset. Absent means never. */
  resetCount?: number;
  /**
   * Layout, Grand Finals Reset setting and DQs from the Tournament, in the engine's terms (Seeds).
   * `null` while the first Stage is a round robin Stage (`roundRobin`): its Matches never chain, so
   * there's no Bracket to lay out (round-robin spec §4.6).
   */
  running: RunningTournament | null;
  /**
   * The Bracket these Matches are in: its first Stage's id (`Match.bracketId`). Positions repeat across
   * Brackets, so a Queued report is only matched by position within this one. `null` for a round robin
   * Stage. Absent in a snapshot made before Brackets were told apart, which means "the only Bracket".
   */
  bracketId?: string | null;
  /**
   * The round robin Stage (Stage 1) when it is one: Pools by Seed, First To, Tie-breakers and the
   * Participants DQ'd from the Tournament. Pool 1 is `stages[0].poolIds[0]`.
   */
  roundRobin: { stage: RoundRobinStage } | null;
  /** Every stored Match, in Bracket order (side, round, position); round robin Matches by Round, then position. */
  matches: LiveMatch[];
  /**
   * Participant id → the Seed the engine knows them by, for every seeded Participant. The engine names
   * Participants by Seed. With Pools before the Bracket these are the Qualifiers' Entry Seeds.
   */
  seeds: Record<string, number>;
  /**
   * The vacant Entry Seeds (round-robin spec §2.5, decision 19): nobody holds them, and they play as
   * Byes. `matches` has no Match against one, so the browser rebuilds those before running the engine
   * (`withVacantMatches`). Empty for every other Bracket.
   */
  vacant: number[];
  /** Stored Stage status, in play order. A Queued report never crosses a Stage boundary. */
  stages: { id: string; number: number; status: "DRAFT" | "STARTED" | "COMPLETED"; poolIds: string[] }[];
  /**
   * Display data, so the Match queue row and the Match panel can be drawn from the snapshot while
   * offline (and for a Match only a Queued report made Ready). Seeded Participants only.
   */
  participants: SnapshotParticipant[];
  pools: SnapshotPool[];
  /** The Round's name by `snapshotRoundKey(side, round)`, for every Round of the layout, Grand Finals Reset included. */
  roundNames: Record<string, string>;
}

export interface SnapshotParticipant {
  id: string;
  entryName: string;
  seed: number;
}

export interface SnapshotPool {
  id: string;
  /** From 1, within its Stage. */
  number: number;
  label: string | null;
  stageId: string;
  stageName: string;
}

/** Read in place of a snapshot when a reset Tournament has no Matches. */
export interface ResetMarker {
  resetCount: number;
}

/** Key into `BracketSnapshot.roundNames`: the stored side and Round number. */
export const snapshotRoundKey = (side: LiveMatch["side"], round: number): string => `${side}:${round}`;

/**
 * A Match's identity in the Tournament: its place in the Bracket, or for a round robin Match its
 * Pool (by id, as the browser has it), Round and position.
 */
export type QueuedPosition =
  MatchPosition | { side: "roundRobin"; poolId: string; round: number; position: number };

/** A result as an Organizer reports it, in database terms (Participant ids). */
export type QueuedResult =
  { outcome: "PLAYED"; scoreA: number; scoreB: number } | { outcome: "DQ"; dqParticipantId: string };

export type QueuedReportStatus =
  | "queued"
  | "sending"
  | "sent"
  | "conflict"
  /** Depends on a Conflict, directly or not. Held until that Conflict is resolved. */
  | "blocked"
  /** The User's access was removed. Shown until discarded. */
  | "notAllowed";

/** A result or DQ in a Match entered without a connection and not yet confirmed by the server. */
export interface QueuedReport {
  /** Client-generated, stable across edits. */
  id: string;
  /** Entry order; the queue is sent in this order. Strictly increasing. */
  seq: number;
  matchId: string;
  position: QueuedPosition;
  /**
   * The Bracket the Match is in when it was queued (`BracketSnapshot.bracketId`), so a report is never
   * matched to a same-position Match of another Bracket. Absent in a queue saved before Brackets were
   * told apart, which is read as "the snapshot's Bracket".
   */
  bracketId?: string | null;
  /** The snapshot's `resetCount` when the report was entered. Absent means 0. */
  resetCount?: number;
  /** The Match's two Participants when the report was entered. Sent only if the server still has them. */
  participantAId: string;
  participantBId: string;
  result: QueuedResult;
  status: QueuedReportStatus;
  /** For a Conflict: the server's message, or why it no longer fits (spec §6.7 notice). */
  conflictReason?: string;
  /** Set with `conflictReason` when the projection held the report: which check it failed, so a refused new report needs no message parsing. */
  rejection?: LocalRejectionReason;
}

/** What a queued-report Server Action returns: every Match the report wrote, with new versions. */
export interface QueuedReportResponse {
  matches: LiveMatch[];
}

/** The server send used by replay. Injected, so the replay logic stays pure and testable. */
export type SendQueuedReport = (input: {
  tournamentId: string;
  matchId: string;
  version: number;
  result: QueuedResult;
  resetCount?: number;
}) => Promise<{ ok: true; value: QueuedReportResponse } | { ok: false; error: OperationFailure }>;
