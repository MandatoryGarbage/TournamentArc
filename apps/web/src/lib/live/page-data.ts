import type { TournamentPage } from "@/server/tournament-page";

/** The part of the Tournament page read a live page tracks. Routes pass just this across to the client. */
export type LivePageData = Pick<TournamentPage, "tournamentId" | "status" | "matches">;

export function livePageData({ tournamentId, status, matches }: TournamentPage): LivePageData {
  return { tournamentId, status, matches };
}
