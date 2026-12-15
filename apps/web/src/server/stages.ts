import { type StageCheck } from "@tournamentarc/bracket-engine";
import {
  DEFAULT_TIE_BREAKERS,
  Prisma,
  type FirstToOverride,
  type Format,
  type Pool,
  type Stage,
  type TieBreaker,
} from "@tournamentarc/db";
import {
  bracketFormatOf,
  defineStagesInput,
  hasRoundRobin,
  type TournamentFormat,
  RESERVED_STAGE_SLUGS,
  uniqueSlugs,
  type DefineStagesInput,
} from "@tournamentarc/shared";
import { StagesBlockedError } from "./errors";
import { lockTournament, parseInput, requireDraft, type Db } from "./operation";
import { STAGE_SLUG_FALLBACK } from "./slugs";
import {
  checkSequenceStructure,
  runStageChecks,
  toEngineFormat,
  type AnyStageDefinition,
} from "./stage-checks";
import {
  bracketFormat,
  firstBracketStage,
  storedTournamentFormat,
  toEngineTieBreakers,
} from "./tournament-format";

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
 * Any sequence of Stages is accepted (stage-sequences spec §4): each Stage has its own Format, a round
 * robin Stage or an elimination one, and a Tournament's Format is read from them. Stages can be planned
 * before every Participant has registered, so only their structure has to be valid, whatever the number
 * of Participants (checkSequenceStructure). A broken structure is rejected with StagesBlockedError,
 * carrying the engine's problems, and nothing is saved. Problems that only come from the Participants
 * entered so far come back in `stageCheck`.
 *
 * A Stage's `format` left out is the Format of the Stage in that position now: round robin for a first
 * round robin Stage, otherwise the Bracket's. A round robin Stage has its `poolCount`, `qualifiersPerPool`
 * (every Stage but the last; its Cut is worked out as Pools × Qualifiers per Pool), `defaultFirstTo` and
 * `tieBreakers` (left out, they stay as they were, or the defaults for a new one); it has no First To
 * overrides. `Tournament.format` is written as the first Bracket's Format (spec §9).
 */
export async function defineStages(
  db: Db,
  actingUserId: string,
  input: DefineStagesInput,
): Promise<DefineStagesResult> {
  const { tournamentId, stages } = parseInput(defineStagesInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    const current = await tx.stage.findMany({
      where: { tournamentId },
      orderBy: { position: "asc" },
      select: { id: true, format: true, tieBreakers: true, roundNames: true },
    });
    if (current.length === 0) throw new Error(`Tournament ${tournamentId} has no Stages to redefine`);
    const legacyBracket = bracketFormat(current) ?? "SINGLE_ELIMINATION";

    const formats: Format[] = stages.map(
      (s, i) => s.format ?? (i === 0 && current[0]!.format === "ROUND_ROBIN" ? "ROUND_ROBIN" : legacyBracket),
    );
    const lastIndex = stages.length - 1;
    // A round robin Stage's Cut is worked out, so it's the one place a given Cut is ignored.
    const qualifiersOf = (s: (typeof stages)[number], i: number) =>
      i === lastIndex ? null : (s.qualifiersPerPool ?? null);
    const cutOf = (s: (typeof stages)[number], i: number): number | null => {
      if (formats[i] !== "ROUND_ROBIN") return s.cut;
      const q = qualifiersOf(s, i);
      return q === null ? null : s.poolCount * q;
    };
    const tieBreakers = (s: (typeof stages)[number], i: number): TieBreaker[] =>
      s.tieBreakers
        ? s.tieBreakers.map((t) => t)
        : current[i]?.format === "ROUND_ROBIN"
          ? current[i]!.tieBreakers
          : [...DEFAULT_TIE_BREAKERS];
    const definitions: AnyStageDefinition[] = stages.map((s, i) => {
      const format = formats[i]!;
      return format === "ROUND_ROBIN"
        ? {
            format: "roundRobin",
            pools: s.poolCount,
            qualifiersPerPool: qualifiersOf(s, i),
            firstTo: s.defaultFirstTo,
            tieBreakers: toEngineTieBreakers(tieBreakers(s, i)),
          }
        : {
            format: toEngineFormat(format),
            cut: s.cut,
            pools: s.poolCount,
            firstTo: s.defaultFirstTo,
            firstToOverrides: s.firstToOverrides,
          };
    });

    const structureCheck = checkSequenceStructure(definitions);
    if (structureCheck.blocked.length > 0) {
      throw new StagesBlockedError(structureCheck.blocked, structureCheck.warnings);
    }
    const stageCheck = await runStageChecks(tx, tournamentId, definitions);
    const slugs = uniqueSlugs(
      stages.map((s) => s.name),
      STAGE_SLUG_FALLBACK,
      RESERVED_STAGE_SLUGS,
    );

    // Overrides and Pools go with their Stage. The custom Round names stay with the first Bracket.
    const keptRoundNames = firstBracketStage(current)?.roundNames ?? null;
    await tx.stage.deleteMany({ where: { tournamentId } });
    const defined: DefinedStage[] = [];
    for (const [i, stage] of stages.entries()) {
      const format = formats[i]!;
      const isRoundRobin = format === "ROUND_ROBIN";
      defined.push(
        await tx.stage.create({
          data: {
            tournamentId,
            position: i + 1,
            name: stage.name,
            slug: slugs[i]!,
            format,
            cut: cutOf(stage, i),
            poolCount: stage.poolCount,
            defaultFirstTo: stage.defaultFirstTo,
            ...(isRoundRobin && {
              qualifiersPerPool: qualifiersOf(stage, i),
              tieBreakers: tieBreakers(stage, i),
            }),
            // A round robin Stage has no First To overrides (round robin spec §3.2).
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
    // `Tournament.format` is only written, in step with the Stages (spec §9); the Bracket's names move to its new first Stage.
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { format: storedTournamentFormat(defined) },
    });
    const bracketStage = firstBracketStage(defined);
    if (bracketStage && keptRoundNames !== null) {
      await tx.stage.update({
        where: { id: bracketStage.id },
        data: { roundNames: keptRoundNames as Prisma.InputJsonValue },
      });
    }

    return { stages: defined, structureCheck, stageCheck };
  });
}
