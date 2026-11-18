import { checkStages, type Format as EngineFormat, type StageCheck } from "@tournamentarc/bracket-engine";
import type { Format } from "@tournamentarc/db";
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
 * Runs the engine's Stage checks on a Tournament's stored Stages and Participants under `format`.
 * Returns `null` when no Stages are defined, since there's nothing to check.
 */
export async function checkStoredStages(
  tx: Tx,
  tournamentId: string,
  format: Format,
): Promise<StageCheck | null> {
  const [stages, participantCount] = await Promise.all([
    tx.stage.findMany({ where: { tournamentId }, orderBy: { position: "asc" } }),
    tx.participant.count({ where: { tournamentId } }),
  ]);
  if (stages.length === 0) return null;

  return checkStages({
    format: toEngineFormat(format),
    participantCount,
    // First To overrides are left out: the engine keys them by Top N, but the schema still stores
    // (side, round). Define Stages will reconcile the two and add them here.
    stages: stages.map((s) => ({ cut: s.cut, pools: s.poolCount, firstTo: s.defaultFirstTo })),
  });
}
