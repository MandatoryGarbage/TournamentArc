"use client";

import { useState } from "react";
import { useOpenMatchOnCorrection, useRoundRobinOverlay } from "@/components/offline/use-overlays";
import { RoundRobinPool } from "@/components/round-robin/round-robin-pool";
import type { RoundRobinData, RoundRobinMatch } from "@/components/round-robin/model";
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
}: {
  tournamentId: string;
  slug: string;
  /** Staff screens know already. Public pages leave it out and learn it after load. */
  staff?: boolean;
  data: RoundRobinData;
  pool: number;
  label: string;
  className?: string;
}) {
  const role = useStaffRole(tournamentId, staff === undefined);
  const interactive = (staff ?? role != null) && data.matches.length > 0;
  const overlay = useRoundRobinOverlay(data.matches);
  const [matchId, setMatchId] = useState<string | null>(null);

  // "Correct instead?" on a Conflict opens the Match's panel.
  useOpenMatchOnCorrection((id) => {
    const match = data.matches.find((m) => m.matchId === id);
    if (interactive && match && match.position.pool === pool) setMatchId(id);
  });

  const select = (match: RoundRobinMatch) => {
    if (match.matchId !== null) setMatchId(match.matchId);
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
        className={className}
      />
      {interactive && (
        <MatchAndParticipantPanels
          tournamentId={tournamentId}
          slug={slug}
          matchId={matchId}
          liveVersion={data.matches.find((m) => m.matchId === matchId)?.version}
          onClose={() => setMatchId(null)}
        />
      )}
    </>
  );
}
