// Where a Tournament's pages are (ui-core spec §4, docs/specs/events.md §6.1). A standalone Tournament
// is at `/t/{tournament}`, one in an Event at `/e/{event}/{tournament}`, with the same pages under
// both. Every link to a Tournament goes through here, so none of them can point at the wrong URL.
// Pure, so the server, the client and the proxy share it.

/** What a Tournament's URL is made from. */
export interface TournamentRef {
  slug: string;
  /** The slug of the Event it's in, or `null` for a standalone Tournament. */
  eventSlug: string | null;
}

/** The Tournament's page. Everything else of it is under this. */
export function tournamentHref({ slug, eventSlug }: TournamentRef): string {
  return eventSlug ? `/e/${eventSlug}/${slug}` : `/t/${slug}`;
}

/** The Tournament's `/manage` staff area. */
export function tournamentManageHref(tournament: TournamentRef): string {
  return `${tournamentHref(tournament)}/manage`;
}

/** A Stage's page, by the Stage's slug. */
export function stageHref(tournament: TournamentRef, stageSlug: string): string {
  return `${tournamentHref(tournament)}/${stageSlug}`;
}

/** A Pool's page, by the Pool's label or else its number. */
export function poolHref(
  tournament: TournamentRef,
  stageSlug: string,
  pool: { label: string | null; number: number },
): string {
  return `${stageHref(tournament, stageSlug)}/${encodeURIComponent(pool.label ?? String(pool.number))}`;
}

/** The route patterns of a Tournament's pages, for `revalidatePath` (which takes patterns for dynamic routes). */
export const TOURNAMENT_ROUTES = ["/t/[tournament]", "/e/[event]/[tournament]"] as const;
