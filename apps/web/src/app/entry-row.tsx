"use client";

import { editEntryNameInput, registerInput, type EntryRowData } from "@tournamentarc/shared";
import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import type { ZodType } from "zod";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation, type SaveState } from "@/lib/operations/use-operation";
import { ordinal } from "@/lib/ordinal";

/** What a row does for its Tournament. Every one is one Tournament's action: there's no batch. */
export interface EntryRowActions {
  /** Enter the Tournament. Absent where a Player can't enter from (the Entered section). */
  enter?: (input: { tournamentId: string; entryName: string }) => Promise<ActionResult<unknown>>;
  rename: (input: {
    tournamentId: string;
    participantId: string;
    entryName: string;
  }) => Promise<ActionResult<unknown>>;
  drop: (input: { tournamentId: string; participantId: string }) => Promise<ActionResult<unknown>>;
  checkIn: (input: { tournamentId: string; participantId: string }) => Promise<ActionResult<unknown>>;
}

/** What one row can do, from its state (registration spec §5.2's table). */
export interface RowAvailability {
  /** Enter is offered. */
  canEnter: boolean;
  /** Rename and Drop are offered (an entry in a Tournament that hasn't started). */
  canManage: boolean;
  /** Check in is offered (check-in is open, not yet done). */
  canCheckIn: boolean;
  /** The entry is shown with no actions (the Tournament has started). */
  readOnly: boolean;
  /** Why an action isn't there, in text; `null` when nothing's missing. */
  why: string | null;
  /** Why dropping can't be undone by entering again, in text; `null` when they could enter again. */
  cannotReenter: string | null;
}

const statusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

/**
 * The state of a row (registration spec §5.2). Pure, so the table can be tested row by row: the server
 * has already worked out whether registration and check-in are open, and this only says what shows.
 */
export function rowAvailability(row: EntryRowData, canEnterHere = true): RowAvailability {
  const started = row.status !== "DRAFT";
  const entered = row.entry !== null;
  // Entering again after a drop is possible only while registration is open: not once it's closed, nor
  // while check-in is open (which closes it).
  const cannotReenter = row.checkInOpen
    ? "check-in is open, which closes registration"
    : !row.registrationOpen
      ? "registration is closed"
      : null;

  if (started) {
    return {
      canEnter: false,
      canManage: false,
      canCheckIn: false,
      readOnly: entered,
      why: entered ? null : statusNames[row.status],
      cannotReenter,
    };
  }
  if (entered) {
    return {
      canEnter: false,
      canManage: true,
      canCheckIn: row.checkInOpen && !row.entry!.checkedIn,
      readOnly: false,
      why: null,
      cannotReenter,
    };
  }
  const why = row.checkInOpen
    ? "Check-in is open, registration is closed"
    : !row.registrationOpen
      ? "Registration closed"
      : row.unavailableReason;
  return {
    canEnter: why === null && canEnterHere,
    canManage: false,
    canCheckIn: false,
    readOnly: false,
    why,
    cannotReenter,
  };
}

type Mode = "viewing" | "entering" | "renaming" | "dropping";
type Which = "enter" | "rename" | "drop" | "checkIn";

/**
 * One Tournament's entry row (registration spec §5.2), the same on the Event page, the Tournament page
 * and the Entered section of My Tournaments. It shows the Tournament and the Player's entry, and the
 * actions the Tournament allows right now, or says in text why one isn't there.
 *
 * The server decides: an action shows nothing as done until it answers, and one it refuses shows its
 * reason beside the row. Either way `onChanged` is called, so the page reads the row again and shows the
 * true state.
 */
