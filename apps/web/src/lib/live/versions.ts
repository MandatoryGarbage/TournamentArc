import type { LiveMatch } from "@tournamentarc/shared";

// Keeping the newest copy of a Match (ui-core spec §8). Events from different operations can arrive
// out of order, and a page read can finish after an event it doesn't include, so a client never
// goes back to a Match with a lower `version` than one it has already seen (ADR-0001).

/** The highest `version` seen for each Match, by id. */
export type MatchVersions = Map<string, number>;

/**
 * Notes a copy of a Match. Returns true when it's newer than any copy seen so far (the page then
 * needs to catch up), false when it's the same or older and changes nothing.
 */
export function noteMatch(seen: MatchVersions, match: Pick<LiveMatch, "id" | "version">): boolean {
  const known = seen.get(match.id);
  if (known !== undefined && match.version <= known) return false;
  seen.set(match.id, match.version);
  return true;
}

/** Folds a page read's Matches into `seen`, so older events about them are ignored. */
export function noteRead(
  seen: MatchVersions,
  matches: readonly { matchId: string; version: number }[],
): void {
  for (const m of matches) noteMatch(seen, { id: m.matchId, version: m.version });
}

/** Whether a page read is older than an event already seen: some Match it holds is behind. */
export function readIsBehind(
  seen: ReadonlyMap<string, number>,
  matches: readonly { matchId: string; version: number }[],
): boolean {
  return matches.some((m) => m.version < (seen.get(m.matchId) ?? 0));
}

/**
 * The Matches whose copy changed between two page reads: new ones, and ones with a higher
 * `version`. That includes Matches a correction cleared, because clearing bumps the version.
 */
export function changedMatches<M extends { matchId: string; version: number }>(
  before: readonly { matchId: string; version: number }[],
  after: readonly M[],
): M[] {
  const was = new Map(before.map((m) => [m.matchId, m.version]));
  return after.filter((m) => {
    const version = was.get(m.matchId);
    return version === undefined || m.version > version;
  });
}
