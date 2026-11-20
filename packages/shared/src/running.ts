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
