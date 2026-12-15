/**
 * Stage sequences (spec stage-sequences.md): a Tournament is any sequence of Stages, each round
 * robin, Single Elimination or Double Elimination. This file holds the Stage definitions, how a
 * sequence splits into round robin Stages and Brackets (§2.1), and the checks (§4.3). The rest of
 * the engine takes the same definitions: see `sequenceLayout` for laying them out. Everything here
 * is pure and framework-free.
 */
import { LONG_POOL_SIZE, MAX_POOL_SIZE, MIN_POOL_SIZE, poolSizes } from "./round-robin";
import { validTieBreakers, type TieBreaker } from "./round-robin-standings";
import { checkStages, type Format, type StageCheck, type StageDefinition, type StageProblem } from "./stages";

/** A round robin Stage as an Admin defines it. It can be anywhere in the sequence. */
export interface RoundRobinStageDefinition {
  format: "roundRobin";
  /** Number of Pools: any positive whole number, not only powers of two. The last Stage has 1. */
  pools: number;
  /** The same number from every Pool. `null` on the last Stage, which has no Cut. */
  qualifiersPerPool: number | null;
  /** Default First To for every Match: a round robin Stage has no overrides. */
  firstTo: number;
  /** In the Admin's order, ending with Seed. */
  tieBreakers: readonly TieBreaker[];
}

/** An elimination Stage, as `StageDefinition` with its Format. */
export type EliminationStageDefinition = StageDefinition & { format: Format };

/** One Stage of a sequence. */
export type SequenceStageDefinition = RoundRobinStageDefinition | EliminationStageDefinition;

export interface StageSequenceInput {
  /** Every Participant's stored Seed, as in `TournamentInput`. */
  seeds: readonly number[];
  /** The Stages in play order. */
  stages: readonly SequenceStageDefinition[];
}

/** A Stage's Format: a round robin Stage's own, or an elimination Format. */
export type StageFormat = SequenceStageDefinition["format"];

/**
 * A round robin Stage, or a **Bracket**: a run of consecutive elimination Stages with the same
 * Format (spec §2.1). Consecutive segments are joined by a hand-over (spec §2.2).
 */
export interface Segment {
  kind: "roundRobin" | "bracket";
  /** `roundRobin`, or the Bracket's elimination Format. */
  format: StageFormat;
  /** The Stages in it, as numbers from 1 in the sequence. A round robin Stage is a segment of one. */
  stages: number[];
  /** Whether it holds every Participant: it's the first segment. */
  startsTournament: boolean;
  /** Whether it holds the last Stage, so it plays to the end instead of handing over. */
  endsTournament: boolean;
}

/** How a sequence splits into round robin Stages and Brackets, in order. Doesn't check anything. */
export function stageSegments(stages: readonly SequenceStageDefinition[]): Segment[] {
  const segments: Segment[] = [];
  stages.forEach((stage, i) => {
    const previous = segments[segments.length - 1];
    if (previous && previous.kind === "bracket" && stage.format === previous.format) {
      previous.stages.push(i + 1);
    } else {
      segments.push({
        kind: stage.format === "roundRobin" ? "roundRobin" : "bracket",
        format: stage.format,
        stages: [i + 1],
        startsTournament: i === 0,
        endsTournament: false,
      });
    }
  });
  const last = segments[segments.length - 1];
  if (last) last.endsTournament = true;
  return segments;
}

/**
 * The Tournament's Format read from its Stages (spec §2.1): each round robin Stage and each Bracket,
 * in order, such as `["roundRobin", "roundRobin", "doubleElimination"]`.
 */
export function formatChain(stages: readonly SequenceStageDefinition[]): StageFormat[] {
  return stageSegments(stages).map((s) => s.format);
}

