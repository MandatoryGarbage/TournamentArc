import { LONG_POOL_SIZE, MAX_POOL_SIZE, MIN_POOL_SIZE, poolSizes } from "./round-robin";
import { validTieBreakers, type TieBreaker } from "./round-robin-standings";
import { checkStages, type Format, type StageCheck, type StageDefinition, type StageProblem } from "./stages";

/** A round robin Stage as an Admin defines it. Only Stage 1 can be one. */
export interface RoundRobinStageDefinition {
  format: "roundRobin";
  /** Number of Pools: any positive whole number, not only powers of two. */
  pools: number;
  /** The same number from every Pool. `null` in a round robin-only Tournament, which has no Bracket. */
  qualifiersPerPool: number | null;
  /** Default First To for every Match: a round robin Stage has no overrides. */
  firstTo: number;
  /** In the Admin's order, ending with Seed. */
  tieBreakers: readonly TieBreaker[];
}

/** An elimination Stage, as `StageDefinition` with its Format. */
export type EliminationStageDefinition = StageDefinition & { format: Format };

export interface RoundRobinTournamentInput {
  /** Every Participant's stored Seed, as in `TournamentInput`. */
  seeds: readonly number[];
  stages: readonly (RoundRobinStageDefinition | EliminationStageDefinition)[];
}

const isPositiveInteger = (n: number) => Number.isInteger(n) && n >= 1;

/**
 * Checks Stages that may include a round robin first Stage (spec §3.3), next to `checkStages`:
 *
 * 1. Only Stage 1 can be round robin, and a round robin-only Tournament has one Stage with 1 Pool.
 * 2. Every Pool has 3 to 8 Participants (blocked otherwise); more than 6 warns that it will be long.
 * 3. With a Bracket after it: Qualifiers per Pool is at least 1, a Pool with no more Participants
 *    than Qualifiers is blocked, one with fewer than twice as many warns, and the Cut (Pools ×
 *    Qualifiers per Pool) is at least 2.
 * 4. The Bracket Stages pass `checkStages` with the Cut as the number of Participants (their Stage
 *    numbers continue after the round robin Stage), and share one elimination Format.
 * 5. The Tie-breaker list holds Head-to-head, Game difference and Games won at most once each and
 *    ends with Seed.
 *
 * A Tournament with no round robin Stage is checked by `checkStages` alone. Problems come back as
 * data, never as exceptions.
 */
export function checkRoundRobinStages(input: RoundRobinTournamentInput): StageCheck {
  const { seeds, stages } = input;
  const blocked: StageProblem[] = [];
  const warnings: StageProblem[] = [];

  const misplaced = stages.findIndex((s, i) => i > 0 && s.format === "roundRobin");
  if (misplaced >= 0) {
    blocked.push({
      code: "roundRobinNotFirst",
      stage: misplaced + 1,
      message: "Only the first Stage can be round robin.",
    });
  }
  const first = stages[0];
  const later = stages.slice(1).filter((s): s is EliminationStageDefinition => s.format !== "roundRobin");

  if (first?.format !== "roundRobin") {
    // No round robin Stage at its start: the elimination checks cover it.
    if (!first) return checkStages({ format: "singleElimination", seeds, stages: [] });
    if (blocked.length > 0) return { blocked, warnings };
    const format = first.format;
    if (stages.some((s) => s.format !== format)) {
      blocked.push({
        code: "mixedEliminationFormats",
        message: "Every elimination Stage has to use the same Format.",
      });
    }
    const elimination = checkStages({ format, seeds, stages: stages as EliminationStageDefinition[] });
    return { blocked: [...blocked, ...elimination.blocked], warnings: elimination.warnings };
  }

  const problem = (list: StageProblem[], code: StageProblem["code"], message: string, pool?: number) =>
    list.push({ code, stage: 1, ...(pool === undefined ? {} : { pool }), message });
  const n = seeds.length;

  if (!isPositiveInteger(first.firstTo)) {
    problem(
      blocked,
      "invalidFirstTo",
      `First To has to be a whole number of at least 1, not ${first.firstTo}.`,
    );
  }
  if (!validTieBreakers(first.tieBreakers)) {
    problem(
      blocked,
      "invalidTieBreakers",
      "The Tie-breakers can hold Head-to-head, Game difference and Games won at most once each, and have to end with Seed.",
    );
  }
  if (new Set(seeds).size !== n || seeds.some((s) => !isPositiveInteger(s))) {
    blocked.push({
      code: "invalidSeeds",
      message: "Every Seed has to be a unique whole number of at least 1.",
    });
  }

  const bracket = stages.length > 1;
  if (!isPositiveInteger(first.pools)) {
    problem(
      blocked,
      "invalidPools",
      `The number of Pools has to be a whole number of at least 1, not ${first.pools}.`,
    );
    return { blocked, warnings };
  }
  if (!bracket && first.pools !== 1) {
    problem(
      blocked,
      "roundRobinOnlyPools",
      `A round robin-only Tournament has exactly 1 Pool, not ${first.pools}.`,
    );
  }

  const sizes = poolSizes(n, first.pools);
  const q = first.qualifiersPerPool;
  const qualifiersOk = bracket && q !== null && isPositiveInteger(q);
  sizes.forEach((size, i) => {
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

  if (bracket) {
    if (q === null || !isPositiveInteger(q)) {
      problem(
        blocked,
        "invalidQualifiersPerPool",
        `Qualifiers per Pool has to be a whole number of at least 1, not ${q}.`,
      );
      return { blocked, warnings };
    }
    const cut = first.pools * q;
    if (cut < 2) {
      problem(blocked, "cutTooSmall", `The Cut (${cut}) has to be at least 2.`);
    } else {
      const format = later[0]?.format;
      if (later.some((s) => s.format !== format)) {
        blocked.push({
          code: "mixedEliminationFormats",
          message: "Every Stage after the round robin Stage has to use the same elimination Format.",
        });
      } else if (format) {
        const elimination = checkStages({
          format,
          seeds: Array.from({ length: cut }, (_, i) => i + 1),
          stages: later,
        });
        const shift = (p: StageProblem): StageProblem =>
          p.stage === undefined ? p : { ...p, stage: p.stage + 1 };
        blocked.push(...elimination.blocked.map(shift));
        warnings.push(...elimination.warnings.map(shift));
      }
    }
  }
  return { blocked, warnings };
}
