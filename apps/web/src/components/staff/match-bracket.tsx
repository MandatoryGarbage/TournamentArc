"use client";

import type { Role } from "@tournamentarc/db";
import { useEffect, useMemo, useState } from "react";
import { Bracket, type BracketProps } from "@/components/bracket";
import { positionKey, sectionMatches } from "@/components/bracket/section";
import { UnstartedMatchPanel } from "@/components/unstarted/unstarted-match-panel";
import { type ReadyStage, unstartedKey } from "@/components/unstarted/unstarted-report";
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

/** An unstarted Match's place, as the Bracket names it. */
const engineSides = { WINNERS: "winners", LOSERS: "losers", GRAND_FINALS: "grandFinals" } as const;

export interface MatchBracketProps extends Omit<BracketProps, "onMatchSelect" | "canSelect"> {
  tournamentId: string;
  slug: string;
  /** The stored Matches, to turn a tapped position into a Match id. */
  pageMatches: Pick<PageMatch, "matchId" | "position" | "version">[];
  /** Staff screens know already. Public pages leave it out and learn it after load. */
  staff?: boolean;
  /** The drawn Stage hasn't started, but recording one of these Matches' results would start it. */
  unstarted?: ReadyStage;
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
  unstarted,
  ...bracket
}: MatchBracketProps) {
  const role = useStaffRole(tournamentId, staff === undefined);
  const interactive = (staff ?? role != null) && (stored.length > 0 || unstarted !== undefined);
  // Inside `manage`, Queued reports are applied to the Matches (ui-core §6.9): their results and
  // the Matches they fill are drawn as Provisional. Qualifier slots and Placements never follow them.
  const overlay = useBracketOverlay(bracket.matches, bracket.bracketId);
  const refs = useMatchRefs(stored, bracket.bracketId);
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

  const [picked, setPicked] = useState<string | null>(null);
  const waiting = useMemo(
    () =>
      new Map(
        (unstarted?.matches ?? []).flatMap((m) =>
          m.side === "ROUND_ROBIN"
            ? []
            : [
                [
                  positionKey({ side: engineSides[m.side], round: m.round, position: m.position }),
                  m,
                ] as const,
              ],
        ),
      ),
    [unstarted],
  );

  const select = (position: Parameters<NonNullable<BracketProps["onMatchSelect"]>>[0]) => {
    const key = positionKey(position);
    const match = refs.find((m) => positionKey(m.position) === key);
    if (match) return setMatchId(match.matchId);
    const found = waiting.get(key);
    if (found) setPicked(unstartedKey(found));
  };

  return (
    <>
      <Bracket
        {...bracket}
        matches={overlay.matches}
        provisional={overlay.provisional.size > 0 ? overlay.provisional : undefined}
        onMatchSelect={interactive ? select : undefined}
        canSelect={
          unstarted &&
          ((position) => {
            const key = positionKey(position);
            return waiting.has(key) || refs.some((m) => positionKey(m.position) === key);
          })
        }
      />
      {interactive && unstarted && (
        <UnstartedMatchPanel
          tournamentId={tournamentId}
          stage={unstarted}
          match={unstarted.matches.find((m) => unstartedKey(m) === picked) ?? null}
          onClose={() => setPicked(null)}
        />
      )}
      {/* Stays while a Match is open, so a reset that leaves nothing to tap still says so. */}
      {(interactive || matchId !== null) && (
        <MatchAndParticipantPanels
          tournamentId={tournamentId}
          slug={slug}
          matchId={matchId}
          liveVersion={refs.find((m) => m.matchId === matchId)?.version ?? (matchId ? "gone" : undefined)}
          onClose={() => setMatchId(null)}
        />
      )}
    </>
  );
}
