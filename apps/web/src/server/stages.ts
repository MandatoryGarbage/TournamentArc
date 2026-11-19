import type { StageCheck } from "@tournamentarc/bracket-engine";
import type { FirstToOverride, Pool, Stage } from "@tournamentarc/db";
import { defineStagesInput, type DefineStagesInput } from "@tournamentarc/shared";
import { StagesBlockedError, StageWarningsNotAcceptedError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db } from "./operation";
import { runStageChecks } from "./stage-checks";

export type DefinedStage = Stage & { firstToOverrides: FirstToOverride[]; pools: Pool[] };

export interface DefineStagesResult {
  /** In play order, each with its First To overrides (smallest Top first) and its Pools. */
  stages: DefinedStage[];
  /** The Stage checks (spec §4.1). Nothing is blocked; any warnings were accepted. */
  stageCheck: StageCheck;
}

/**
 * Admin only, while in Draft. Replaces every Stage with the given list, in play order, and creates
 * each Stage's Pools (numbered from 1).
 *
 * The Stages have to pass the checks in spec §4.1 against the current Format and Participants.
 * Blocked Stages are rejected with StagesBlockedError, carrying the engine's problems (and any warnings). Warnings are
 * rejected with StageWarningsNotAcceptedError unless `acceptWarnings` is set. Either way nothing is
 * saved.
 */
export async function defineStages(
  db: Db,
  actingUserId: string,
  input: DefineStagesInput,
): Promise<DefineStagesResult> {
  const { tournamentId, stages, acceptWarnings } = parseInput(defineStagesInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    const stageCheck = await runStageChecks(
      tx,
      tournamentId,
      stages.map((s) => ({
        cut: s.cut,
        pools: s.poolCount,
        firstTo: s.defaultFirstTo,
        firstToOverrides: s.firstToOverrides,
      })),
    );
    if (stageCheck.blocked.length > 0) throw new StagesBlockedError(stageCheck.blocked, stageCheck.warnings);
    if (stageCheck.warnings.length > 0 && !acceptWarnings) {
      throw new StageWarningsNotAcceptedError(stageCheck.warnings);
    }

    // Overrides and Pools go with their Stage.
    await tx.stage.deleteMany({ where: { tournamentId } });
    const defined: DefinedStage[] = [];
    for (const [i, stage] of stages.entries()) {
      defined.push(
        await tx.stage.create({
          data: {
            tournamentId,
            position: i + 1,
            name: stage.name,
            cut: stage.cut,
            poolCount: stage.poolCount,
            defaultFirstTo: stage.defaultFirstTo,
            firstToOverrides: { create: stage.firstToOverrides },
            pools: { create: Array.from({ length: stage.poolCount }, (_, p) => ({ number: p + 1 })) },
          },
          include: {
            firstToOverrides: { orderBy: { top: "asc" } },
            pools: { orderBy: { number: "asc" } },
          },
        }),
      );
    }

    return { stages: defined, stageCheck };
  });
}
