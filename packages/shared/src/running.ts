import { z } from "zod";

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

/** Correction preview (spec §3.3): a read, so it takes no version. */
export const correctionPreviewInput = z.object({ tournamentId: id, matchId: id });
export type CorrectionPreviewInput = z.input<typeof correctionPreviewInput>;

/** A Match's corrected result: a played result with a Score, or a DQ of one of its Participants. */
export const correctedResult = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("PLAYED"), scoreA: games, scoreB: games }),
  z.object({ outcome: z.literal("DQ"), dqParticipantId: id }),
]);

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