export function EntryRow({
  row,
  defaultEntryName,
  actions,
  onChanged,
  href,
  showTournament = true,
}: {
  row: EntryRowData;
  /** What the Entry Name field starts as when entering (registration spec §5.3). */
  defaultEntryName: string;
  actions: EntryRowActions;
  /** Called after any action, whatever the answer: read the row again. */
  onChanged: () => void;
  /** Where the Tournament's name links to, when it does. */
  href?: string;
  /** False on the Tournament's own page, where its name and status are already the heading. */
  showTournament?: boolean;
}) {
  const [mode, setMode] = useState<Mode>("viewing");
  const [last, setLast] = useState<Which | null>(null);

  const enter = useOperation(actions.enter ?? neverEnters);
  const rename = useOperation(actions.rename);
  const drop = useOperation(actions.drop);
  const checkIn = useOperation(actions.checkIn);
  const ops = { enter, rename, drop, checkIn };
  const busy = Object.values(ops).some((op) => op.saving);

  const available = rowAvailability(row, actions.enter !== undefined);
  const entry = row.entry;

  async function perform(which: Which, result: Promise<ActionResult<unknown>>): Promise<void> {
    setLast(which);
    const done = await result;
    // The request itself failed: the server decided nothing, so the form stays for a Retry.
    if (!done.ok && done.error.kind === "NetworkError") return;
    // Done, or refused (the reason stays beside the row): either way the form closes and the row is
    // read again, so it shows what the server now says.
    setMode("viewing");
    onChanged();
  }

  const status = (
    <Badge variant={row.status === "STARTED" ? "default" : "secondary"}>
      <span className="sr-only">Status: </span>
      {statusNames[row.status]}
    </Badge>
  );
  const name = <span className="block font-medium break-words">{row.name}</span>;

  return (
    <div className="flex flex-col gap-2" data-slot="entry-row" data-tournament={row.tournamentId}>
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <span className="min-w-0">
          {showTournament &&
            (href ? (
              <Link href={href} className="hover:underline">
                {name}
              </Link>
            ) : (
              name
            ))}
          {entry && (
            <span className="block text-sm text-muted-foreground">
              Entered as <span className="font-medium text-foreground">{entry.entryName}</span>
              {entry.placement !== null && (
                <>
                  <span aria-hidden> · </span>
                  <span>{ordinal(entry.placement)}</span>
                </>
              )}
            </span>
          )}
          {!entry && available.why !== null && (
            <span data-slot="entry-row-reason" className="block text-sm text-muted-foreground">
              {available.why}
            </span>
          )}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {showTournament && status}
          {entry?.checkedIn && row.status === "DRAFT" && <Badge>Checked in</Badge>}
          {available.canCheckIn && (
            <Button
              type="button"
              size="sm"
              aria-label={`Check in to ${row.name}`}
              disabled={busy}
              onClick={() =>
                void perform(
                  "checkIn",
                  checkIn.run({ tournamentId: row.tournamentId, participantId: entry!.participantId }),
                )
              }
            >
              Check in
            </Button>
          )}
          {available.canEnter && mode === "viewing" && (
            <Button
              type="button"
              size="sm"
              aria-label={`Enter ${row.name}`}
              disabled={busy}
              onClick={() => setMode("entering")}
            >
              Enter
            </Button>
          )}
          {available.canManage && mode === "viewing" && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Rename entry for ${row.name}`}
                disabled={busy}
                onClick={() => setMode("renaming")}
              >
                Rename
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Drop out of ${row.name}`}
                disabled={busy}
                onClick={() => setMode("dropping")}
              >
                Drop
              </Button>
            </>
          )}
        </span>
      </div>

      {available.canEnter && mode === "entering" && (
        <NameForm
          label={`Entry Name for ${row.name}`}
          initial={defaultEntryName}
          submitLabel="Enter"
          schema={registerInput}
          toInput={(entryName) => ({ tournamentId: row.tournamentId, entryName })}
          saving={enter.saving}
          onCancel={() => setMode("viewing")}
          onSubmit={(entryName) =>
            void perform("enter", enter.run({ tournamentId: row.tournamentId, entryName }))
          }
        />
      )}
      {available.canManage && mode === "renaming" && entry && (
        <NameForm
          label={`Entry Name for ${row.name}`}
          initial={entry.entryName}
          submitLabel="Save"
          unchangedFrom={entry.entryName}
          schema={editEntryNameInput}
          toInput={(entryName) => ({
            tournamentId: row.tournamentId,
            participantId: entry.participantId,
            entryName,
          })}
          saving={rename.saving}
          onCancel={() => setMode("viewing")}
          onSubmit={(entryName) =>
            void perform(
              "rename",
              rename.run({ tournamentId: row.tournamentId, participantId: entry.participantId, entryName }),
            )
          }
        />
      )}
      {available.canManage && mode === "dropping" && entry && (
        <div role="group" aria-label={`Drop out of ${row.name}`} className="flex flex-col gap-2">
          <p className="text-sm">
            Drop out of {row.name}?{entry.checkedIn ? " This removes your check-in too." : ""}
            {available.cannotReenter !== null && (
              <>
                {" "}
                <strong className="font-semibold">
                  You won&rsquo;t be able to enter again: {available.cannotReenter}.
                </strong>
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void perform(
                  "drop",
                  drop.run({ tournamentId: row.tournamentId, participantId: entry.participantId }),
                )
              }
            >
              Confirm drop
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setMode("viewing")}
            >
              Keep my entry
            </Button>
          </div>
        </div>
      )}

      {last !== null && (
        <RowStatus
          state={ops[last].state as SaveState<unknown>}
          onRetry={ops[last].retry}
          label={savedLabels[last]}
        />
      )}
    </div>
  );
}

