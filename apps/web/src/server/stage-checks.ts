import {
  bracketSize,
  checkStageSequence,
  checkStages,
  type EliminationStageDefinition,
  type Format as EngineFormat,
  type RoundRobinStageDefinition,
  type StageCheck,
  type StageDefinition,
  type StageProblem,
  type TournamentInput,
} from "@tournamentarc/bracket-engine";
import { inSequence, type StageStatus } from "@tournamentarc/db";
import { StagesBlockedError } from "./errors";
import type { Tx } from "./operation";
import {
  bracketFormat,
  isRunnableSequence,
  toEngineTieBreakers,
  type EliminationFormat,
} from "./tournament-format";

// The bridge between stored Stages and the bracket engine's checks and layout (spec §4.1).

const engineFormats: Record<EliminationFormat, EngineFormat> = {
  SINGLE_ELIMINATION: "singleElimination",
  DOUBLE_ELIMINATION: "doubleElimination",
};

export function toEngineFormat(format: EliminationFormat): EngineFormat {
  return engineFormats[format];
}

/** A Participant with the Seed the engine knows them by. */
export interface SeededParticipant {
  participantId: string;
  entryName: string;
  /** Their stored Seed, or a placeholder Seed ranked after every stored one. */
  seed: number;
  /** False when `seed` is a placeholder because no Seed is stored yet. */
  seeded: boolean;
}

/** A Stage definition as the round robin checks take it: Stage 1 may be round robin. */
export type AnyStageDefinition = RoundRobinStageDefinition | EliminationStageDefinition;

export interface StoredStages {
  /** The first Bracket's Format, read from the Stages. `null` when round robin only. */
  format: EliminationFormat | null;
  /**
   * Whether the app can run the Stages as they are (isRunnableSequence). When not, `input.stages` is empty and
   * `bracketInput` is `null`: they can be set up and checked, not laid out or started yet (#301).
   */
  runnable: boolean;
  /** Whether Stage 1 is a round robin Stage (spec §2.1). Then `input.stages` are the Bracket Stages only. */
  roundRobin: boolean;
  /**
   * Every Stage as the checks take them, in play order, Stage 1 first (a round robin Stage is
   * `format: "roundRobin"`). Use this with `checkStored` rather than `input.stages` when a round robin
   * Stage is possible.
   */
  definitions: AnyStageDefinition[];
  /**
   * What the engine needs, apart from the Format, for an elimination Tournament. `stages` is empty when
   * none are defined. In a round robin one it holds only the Bracket Stages after Stage 1, which can't
   * be laid out without the round robin Stage's Qualifiers: see `roundRobin` and `definitions`.
   */
  input: Omit<TournamentInput, "format">;
  /** Every Participant, top Seed first. Their Seeds are the ones in `input.seeds`. */
  participants: SeededParticipant[];
  /**
   * Pools before a Bracket only: what lays the Bracket out (spec §9), with the Cut as the number of
   * Participants and Bracket Seeds 1…Cut as the Seeds. `null` otherwise, or while the Cut isn't at least 2.
   */
  bracketInput: Omit<TournamentInput, "format"> | null;
  /**
   * The stored Stages in play order (every one, the round robin Stage included), each with its status,
   * when it started and its Pool ids in order.
   */
  stages: { id: string; name: string; status: StageStatus; startedAt: Date | null; poolIds: string[] }[];
}

/**
 * Reads what the engine checks and lays out from a Tournament's stored Format, Stages and
 * Participants.
 *
 * In Draft some Participants may not have a Seed yet. They're given placeholder Seeds ranked after
 * every seeded Participant, in a stable order (when they were added, then by id), so the checks
 * count them but never report a missing Seed: Seeds are required by Start Stage (spec §4.2), not by
 * the Stage checks. The checks only depend on how many Participants there are, so the result is the
 * same as once everyone is seeded.
 */
