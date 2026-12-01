import { firstStagePools, tournamentLayout } from "@tournamentarc/bracket-engine";
import type { SetupPage } from "@/server/setup-page";

/**
 * The Stage 1 Pool (from 1) each Participant will land in if they're given Seeds 1, 2, 3… in the
 * order of `ids`, from the engine's layout. `null` when the Stages can't be laid out yet.
 */
export function poolsForOrder(setup: SetupPage, ids: readonly string[]): Map<string, number> | null {
  const result = tournamentLayout({
    format: setup.format === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination",
    seeds: ids.map((_, i) => i + 1),
    stages: setup.stages.map((s) => ({
      cut: s.cut,
      pools: s.poolCount,
      firstTo: s.defaultFirstTo,
      firstToOverrides: s.firstToOverrides,
    })),
  });
  if (result.status !== "ok") return null;
  const bySeed = firstStagePools(result.layout);
  return new Map(ids.map((id, i) => [id, bySeed.get(i + 1)!]));
}
