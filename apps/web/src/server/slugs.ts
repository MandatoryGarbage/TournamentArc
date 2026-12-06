import type { Stage, Tournament } from "@tournamentarc/db";
import { numberedSlug, slugify } from "@tournamentarc/shared";
import type { Tx } from "./operation";

// Slugs for the public URLs, `/t/{tournament}/{stage}/{pool}` (ui-core spec §4). A Tournament's slug
// is unique among standalone Tournaments (every Tournament, until Events arrive in spec §9). A
// Stage's is unique within its Tournament, made from its name by Define Stages.
//
// The lookups are plain lookups: they don't check who can see the Tournament. Pages check that
// through visibility.ts, so an Unpublished Tournament's slug still answers "not found" to outsiders.

/** What a Tournament gets when its name leaves nothing to make a slug from. */
export const TOURNAMENT_SLUG_FALLBACK = "tournament";
/** What a Stage gets when its name leaves nothing to make a slug from. */
export const STAGE_SLUG_FALLBACK = "stage";

/**
 * A Tournament slug that's free now, made from `name` (a Tournament's name, or a slug someone
 * wanted): `weekly-12` if nobody has it, else `weekly-12-2`, `weekly-12-3`… `exceptTournamentId`
 * leaves that Tournament's own slug out, for suggesting a slug while editing it.
 *
 * Only a suggestion: another Tournament can take it before it's saved, which Create Tournament
 * and Edit Tournament settings refuse with SlugTakenError.
 */
export async function suggestTournamentSlug(
  tx: Tx,
  name: string,
  exceptTournamentId?: string,
): Promise<string> {
  const base = slugify(name, TOURNAMENT_SLUG_FALLBACK);
  const similar = await tx.tournament.findMany({
    where: {
      // Every numbered slug starts with the base's first characters, however much it was shortened.
      slug: { startsWith: base.slice(0, 8) },
      ...(exceptTournamentId && { id: { not: exceptTournamentId } }),
    },
    select: { slug: true },
  });
  const taken = new Set(similar.map((t) => t.slug));
  let n = 1;
  while (taken.has(numberedSlug(base, n))) n++;
  return numberedSlug(base, n);
}

/** The Tournament with this slug, or `null` (a deleted one is gone). Doesn't check whether the viewer can see it. */
export function findTournamentBySlug(tx: Tx, slug: string): Promise<Tournament | null> {
  return tx.tournament.findFirst({ where: { slug, deletedAt: null } });
}

/**
 * The Stage with slug `stageSlug` in the Tournament with slug `tournamentSlug`, or `null` if either
 * doesn't exist. Doesn't check whether the viewer can see the Tournament.
 */
export function findStageBySlugs(tx: Tx, tournamentSlug: string, stageSlug: string): Promise<Stage | null> {
  return tx.stage.findFirst({
    where: { slug: stageSlug, tournament: { slug: tournamentSlug, deletedAt: null } },
  });
}
