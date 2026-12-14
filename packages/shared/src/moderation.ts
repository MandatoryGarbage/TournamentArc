import { z } from "zod";
import { slug } from "./slugs";

// Moderation (ADR-0005): a site admin can Take down any Tournament or Event.

const id = z.string().min(1);

export const takeDownTournamentInput = z.object({ tournamentId: id });
export type TakeDownTournamentInput = z.input<typeof takeDownTournamentInput>;

export const takeDownEventInput = z.object({ eventId: id });
export type TakeDownEventInput = z.input<typeof takeDownEventInput>;

// The Take down page (`/admin/take-down`, ADR-0005, ADR-0006): a site admin pastes a link or a slug and
// the app looks up what it points to before anything is taken down.

/**
 * What a pasted link or slug points to. A bare slug could be a standalone Tournament, an Event or
 * both, so it's its own kind and the lookup returns every match. `/e/{event}/{tournament}` is that one
 * Tournament inside the Event.
 */
export const takeDownTarget = z.discriminatedUnion("type", [
  z.object({ type: z.literal("tournament"), slug: slug, eventSlug: slug.nullable() }),
  z.object({ type: z.literal("event"), slug: slug }),
  z.object({ type: z.literal("image"), imageId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }),
  z.object({ type: z.literal("slug"), slug: slug }),
]);
export type TakeDownTarget = z.infer<typeof takeDownTarget>;
