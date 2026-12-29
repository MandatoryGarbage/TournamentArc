import { z } from "zod";
import { slug } from "./slugs";

// Inputs to the operations that run a Tournament (docs/specs/tournament-core.md §3.2).

const id = z.string().min(1);

export const startStageInput = z.object({
  tournamentId: id,
  stageId: id,
  /**
   * Stage 1 only: go ahead even though the Stage checks give warnings (spec §4.1 rule 6). Without
   * it, Start Stage refuses and says what the warnings are.
   */
  acceptWarnings: z.boolean().default(false),
});
export type StartStageInput = z.input<typeof startStageInput>;

/**
 * The Match `version` the Organizer last saw (ADR-0001). An operation on a Match that has changed
 * since is rejected, so nobody acts on a Match they haven't seen the latest of.
 */
const version = z.number().int().nonnegative();
const games = z.number().int().nonnegative();

/**
 * Confirms clearing later Matches (spec §4.4): each Match at the version the Organizer saw in the
 * preview. Rejected unless they are exactly the Matches that would be cleared now, unchanged.
 */
const confirmedClears = z.array(z.object({ matchId: id, version })).optional();

/** Call Match (Ready → In Progress). */
export const callMatchInput = z.object({ tournamentId: id, matchId: id, version });
export type CallMatchInput = z.input<typeof callMatchInput>;

/** Report result with a Score (spec §4.3): the Games Participant A and Participant B each won. */
export const reportResultInput = z.object({
  tournamentId: id,
  matchId: id,
  version,
  scoreA: games,
  scoreB: games,
});
export type ReportResultInput = z.input<typeof reportResultInput>;

/** Uncall Match (In Progress → Ready) takes the same input as Call Match. */
export const uncallMatchInput = callMatchInput;
export type UncallMatchInput = CallMatchInput;

/** DQ in a Match (spec §4.5): completes the Match as a DQ loss for `dqParticipantId`, with no Score. */
export const dqInMatchInput = z.object({ tournamentId: id, matchId: id, version, dqParticipantId: id });
export type DqInMatchInput = z.input<typeof dqInMatchInput>;

/** A Match's corrected result: a played result with a Score, or a DQ of one of its Participants. */
export const correctedResult = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("PLAYED"), scoreA: games, scoreB: games }),
  z.object({ outcome: z.literal("DQ"), dqParticipantId: id }),
]);

/**
 * Correction preview (spec §3.3): a read, so it takes no version. In a round robin Pool it also takes
 * the corrected `result` being considered, to show how the Pool's Standings would change
 * (round-robin spec §4.5).
 */
export const correctionPreviewInput = z.object({
  tournamentId: id,
  matchId: id,
  result: correctedResult.optional(),
});
export type CorrectionPreviewInput = z.input<typeof correctionPreviewInput>;

/** Correct result (spec §4.4). */
export const correctResultInput = z.object({
  tournamentId: id,
  matchId: id,
  version,
  result: correctedResult,
  /**
   * Confirms a winner-changing correction: the later Matches it will clear, each at the version the
   * Organizer saw in the correction preview. Rejected unless they're exactly the Matches it would
   * clear now, unchanged. Not needed when the winner stays the same or nothing would be cleared.
   */
  confirmedClears,
});
export type CorrectResultInput = z.input<typeof correctResultInput>;

/**
 * DQ from the Tournament (spec §4.5), and its Undo preview: both act on a Participant, not on a
 * Match the Organizer saw, so they take no version.
 */
export const dqFromTournamentInput = z.object({ tournamentId: id, participantId: id });
export type DqFromTournamentInput = z.input<typeof dqFromTournamentInput>;

export const undoDqFromTournamentPreviewInput = dqFromTournamentInput;
export type UndoDqFromTournamentPreviewInput = DqFromTournamentInput;

/** Undo DQ from the Tournament (spec §4.5). */
export const undoDqFromTournamentInput = z.object({
  tournamentId: id,
  participantId: id,
  /**
   * Confirms the later Matches the Undo will clear, beyond the Participant's own DQ-decided ones,
   * each at the version the Organizer saw in the Undo preview, as for a winner-changing correction.
   * Rejected unless they're exactly the Matches it would clear now, unchanged. Not needed when it
   * clears nothing else.
   */
  confirmedClears,
});
export type UndoDqFromTournamentInput = z.input<typeof undoDqFromTournamentInput>;

