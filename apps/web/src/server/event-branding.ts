import type { EventBrandingColors } from "@/lib/events/branding";
import type { Db } from "./operation";

/**
 * The Branding (docs/specs/events.md §2.2) of the Event a Tournament is in, or `null` when it's in
 * none, or its Event has no colors. Keys off the Tournament's own `eventId`, not the URL it was
 * opened at, so every public page of a Tournament in an Event is branded the same way. Public data:
 * the page that calls it has already decided the viewer may see the Tournament.
 */
export async function eventBrandingForTournament(
  db: Db,
  tournamentId: string,
): Promise<EventBrandingColors | null> {
  const tournament = await db.tournament.findUnique({
    where: { id: tournamentId },
    select: { event: { select: { mainColor: true, accentColor: true, deletedAt: true } } },
  });
  const event = tournament?.event;
  if (!event || event.deletedAt || (!event.mainColor && !event.accentColor)) return null;
  return { mainColor: event.mainColor, accentColor: event.accentColor };
}
