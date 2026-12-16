"use client";

import type { UnstartedMatch } from "@tournamentarc/shared";
import { Panel, PanelBody, PanelDescription, PanelHeader, PanelTitle } from "@/components/ui/panel";
import { type ReadyStage, unstartedKey, UnstartedReport } from "./unstarted-report";

/**
 * The Match panel's counterpart for a Match of a Stage that hasn't started: there's no stored Match
 * to Call or correct, only its result to record, which starts the Stage.
 */
export function UnstartedMatchPanel({
  tournamentId,
  stage,
  match,
  onClose,
}: {
  tournamentId: string;
  stage: ReadyStage;
  /** `null` keeps it closed. */
  match: UnstartedMatch | null;
  onClose: () => void;
}) {
  return (
    <Panel open={match !== null} onClose={onClose}>
      {match && (
        <>
          <PanelHeader>
            <PanelTitle className="pr-8 wrap-anywhere">
              {match.participantA.entryName} vs {match.participantB.entryName}
            </PanelTitle>
            <PanelDescription>
              {stage.stageName} · {match.poolLabel ?? `Pool ${match.poolNumber}`} · {match.roundName}
            </PanelDescription>
          </PanelHeader>
          <PanelBody>
            <p className="text-sm">{stage.stageName} hasn&apos;t started. Recording a result starts it.</p>
            <p className="text-sm text-muted-foreground">
              Seed {match.participantA.seed} {match.participantA.entryName} · Seed {match.participantB.seed}{" "}
              {match.participantB.entryName}
            </p>
            <UnstartedReport
              key={unstartedKey(match)}
              tournamentId={tournamentId}
              stage={stage}
              match={match}
              onRecorded={onClose}
            />
          </PanelBody>
        </>
      )}
    </Panel>
  );
}
