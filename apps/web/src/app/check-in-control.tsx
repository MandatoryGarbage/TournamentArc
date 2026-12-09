"use client";

import { useRouter } from "next/navigation";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export type CheckInAction = (input: {
  tournamentId: string;
  participantId: string;
}) => Promise<ActionResult<unknown>>;

/**
 * A Player's own check-in (registration spec §6.2): a Check in button while check-in is open, and a
 * "Checked in" badge once they have. Only an Organizer can undo it, so there's no button for that. With
 * check-in closed and the Player not checked in, it shows nothing.
 */
export function CheckInControl({
  tournamentId,
  participantId,
  name,
  open,
  checkedIn,
  checkIn,
  onCheckedIn,
}: {
  tournamentId: string;
  participantId: string;
  /** The Tournament's name, for the button's accessible name. */
  name: string;
  open: boolean;
  checkedIn: boolean;
  checkIn: CheckInAction;
  /** Called after a successful check-in, for a caller that keeps its own copy of the state. */
  onCheckedIn?: () => void;
}) {
  const router = useRouter();
  const { state, run, retry, saving } = useOperation(checkIn, {
    onSaved: () => {
      onCheckedIn?.();
      router.refresh();
    },
  });

  if (checkedIn) return <Badge>Checked in</Badge>;
  if (!open) return null;
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        aria-label={`Check in to ${name}`}
        disabled={saving}
        onClick={() => void run({ tournamentId, participantId })}
      >
        Check in
      </Button>
      <SaveStatus state={state} onRetry={retry} />
    </span>
  );
}
