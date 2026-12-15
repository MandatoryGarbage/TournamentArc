import type { TournamentStatus } from "@tournamentarc/db";
import type { MatchPosition } from "@tournamentarc/bracket-engine";
import { flashKey } from "@/components/round-robin/model";
import type { TournamentPage } from "@/server/tournament-page";

/**
 * What a live page tracks: the Tournament, its status and the Matches' `version`s. Routes pass just
 * this across the client boundary. `position` is optional: a staff screen whose read isn't a
 * Bracket (the Match queue, Participants) has none, and then nothing flashes by position. A round
 * robin Match has no Bracket position: it flashes by `flashKey` instead.
 */
export interface LivePageData {
  tournamentId: string;
  status: TournamentStatus;
  matches: { matchId: string; version: number; position?: MatchPosition; flashKey?: string }[];
}

export function livePageData({
  tournamentId,
  status,
  matches,
  roundRobin,
}: Pick<TournamentPage, "tournamentId" | "status" | "matches"> &
  Partial<Pick<TournamentPage, "roundRobin">>): LivePageData {
  const roundRobinMatches = (roundRobin?.matches ?? []).flatMap((m) =>
    m.matchId === null ? [] : [{ matchId: m.matchId, version: m.version, flashKey: flashKey(m.position) }],
  );
  return {
    tournamentId,
    status,
    matches: roundRobinMatches.length === 0 ? matches : [...matches, ...roundRobinMatches],
  };
}
