"use client";

import type { Role } from "@tournamentarc/db";
import { useEffect, useMemo, useState } from "react";
import { Bracket, type BracketProps } from "@/components/bracket";
import { positionKey, sectionMatches } from "@/components/bracket/section";
import { useBracketOverlay, useMatchRefs, useOpenMatchOnCorrection } from "@/components/offline/use-overlays";
import { MatchAndParticipantPanels } from "./match-and-participant-panels";
import type { PageMatch } from "@/server/tournament-page";
import { staffRoleAction } from "./actions";

/** The Staff role of whoever is signed in, learned after load: `undefined` until known, `null` for everyone else. */
export function useStaffRole(tournamentId: string, enabled = true): Role | null | undefined {
  const [found, setFound] = useState<{ tournamentId: string; role: Role | null } | undefined>();
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    staffRoleAction(tournamentId).then(
      (role) => current && setFound({ tournamentId, role }),
      () => current && setFound({ tournamentId, role: null }),
    );
    return () => {
      current = false;
    };
  }, [tournamentId, enabled]);
  return enabled && found?.tournamentId === tournamentId ? found.role : undefined;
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
  const role = useStaffRole(tournamentId, staff === undefined);
  const interactive = (staff ?? role != null) && stored.length > 0;
  // Inside `manage`, Queued reports are applied to the Matches (ui-core §6.9): their results and
  // the Matches they fill are drawn as Provisional. Qualifier slots and Placements never follow them.
  const overlay = useBracketOverlay(bracket.matches);
  const refs = useMatchRefs(stored);
  const [matchId, setMatchId] = useState<string | null>(null);

  // "Correct instead?" on a Conflict opens the Match's panel, on the Bracket section that draws it.
  const drawn = useMemo(
    () =>
      new Set(
        sectionMatches(bracket.layout, bracket.section ?? { kind: "bracket" }).map((m) =>
          positionKey(m.position),
        ),
      ),
    [bracket.layout, bracket.section],
  );
  useOpenMatchOnCorrection((id) => {
    const ref = refs.find((m) => m.matchId === id);
    if (interactive && ref && drawn.has(positionKey(ref.position))) setMatchId(id);
  });

  const select = (position: Parameters<NonNullable<BracketProps["onMatchSelect"]>>[0]) => {
    const key = positionKey(position);
    const match = refs.find((m) => positionKey(m.position) === key);
    if (match) setMatchId(match.matchId);
  };

  return (
    <>
      <Bracket
        {...bracket}
        matches={overlay.matches}
        provisional={overlay.provisional.size > 0 ? overlay.provisional : undefined}
        onMatchSelect={interactive ? select : undefined}
      />
      {interactive && (
        <MatchAndParticipantPanels
          tournamentId={tournamentId}
          slug={slug}
          matchId={matchId}
          liveVersion={refs.find((m) => m.matchId === matchId)?.version}
          onClose={() => setMatchId(null)}
        />
      )}
    </>
  );
}