export async function storedStages(tx: Tx, tournamentId: string): Promise<StoredStages> {
  const [stages, participants] = await inSequence(
    () =>
      tx.stage.findMany({
        where: { tournamentId },
        orderBy: { position: "asc" },
        include: {
          firstToOverrides: { select: { top: true, firstTo: true }, orderBy: { top: "asc" } },
          pools: { select: { id: true }, orderBy: { number: "asc" } },
        },
      }),
    () =>
      tx.participant.findMany({
        where: { tournamentId },
        select: { id: true, entryName: true, seed: true },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
  );

  const format = bracketFormat(stages);
  const roundRobin = stages[0]?.format === "ROUND_ROBIN";
  const runnable = isRunnableSequence(stages);
  const eliminationStages = !runnable ? [] : roundRobin ? stages.slice(1) : stages;
  const definitions: AnyStageDefinition[] = stages.map((s): AnyStageDefinition => {
    if (s.format === "ROUND_ROBIN") {
      return {
        format: "roundRobin",
        pools: s.poolCount,
        qualifiersPerPool: s.qualifiersPerPool,
        firstTo: s.defaultFirstTo,
        tieBreakers: toEngineTieBreakers(s.tieBreakers),
      };
    }
    return {
      format: toEngineFormat(s.format),
      cut: s.cut,
      pools: s.poolCount,
      firstTo: s.defaultFirstTo,
      firstToOverrides: s.firstToOverrides,
    };
  });

  const seeded: SeededParticipant[] = participants
    .flatMap((p) =>
      p.seed === null ? [] : [{ participantId: p.id, entryName: p.entryName, seed: p.seed, seeded: true }],
    )
    .sort((a, b) => a.seed - b.seed);
  let placeholder = seeded.at(-1)?.seed ?? 0;
  const unseeded: SeededParticipant[] = participants
    .filter((p) => p.seed === null)
    .map((p) => ({ participantId: p.id, entryName: p.entryName, seed: ++placeholder, seeded: false }));
  const all = [...seeded, ...unseeded];

  return {
    format,
    roundRobin,
    runnable,
    definitions,
    input: {
      seeds: all.map((p) => p.seed),
      stages: eliminationStages.map((s) => ({
        cut: s.cut,
        pools: s.poolCount,
        firstTo: s.defaultFirstTo,
        firstToOverrides: s.firstToOverrides,
      })),
    },
    // With Pools before it, the Bracket holds the Qualifiers: the Cut, as Bracket Seeds 1…Cut (spec §9).
    bracketInput:
      runnable && roundRobin && format && stages[0]!.cut !== null && stages[0]!.cut >= 2
        ? {
            seeds: Array.from({ length: stages[0]!.cut }, (_, i) => i + 1),
            stages: eliminationStages.map((s) => ({
              cut: s.cut,
              pools: s.poolCount,
              firstTo: s.defaultFirstTo,
              firstToOverrides: s.firstToOverrides,
            })),
          }
        : null,
    participants: all,
    stages: stages.map((s) => ({
      id: s.id,
      name: s.name,
      status: s.status,
      startedAt: s.startedAt,
      poolIds: s.pools.map((p) => p.id),
    })),
  };
}

/**
 * Runs the Stage checks (spec §4.1) against the stored Format and Participants.
 *
 * Without `stages`, it reruns them for the stored Stages after something they depend on changed (for
 * example a Participant was added or removed), returning `null` when no Stages are defined, since
 * there's nothing to check yet. With `stages`, it checks those instead, before they're stored.
 */
export async function runStageChecks(tx: Tx, tournamentId: string): Promise<StageCheck | null>;
export async function runStageChecks(
  tx: Tx,
  tournamentId: string,
  stages: readonly AnyStageDefinition[],
): Promise<StageCheck>;
export async function runStageChecks(
  tx: Tx,
  tournamentId: string,
  stages?: readonly AnyStageDefinition[],
): Promise<StageCheck | null> {
  const stored = await storedStages(tx, tournamentId);
  if (!stages && stored.definitions.length === 0) return null;
  return checkStored(stored, stages);
}

/**
 * The Stage checks for stored Stages and Participants, for any sequence (stage-sequences spec §4.3).
 * `stages` checks other definitions instead, for the same Participants.
 */
export function checkStored(stored: StoredStages, stages?: readonly AnyStageDefinition[]): StageCheck {
  return checkStageSequence({ seeds: stored.input.seeds, stages: stages ?? stored.definitions });
}

/**
 * Checks a Tournament's structure on its own, for any number of Participants, so an Admin can plan
 * Stages before everyone has registered.
 *
 * It runs the engine's checks with a planning count of Participants: the smallest Bracket in which
 * every first-Stage Pool gets at least twice its Qualifiers. Problems that only come from how many
 * Participants there are (too few, a Cut too large for them, a Pool too small) don't show up then,
 * so anything blocked is wrong with the Stages themselves: a Cut the Bracket never passes through,
 * Cuts that don't get smaller, Pools that aren't a power of two, a bad First To. Warnings that are
 * left come from the Stages too, for example a Top 48 followed by a Top 32.
 */
export function checkStructure(format: EliminationFormat, stages: readonly StageDefinition[]): StageCheck {
  const cuts = stages.flatMap((s) => (s.cut !== null && Number.isInteger(s.cut) && s.cut > 0 ? [s.cut] : []));
  const planningCount = bracketSize(Math.max(2, ...cuts.map((cut) => 2 * cut)));
  const seeds = Array.from({ length: planningCount }, (_, i) => i + 1);
  return checkStages({ format: toEngineFormat(format), seeds, stages });
}

/**
 * Checks the stored Stages for a Format change. Throws StagesBlockedError if their structure doesn't
 * work under the new Format (checkStructure), for example a Double Elimination Cut of Top 48 under
 * Single Elimination. Problems that only come from the current Participants (for example too few so
 * far) don't stop the change. Returns the check for the current Participants under the new Format,
 * or `null` when no Stages are defined.
 */
export async function checkFormatChange(
  tx: Tx,
  tournamentId: string,
  to: EliminationFormat,
): Promise<StageCheck | null> {
  const stored = await storedStages(tx, tournamentId);
  const { input } = stored;
  if (stored.definitions.length === 0) return null;

  if (stored.roundRobin) {
    // The Bracket Stages after the round robin one change Format; the round robin Stage stays.
    const definitions = stored.definitions.map((d) =>
      d.format === "roundRobin" ? d : { ...d, format: toEngineFormat(to) },
    );
    const structure = checkRoundRobinStructure(definitions);
    if (structure.blocked.length > 0) throw new StagesBlockedError(structure.blocked, structure.warnings);
    return checkStored(stored, definitions);
  }
  if (input.stages.length === 0) return null;
  const structure = checkStructure(to, input.stages);
  if (structure.blocked.length > 0) throw new StagesBlockedError(structure.blocked, structure.warnings);

  return checkStages({ ...input, format: toEngineFormat(to) });
}

/** Problems that depend on how many Participants there are, which the structure alone can't have. */
const PARTICIPANT_DEPENDENT = new Set([
  "roundRobinPoolTooSmall",
  "roundRobinPoolTooLarge",
  "poolNotLargerThanQualifiers",
  "roundRobinPoolLong",
  "poolUnderTwiceQualifiers",
]);

/**
 * Checks round robin Stages on their own, for any number of Participants, as `checkStructure` does for
 * elimination ones: the engine's checks with a planning count of Participants (4 to a Pool, which no
 * Pool-size rule objects to, and at least the Bracket needs), with the problems that only come from how
 * many Participants there are left out. What's blocked is wrong with the Stages themselves: an invalid
 * First To or Tie-breaker list, Pools or Qualifiers per Pool that aren't whole numbers of at least 1,
 * a round robin-only Tournament with more than one Pool or Stage, a Bracket the Cut never fits.
 */
export function checkRoundRobinStructure(stages: readonly AnyStageDefinition[]): StageCheck {
  const first = stages[0];
  const pools =
    first?.format === "roundRobin" && Number.isInteger(first.pools) && first.pools >= 1 ? first.pools : 1;
  const qualifiers = first?.format === "roundRobin" ? (first.qualifiersPerPool ?? 1) : 1;
  const perPool = Math.max(4, Number.isInteger(qualifiers) ? 2 * qualifiers : 4);
  const seeds = Array.from({ length: Math.min(pools, 1000) * perPool }, (_, i) => i + 1);
  const { blocked, warnings } = checkStageSequence({ seeds, stages });
  return {
    blocked: blocked.filter((p) => !PARTICIPANT_DEPENDENT.has(p.code)),
    warnings: warnings.filter((p) => !PARTICIPANT_DEPENDENT.has(p.code)),
  };
}

/**
 * Checks any sequence of Stages on its own, for any number of Participants (the structure checks of
 * stage-sequences spec §4.3), as `checkStructure` and `checkRoundRobinStructure` do for the shapes before it.
 * The Stages after the first get their Participants from the Cut before them, so only the first needs a
 * planning count: 4 to a Pool (or twice the Qualifiers) for round robin, and the smallest Bracket with room
 * for twice the largest Cut for an elimination Stage. Problems that only come from how many Participants
 * there are (Pool sizes) are left out.
 */
export function checkSequenceStructure(stages: readonly AnyStageDefinition[]): StageCheck {
  const first = stages[0];
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;
  let planning = 2;
  if (first?.format === "roundRobin") {
    const pools = whole(first.pools) ? Math.min(first.pools, 1000) : 1;
    const q = whole(first.qualifiersPerPool) ? first.qualifiersPerPool : 1;
    planning = pools * Math.max(4, 2 * q);
  } else if (first) {
    const cuts = stages
      .filter((s) => s.format === first.format)
      .flatMap((s) => (s.format !== "roundRobin" && whole(s.cut) ? [s.cut] : []));
    planning = bracketSize(Math.max(2, ...cuts.map((cut) => 2 * cut)));
  }
  const seeds = Array.from({ length: planning }, (_, i) => i + 1);
  const { blocked, warnings } = checkStageSequence({ seeds, stages });
  // Only a round robin Stage's Pool-size problems depend on how many Participants there are; an elimination
  // Stage's warnings come from its Cut and Pools alone.
  const keep = (p: StageProblem) =>
    !(
      PARTICIPANT_DEPENDENT.has(p.code) &&
      p.stage !== undefined &&
      stages[p.stage - 1]?.format === "roundRobin"
    );
  return { blocked: blocked.filter(keep), warnings: warnings.filter(keep) };
}
