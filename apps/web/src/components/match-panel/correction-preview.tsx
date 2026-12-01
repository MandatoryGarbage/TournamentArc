"use client";

import type { CorrectionPreviewMatch } from "@/server/correction-view";
import { Button } from "@/components/ui/button";

/** The Matches in the correction preview, each with where it sits and its current result. */
export function ClearedMatches({ matches }: { matches: CorrectionPreviewMatch[] }) {
  return (
    <ul className="space-y-2">
      {matches.map((m) => (
        <li key={m.matchId} className="rounded-md border p-3 text-sm">
          <p className="font-medium">{m.title}</p>
          <p className="text-muted-foreground">{m.where}</p>
          <p>{m.result}</p>
        </li>
      ))}
    </ul>
  );
}

/**
 * The correction preview (UI spec §6.5): changing the winner clears these later Matches. The
 * Organizer confirms or cancels. Nothing is saved until Confirm.
 */
export function CorrectionPreview({
  corrected,
  clears,
  changed,
  saving,
  onConfirm,
  onCancel,
}: {
  /** What the correction turns the result into, in words: "Bob wins 3–1". */
  corrected: string;
  clears: CorrectionPreviewMatch[];
  /** The list differs from the one the Organizer last saw. */
  changed: boolean;
  saving: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label="Correction preview"
      className="space-y-3 rounded-lg border border-destructive/50 p-3"
    >
      {changed && (
        <p role="status" className="text-sm font-medium">
          The list changed since you last looked. Check it again before confirming.
        </p>
      )}
      <p className="text-sm">
        <strong>{corrected}</strong> changes the winner.{" "}
        {clears.length === 0
          ? "No later Match is cleared."
          : `This clears ${clears.length} later ${clears.length === 1 ? "Match" : "Matches"} back to waiting for their Participants:`}
      </p>
      {clears.length > 0 && <ClearedMatches matches={clears} />}
      <div className="grid grid-cols-2 gap-3">
        <Button
          type="button"
          variant="destructive"
          className="h-12 whitespace-normal"
          disabled={saving}
          onClick={onConfirm}
        >
          Confirm correction
        </Button>
        <Button type="button" variant="outline" className="h-12" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
