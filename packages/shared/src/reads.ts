import { z } from "zod";
import type { format, role } from "./setup";

// Inputs to the public reads (docs/specs/tournament-core.md §3.3). They need no Staff role.

const id = z.string().min(1);

/** A Tournament's Placements. */
export const tournamentPlacementsInput = z.object({ tournamentId: id });
export type TournamentPlacementsInput = z.input<typeof tournamentPlacementsInput>;

/** One Player's Placements across every Tournament they've entered. */
export const playerPlacementsInput = z.object({ playerId: id });
export type PlayerPlacementsInput = z.input<typeof playerPlacementsInput>;

/**
 * The Tournament page, by the Tournament's slug, and by its Event's slug (`/e/{event}/{tournament}`)
 * when it's in one. Any string: a slug no Tournament has (or one the viewer can't see) is simply not
 * found, and a Tournament in an Event isn't found without its `eventSlug`, or the other way round.
 */
export const tournamentPageInput = z.object({
  slug: z.string().min(1),
  eventSlug: z.string().min(1).nullish(),
});
export type TournamentPageInput = z.input<typeof tournamentPageInput>;

/** A Tournament's status, as the lists show it. Kept by the core (tournament-core spec §2). */
export type TournamentListStatus = "DRAFT" | "STARTED" | "COMPLETED";

/** One Tournament in the home list (ui-core spec §4). */
export interface TournamentListItem {
  tournamentId: string;
  name: string;
  /** Its URL is `/t/{slug}`, or `/e/{eventSlug}/{slug}` in an Event. */
  slug: string;
  /** The slug of the Event it's in, or `null` for a standalone Tournament. */
  eventSlug: string | null;
  title: { titleId: string; name: string };
  format: z.infer<typeof format>;
  status: TournamentListStatus;
  participantCount: number;
}

/** One Tournament in "My Tournaments": any the signed-in User is staff on, Published or not. */
export interface MyTournamentItem extends TournamentListItem {
  published: boolean;
  /** The User's Staff role in it. */
  role: z.infer<typeof role>;
}
