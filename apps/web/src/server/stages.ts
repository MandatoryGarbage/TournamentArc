import type { StageCheck } from "@tournamentarc/bracket-engine";
import type { FirstToOverride, Pool, Stage } from "@tournamentarc/db";
import {
  defineStagesInput,
  RESERVED_STAGE_SLUGS,
  uniqueSlugs,
  type DefineStagesInput,
} from "@tournamentarc/shared";
import { StagesBlockedError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db } from "./operation";
import { STAGE_SLUG_FALLBACK } from "./slugs";
import { checkStructure, runStageChecks } from "./stage-checks";
import { bracketFormat } from "./tournament-format";

/** The Stage every new Tournament starts with (createTournament). */
export const DEFAULT_STAGE_NAME = "Bracket";
export const DEFAULT_STAGE_SLUG = "bracket";

export type DefinedStage = Stage & { firstToOverrides: FirstToOverride[]; pools: Pool[] };

export interface DefineStagesResult {
  /** In play order, each with its First To overrides (smallest Top first) and its Pools. */
  stages: DefinedStage[];
  /**
   * The checks on the structure alone (checkStructure). Nothing is blocked, but there may be
   * warnings that hold for any number of Participants.
   */
  structureCheck: StageCheck;
  /**
   * The Stage checks (spec §4.1) for the Participants entered so far. These may be blocked, for
   * example by too few Participants: that doesn't stop the Stages being saved, but Start Stage needs
   * them to pass, and it's where the Admin accepts any warnings.
   */
  stageCheck: StageCheck;
}

/**
 * Admin only, while in Draft. Replaces every Stage with the given list, in play order, and creates
 * each Stage's Pools (numbered from 1). Each Stage gets a slug made from its name, unique within the
 * Tournament: two Stages named "Pools" get `pools` and `pools-2`. Since Stages can only be redefined in
 * Draft, their slugs are fixed once the Tournament starts.
 *
 * Stages can be planned before every Participant has registered, so only their structure has to be
 * valid under the Format of the Stages being replaced (they're all the same elimination Format until
 * round robin setup lands, #268), whatever the number of Participants (checkStructure). A broken
 * structure is rejected with StagesBlockedError, carrying the engine's problems, and nothing is
 * saved. Problems that only come from the Participants entered so far come back in `stageCheck`.
 */
export async function defineStages(
  db: Db,
  actingUserId: string,
  input: DefineStagesInput,
): Promise<DefineStagesResult> {
  const { tournamentId, stages } = parseInput(defineStagesInput, input);
  const definitions = stages.map((s) => ({
    cut: s.cut,
    pools: s.poolCount,
    firstTo: s.defaultFirstTo,
    firstToOverrides: s.firstToOverrides,
  }));

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    // A Tournament always has a Stage, so the Format is the one they have now. Every new Stage keeps it.
    const format = bracketFormat(
      await tx.stage.findMany({
        where: { tournamentId },
        orderBy: { position: "asc" },
        select: { format: true },
      }),
    );
    if (!format) throw new Error(`Tournament ${tournamentId} has no elimination Stages to redefine`);
    const structureCheck = checkStructure(format, definitions);
    if (structureCheck.blocked.length > 0) {
      throw new StagesBlockedError(structureCheck.blocked, structureCheck.warnings);
    }
    const stageCheck = await runStageChecks(tx, tournamentId, definitions);
    const slugs = uniqueSlugs(
      stages.map((s) => s.name),
      STAGE_SLUG_FALLBACK,
      RESERVED_STAGE_SLUGS,
    );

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
            slug: slugs[i]!,
            format,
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

    return { stages: defined, structureCheck, stageCheck };
  });
}