/** How many Participants a Stage sends on: Pools × Qualifiers per Pool, or the Cut. `null` for the last Stage or a Cut that isn't a number. */
export function stageCut(stage: SequenceStageDefinition): number | null {
  if (stage.format !== "roundRobin") return stage.cut;
  const { pools, qualifiersPerPool: q } = stage;
  return q !== null && Number.isInteger(pools) && pools >= 1 && Number.isInteger(q) && q >= 1
    ? pools * q
    : null;
}

const isPositiveInteger = (n: number) => Number.isInteger(n) && n >= 1;

/**
 * Checks a sequence of Stages (spec §4.3), with round robin §3.3 and core §4.1:
 *
 * 1. There's at least one Stage. The last has 1 Pool and no Cut. Every other Stage has a Cut (for
 *    round robin, Qualifiers per Pool of at least 1).
 * 2. Each Bracket passes core §4.1 with the number of Participants entering it: all of them for a
 *    Bracket that starts the Tournament, otherwise the Cut of the Stage before it. A Bracket whose
 *    last Stage hands over plays to that Stage's Cut.
 * 3. Each round robin Stage passes round robin §3.3: every Pool has 3 to 8 Participants (blocked
 *    otherwise; more than 6 warns), a Pool with no more Participants than Qualifiers is blocked and
 *    one with fewer than twice as many warns, the Cut (Pools × Qualifiers per Pool) is at least 2,
 *    and the Tie-breaker list holds Head-to-head, Game difference and Games won at most once each
 *    and ends with Seed. The number entering is all Participants, or the Cut of the Stage before.
 * 4. Cuts get strictly smaller from Stage to Stage: a Cut has to be smaller than the number
 *    entering the Stage.
 *
 * A Single Elimination Bracket into a Double Elimination one (or back) is a hand-over like any
 * other: two Brackets. A sequence of elimination Stages of one Format is checked by `checkStages`
 * alone. Problems carry the Stage's number in the sequence and come back as data, never as exceptions.
 */
export function checkStageSequence(input: StageSequenceInput): StageCheck {
  const { seeds, stages } = input;
  if (stages.length === 0) return checkStages({ format: "singleElimination", seeds, stages: [] });

  const blocked: StageProblem[] = [];
  const warnings: StageProblem[] = [];
  // How many Participants enter the segment being checked, `null` once a Cut upstream isn't usable.
  let entering: number | null = seeds.length;

  for (const segment of stageSegments(stages)) {
    if (segment.kind === "roundRobin") {
      const stageNumber = segment.stages[0]!;
      const stage = stages[stageNumber - 1] as RoundRobinStageDefinition;
      entering = checkRoundRobinStage({
        stage,
        number: stageNumber,
        entering,
        seeds: segment.startsTournament ? seeds : null,
        last: segment.endsTournament,
        only: stages.length === 1,
        blocked,
        warnings,
      });
      continue;
    }

    const definitions = segment.stages.map((n) => stages[n - 1] as EliminationStageDefinition);
    const lastDefinition = definitions[definitions.length - 1]!;
    const cut = lastDefinition.cut;
    if (entering !== null) {
      const result = checkStages({
        format: segment.format as Format,
        seeds: segment.startsTournament ? seeds : Array.from({ length: entering }, (_, i) => i + 1),
        stages: definitions,
        continues: !segment.endsTournament,
      });
      const shift = segment.stages[0]! - 1;
      const renumber = (p: StageProblem): StageProblem =>
        p.stage === undefined ? p : { ...p, stage: p.stage + shift };
      blocked.push(...result.blocked.map(renumber));
      warnings.push(...result.warnings.map(renumber));
    }
    entering = entering !== null && cut !== null && isPositiveInteger(cut) && cut < entering ? cut : null;
  }
  return { blocked, warnings };
}

interface RoundRobinStageCheck {
  stage: RoundRobinStageDefinition;
  /** The Stage's number in the sequence. */
  number: number;
  entering: number | null;
  /** The stored Seeds, when the Stage holds every Participant (to check they're valid). */
  seeds: readonly number[] | null;
  last: boolean;
  only: boolean;
  blocked: StageProblem[];
  warnings: StageProblem[];
}

