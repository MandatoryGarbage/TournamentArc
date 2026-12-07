"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { manageHref } from "@/lib/manage/sections";
import { useOperation } from "@/lib/operations/use-operation";
import type { SetupPage } from "@/server/setup-page";
import { startFirstStageAction } from "./projected-actions";

type StartAction = typeof startFirstStageAction;

/**
 * Start Stage 1 (spec §5.8), at the bottom of the readiness checklist. Disabled while anything
 * blocks. The confirmation lists the warnings to accept and says starting locks the Participants,
 * Seeds and Stages. After it starts, the Tournament is Published and `/manage` opens on Queue.
 */
export function StartStage1({
  setup,
  action = startFirstStageAction,
}: {
  setup: Pick<
    SetupPage,
    "tournamentId" | "slug" | "eventSlug" | "status" | "stages" | "checklist" | "checkIn"
  >;
  action?: StartAction;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const acceptId = useId();
  const { state, run, retry, saving } = useOperation(action, {
    onSaved: () => {
      setConfirming(false);
      router.replace(manageHref(setup, "queue"));
    },
  });

  const stage = setup.stages[0];
  if (setup.status !== "DRAFT" || !stage) return null;

  const { warnings, ready } = setup.checklist;
  const needsAccept = warnings.length > 0;
  const stageName = stage.name;
  // Check-in warns but never blocks (registration spec §6.3): starting ends it, and sends no one away.
  const { checkIn } = setup;
  const checkInWarnings = checkIn.enabled
    ? [
        ...(checkIn.open ? ["Check-in is still open. Starting the Stage ends it."] : []),
        ...(checkIn.notCheckedInCount > 0
          ? [
              `${checkIn.notCheckedInCount} ${checkIn.notCheckedInCount === 1 ? "Participant hasn't" : "Participants haven't"} checked in.`,
            ]
          : []),
      ]
    : [];
  const open = () => {
    setAccepted(false);
    setConfirming(true);
  };
  const start = () =>
    run({
      tournamentId: setup.tournamentId,
      slug: setup.slug,
      stageId: stage.stageId,
      acceptWarnings: accepted,
    });

  return (
    <div className="flex flex-col items-start gap-2">
      {confirming ? (
        <div role="alertdialog" aria-label={`Confirm start of ${stageName}`} className="flex flex-col gap-2">
          <p className="text-sm">
            Starting {stageName} starts the Tournament and Publishes it. It locks the Participants, Seeds and
            Stages. This can&apos;t be undone.
          </p>
          {checkInWarnings.length > 0 && (
            <ul aria-label="Check-in" className="text-sm text-amber-700 dark:text-amber-400">
              {checkInWarnings.map((message) => (
                <li key={message}>{message}</li>
              ))}
            </ul>
          )}
          {needsAccept && (
            <div className="flex flex-col gap-1">
              <ul aria-label="Warnings" className="text-sm text-amber-700 dark:text-amber-400">
                {warnings.map((w, i) => (
                  <li key={i}>{w.message}</li>
                ))}
              </ul>
              <label htmlFor={acceptId} className="flex items-center gap-2 text-sm">
                <input
                  id={acceptId}
                  type="checkbox"
                  className="size-4"
                  checked={accepted}
                  onChange={(e) => setAccepted(e.target.checked)}
                />
                {warnings.length === 1 ? "I accept this warning" : "I accept these warnings"}
              </label>
            </div>
          )}
          <div className="flex gap-2">
            <Button
              className="h-12"
              disabled={saving || (needsAccept && !accepted)}
              onClick={() => void start()}
            >
              Confirm start of {stageName}
            </Button>
            <Button className="h-12" variant="outline" disabled={saving} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button className="h-12" disabled={!ready} onClick={open}>
          Start {stageName}
        </Button>
      )}
      <SaveStatus state={state} onRetry={retry} savedLabel={`${stageName} started`} />
    </div>
  );
}
