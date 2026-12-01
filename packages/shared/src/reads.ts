import { z } from "zod";

// Inputs to the public reads (docs/specs/tournament-core.md §3.3). They need no Staff role.

const id = z.string().min(1);

/** A Tournament's Placements. */
export const tournamentPlacementsInput = z.object({ tournamentId: id });
export type TournamentPlacementsInput = z.input<typeof tournamentPlacementsInput>;

/** One Player's Placements across every Tournament they've entered. */
export const playerPlacementsInput = z.object({ playerId: id });
export type PlayerPlacementsInput = z.input<typeof playerPlacementsInput>;

/**
 * The Tournament page, by the Tournament's slug. Any string: a slug no Tournament has (or one the
 * viewer can't see) is simply not found.
 */
export const tournamentPageInput = z.object({ slug: z.string().min(1) });
export type TournamentPageInput = z.input<typeof tournamentPageInput>;
