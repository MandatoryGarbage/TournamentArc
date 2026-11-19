import {
  checkStages,
  type Format as EngineFormat,
  type StageCheck,
  type StageDefinition,
  type StageProblem,
  type TournamentInput,
} from "@tournamentarc/bracket-engine";
import type { Format } from "@tournamentarc/db";
import { StagesBlockedError } from "./errors";
import type { Tx } from "./operation";

// The bridge between stored Stages and the bracket engine's checks and layout (spec §4.1).

const engineFormats: Record<Format, EngineFormat> = {
  SINGLE_ELIMINATION: "singleElimination",
  DOUBLE_ELIMINATION: "doubleElimination",
};

export function toEngineFormat(format: Format): EngineFormat {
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
  format: Format;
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
  const [{ format }, stages, participants] = await Promise.all([
    tx.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: { format: true } }),
    tx.stage.findMany({
      where: { tournamentId },
      orderBy: { position: "asc" },
      include: {
        firstToOverrides: { select: { top: true, firstTo: true }, orderBy: { top: "asc" } },
        pools: { select: { id: true }, orderBy: { number: "asc" } },
      },
    }),
    tx.participant.findMany({
      where: { tournamentId },
      select: { id: true, entryName: true, seed: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    }),
  ]);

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
 * Reruns the Stage checks for a Format change. Throws StagesBlockedError if the new Format blocks
 * the Stages in a way the old one didn't. Problems the Stages already had (for example too few
 * Participants so far) don't stop the change, since changing Format wouldn't cause or fix them.
 * Returns the check under the new Format, or `null` when no Stages are defined.
 */
export async function checkFormatChange(
  tx: Tx,
  tournamentId: string,
  from: Format,
  to: Format,
): Promise<StageCheck | null> {
  const { input } = await storedStages(tx, tournamentId);
  if (input.stages.length === 0) return null;

  const before = checkStages({ ...input, format: toEngineFormat(from) });
  const after = checkStages({ ...input, format: toEngineFormat(to) });

  const existing = new Set(before.blocked.map(problemKey));
  const introduced = after.blocked.filter((p) => !existing.has(problemKey(p)));
  if (introduced.length > 0) throw new StagesBlockedError(introduced);

  return after;
}

function problemKey(problem: StageProblem): string {
  return `${problem.code}:${problem.stage ?? ""}:${problem.pool ?? ""}`;
}
