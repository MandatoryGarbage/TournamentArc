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
