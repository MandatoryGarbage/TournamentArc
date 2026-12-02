import type { TournamentStatus } from "@tournamentarc/db";
import type { MatchPosition } from "@tournamentarc/bracket-engine";
import type { TournamentPage } from "@/server/tournament-page";

/**
 * What a live page tracks: the Tournament, its status and the Matches' `version`s. Routes pass just
 * this across the client boundary. `position` is optional: a staff screen whose read isn't a
 * Bracket (the Match queue, Participants) has none, and then nothing flashes by position.
 */
export interface LivePageData {
  tournamentId: string;
  status: TournamentStatus;
  matches: { matchId: string; version: number; position?: MatchPosition }[];
}

export function livePageData({
  tournamentId,
  status,
  matches,
}: Pick<TournamentPage, "tournamentId" | "status" | "matches">): LivePageData {
  return { tournamentId, status, matches };
}