/**
 * A result for a Match in a Stage that hasn't started (issue #274): it starts the Stage and records
 * the result. There's no stored Match yet, so `match` says which one the User saw, where it is and who
 * is in it. Rejected if the Stage has started since, or no longer has that Match with those
 * Participants and First To.
 */
export const reportUnstartedResultInput = z.object({
  tournamentId: id,
  stageId: id,
  match: z.object({
    poolId: id,
    side: z.enum(["WINNERS", "LOSERS", "GRAND_FINALS", "ROUND_ROBIN"]),
    round: z.number().int().positive(),
    position: z.number().int().positive(),
    participantAId: id,
    participantBId: id,
    firstTo: z.number().int().positive(),
  }),
  result: correctedResult,
});
export type ReportUnstartedResultInput = z.input<typeof reportUnstartedResultInput>;

/** A Match that would be Ready once its Stage started. No Match is stored until then. */
export interface UnstartedMatch {
  poolId: string;
  /** 1…number of Pools in the Stage. */
  poolNumber: number;
  poolLabel: string | null;
  side: "WINNERS" | "LOSERS" | "GRAND_FINALS" | "ROUND_ROBIN";
  round: number;
  roundName: string;
  /** The Match's place within its Round. */
  position: number;
  firstTo: number;
  participantA: MatchQueueParticipant;
  participantB: MatchQueueParticipant;
}

/**
 * The next Stage still in Draft, and whether recording a result can start it: with its Matches that
 * would be Ready, or why not.
 */
export type NextStage = {
  stageId: string;
  stageName: string;
  /** From 1, in play order. */
  stageNumber: number;
} & (
  | {
      status: "ready";
      matches: UnstartedMatch[];
      /** The Event it's in, which starting Stage 1 publishes too. */
      eventName: string | null;
      /** Stage 1 with check-in open: how many Participants haven't checked in. Otherwise 0. */
      notCheckedIn: number;
      /** The Bracket is built from the round robin Pools' Qualifiers when this Stage starts. */
      fromPools: boolean;
    }
  | {
      status: "notReady";
      reason: string;
      /** It's only waiting for the Stage before it to complete. */
      waiting: boolean;
    }
);

/** The Match queue (UI spec §6.1): a read, so it takes no version. `poolId` narrows it to one Pool. */
export const matchQueueInput = z.object({ tournamentId: id, poolId: id.optional() });
export type MatchQueueInput = z.input<typeof matchQueueInput>;

/** One Participant of a Match in the Match queue. */
export interface MatchQueueParticipant {
  participantId: string;
  entryName: string;
  seed: number;
}

/**
 * One row of the Match queue: a Ready or In Progress Match, with what the queue and the Score input
 * need. `version` is what Call, Uncall, Report result and DQ in a Match take (ADR-0001).
 */
export interface MatchQueueRow {
  matchId: string;
  version: number;
  status: "READY" | "IN_PROGRESS";
  /** When the Match was called. Set only while it's In Progress. */
  calledAt: Date | null;
  stageId: string;
  stageName: string;
  poolId: string;
  /** 1…number of Pools in the Stage. */
  poolNumber: number;
  poolLabel: string | null;
  side: "WINNERS" | "LOSERS" | "GRAND_FINALS" | "ROUND_ROBIN";
  round: number;
  /** The Round's name, such as "Winners Semis" or "Losers Round 3" (bracket-engine `roundName`). */
  roundName: string;
  /** The Match's place within its Round. */
  position: number;
  firstTo: number;
  participantA: MatchQueueParticipant;
  participantB: MatchQueueParticipant;
  /**
   * A Ready round robin Match: which of its Participants (ids) are playing another Match that's In
   * Progress, shown as "[Entry Name] is playing". The Match can still be called or reported (round
   * robin spec §4.2). Empty for any other Match.
   */
  busyParticipantIds: string[];
}

/** The Bracket snapshot (UI spec §6.9): a read of a whole Tournament's Bracket, so it takes no version. */
export const bracketSnapshotInput = z.object({ tournamentId: id });
export type BracketSnapshotInput = z.input<typeof bracketSnapshotInput>;

/** Offline reporting's fresh read of one Match (UI spec §6.9 "Sending"): no version either. */
export const readMatchInput = z.object({ tournamentId: id, matchId: id });
export type ReadMatchInput = z.input<typeof readMatchInput>;

/**
 * One Queued report as offline reporting sends it (UI spec §6.9): Report result or DQ in a Match,
 * with the Tournament's `slug` so the `manage` pages can be refreshed. The result is the same
 * shape a correction takes.
 */
