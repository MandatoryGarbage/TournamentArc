/**
 * The layout of a Tournament that is any sequence of Stages (spec stage-sequences §2.1, §10): each
 * round robin Stage and each Bracket laid out from its own entering Participants.
 *
 * Every segment is laid out in its own Seeds, which are the Seeds of the Stage (spec §3): the stored
 * Tournament Seeds in the first segment, Entry Seeds 1…n in every later one, n being the Cut of the
 * Stage before. `resolveSequence` maps them back to Tournament Seeds once the Qualifiers are known.
 */
import { snakePools } from "./round-robin";
import {
  checkStageSequence,
  stageCut,
  stageSegments,
  type EliminationStageDefinition,
  type RoundRobinStageDefinition,
  type SequenceStageDefinition,
  type StageSequenceInput,
} from "./stage-sequence";
import { tournamentLayout, type Format, type StageProblem, type TournamentLayout } from "./stages";

interface SegmentBase {
  /** The segment's place in the sequence, from 0. */
  index: number;
  /** The Stages in it, as numbers from 1 in the sequence. */
  stages: number[];
  startsTournament: boolean;
  /** Whether it plays to the end of the Tournament. Otherwise it hands over at the Cut of its last Stage. */
  endsTournament: boolean;
  /**
   * The Seeds entering it, ascending: the stored Seeds in the first segment, Entry Seeds 1…n
   * (n being the Cut of the Stage before) in every later one. Vacant Entry Seeds are included: which
   * they are is only known from results (see `resolveSequence`).
   */
  seeds: number[];
}

/** A Bracket: a run of elimination Stages with one Format, laid out from its entering Participants. */
export interface BracketSegmentLayout extends SegmentBase {
  kind: "bracket";
  format: Format;
  /**
   * Its layout, with its Stages numbered from 1 within the Bracket (`stages[0]` here is
   * `layout.stages[0]`'s Stage). A Bracket that hands over has Qualifiers in its last Stage and
   * holds only the Matches played up to that Cut (see `TournamentInput.continues`).
   */
  layout: TournamentLayout;
  definitions: EliminationStageDefinition[];
}

/** A round robin Stage laid out from its entering Participants. */
export interface RoundRobinSegmentLayout extends SegmentBase {
  kind: "roundRobin";
  /** The Stage's number in the sequence, from 1. */
  stage: number;
  definition: RoundRobinStageDefinition;
  /**
   * Each Pool's Seeds, Pool 1 first, as `snakePools` returns them. In a segment after a hand-over
   * these hold every Entry Seed 1…n; the vacant ones are left out when the Stage starts
   * (`entryPools`).
   */
  pools: number[][];
}

export type SegmentLayout = BracketSegmentLayout | RoundRobinSegmentLayout;

export interface SequenceLayout {
  stages: readonly SequenceStageDefinition[];
  segments: SegmentLayout[];
}

export type SequenceLayoutResult =
  | { status: "ok"; layout: SequenceLayout; warnings: StageProblem[] }
  | { status: "blocked"; blocked: StageProblem[]; warnings: StageProblem[] };

/**
 * Lays out every round robin Stage and every Bracket of the sequence, each from its own entering
 * Participants (a Bracket that doesn't start the Tournament holds the Cut of the Stage before as
 * Entry Seeds 1…Cut). When `checkStageSequence` blocks the Stages, the problems come back instead.
 */
export function sequenceLayout(input: StageSequenceInput): SequenceLayoutResult {
  const check = checkStageSequence(input);
  if (check.blocked.length > 0) {
    return { status: "blocked", blocked: check.blocked, warnings: check.warnings };
  }
  const { stages } = input;
  let seeds = [...input.seeds].sort((a, b) => a - b);
  const segments: SegmentLayout[] = [];
  stageSegments(stages).forEach((segment, index) => {
    const base = {
      index,
      stages: segment.stages,
      startsTournament: segment.startsTournament,
      endsTournament: segment.endsTournament,
      seeds,
    };
    const lastDefinition = stages[segment.stages[segment.stages.length - 1]! - 1]!;
    if (segment.kind === "roundRobin") {
      const definition = lastDefinition as RoundRobinStageDefinition;
      segments.push({
        ...base,
        kind: "roundRobin",
        stage: segment.stages[0]!,
        definition,
        pools: snakePools(seeds, definition.pools),
      });
    } else {
      const definitions = segment.stages.map((n) => stages[n - 1] as EliminationStageDefinition);
      const result = tournamentLayout({
        format: segment.format as Format,
        seeds,
        stages: definitions,
        continues: !segment.endsTournament,
      });
      // Checked above, so this can't be blocked.
      if (result.status !== "ok") throw new Error("A checked Bracket can't be blocked");
      segments.push({
        ...base,
        kind: "bracket",
        format: segment.format as Format,
        layout: result.layout,
        definitions,
      });
    }
    // The Cut of this segment's last Stage enters the next one, as Entry Seeds 1…Cut.
    const cut = stageCut(lastDefinition);
    if (cut !== null) seeds = Array.from({ length: cut }, (_, i) => i + 1);
  });
  return { status: "ok", layout: { stages, segments }, warnings: check.warnings };
}

/** The segment holding Stage `stage` (from 1 in the sequence), and its number within the Bracket if it's one (from 1). */
export function segmentOfStage(
  layout: SequenceLayout,
  stage: number,
): { segment: SegmentLayout; stageInSegment: number } | null {
  for (const segment of layout.segments) {
    const at = segment.stages.indexOf(stage);
    if (at >= 0) return { segment, stageInSegment: at + 1 };
  }
  return null;
}
