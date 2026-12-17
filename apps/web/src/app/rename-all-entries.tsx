"use client";

import { setAllEntryNamesInput } from "@tournamentarc/shared";
import { useId, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export type RenameAllAction = (input: {
  eventId: string;
  entryName: string;
}) => Promise<ActionResult<{ changed: number; skipped: number }>>;

/** "Changed 3, skipped 1 that has started" (registration spec §5.3). */
export function renameAllSummary({ changed, skipped }: { changed: number; skipped: number }): string {
  const skippedText =
    skipped === 0 ? "" : `, skipped ${skipped} that ${skipped === 1 ? "has" : "have"} started`;
  return `Changed ${changed}${skippedText}`;
}

/**
 * "Use this name for all my entries" for one Event (registration spec §5.3): one Entry Name set on every
 * entry still in Draft, in one step, then how many it changed and how many it skipped. On the Event
 * page and on the Event's group header in the Entered section. The result shows once the server has
 * answered, and the page's rows are read again.
 */
export function RenameAllEntries({
  eventId,
  initialName,
  action,
  onChanged,
}: {
  eventId: string;
  initialName: string;
  action: RenameAllAction;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [entryName, setEntryName] = useState(initialName);
  const inputId = useId();
  const reasonId = useId();
  const { state, run, retry, saving, reset } = useOperation(action, {
    onSaved: () => {
      setOpen(false);
      onChanged();
    },
  });
  // The same rule the server enforces: the shared schema.
  const reason = submitBlocker({
    required: [{ what: "an Entry Name", missing: entryName.trim() === "" }],
    schema: setAllEntryNamesInput,
    input: { eventId, entryName },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || reason) return;
    void run({ eventId, entryName });
  }

  return (
    <div className="flex flex-col gap-2">
      {!open && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              reset();
              setEntryName(initialName);
              setOpen(true);
            }}
          >
            Use this name for all my entries
          </Button>
          <SaveStatus
            state={state}
            onRetry={retry}
            savedLabel={state.status === "saved" ? renameAllSummary(state.value) : "Saved"}
          />
        </div>
      )}
      {open && (
        <form onSubmit={submit} noValidate className="flex flex-col gap-2 sm:max-w-sm">
          <RequiredNote />
          <Label htmlFor={inputId} required>
            Entry Name for all my entries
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
          <p className="text-sm text-muted-foreground">
            Sets this name on every entry you have in this Event, until its Tournament starts.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={saving || reason !== null} aria-describedby={reasonId}>
              Use this name
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <SaveStatus state={state} onRetry={retry} />
          </div>
          <SubmitReason id={reasonId} reason={reason} />
        </form>
      )}
    </div>
  );
}