export const sendQueuedReportInput = z.object({
  tournamentId: id,
  slug,
  matchId: id,
  version,
  result: correctedResult,
  /** The Tournament's reset count when the report was entered. Absent means 0. */
  resetCount: z.number().int().nonnegative().optional(),
});
export type SendQueuedReportInput = z.input<typeof sendQueuedReportInput>;

/** The Match panel (UI spec §6.4): a read of one Match, so it takes no version. */
export const matchPanelInput = z.object({
  tournamentId: id,
  matchId: id,
  /** The reset count of the copy the panel holds, so a Match that's gone can be told from a reset. */
  resetCount: z.number().int().nonnegative().optional(),
});
export type MatchPanelInput = z.input<typeof matchPanelInput>;

/** One side of a Match in the Match panel. `seed` is set once the Tournament's Seeds are. */
export interface MatchPanelParticipant {
  participantId: string;
  entryName: string;
  seed: number | null;
}

/**
 * Everything the Match panel shows about a Match, in any status. `version` is what Call, Uncall,
 * Report result and DQ in a Match take. A Pending Match may not have both Participants yet.
 */
export interface MatchPanelMatch {
  /** The Tournament's reset count, when it has been reset. */
  resetCount?: number;
  matchId: string;
  version: number;
  status: "PENDING" | "READY" | "IN_PROGRESS" | "COMPLETED";
  stageName: string;
  poolNumber: number;
  poolLabel: string | null;
  side: "WINNERS" | "LOSERS" | "GRAND_FINALS" | "ROUND_ROBIN";
  round: number;
  /** The Round's name, such as "Winners Semis" or "Losers Round 3" (bracket-engine `roundName`). */
  roundName: string;
  position: number;
  firstTo: number;
  participantA: MatchPanelParticipant | null;
  participantB: MatchPanelParticipant | null;
  /** Set when Completed. */
  result: {
    winnerId: string;
    outcome: "PLAYED" | "DQ";
    scoreA: number | null;
    scoreB: number | null;
    dqParticipantId: string | null;
  } | null;
}

/** The Participants page and the Participant panel (UI spec §6.6): reads, so they take no version. */
export const participantsListInput = z.object({ tournamentId: id });
export type ParticipantsListInput = z.input<typeof participantsListInput>;

/** One row of the Participants page. `seed` is null until Seeds are set. */
export interface ParticipantRow {
  participantId: string;
  entryName: string;
  seed: number | null;
  /** Whether they have been DQ'd from the Tournament. */
  dqFromTournament: boolean;
  /** Whether they have checked in (docs/specs/registration.md §6). Only meaningful with check-in on. */
  checkedIn: boolean;
}

/** The Participants page's check-in summary, for the "18 of 24 checked in" line and its controls. */
export interface CheckInSummary {
  /** The Tournament has check-in on. */
  enabled: boolean;
  /** Players can check themselves in right now. */
  open: boolean;
  checkedInCount: number;
  participantCount: number;
}

export const participantPanelInput = z.object({ tournamentId: id, participantId: id });
export type ParticipantPanelInput = z.input<typeof participantPanelInput>;

/** Everything the Participant panel shows. DQ from the Tournament needs `tournamentStatus` STARTED. */
export interface ParticipantPanelData extends Omit<ParticipantRow, "checkedIn"> {
  tournamentStatus: "DRAFT" | "STARTED" | "COMPLETED";
  /** When they were DQ'd from the Tournament (ISO), if they were. */
  dqAt: string | null;
}

/** A Match as the Undo preview lists it: who played, where it sits and what its result is. */
export interface UndoPreviewMatch {
  matchId: string;
  version: number;
  stageName: string;
  poolLabel: string | null;
  poolNumber: number;
  side: "WINNERS" | "LOSERS" | "GRAND_FINALS" | "ROUND_ROBIN";
  round: number;
  /** The Round's name, such as "Winners Semis" or "Losers Round 3" (bracket-engine `roundName`). */
  roundName: string;
  participantA: string | null;
  participantB: string | null;
  /** The current result in words, or null if it has none. */
  result: string | null;
}

/**
 * What Undo DQ from the Tournament would clear. `matches` are the Participant's own DQ-decided
 * Matches, `clears` the later Matches that clearing them would clear as well (confirm with these and
 * their versions), and `blockedBy` those of `clears` in a later Stage that has already started: when
 * there are any, the Undo is refused.
 */
export interface UndoDqPreview {
  matches: UndoPreviewMatch[];
  clears: UndoPreviewMatch[];
  blockedBy: UndoPreviewMatch[];
}
