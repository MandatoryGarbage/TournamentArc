"use client";

import type { CorrectResultInput, MatchPanelMatch } from "@tournamentarc/shared";
import { useEffect, useRef, useState } from "react";
import { ScoreInput } from "@/app/t/[tournament]/manage/queue/score-input";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { failureMessage } from "@/lib/operations/messages";
import { useOperation } from "@/lib/operations/use-operation";
import type { CorrectionPreviewMatch, StandingsChangeView } from "@/server/correction-view";
import { correctionPreviewAction, correctResultPanelAction } from "./correction-actions";
import { ClearedMatches, CorrectionPreview, StandingsChange } from "./correction-preview";
import { isStale } from "./match-changed";
import { type Outcome, outcomeOf } from "./outcome";

type Corrected = CorrectResultInput["result"];

interface Pending {
  result: Corrected;
  /** What it turns the result into, winner first. */
  next: Outcome;
  clears: CorrectionPreviewMatch[];
  /** A round robin Match: how the Pool's Standings change. */
  standings: StandingsChangeView | null;
  /** The list differs from the one shown before: the server refused the earlier confirmation. */
  changed: boolean;
  /** False for a keyboard correction that keeps the winner: it still waits for Confirm. */
  winnerChanged: boolean;
}

const BLOCKED =
  "A later Stage has already started, so the winner can't be changed. You can still correct the Score without changing the winner.";
const BLOCKED_FINISH =
  "The next Stage has already started, and this correction would change who qualifies or an Entry Seed, so it can't be made. A correction that changes nothing there is still allowed.";

/**
 * Correct result for a Completed Match (UI spec §6.5), inside the Match panel. The same Score input
 * as reporting. A correction made with the button that keeps the winner is saved straight away. One
 * that changes it, and any made with Enter on the keyboard, first shows the correction preview, the later Matches it will clear, and only saves on Confirm.
 * If those Matches changed meanwhile the server refuses, and the preview is shown again with the new
 * list. When a later Stage has already started the winner can't change and the panel says why.
 * For a DQ'd Match the Organizer undoes the DQ: a played result, or a DQ of the other Participant.
 */
