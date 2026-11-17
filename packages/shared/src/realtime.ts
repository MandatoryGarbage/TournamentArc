import { z } from "zod";

/** Socket.IO room name for everyone watching one tournament. */
export function tournamentRoom(tournamentId: string): string {
  return `tournament:${tournamentId}`;
}

/** Sent by a client to start receiving a tournament's live updates. */
export const joinTournamentPayload = z.object({
  tournamentId: z.string().min(1),
});
export type JoinTournamentPayload = z.infer<typeof joinTournamentPayload>;