const savedLabels: Record<Which, string> = {
  enter: "Entered",
  rename: "Renamed",
  drop: "Dropped",
  checkIn: "Checked in",
};

/** The last action's outcome beside its row; a refusal's reason stays until the next action. */
function RowStatus({
  state,
  onRetry,
  label,
}: {
  state: SaveState<unknown>;
  onRetry: () => void;
  label: string;
}) {
  // A refusal is the server's answer: its reason is all there is to say, and sending it again can't help.
  // Only a request that didn't get through (the network, a timeout) offers Retry (registration spec §8).
  if (state.status === "failed" && !["NetworkError", "TimeoutError"].includes(state.error.kind)) {
    return (
      <p role="alert" data-slot="entry-row-refusal" className="text-sm text-destructive">
        {state.message}
      </p>
    );
  }
  return <SaveStatus state={state} onRetry={onRetry} savedLabel={label} />;
}

const neverEnters = () =>
  Promise.resolve<ActionResult<unknown>>({ ok: false, error: { kind: "NetworkError" } });

/** The Entry Name form of Enter and Rename: a required field, and Submit with its reason in text. */
function NameForm({
  label,
  initial,
  submitLabel,
  unchangedFrom,
  schema,
  toInput,
  saving,
  onCancel,
  onSubmit,
}: {
  label: string;
  initial: string;
  submitLabel: string;
  /** Rename: saving the name it already has does nothing. */
  unchangedFrom?: string;
  /** The shared schema the server parses with, and the input it's given. */
  schema: ZodType;
  toInput: (entryName: string) => unknown;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (entryName: string) => void;
}) {
  const [entryName, setEntryName] = useState(initial);
  const inputId = useId();
  const reasonId = useId();
  const unchanged = unchangedFrom !== undefined && entryName.trim() === unchangedFrom;
  // The same rule the server enforces: the shared schema.
  const blocker = submitBlocker({
    required: [{ what: "an Entry Name", missing: entryName.trim() === "" }],
    schema,
    input: toInput(entryName),
  });
  const reason = blocker ?? (unchanged ? "Change the Entry Name to save" : null);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || reason) return;
    onSubmit(entryName);
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2 sm:max-w-sm">
      <RequiredNote />
      <Label htmlFor={inputId} required>
        {label}
      </Label>
      <Input
        id={inputId}
        required
        value={entryName}
        maxLength={100}
        autoComplete="off"
        autoFocus
        disabled={saving}
        onChange={(e) => setEntryName(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={saving || reason !== null} aria-describedby={reasonId}>
          {submitLabel}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <SubmitReason id={reasonId} reason={reason} />
    </form>
  );
}
