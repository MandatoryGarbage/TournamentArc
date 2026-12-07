import { z } from "zod";

// Moderation (ADR-0005): a site admin can Take down any Tournament or Event.

const id = z.string().min(1);

export const takeDownTournamentInput = z.object({ tournamentId: id });
export type TakeDownTournamentInput = z.input<typeof takeDownTournamentInput>;

export const takeDownEventInput = z.object({ eventId: id });
export type TakeDownEventInput = z.input<typeof takeDownEventInput>;
