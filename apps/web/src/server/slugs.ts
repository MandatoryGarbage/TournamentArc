import type { Prisma, Stage, Tournament } from "@tournamentarc/db";
import { numberedSlug, RESERVED_EVENT_TOURNAMENT_SLUGS, slugify } from "@tournamentarc/shared";
import type { Tx } from "./operation";

// Slugs for the public URLs, `/t/{tournament}/{stage}/{pool}`, or `/e/{event}/{tournament}/{stage}/{pool}`
// for a Tournament in an Event (ui-core spec §4, docs/specs/events.md §6.1). A Tournament's slug is
// unique within its Event, and among standalone Tournaments. A Stage's is unique within its
// Tournament, made from its name by Define Stages.
//
// The lookups are plain lookups: they don't check who can see the Tournament. Pages check that
// through visibility.ts, so an Unpublished Tournament's slug still answers "not found" to outsiders.

/** What a Tournament gets when its name leaves nothing to make a slug from. */
export const TOURNAMENT_SLUG_FALLBACK = "tournament";
/** What a Stage gets when its name leaves nothing to make a slug from. */
export const STAGE_SLUG_FALLBACK = "stage";

/**
 * The Tournaments whose slug is taken in `eventId`'s Event, or among standalone Tournaments when it's
 * `null`: deleted ones too, because a deleted Tournament's slug stays reserved.
 */
export function slugScope(eventId: string | null): Prisma.TournamentWhereInput {
  return { eventId };
}

/** Whether `slug` can't be a Tournament's in an Event, because a route of the Event already uses it. */
export function isReservedTournamentSlug(eventId: string | null, slug: string): boolean {
  return eventId !== null && RESERVED_EVENT_TOURNAMENT_SLUGS.includes(slug);
}

/**
 * A Tournament slug that's free now, made from `name` (a Tournament's name, or a slug someone
 * wanted): `weekly-12` if nobody has it, else `weekly-12-2`, `weekly-12-3`… Free in the Event
 * `eventId`, or among standalone Tournaments when it's `null`. `exceptTournamentId` leaves that
 * Tournament's own slug out, for suggesting a slug while editing it.
 *
 * Only a suggestion: another Tournament can take it before it's saved, which Create Tournament
 * and Edit Tournament settings refuse with SlugTakenError.
 */
export async function suggestTournamentSlug(
  tx: Tx,
  name: string,
  exceptTournamentId?: string,
  eventId: string | null = null,
): Promise<string> {
  const base = slugify(name, TOURNAMENT_SLUG_FALLBACK);
  const similar = await tx.tournament.findMany({
    where: {
      ...slugScope(eventId),
      // Every numbered slug starts with the base's first characters, however much it was shortened.
      slug: { startsWith: base.slice(0, 8) },
      ...(exceptTournamentId && { id: { not: exceptTournamentId } }),
    },
    select: { slug: true },
  });
  const taken = new Set(similar.map((t) => t.slug));
  let n = 1;
  while (taken.has(numberedSlug(base, n)) || isReservedTournamentSlug(eventId, numberedSlug(base, n))) n++;
  return numberedSlug(base, n);
}

/**
 * Where a Tournament lives, for finding it by the slugs in its URL: `/e/{eventSlug}/{slug}` when
 * `eventSlug` is given, else `/t/{slug}`. A Tournament in an Event isn't found without its Event's
 * slug, nor a standalone one with an Event's.
 */
export function tournamentAt(
  eventSlug: string | null | undefined,
  slug: string,
): Prisma.TournamentWhereInput {
  return eventSlug ? { slug, event: { slug: eventSlug, deletedAt: null } } : { slug, eventId: null };
}

/** The Tournament at this URL, or `null` (a deleted one is gone). Doesn't check whether the viewer can see it. */
export function findTournamentBySlug(
  tx: Tx,
  slug: string,
  eventSlug?: string | null,
): Promise<Tournament | null> {
  return tx.tournament.findFirst({ where: { ...tournamentAt(eventSlug, slug), deletedAt: null } });
}

/**
 * The Stage with slug `stageSlug` in the Tournament at `tournamentSlug` (and `eventSlug`, for one in
 * an Event), or `null` if either doesn't exist. Doesn't check whether the viewer can see the Tournament.
 */
export function findStageBySlugs(
  tx: Tx,
  tournamentSlug: string,
  stageSlug: string,
  eventSlug?: string | null,
): Promise<Stage | null> {
  return tx.stage.findFirst({
    where: { slug: stageSlug, tournament: { ...tournamentAt(eventSlug, tournamentSlug), deletedAt: null } },
  });
}
