"use client";

import { useState } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { useOperation } from "@/lib/operations/use-operation";
import { startStageAction } from "./actions";

type StartAction = typeof startStageAction;

/** An Admin's Start button for a later Stage. It asks once, since starting locks the Stage's Participants. */
export function StartStageButton({
  tournamentId,
  slug,
  stageId,
  stageName,
  fromPools = false,
  action = startStageAction,
}: {
  tournamentId: string;
  slug: string;
  stageId: string;
  stageName: string;
  /** The Stage after round robin Pools: starting it builds the Bracket from the Qualifiers. */
  fromPools?: boolean;
  action?: StartAction;
}) {
  const [confirming, setConfirming] = useState(false);
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => setConfirming(false) });
  const start = () => run({ tournamentId, slug, stageId });

  return (
    <div className="flex flex-col items-start gap-2">
      {confirming ? (
        <div role="alertdialog" aria-label={`Confirm start of ${stageName}`} className="flex flex-col gap-2">
          <p className="text-sm">
            {fromPools
              ? `Starting ${stageName} lays it out from the Qualifiers of the Stage before, by their Entry Seed, and locks them. This can't be undone.`
              : `Starting ${stageName} locks its Participants. This can't be undone.`}
          </p>
          <div className="flex gap-2">
            <Button className="h-12" disabled={saving} onClick={start}>
              Confirm start of {stageName}
            </Button>
            <Button className="h-12" variant="outline" disabled={saving} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button className="h-12" onClick={() => setConfirming(true)}>
          Start {stageName}
        </Button>
      )}
      <SaveStatus state={state} onRetry={retry} savedLabel={`${stageName} started`} />
    </div>
  );
}
