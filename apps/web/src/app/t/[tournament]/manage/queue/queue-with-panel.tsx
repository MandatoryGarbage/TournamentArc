"use client";

import { useState } from "react";
import { StageBoundaryNotice } from "@/components/offline/stage-boundary-notice";
import { useOpenMatchOnCorrection, useQueueRows } from "@/components/offline/use-overlays";
import { MatchAndParticipantPanels } from "@/components/staff/match-and-participant-panels";
import { MatchQueue, type MatchQueueProps } from "./match-queue";

/**
 * The Match queue with its Match panel and Participant panel: the page is a Server Component, so the
 * open Match lives here. Tapping a name in the Match panel opens that Participant's panel.
 */
export function QueueWithPanel(props: Omit<MatchQueueProps, "onOpenMatchPanel">) {
  const [matchId, setMatchId] = useState<string | null>(null);
  // Inside `manage`, Queued reports are applied to the server's rows (ui-core §6.9).
  const rows = useQueueRows(props.rows);
  useOpenMatchOnCorrection(setMatchId);
  return (
    <>
      <StageBoundaryNotice />
      <MatchQueue {...props} rows={rows} onOpenMatchPanel={setMatchId} />
      <MatchAndParticipantPanels
        tournamentId={props.tournamentId}
        slug={props.slug}
        matchId={matchId}
        // A Match that left the queue was Completed (or DQ'd): by someone else, or by this panel's own save.
        liveVersion={rows.find((r) => r.matchId === matchId)?.version ?? "gone"}
        onClose={() => setMatchId(null)}
      />
    </>
  );
}
