"use client";

import { useState } from "react";
import { useOpenMatchOnCorrection, useRoundRobinOverlay } from "@/components/offline/use-overlays";
import { RoundRobinPool } from "@/components/round-robin/round-robin-pool";
import { isStored, type RoundRobinData, type RoundRobinMatch } from "@/components/round-robin/model";
import { UnstartedMatchPanel } from "@/components/unstarted/unstarted-match-panel";
import { type ReadyStage, unstartedKey } from "@/components/unstarted/unstarted-report";
import { MatchAndParticipantPanels } from "./match-and-participant-panels";
import { useStaffRole } from "./match-bracket";

/**
 * A round robin Pool whose Matches open the Match panel for staff (ui-core spec §6.4), Completed
 * ones included, which is how a result is corrected (round-robin spec §4.5). The round robin twin of
 * `MatchBracket`: always interactive on a staff screen, and on the public pages only once the
 * signed-in User turns out to be staff. For everyone else it's the plain read-only Pool, drawn the
 * same on the server. Inside `manage`, Queued reports are drawn as Provisional in the grid and By
 * Round, and never count in the Standings.
 */
export function MatchRoundRobinPool({
  tournamentId,
  slug,
  staff,
  data,
  pool,
  label,
  className,
  unstarted,
}: {
  tournamentId: string;
  slug: string;
  /** Staff screens know already. Public pages leave it out and learn it after load. */
  staff?: boolean;
  data: RoundRobinData;
  pool: number;
  label: string;
  className?: string;
  /** This Pool's Stage hasn't started, but recording one of these Matches' results would start it. */
  unstarted?: ReadyStage;
}) {
  const role = useStaffRole(tournamentId, staff === undefined);
  const interactive = (staff ?? role != null) && (data.matches.length > 0 || unstarted !== undefined);
  const overlay = useRoundRobinOverlay(data.matches);
  const [matchId, setMatchId] = useState<string | null>(null);

  // "Correct instead?" on a Conflict opens the Match's panel.
  useOpenMatchOnCorrection((id) => {
    const match = data.matches.find((m) => m.matchId === id);
    if (interactive && match && match.position.pool === pool) setMatchId(id);
  });

  const [picked, setPicked] = useState<string | null>(null);
  const unstartedAt = ({ position }: RoundRobinMatch) =>
    unstarted?.matches.find(
      (m) => m.poolNumber === position.pool && m.round === position.round && m.position === position.position,
    );
  const select = (match: RoundRobinMatch) => {
    if (match.matchId !== null) return setMatchId(match.matchId);
    const found = unstartedAt(match);
    if (found) setPicked(unstartedKey(found));
  };

  return (
    <>
      <RoundRobinPool
        data={data}
        pool={pool}
        label={label}
        display={overlay.matches}
        provisional={overlay.provisional.size > 0 ? overlay.provisional : undefined}
        onMatchSelect={interactive ? select : undefined}
        canSelect={unstarted && ((match) => isStored(match) || unstartedAt(match) !== undefined)}
        className={className}
      />
      {interactive && unstarted && (
        <UnstartedMatchPanel
          tournamentId={tournamentId}
          stage={unstarted}
          match={unstarted.matches.find((m) => unstartedKey(m) === picked) ?? null}
          onClose={() => setPicked(null)}
        />
      )}
      {(interactive || matchId !== null) && (
        <MatchAndParticipantPanels
          tournamentId={tournamentId}
          slug={slug}
          matchId={matchId}
          liveVersion={
            data.matches.find((m) => m.matchId === matchId)?.version ?? (matchId ? "gone" : undefined)
          }
          onClose={() => setMatchId(null)}
        />
      )}
    </>
  );
}
