import { firstStagePools, snakePools, tournamentLayout } from "@tournamentarc/bracket-engine";
import type { SetupPage } from "@/server/setup-page";

/**
 * The Stage 1 Pool (from 1) each Participant will land in if they're given Seeds 1, 2, 3… in the
 * order of `ids`. A round robin Stage snakes them into its Pools (round-robin spec §2.3, §3.4); an
 * elimination one takes them from the engine's layout. `null` when the Stages can't be laid out yet.
 */
export function poolsForOrder(setup: SetupPage, ids: readonly string[]): Map<string, number> | null {
  const [first] = setup.stages;
  if (first?.format === "ROUND_ROBIN") {
    const seeds = ids.map((_, i) => i + 1);
    const pools = snakePools(seeds, first.poolCount);
    const bySeed = new Map(
      pools.flatMap((seedsInPool, p) => seedsInPool.map((seed) => [seed, p + 1] as const)),
    );
    return new Map(ids.map((id, i) => [id, bySeed.get(i + 1)!]));
  }
  // A Stage after the first that isn't part of its Bracket (stage-sequences) can't be laid out yet.
  if (!setup.bracketFormat || setup.stages.some((s) => s.format !== setup.bracketFormat)) return null;
  const result = tournamentLayout({
    format: setup.bracketFormat === "SINGLE_ELIMINATION" ? "singleElimination" : "doubleElimination",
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
