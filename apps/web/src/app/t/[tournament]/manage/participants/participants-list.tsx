"use client";

import type { CheckInSummary, ParticipantRow } from "@tournamentarc/shared";
import { useState } from "react";
import { ParticipantPanel } from "@/components/participant-panel";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

type TournamentInput = { tournamentId: string };
type ParticipantInput = TournamentInput & { participantId: string };

/** What the Participants screen does about check-in (registration spec §6). */
export interface CheckInActions {
  open: (input: TournamentInput) => Promise<ActionResult<unknown>>;
  close: (input: TournamentInput) => Promise<ActionResult<unknown>>;
  checkIn: (input: ParticipantInput) => Promise<ActionResult<unknown>>;
  undo: (input: ParticipantInput) => Promise<ActionResult<unknown>>;
  removeNotCheckedIn: (input: TournamentInput) => Promise<ActionResult<unknown>>;
}

/**
 * The Participants with their Seed, DQ and check-in state. Tapping one opens the Participant panel.
 * With check-in on, the heading shows "18 of 24 checked in", an Organizer checks anyone in or undoes it
 * while the Tournament is in Draft, and an Admin opens and closes check-in, then removes those who
 * didn't check in.
 */
export function ParticipantsList({
  rows,
  tournamentId,
  slug,
  checkIn,
  admin,
  draft,
  actions,
}: {
  rows: ParticipantRow[];
  tournamentId: string;
  slug: string;
  checkIn: CheckInSummary;
  /** The viewer is an Admin of the Tournament (not only an Organizer). */
  admin: boolean;
  /** The Tournament is in Draft: check-in only changes then. */
  draft: boolean;
  actions: CheckInActions;
}) {
  const [participantId, setParticipantId] = useState<string | null>(null);
  const checkInOn = checkIn.enabled;
  const editable = checkInOn && draft;
  return (
    <>
      {checkInOn && (
        <CheckInBar checkIn={checkIn} tournamentId={tournamentId} admin={admin && draft} actions={actions} />
      )}
      {rows.length === 0 ? (
        <p className="text-muted-foreground">No Participants yet.</p>
      ) : (
        <ul className="divide-y rounded-lg border">
          {rows.map((row) => (
            <li key={row.participantId} className="flex items-center gap-2 pr-3">
              <button
                type="button"
                aria-label={`Open ${row.entryName}`}
                onClick={() => setParticipantId(row.participantId)}
                className="flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="w-16 shrink-0 text-sm text-muted-foreground">
                  {row.seed !== null ? `Seed ${row.seed}` : "No Seed"}
                </span>
                <span
                  className={`min-w-0 flex-1 truncate font-medium ${row.dqFromTournament ? "text-muted-foreground line-through" : ""}`}
                >
                  {row.entryName}
                </span>
                {row.dqFromTournament && <Badge variant="destructive">DQ&apos;d</Badge>}
                {checkInOn && (
                  <Badge variant={row.checkedIn ? "default" : "secondary"}>
                    {row.checkedIn ? "Checked in" : "Not checked in"}
                  </Badge>
                )}
              </button>
              {editable && <CheckInButton row={row} tournamentId={tournamentId} actions={actions} />}
            </li>
          ))}
        </ul>
      )}
      <ParticipantPanel
        tournamentId={tournamentId}
        slug={slug}
        participantId={participantId}
        onClose={() => setParticipantId(null)}
      />
    </>
  );
}

/** Check in, or Undo, for one row. */
function CheckInButton({
  row,
  tournamentId,
  actions,
}: {
  row: ParticipantRow;
  tournamentId: string;
  actions: CheckInActions;
}) {
  const { state, run, retry, saving } = useOperation(row.checkedIn ? actions.undo : actions.checkIn);
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant={row.checkedIn ? "outline" : "default"}
        disabled={saving}
        aria-label={`${row.checkedIn ? "Undo check-in of" : "Check in"} ${row.entryName}`}
        onClick={() => void run({ tournamentId, participantId: row.participantId })}
      >
        {row.checkedIn ? "Undo" : "Check in"}
      </Button>
      {state.status === "failed" && <SaveStatus state={state} onRetry={retry} />}
    </div>
  );
}

/** "18 of 24 checked in", and the Admin's controls: open and close, and Remove N not checked in. */
function CheckInBar({
  checkIn,
  tournamentId,
  admin,
  actions,
}: {
  checkIn: CheckInSummary;
  tournamentId: string;
  admin: boolean;
  actions: CheckInActions;
}) {
  const [confirming, setConfirming] = useState(false);
  const toggle = useOperation(checkIn.open ? actions.close : actions.open);
  const remove = useOperation(actions.removeNotCheckedIn, { onSaved: () => setConfirming(false) });
  const notCheckedIn = checkIn.participantCount - checkIn.checkedInCount;

  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center gap-3">
        <p className="font-medium">
          {checkIn.checkedInCount} of {checkIn.participantCount} checked in
        </p>
        <Badge variant={checkIn.open ? "default" : "secondary"}>
          {checkIn.open ? "Check-in open" : "Check-in closed"}
        </Badge>
        {admin && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={toggle.saving}
            onClick={() => void toggle.run({ tournamentId })}
          >
            {checkIn.open ? "Close check-in" : "Open check-in"}
          </Button>
        )}
        {admin && !checkIn.open && notCheckedIn > 0 && !confirming && (
          <Button type="button" size="sm" variant="destructive" onClick={() => setConfirming(true)}>
            Remove {notCheckedIn} not checked in
          </Button>
        )}
        <SaveStatus state={toggle.state} onRetry={toggle.retry} savedLabel="Saved" />
      </div>
      {admin && confirming && (
        <div
          role="alertdialog"
          aria-label="Confirm removing those not checked in"
          className="flex flex-col gap-2"
        >
          <p className="text-sm">
            Remove the {notCheckedIn} {notCheckedIn === 1 ? "Participant" : "Participants"} who didn&apos;t
            check in? Their Players stay, and you can add them again.
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="destructive"
              disabled={remove.saving}
              onClick={() => void remove.run({ tournamentId })}
            >
              Confirm removing {notCheckedIn} not checked in
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={remove.saving}
              onClick={() => setConfirming(false)}
            >
              Cancel
            </Button>
          </div>
          <SaveStatus state={remove.state} onRetry={remove.retry} savedLabel="Removed" />
        </div>
      )}
    </div>
  );
}
