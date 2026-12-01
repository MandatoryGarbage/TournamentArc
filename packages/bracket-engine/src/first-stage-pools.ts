import type { TournamentLayout } from "./stages";

/**
 * The Pool (from 1) each Participant starts in at Stage 1, keyed by stored Seed. Byes have no
 * Participant, so they aren't in the map.
 */
export function firstStagePools(layout: TournamentLayout): Map<number, number> {
  const first = layout.stages[0];
  const pools = new Map<number, number>();
  if (!first) return pools;
  for (const { pool, slots } of first.pools) {
    for (const seed of layout.bracket.slots.slice(slots.start, slots.end)) {
      if (seed !== null) pools.set(seed, pool);
    }
  }
  return pools;
}
