"use client";

import type { NextStage, UnstartedMatch } from "@tournamentarc/shared";
import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { ScoreInput } from "@/app/t/[tournament]/manage/queue/score-input";
import { reportUnstartedResultAction } from "@/app/t/[tournament]/manage/unstarted-actions";
import { outcomeOf, WinnerBlock } from "@/components/match-panel/outcome";
import { useOfflineState } from "@/components/offline/offline-reporting";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { failureMessage } from "@/lib/operations/messages";
import { useOperation } from "@/lib/operations/use-operation";

// Recording a result in a Stage that hasn't started (issue #274): it asks first, then starts the
// Stage and records the result together. Online only: it never goes through offline reporting's queue.

export type ReadyStage = Extract<NextStage, { status: "ready" }>;

type Result =
  { outcome: "PLAYED"; scoreA: number; scoreB: number } | { outcome: "DQ"; dqParticipantId: string };

/** Which Match this is and who is in it: a change to any of it is a different Match to report. */
export const unstartedKey = (m: UnstartedMatch): string =>
  [
    m.poolId,
    m.side,
    m.round,
    m.position,
    m.participantA.participantId,
    m.participantB.participantId,
    m.firstTo,
  ].join(":");

function subscribeOnline(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

function useIsOffline() {
  const reporting = useOfflineState();
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
  return !online || reporting?.connection === "offline";
}

/**
 * The Score input and DQ buttons for one Match that would be Ready, and the confirmation they open.
 * Cancel saves nothing and keeps the entered Score. Give it `key={unstartedKey(match)}`.
 */
export function UnstartedReport({
  tournamentId,
  stage,
  match,
  onRecorded,
  action = reportUnstartedResultAction,
}: {
  tournamentId: string;
  stage: ReadyStage;
  match: UnstartedMatch;
  onRecorded?: () => void;
  action?: typeof reportUnstartedResultAction;
}) {
  const [pending, setPending] = useState<Result | null>(null);
  const offline = useIsOffline();
  const router = useRouter();
  const save = useOperation(action, {
    onSaved: () => {
      setPending(null);
      toast.success(`${stage.stageName} started and the result recorded`);
      onRecorded?.();
    },
  });
  const { participantA: a, participantB: b } = match;

  async function confirm() {
    if (!pending) return;
    const { poolId, side, round, position, firstTo } = match;
    const answer = await save.run({
      tournamentId,
      stageId: stage.stageId,
      match: {
        poolId,
        side,
        round,
        position,
        firstTo,
        participantAId: a.participantId,
        participantBId: b.participantId,
      },
      result: pending,
    });
    // Refused: the Stage started, or its setup changed. Say so and read it again. A toast, because
    // the refresh may well take this Match off the screen.
    if (!answer.ok && (answer.error.kind === "RuleViolationError" || answer.error.kind === "NotFoundError")) {
      toast.error(failureMessage(answer.error));
      setPending(null);
      save.reset();
      router.refresh();
    }
  }

  function cancel() {
    setPending(null);
    save.reset();
  }

  return (
    <div className="space-y-3">
      {offline && (
        <p role="note" className="rounded-md border p-3 text-sm">
          You&apos;re offline. A connection is needed to start {stage.stageName}, so this result can&apos;t be
          queued.
        </p>
      )}
      <ScoreInput
        names={[a.entryName, b.entryName]}
        firstTo={match.firstTo}
        saving={pending !== null}
        keyboard
        enterLabel="review"
        submitLabel="Record result"
        onSubmit={(score) => setPending({ outcome: "PLAYED", ...score })}
      />
      {pending ? (
        <Confirmation
          stage={stage}
          match={match}
          result={pending}
          saving={save.saving}
          offline={offline}
          onConfirm={() => void confirm()}
          onCancel={cancel}
        />
      ) : (
        <div className="grid gap-2 border-t pt-3 sm:grid-cols-2">
          {[a, b].map((p) => (
            <Button
              key={p.participantId}
              type="button"
              variant="outline"
              className="h-12 whitespace-normal text-destructive"
              onClick={() => setPending({ outcome: "DQ", dqParticipantId: p.participantId })}
            >
              DQ {p.entryName}
            </Button>
          ))}
        </div>
      )}
      <SaveStatus state={save.state} onRetry={save.retry} savedLabel="Reported" />
    </div>
  );
}

function Confirmation({
  stage,
  match,
  result,
  saving,
  offline,
  onConfirm,
  onCancel,
}: {
  stage: ReadyStage;
  match: UnstartedMatch;
  result: Result;
  saving: boolean;
  offline: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { participantA: a, participantB: b } = match;
  const winnerId =
    result.outcome === "DQ"
      ? (result.dqParticipantId === a.participantId ? b : a).participantId
      : (result.scoreA > result.scoreB ? a : b).participantId;
  const outcome = outcomeOf({ scoreA: null, scoreB: null, ...result, winnerId }, a, b);
  const locks =
    stage.stageNumber === 1
      ? `It locks the Participants and Seeds, publishes the Tournament${stage.eventName ? ` and its Event, ${stage.eventName}` : ""}, and closes registration and check-in.`
      : stage.fromPools
        ? "It lays it out from the Qualifiers of the Stage before, by their Entry Seed, and locks them."
        : "It locks its Participants.";

  return (
    <div
      role="alertdialog"
      aria-label={`Confirm start of ${stage.stageName}`}
      tabIndex={-1}
      // Brings it into view and into the keyboard's reach, without putting Enter on Confirm.
      ref={focusOnce}
      className="space-y-3 rounded-lg border p-3 outline-none"
    >
      <WinnerBlock label="Winner" outcome={outcome} />
      <p className="text-sm wrap-anywhere">
        Recording this result starts <strong>{stage.stageName}</strong>. {locks} Starting a Stage can&apos;t
        be undone.
      </p>
      {stage.notCheckedIn > 0 && (
        <p className="text-sm font-medium">
          {stage.notCheckedIn === 1
            ? "1 Participant hasn't checked in."
            : `${stage.notCheckedIn} Participants haven't checked in.`}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          type="button"
          className="h-auto min-h-12 whitespace-normal"
          disabled={saving || offline}
          onClick={onConfirm}
        >
          Start {stage.stageName} and record
        </Button>
        <Button type="button" variant="outline" className="h-12" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

const focused = new WeakSet<HTMLElement>();
function focusOnce(element: HTMLElement | null) {
  if (!element || focused.has(element)) return;
  focused.add(element);
  element.focus();
}
