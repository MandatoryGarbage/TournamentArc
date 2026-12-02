"use client";

import { useState } from "react";
import { MatchPanel } from "@/components/match-panel";
import { ParticipantPanel } from "@/components/participant-panel";
import { MatchQueue, type MatchQueueProps } from "./match-queue";

/**
 * The Match queue with its Match panel and Participant panel: the page is a Server Component, so the
 * open ids live here. Tapping a name in the Match panel swaps it for that Participant's panel.
 */
export function QueueWithPanel(props: Omit<MatchQueueProps, "onOpenMatchPanel">) {
  const [matchId, setMatchId] = useState<string | null>(null);
  const [participantId, setParticipantId] = useState<string | null>(null);
  return (
    <>
      <MatchQueue {...props} onOpenMatchPanel={setMatchId} />
      <MatchPanel
        tournamentId={props.tournamentId}
        slug={props.slug}
        matchId={matchId}
        // A Match that left the queue was Completed (or DQ'd): by someone else, or by this panel's own save.
        liveVersion={props.rows.find((r) => r.matchId === matchId)?.version ?? "gone"}
        onClose={() => setMatchId(null)}
        onParticipantSelect={(id) => {
          setMatchId(null);
          setParticipantId(id);
        }}
      />
      <ParticipantPanel
        tournamentId={props.tournamentId}
        slug={props.slug}
        participantId={participantId}
        onClose={() => setParticipantId(null)}
      />
    </>
  );
}
