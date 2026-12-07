// A Tournament's pages are served at two URLs (docs/specs/events.md §6.1): `/t/{tournament}/…` for a
// standalone Tournament, and `/e/{event}/{tournament}/…` for one in an Event. The routes under
// `app/e/[event]/[tournament]` re-export the pages and layouts here, so each is written once and
// reads its Tournament from these params: `event` is only there under `/e/…`.

export interface TournamentRouteParams {
  /** The Event's slug, from `/e/{event}/…`. Absent under `/t/…`. */
  event?: string;
  tournament: string;
}

/** The slugs a route's params give: what the reads and `requireStaffArea` take. */
export async function tournamentSlugsOf(
  params: Promise<TournamentRouteParams>,
): Promise<{ slug: string; eventSlug: string | undefined }> {
  const { event, tournament } = await params;
  return { slug: tournament, eventSlug: event };
}
