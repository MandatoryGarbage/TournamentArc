import { z } from "zod";

// Slugs: the readable parts of the public URLs, `/t/{tournament}/{stage}/{pool}` (ui-core spec §4).

/** The longest a slug can be. */
export const SLUG_MAX_LENGTH = 60;

/** Lowercase ASCII letters and digits in runs joined by single hyphens, such as `weekly-12`. */
export const slug = z
  .string()
  .trim()
  .min(1)
  .max(SLUG_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, digits and single hyphens");

/**
 * The slug a name makes, before checking whether it's free: accents dropped, lowercased, anything
 * that isn't a letter or digit turned into a single hyphen, cut to SLUG_MAX_LENGTH. `fallback` when
 * the name leaves nothing, for example one written only in emoji. "Weekly #12: Café" → `weekly-12-cafe`.
 */
export function slugify(name: string, fallback: string): string {
  const made = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/, "");
  return made || fallback;
}

/**
 * The `n`th slug to try for `base`: `base` itself first, then `base-2`, `base-3`… shortening `base`
 * so the slug stays within SLUG_MAX_LENGTH.
 */
export function numberedSlug(base: string, n: number): string {
  if (n <= 1) return base;
  const suffix = `-${n}`;
  return `${base.slice(0, SLUG_MAX_LENGTH - suffix.length).replace(/-+$/, "")}${suffix}`;
}

/**
 * Slugs a Stage can't have, because a route under `/t/{tournament}/` already uses them (ui-core
 * spec §4). Add any new route there to this list. The migration `20261201000000_slugs` repeats it
 * for the slugs it backfilled.
 */
export const RESERVED_STAGE_SLUGS: readonly string[] = ["manage"];

/**
 * Slugs a Tournament in an Event can't have, because `/e/{event}/manage` is the Event's dashboard
 * (docs/specs/events.md §6.1). Standalone Tournaments live under `/t/`, where nothing clashes.
 */
export const RESERVED_EVENT_TOURNAMENT_SLUGS: readonly string[] = ["manage"];

/**
 * Slugs for `names`, in order, made unique among themselves and kept off `reserved`: two Stages both
 * named "Pools" get `pools` and `pools-2`, and with RESERVED_STAGE_SLUGS a Stage named "Manage" gets
 * `manage-2`.
 */
export function uniqueSlugs(
  names: readonly string[],
  fallback: string,
  reserved: readonly string[] = [],
): string[] {
  const taken = new Set<string>(reserved);
  return names.map((name) => {
    const base = slugify(name, fallback);
    let n = 1;
    while (taken.has(numberedSlug(base, n))) n++;
    const made = numberedSlug(base, n);
    taken.add(made);
    return made;
  });
}
