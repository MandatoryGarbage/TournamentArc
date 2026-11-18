import {
  checkStages,
  type Format as EngineFormat,
  type StageCheck,
  type StageProblem,
  type TournamentInput,
} from "@tournamentarc/bracket-engine";
import type { Format } from "@tournamentarc/db";
import { StagesBlockedError } from "./errors";
import type { Tx } from "./operation";

// The bridge between stored Stages and the bracket engine's checks (spec §4.1).

const engineFormats: Record<Format, EngineFormat> = {
  SINGLE_ELIMINATION: "singleElimination",
  DOUBLE_ELIMINATION: "doubleElimination",
};

export function toEngineFormat(format: Format): EngineFormat {
  return engineFormats[format];
}

/**
 * Reads what the engine checks from a Tournament's stored Stages and Participants, or `null` when
 * no Stages are defined, since there's nothing to check.
 *
 * In Draft some Participants may not have a Seed yet. They're given placeholder Seeds ranked after
 * every seeded Participant, so the checks count them but never report a missing Seed: Seeds are
 * required by Start Stage (spec §4.2), not by the Stage checks. The checks only depend on how many
 * Participants there are, so the result is the same as once everyone is seeded.
 */
async function storedStages(tx: Tx, tournamentId: string): Promise<Omit<TournamentInput, "format"> | null> {
  const [stages, participants] = await Promise.all([
    tx.stage.findMany({
      where: { tournamentId },
      orderBy: { position: "asc" },
      include: { firstToOverrides: { select: { top: true, firstTo: true } } },
    }),
    tx.participant.findMany({ where: { tournamentId }, select: { seed: true } }),
  ]);
  if (stages.length === 0) return null;

  const seeds = participants.flatMap((p) => (p.seed === null ? [] : [p.seed]));
  let placeholder = Math.max(0, ...seeds);
  for (const p of participants) if (p.seed === null) seeds.push(++placeholder);

  return {
    seeds,
    stages: stages.map((s) => ({
      cut: s.cut,
      pools: s.poolCount,
      firstTo: s.defaultFirstTo,
      firstToOverrides: s.firstToOverrides,
    })),
  };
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
  const input = await storedStages(tx, tournamentId);
  if (!input) return null;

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
