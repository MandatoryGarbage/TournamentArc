"use client";

import type { Role } from "@tournamentarc/db";
import { useEffect, useState } from "react";
import { Bracket, type BracketProps } from "@/components/bracket";
import { positionKey } from "@/components/bracket/section";
import { MatchPanel } from "@/components/match-panel";
import { ParticipantPanel } from "@/components/participant-panel";
import type { PageMatch } from "@/server/tournament-page";
import { staffRoleAction } from "./actions";

/** The Staff role of whoever is signed in, learned after load: `undefined` until known, `null` for everyone else. */
export function useStaffRole(slug: string, enabled = true): Role | null | undefined {
  const [found, setFound] = useState<{ slug: string; role: Role | null } | undefined>();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    staffRoleAction(slug).then(
      (role) => current && setFound({ slug, role }),
      () => current && setFound({ slug, role: null }),
    );
    return () => {
      current = false;
    };
  }, [slug, enabled]);
  return enabled && found?.slug === slug ? found.role : undefined;
}

export interface MatchBracketProps extends Omit<BracketProps, "onMatchSelect"> {
  tournamentId: string;
  slug: string;
  /** The stored Matches, to turn a tapped position into a Match id. */
  pageMatches: Pick<PageMatch, "matchId" | "position" | "version">[];
  /** Staff screens know already. Public pages leave it out and learn it after load. */
  staff?: boolean;
}

/**
 * A Bracket whose Matches open the Match panel for staff (ui-core spec §6.4), whose names open the Participant panel (§6.6): always on a staff
 * screen, and on the public pages only once the signed-in User turns out to be staff. For everyone
 * else it's the plain read-only Bracket, drawn the same on the server.
 */
export function MatchBracket({
  tournamentId,
  slug,
  pageMatches: stored,
  staff,
  ...bracket
}: MatchBracketProps) {
  const role = useStaffRole(slug, staff === undefined);
  const interactive = (staff ?? role != null) && stored.length > 0;
  const [matchId, setMatchId] = useState<string | null>(null);
  const [participantId, setParticipantId] = useState<string | null>(null);

  const select = (position: Parameters<NonNullable<BracketProps["onMatchSelect"]>>[0]) => {
    const key = positionKey(position);
    const match = stored.find((m) => positionKey(m.position) === key);
    if (match) setMatchId(match.matchId);
  };

  return (
    <>
      <Bracket {...bracket} onMatchSelect={interactive ? select : undefined} />
      {interactive && (
        <>
          <MatchPanel
            tournamentId={tournamentId}
            slug={slug}
            matchId={matchId}
            liveVersion={stored.find((m) => m.matchId === matchId)?.version}
            onClose={() => setMatchId(null)}
            onParticipantSelect={(id) => {
              setMatchId(null);
              setParticipantId(id);
            }}
          />
          <ParticipantPanel
            tournamentId={tournamentId}
            slug={slug}
            participantId={participantId}
            onClose={() => setParticipantId(null)}
          />
        </>
      )}
    </>
  );
}
