import {
  bracketSize,
  checkStages,
  type Format as EngineFormat,
  type StageCheck,
  type StageDefinition,
  type TournamentInput,
} from "@tournamentarc/bracket-engine";
import { inSequence } from "@tournamentarc/db";
import { StagesBlockedError } from "./errors";
import type { Tx } from "./operation";
import { bracketFormat, type EliminationFormat } from "./tournament-format";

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

export interface StoredStages {
  /** The Bracket's Format: the elimination Stages', read from the Stages. */
  format: EliminationFormat;
  /** What the engine needs, apart from the Format. `stages` is empty when none are defined. */
  input: Omit<TournamentInput, "format">;
  /** Every Participant, top Seed first. Their Seeds are the ones in `input.seeds`. */
  participants: SeededParticipant[];
  /** The stored Stages in play order, matching `input.stages`, each with its Pool ids in order. */
  stages: { id: string; name: string; poolIds: string[] }[];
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

  // Round robin Stages aren't handled by the layout yet (#266, #268): until then every Stage is elimination.
  const format = bracketFormat(stages);
  if (!format) throw new Error(`Tournament ${tournamentId} has no elimination Stages`);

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
    input: {
      seeds: all.map((p) => p.seed),
      stages: stages.map((s) => ({
        cut: s.cut,
        pools: s.poolCount,
        firstTo: s.defaultFirstTo,
        firstToOverrides: s.firstToOverrides,
      })),
    },
    participants: all,
    stages: stages.map((s) => ({ id: s.id, name: s.name, poolIds: s.pools.map((p) => p.id) })),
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
  stages: readonly StageDefinition[],
): Promise<StageCheck>;
export async function runStageChecks(
  tx: Tx,
  tournamentId: string,
  stages?: readonly StageDefinition[],
): Promise<StageCheck | null> {
  const { format, input } = await storedStages(tx, tournamentId);
  if (!stages && input.stages.length === 0) return null;
  return checkStages({ seeds: input.seeds, stages: stages ?? input.stages, format: toEngineFormat(format) });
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
  const { input } = await storedStages(tx, tournamentId);
  if (input.stages.length === 0) return null;

  const structure = checkStructure(to, input.stages);
  if (structure.blocked.length > 0) throw new StagesBlockedError(structure.blocked, structure.warnings);

  return checkStages({ ...input, format: toEngineFormat(to) });
}
