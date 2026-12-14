import { type StageCheck } from "@tournamentarc/bracket-engine";
import { DEFAULT_TIE_BREAKERS, type FirstToOverride, type Pool, type Stage } from "@tournamentarc/db";
import {
  bracketFormatOf,
  defineStagesInput,
  hasRoundRobin,
  type TournamentFormat,
  RESERVED_STAGE_SLUGS,
  uniqueSlugs,
  type DefineStagesInput,
} from "@tournamentarc/shared";
import { RuleViolationError, StagesBlockedError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db } from "./operation";
import { STAGE_SLUG_FALLBACK } from "./slugs";
import {
  checkRoundRobinStructure,
  checkStructure,
  runStageChecks,
  toEngineFormat,
  type AnyStageDefinition,
} from "./stage-checks";
import { bracketFormat, toEngineTieBreakers } from "./tournament-format";

/** The Stage every new Tournament starts with (createTournament). */
export const DEFAULT_STAGE_NAME = "Bracket";
export const DEFAULT_STAGE_SLUG = "bracket";
/** The round robin Stage of a new round robin Tournament (round-robin spec §3.1). */
export const ROUND_ROBIN_STAGE_NAME = "Pools";
export const ROUND_ROBIN_STAGE_SLUG = "pools";

/** What a new Stage is created with, apart from its Tournament and Pools. */
export type NewStage = Pick<
  Stage,
  | "position"
  | "name"
  | "slug"
  | "format"
  | "cut"
  | "poolCount"
  | "defaultFirstTo"
  | "qualifiersPerPool"
  | "tieBreakers"
>;

/**
 * The Stages a new Tournament of this Format starts with (round-robin spec §3.1): one Bracket Stage
 * with one Pool and no Cut for an elimination Format; for a round robin one, a first Stage "Pools" (1 Pool,
 * the Title's First To, the default Tie-breakers) and, in shape 2, a Stage "Bracket" after it.
 */
export function defaultStages(format: TournamentFormat, firstTo: number): NewStage[] {
  const bracket = bracketFormatOf(format);
  const bracketStage = (position: number): NewStage => ({
    position,
    name: DEFAULT_STAGE_NAME,
    slug: DEFAULT_STAGE_SLUG,
    format: bracket!,
    cut: null,
    poolCount: 1,
    defaultFirstTo: firstTo,
    qualifiersPerPool: null,
    tieBreakers: [],
  });
  if (!hasRoundRobin(format)) return [bracketStage(1)];
  const pools: NewStage = {
    position: 1,
    name: ROUND_ROBIN_STAGE_NAME,
    slug: ROUND_ROBIN_STAGE_SLUG,
    format: "ROUND_ROBIN",
    // Shape 2's Cut is Pools × Qualifiers per Pool: 2 from the 1 Pool to start with, the smallest Cut.
    cut: bracket ? 2 : null,
    poolCount: 1,
    defaultFirstTo: firstTo,
    qualifiersPerPool: bracket ? 2 : null,
    tieBreakers: [...DEFAULT_TIE_BREAKERS],
  };
  return bracket ? [pools, bracketStage(2)] : [pools];
}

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
 * valid under the Format of the Stages being replaced, whatever the number of Participants
 * (checkStructure, or checkRoundRobinStructure with a round robin first Stage). A broken structure is
 * rejected with StagesBlockedError, carrying the engine's problems, and nothing is saved. Problems that
 * only come from the Participants entered so far come back in `stageCheck`.
 *
 * Formats stay as they are: the Formats of the Stages being replaced decide them, so this never turns an
 * elimination Tournament into a round robin one (editTournamentSettings does). When Stage 1 is round
 * robin, its entry is the round robin Stage: its `poolCount`, `qualifiersPerPool` (a round robin Stage
 * with a Bracket after it only), `defaultFirstTo` and `tieBreakers` count (left out, they stay as they
 * were); it has no Cut (worked out as Pools × Qualifiers per Pool) and no First To overrides. A
 * round robin-only Tournament has exactly that one Stage.
 */
export async function defineStages(
  db: Db,
  actingUserId: string,
  input: DefineStagesInput,
): Promise<DefineStagesResult> {
  const { tournamentId, stages } = parseInput(defineStagesInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    // A Tournament always has a Stage, so the Format is the one they have now. Every new Stage keeps it.
    const current = await tx.stage.findMany({
      where: { tournamentId },
      orderBy: { position: "asc" },
      select: { format: true, tieBreakers: true },
    });
    const roundRobin = current[0]?.format === "ROUND_ROBIN";
    const format = bracketFormat(current);
    if (!roundRobin && !format) throw new Error(`Tournament ${tournamentId} has no Stages to redefine`);

    if (roundRobin && !format && stages.length !== 1) {
      throw new RuleViolationError(
        "STAGES_BLOCKED",
        "A round robin-only Tournament has exactly one Stage. Change its Format to add a Bracket.",
      );
    }
    if (roundRobin && format && stages.length < 2) {
      throw new RuleViolationError(
        "STAGES_BLOCKED",
        "The Stages after the round robin Stage make up the Bracket: it needs at least one.",
      );
    }

    // The round robin Stage's Cut is worked out, so it's the one place a given Cut is ignored.
    const qualifiersOf = (s: (typeof stages)[number]) => (format ? (s.qualifiersPerPool ?? null) : null);
    const cutOf = (s: (typeof stages)[number], i: number): number | null => {
      if (!(roundRobin && i === 0)) return s.cut;
      const q = qualifiersOf(s);
      return q === null ? null : s.poolCount * q;
    };
    const tieBreakers = (s: (typeof stages)[number]) =>
      s.tieBreakers ? s.tieBreakers.map((t) => t) : (current[0]?.tieBreakers ?? [...DEFAULT_TIE_BREAKERS]);
    const definitions: AnyStageDefinition[] = stages.map((s, i) =>
      roundRobin && i === 0
        ? {
            format: "roundRobin",
            pools: s.poolCount,
            qualifiersPerPool: qualifiersOf(s),
            firstTo: s.defaultFirstTo,
            tieBreakers: toEngineTieBreakers(tieBreakers(s)),
          }
        : {
            format: toEngineFormat(format!),
            cut: s.cut,
            pools: s.poolCount,
            firstTo: s.defaultFirstTo,
            firstToOverrides: s.firstToOverrides,
          },
    );

    const structureCheck = roundRobin
      ? checkRoundRobinStructure(definitions)
      : checkStructure(format!, definitions as Parameters<typeof checkStructure>[1]);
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
      const isRoundRobin = roundRobin && i === 0;
      defined.push(
        await tx.stage.create({
          data: {
            tournamentId,
            position: i + 1,
            name: stage.name,
            slug: slugs[i]!,
            format: isRoundRobin ? "ROUND_ROBIN" : format!,
            cut: cutOf(stage, i),
            poolCount: stage.poolCount,
            defaultFirstTo: stage.defaultFirstTo,
            ...(isRoundRobin && {
              qualifiersPerPool: qualifiersOf(stage),
              tieBreakers: tieBreakers(stage),
            }),
            // A round robin Stage has no First To overrides (spec §3.2).
            firstToOverrides: { create: isRoundRobin ? [] : stage.firstToOverrides },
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
