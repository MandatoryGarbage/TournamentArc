import type { Event } from "@tournamentarc/db";
import { numberedSlug, slugify } from "@tournamentarc/shared";
import type { Tx } from "./operation";

// Slugs for the public URL `/e/{event}` (docs/specs/events.md §2.1, §6.1): unique among Events, and
// editable only while the Event is Unpublished. Like Tournament slugs, a deleted Event's slug stays
// reserved.
//
// The lookups are plain lookups: they don't check who can see the Event. Pages check that through
// event-visibility.ts, so an Unpublished Event's slug still answers "not found" to outsiders.

/** What an Event gets when its name leaves nothing to make a slug from. */
export const EVENT_SLUG_FALLBACK = "event";

/**
 * An Event slug that's free now, made from `name` (an Event's name, or a slug someone wanted):
 * `fgc-monthly-12` if nobody has it, else `fgc-monthly-12-2`, `fgc-monthly-12-3`… `exceptEventId`
 * leaves that Event's own slug out, for suggesting a slug while editing it.
 *
 * Only a suggestion: another Event can take it before it's saved, which Create Event and Edit Event
 * refuse with SlugTakenError.
 */
export async function suggestEventSlug(tx: Tx, name: string, exceptEventId?: string): Promise<string> {
  const base = slugify(name, EVENT_SLUG_FALLBACK);
  const similar = await tx.event.findMany({
    where: {
      // Every numbered slug starts with the base's first characters, however much it was shortened.
      slug: { startsWith: base.slice(0, 8) },
      ...(exceptEventId && { id: { not: exceptEventId } }),
    },
    select: { slug: true },
  });
  const taken = new Set(similar.map((e) => e.slug));
  let n = 1;
  while (taken.has(numberedSlug(base, n))) n++;
  return numberedSlug(base, n);
}

/** The Event with this slug, or `null` (a deleted one is gone). Doesn't check whether the viewer can see it. */
export function findEventBySlug(tx: Tx, slug: string): Promise<Event | null> {
  return tx.event.findFirst({ where: { slug, deletedAt: null } });
}
