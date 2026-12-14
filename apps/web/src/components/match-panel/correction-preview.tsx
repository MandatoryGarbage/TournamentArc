"use client";

import { useEffect, useId, useRef } from "react";
import type { CorrectionPreviewMatch } from "@/server/correction-view";
import { Button } from "@/components/ui/button";
import { type Outcome, WinnerBlock } from "./outcome";

/** The Matches in the correction preview, each with where it sits and its current result. */
export function ClearedMatches({ matches }: { matches: CorrectionPreviewMatch[] }) {
  return (
    <ul className="space-y-2">
      {matches.map((m) => (
        <li key={m.matchId} className="rounded-md border p-3 text-sm wrap-anywhere">
          <p className="font-medium">{m.title}</p>
          <p className="text-muted-foreground">{m.where}</p>
          <p>{m.result}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * The correction preview (UI spec §6.5): changing the winner clears these later Matches. The new
 * winner leads, with what the result was before under it, and the Confirm button names them. The
 * Organizer confirms or cancels. Nothing is saved until Confirm. A correction typed with Enter that
 * keeps the winner shows it too, saying so, with nothing cleared.
 */
export function CorrectionPreview({
  next,
  previous,
  clears,
  changed,
  winnerChanged = true,
  saving,
  onConfirm,
  onCancel,
}: {
  /** What the correction turns the result into. */
  next: Outcome;
  /** The result as it stands now. */
  previous: Outcome;
  clears: CorrectionPreviewMatch[];
  /** The list differs from the one the Organizer last saw. */
  changed: boolean;
  /** False when only the Score changes: the label and Confirm say so, and nothing is cleared. */
  winnerChanged?: boolean;
  saving: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const headline = `${id}headline`;
  const detail = `${id}detail`;
  const was = `${id}was`;
  const warning = `${id}warning`;
  const ref = useRef<HTMLDivElement>(null);

  // Focus moves to the preview when it appears, so screen readers announce it, new winner first (it's
  // the preview's name), and its top is scrolled into view however far down it was drawn.
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "start" });
  }, []);

  return (
    <div
      ref={ref}
      role="alertdialog"
      aria-labelledby={headline}
      aria-describedby={`${detail} ${was} ${warning}`}
      tabIndex={-1}
      // The scroll margin clears the site header and an Event's bar under it. A panel has neither.
      className="scroll-mt-28 space-y-3 [[data-slot=panel]_&]:scroll-mt-3 rounded-lg border border-destructive/50 p-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <WinnerBlock
        label={winnerChanged ? "New winner" : "Winner stays"}
        outcome={next}
        headlineId={headline}
        detailId={detail}
      />
      <p id={was} className="text-sm wrap-anywhere text-muted-foreground">
        Was: {previous.winner} won {previous.dq ? `(${previous.loser} DQ'd)` : previous.score}
      </p>
      {changed && (
        <p role="status" className="text-sm font-medium">
          The list changed since you last looked. Check it again before confirming.
        </p>
      )}
      <p id={warning} className="text-sm">
        {winnerChanged ? "This changes the winner. " : "The winner stays the same, only the Score changes. "}
        {clears.length === 0
          ? "No later Match is cleared."
          : `It clears ${clears.length} later ${clears.length === 1 ? "Match" : "Matches"} back to waiting for their Participants:`}
      </p>
      {clears.length > 0 && <ClearedMatches matches={clears} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <Button
          type="button"
          variant="destructive"
          className="h-auto min-h-12 min-w-0 py-2 wrap-anywhere whitespace-normal"
          disabled={saving}
          onClick={onConfirm}
        >
          {winnerChanged ? `Confirm: ${next.winner} wins` : "Confirm: save the new Score"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-auto min-h-12"
          disabled={saving}
          onClick={onCancel}
        >
          Cancel
        </Button>
      </div>
    </div>
  );
}
