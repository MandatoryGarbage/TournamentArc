import type { EventBrandingColors, EventBrandingImages } from "@/lib/events/branding";
import { liveImageId } from "./event-images";
import type { Db } from "./operation";

/**
 * The Branding (docs/specs/events.md §2.2: colors, banner and logo) of the Event a Tournament is in, or `null` when it's in
 * none, or its Event has no Branding. Keys off the Tournament's own `eventId`, not the URL it was
 * opened at, so every public page of a Tournament in an Event is branded the same way. Public data:
 * the page that calls it has already decided the viewer may see the Tournament.
 */
export async function eventBrandingForTournament(
  db: Db,
  tournamentId: string,
): Promise<(EventBrandingColors & EventBrandingImages) | null> {
  const tournament = await db.tournament.findUnique({
    where: { id: tournamentId },
    select: {
      event: {
        select: {
          mainColor: true,
          accentColor: true,
          deletedAt: true,
          bannerImage: { select: { id: true, removedAt: true } },
          logoImage: { select: { id: true, removedAt: true } },
        },
      },
    },
  });
  const event = tournament?.event;
  if (!event || event.deletedAt) return null;
  const bannerImageId = liveImageId(event.bannerImage);
  const logoImageId = liveImageId(event.logoImage);
  if (!event.mainColor && !event.accentColor && !bannerImageId && !logoImageId) return null;
  return { mainColor: event.mainColor, accentColor: event.accentColor, bannerImageId, logoImageId };
}