/** Checks one round robin Stage and returns the number entering the next, or `null` if it can't be known. */
function checkRoundRobinStage(c: RoundRobinStageCheck): number | null {
  const { stage, number, entering, seeds, last, only, blocked, warnings } = c;
  const problem = (list: StageProblem[], code: StageProblem["code"], message: string, pool?: number) =>
    list.push({ code, stage: number, ...(pool === undefined ? {} : { pool }), message });

  if (!isPositiveInteger(stage.firstTo)) {
    problem(
      blocked,
      "invalidFirstTo",
      `First To has to be a whole number of at least 1, not ${stage.firstTo}.`,
    );
  }
  if (!validTieBreakers(stage.tieBreakers)) {
    problem(
      blocked,
      "invalidTieBreakers",
      "The Tie-breakers can hold Head-to-head, Game difference and Games won at most once each, and have to end with Seed.",
    );
  }
  if (seeds && (new Set(seeds).size !== seeds.length || seeds.some((s) => !isPositiveInteger(s)))) {
    blocked.push({
      code: "invalidSeeds",
      message: "Every Seed has to be a unique whole number of at least 1.",
    });
  }

  if (!isPositiveInteger(stage.pools)) {
    problem(
      blocked,
      "invalidPools",
      `The number of Pools has to be a whole number of at least 1, not ${stage.pools}.`,
    );
    return null;
  }
  if (last && stage.pools !== 1) {
    if (only) {
      problem(
        blocked,
        "roundRobinOnlyPools",
        `A round robin-only Tournament has exactly 1 Pool, not ${stage.pools}.`,
      );
    } else {
      problem(blocked, "lastStagePools", `The last Stage has exactly 1 Pool, not ${stage.pools}.`);
    }
  }

  const q = stage.qualifiersPerPool;
  const qualifiersOk = !last && q !== null && isPositiveInteger(q);
  if (entering !== null) {
    poolSizes(entering, stage.pools).forEach((size, i) => {
      const pool = i + 1;
      if (size < MIN_POOL_SIZE) {
        problem(
          blocked,
          "roundRobinPoolTooSmall",
          `Pool ${pool} has ${size} Participants; a Pool needs at least ${MIN_POOL_SIZE}.`,
          pool,
        );
      } else if (size > MAX_POOL_SIZE) {
        problem(
          blocked,
          "roundRobinPoolTooLarge",
          `Pool ${pool} has ${size} Participants; a Pool has at most ${MAX_POOL_SIZE}.`,
          pool,
        );
      } else if (size > LONG_POOL_SIZE) {
        problem(
          warnings,
          "roundRobinPoolLong",
          `Pool ${pool} has ${size} Participants, so it will take a long time to play.`,
          pool,
        );
      }
      if (qualifiersOk) {
        if (size <= q) {
          problem(
            blocked,
            "poolNotLargerThanQualifiers",
            `Pool ${pool} has ${size} Participants, which isn't more than the ${q} Qualifiers per Pool.`,
            pool,
          );
        } else if (size < 2 * q) {
          problem(
            warnings,
            "poolUnderTwiceQualifiers",
            `Pool ${pool} has fewer than twice as many Participants (${size}) as Qualifiers per Pool (${q}).`,
            pool,
          );
        }
      }
    });
  }

  if (last) return null;
  if (q === null || !isPositiveInteger(q)) {
    problem(
      blocked,
      "invalidQualifiersPerPool",
      `Qualifiers per Pool has to be a whole number of at least 1, not ${q}.`,
    );
    return null;
  }
  const cut = stage.pools * q;
  if (cut < 2) {
    problem(blocked, "cutTooSmall", `The Cut (${cut}) has to be at least 2.`);
    return null;
  }
  return entering !== null && cut < entering ? cut : null;
}
