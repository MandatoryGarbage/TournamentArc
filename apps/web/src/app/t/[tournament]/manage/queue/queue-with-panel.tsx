"use client";

import { useState } from "react";
import { MatchPanel } from "@/components/match-panel";
import { MatchQueue, type MatchQueueProps } from "./match-queue";

/** The Match queue with its Match panel: the page is a Server Component, so the open Match lives here. */
export function QueueWithPanel(props: Omit<MatchQueueProps, "onOpenMatchPanel">) {
  const [matchId, setMatchId] = useState<string | null>(null);
  return (
    <>
      <MatchQueue {...props} onOpenMatchPanel={setMatchId} />
      <MatchPanel
        tournamentId={props.tournamentId}
        slug={props.slug}
        matchId={matchId}
        onClose={() => setMatchId(null)}
      />
    </>
  );
}
