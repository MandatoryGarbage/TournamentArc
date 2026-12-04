import type { MatchPosition, RunningTournament } from "@tournamentarc/bracket-engine";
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
  /** Layout, Grand Finals Reset setting and DQs from the Tournament, in the engine's terms (Seeds). */
  running: RunningTournament;
  /** Every stored Match, in Bracket order (side, round, position). */
  matches: LiveMatch[];
  /** Participant id → stored Seed, for every seeded Participant. The engine names Participants by Seed. */
  seeds: Record<string, number>;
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

/** Key into `BracketSnapshot.roundNames`: the stored side and Round number. */
export const snapshotRoundKey = (side: LiveMatch["side"], round: number): string => `${side}:${round}`;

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
  position: MatchPosition;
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
}) => Promise<{ ok: true; value: QueuedReportResponse } | { ok: false; error: OperationFailure }>;
