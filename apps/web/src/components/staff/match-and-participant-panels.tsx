"use client";

import { useState } from "react";
import { MatchPanel, type MatchPanelProps } from "@/components/match-panel";
import { ParticipantPanel, ParticipantPanelContents } from "@/components/participant-panel";

/**
 * The Match panel with the Participant panel its names open (ui-core spec §6.4, §6.6), for a screen
 * that opens Matches. On desktop the Participant replaces the Match in the same dialog, with Back
 * returning to it. On a phone the Match sheet closes and the Participant's opens.
 */
export function MatchAndParticipantPanels({
  tournamentId,
  slug,
  matchId,
  onClose,
  liveVersion,
}: Pick<MatchPanelProps, "tournamentId" | "slug" | "matchId" | "onClose" | "liveVersion">) {
  const [participantId, setParticipantId] = useState<string | null>(null);
  return (
    <>
      <MatchPanel
        tournamentId={tournamentId}
        slug={slug}
        matchId={matchId}
        liveVersion={liveVersion}
        onClose={onClose}
        onParticipantSelect={(id) => {
          onClose();
          setParticipantId(id);
        }}
        renderParticipant={(id, onBack) => (
          <ParticipantPanelContents
            key={id}
            tournamentId={tournamentId}
            slug={slug}
            participantId={id}
            onBack={onBack}
          />
        )}
      />
      <ParticipantPanel
        tournamentId={tournamentId}
        slug={slug}
        participantId={participantId}
        onClose={() => setParticipantId(null)}
      />
    </>
  );
}