export function CorrectResult({
  match,
  tournamentId,
  slug,
  onCorrected,
  proposed,
  onClose,
  onStale,
  onPreviewChange,
}: {
  match: MatchPanelMatch;
  tournamentId: string;
  slug: string;
  onCorrected: () => void;
  /**
   * A Score the Organizer entered before they found the Match already reported (§6.7), offered
   * through this same correction path. It starts straight away, so a winner change still shows the
   * preview and waits for Confirm.
   */
  proposed?: { scoreA: number; scoreB: number; preview?: boolean };
  /** The Organizer closed the correction without saving. */
  onClose?: () => void;
  /** The server rejected a save because the Match changed again. */
  onStale?: () => void;
  /** Whether the preview, with its new winner, is showing and waiting for Confirm. */
  onPreviewChange?: (previewing: boolean) => void;
}) {
  const [open, setOpen] = useState(proposed !== undefined);
  const started = useRef(false);
  const [blocked, setBlocked] = useState<CorrectionPreviewMatch[] | null>(null);
  /** A round robin correction that would change a Finish after the next Stage started: refused. */
  const [blockedFinish, setBlockedFinish] = useState<StandingsChangeView | null>(null);
  /** A correction that would change who qualifies or an Entry Seed after the next Stage started: refused, with why. */
  const [blockedHandOver, setBlockedHandOver] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const preview = useOperation(correctionPreviewAction);
  const correct = useOperation(correctResultPanelAction, {
    onSaved: ({ winnerChanged }) => {
      // The preview is about a result that is no longer the current one: close the correction.
      setPending(null);
      if (winnerChanged) setOpen(false);
      onCorrected();
    },
  });
  const busy = preview.saving || correct.saving;

  const { participantA: a, participantB: b, result } = match;
  const failure = correct.state.status === "failed" ? correct.state.error : null;

  useEffect(() => {
    if (started.current || !proposed || !a || !b || !result) return;
    started.current = true;
    submitScore(proposed, { keyboard: proposed.preview ?? false });
    // Runs once, when the Match is there to correct. The closure is that render's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposed, a, b, result]);

  const previewing = pending !== null;
  useEffect(() => {
    onPreviewChange?.(previewing);
  }, [previewing, onPreviewChange]);

  useEffect(() => {
    if (failure && isStale(failure)) {
      correct.reset();
      onStale?.();
    }
    // `correct.reset` is stable; `correct` itself is a new object every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [failure, onStale]);

  if (!a || !b || !result) return null;
  const base = { tournamentId, slug, matchId: match.matchId, version: match.version };
  const byId = (id: string | null) => (id === a.participantId ? a : b);
  const dq = result.outcome === "DQ";
  const winner = byId(result.winnerId);
  const other = winner === a ? b : a;

  const roundRobin = match.side === "ROUND_ROBIN";

  /**
   * Looks up what a winner change would clear now, and in a round robin Pool how the Standings would
   * change with `corrected`. `null` if the lookup failed.
   */
  async function lookUp(corrected?: Corrected) {
    setProblem(null);
    const r = await preview.run({
      tournamentId,
      matchId: match.matchId,
      ...(corrected ? { result: corrected } : {}),
    });
    if (!r.ok) {
      setProblem(failureMessage(r.error));
      return null;
    }
    setBlocked(r.value.blockedBy.length > 0 ? r.value.blockedBy : null);
    setBlockedFinish(r.value.standings?.blocked ? r.value.standings : null);
    setBlockedHandOver(r.value.handOver);
    return r.value;
  }

  async function begin() {
    correct.reset();
    setOpen(true);
    await lookUp();
  }

  async function submit(corrected: Corrected, winnerId: string, previewFirst = false) {
    setPending(null);
    correct.reset();
    const winnerChanged = winnerId !== result!.winnerId;
    // In a round robin Pool even a Score-only correction can move someone (Game difference), so it
    // looks up the Standings first and only waits for Confirm when something moves.
    if (!winnerChanged && !previewFirst && !roundRobin) {
      await correct.run({ ...base, result: corrected });
      return;
    }
    const found = await lookUp(corrected);
    if (!found || found.blockedBy.length > 0 || found.standings?.blocked || found.handOver) return;
    const moves = found.standings?.changesFinish ?? false;
    if (roundRobin && !winnerChanged && !previewFirst && !moves) {
      await correct.run({ ...base, result: corrected });
      return;
    }
    const next = outcomeOf({ scoreA: null, scoreB: null, ...corrected, winnerId }, a, b);
    setPending({
      result: corrected,
      next,
      clears: winnerChanged ? found.clears : [],
      standings: found.standings,
      changed: false,
      winnerChanged,
    });
  }

  /** Enter always previews first, even when the winner stays, so the keyboard never saves unseen. */
  function submitScore(
    { scoreA, scoreB }: { scoreA: number; scoreB: number },
    via: { keyboard: boolean } = { keyboard: false },
  ) {
    const w = scoreA > scoreB ? a! : b!;
    void submit({ outcome: "PLAYED", scoreA, scoreB }, w.participantId, via.keyboard);
  }

  async function confirm() {
    if (!pending) return;
    const r = await correct.run({
      ...base,
      result: pending.result,
      ...(pending.winnerChanged && !roundRobin
        ? { confirmedClears: pending.clears.map((m) => ({ matchId: m.matchId, version: m.version })) }
        : {}),
    });
    if (!r.ok && r.error.kind === "WinnerChangeNotConfirmedError") {
      // The Matches to clear changed since the preview: show the new list, and confirm again.
      const found = await lookUp(pending.result);
      if (found && found.blockedBy.length === 0) {
        setPending({ ...pending, clears: found.clears, standings: found.standings, changed: true });
      } else setPending(null);
    }
  }

  function cancel() {
    setPending(null);
    correct.reset();
  }

  if (!open) {
    return (
      <div className="space-y-2">
        {correct.state.status === "saved" && (
          <SaveStatus state={correct.state} onRetry={correct.retry} savedLabel="Corrected" />
        )}
        <Button type="button" variant="outline" className="h-12 w-full" onClick={() => void begin()}>
          Correct result
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-3 border-t pt-4">
      <h3 className="text-sm font-medium">Correct result</h3>

      {preview.saving && (
        <p className="text-sm text-muted-foreground">
          {roundRobin ? "Checking the Standings…" : "Checking later Matches…"}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      )}
      {blocked && (
        <div role="note" className="space-y-2 rounded-md border p-3 text-sm">
          <p>{BLOCKED}</p>
          <ClearedMatches matches={blocked} />
        </div>
      )}
      {blockedHandOver && (
        <div role="note" className="space-y-2 rounded-md border p-3 text-sm">
          <p>{blockedHandOver}</p>
        </div>
      )}
      {blockedFinish && (
        <div role="note" className="space-y-2 rounded-md border p-3 text-sm">
          <p>{BLOCKED_FINISH}</p>
          <StandingsChange standings={blockedFinish} />
        </div>
      )}

      {pending ? (
        <CorrectionPreview
          next={pending.next}
          previous={outcomeOf(result, a, b)}
          clears={pending.clears}
          changed={pending.changed}
          winnerChanged={pending.winnerChanged}
          standings={pending.standings}
          saving={busy}
          onConfirm={() => void confirm()}
          onCancel={cancel}
        />
      ) : (
        <>
          {dq && (
            <p className="text-sm">
              {byId(result.dqParticipantId).entryName} was DQ&apos;d in this Match. Undo it by turning it into
              a played result, or DQ {winner.entryName} instead.
            </p>
          )}
          <ScoreInput
            names={[a.entryName, b.entryName]}
            firstTo={match.firstTo}
            saving={busy}
            keyboard
            enterLabel="review"
            initial={
              !dq && result.scoreA !== null && result.scoreB !== null
                ? { scoreA: result.scoreA, scoreB: result.scoreB }
                : undefined
            }
            submitLabel={dq ? "Save as played result" : "Save correction"}
            onSubmit={(score, via) => submitScore(score, via)}
          />
          {dq && (
            <Button
              type="button"
              variant="outline"
              className="h-12 w-full whitespace-normal text-destructive"
              disabled={busy}
              onClick={() =>
                void submit({ outcome: "DQ", dqParticipantId: winner.participantId }, other.participantId)
              }
            >
              DQ {winner.entryName} instead
            </Button>
          )}
        </>
      )}

      <SaveStatus state={correct.state} onRetry={correct.retry} savedLabel="Corrected" />
      {!busy && !pending && (
        <Button
          type="button"
          variant="ghost"
          className="h-12 w-full"
          onClick={() => {
            setOpen(false);
            onClose?.();
          }}
        >
          Cancel
        </Button>
      )}
    </div>
  );
}
