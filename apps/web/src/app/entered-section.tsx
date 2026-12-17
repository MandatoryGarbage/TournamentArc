"use client";

import { editEntryNameInput, type EnteredItem } from "@tournamentarc/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { eventHref } from "@/lib/manage/event-sections";
import { tournamentHref } from "@/lib/tournament-paths";
import { CheckInControl, type CheckInAction } from "./check-in-control";
import { checkInAction, dropEntryAction, editEntryNameAction } from "./registration-actions";

export interface EnteredActions {
  edit: (input: {
    tournamentId: string;
    participantId: string;
    entryName: string;
  }) => Promise<ActionResult<{ entryName: string }>>;
  drop: (input: { tournamentId: string; participantId: string }) => Promise<ActionResult<unknown>>;
  checkIn: CheckInAction;
}

const defaultActions: EnteredActions = {
  edit: editEntryNameAction,
  drop: dropEntryAction,
  checkIn: checkInAction,
};

const statusNames: Record<EnteredItem["status"], string> = {
  DRAFT: "Draft",
  STARTED: "Started",
  COMPLETED: "Completed",
};

/**
 * The Entered section of My Tournaments (registration spec §7): every Tournament the User's Player
 * is entered in that hasn't Completed. Each row shows the Tournament, its status and the Entry Name,
 * with Check in while check-in is open (then "Checked in"), and Edit Entry Name and Drop while the
 * Tournament is in Draft.
 */
export function EnteredSection({
  entries,
  actions = defaultActions,
}: {
  entries: EnteredItem[];
  actions?: EnteredActions;
}) {
  return (
    <section id="entered" aria-labelledby="entered-heading" className="flex scroll-mt-4 flex-col gap-3">
      <h3 id="entered-heading" className="text-base font-semibold">
        Entered
      </h3>
      {groupByEvent(entries).map((group) => (
        <div key={group.eventSlug ?? "standalone"} className="flex flex-col gap-2">
          {group.eventSlug !== null && (
            <h4 className="text-sm font-medium">
              <Link href={eventHref(group.eventSlug)} className="hover:underline">
                {group.eventName}
              </Link>
            </h4>
          )}
          <ul className="divide-y rounded-lg border">
            {group.entries.map((entry) => (
              <EnteredRow
                // Remount when the saved Entry Name changes, so the field starts from the server's value.
                key={`${entry.participantId}:${entry.entryName}`}
                entry={entry}
                actions={actions}
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/**
 * Standalone Tournaments first, then one group per Event, each in the order given (so an Event sits
 * where its first entry did).
 */
function groupByEvent(entries: EnteredItem[]) {
  const groups = new Map<
    string | null,
    { eventSlug: string | null; eventName: string | null; entries: EnteredItem[] }
  >();
  for (const entry of entries) {
    const group = groups.get(entry.eventSlug) ?? {
      eventSlug: entry.eventSlug,
      eventName: entry.eventName,
      entries: [],
    };
    group.entries.push(entry);
    groups.set(entry.eventSlug, group);
  }
  return [...groups.values()].toSorted((a, b) => Number(a.eventSlug !== null) - Number(b.eventSlug !== null));
}

function EnteredRow({ entry, actions }: { entry: EnteredItem; actions: EnteredActions }) {
  const [mode, setMode] = useState<"viewing" | "editing" | "dropping">("viewing");
  const draft = entry.status === "DRAFT";
  const name = <span className="block font-medium break-words">{entry.name}</span>;

  return (
    <li className="flex flex-col gap-2 px-3 py-3">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <span className="min-w-0">
          {entry.published ? (
            <Link href={tournamentHref(entry)} className="hover:underline">
              {name}
            </Link>
          ) : (
            name
          )}
          <span className="block text-sm text-muted-foreground">
            {entry.title.name}
            <span aria-hidden> · </span>
            Entered as <span className="font-medium text-foreground">{entry.entryName}</span>
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Badge variant={entry.status === "STARTED" ? "default" : "secondary"}>
            <span className="sr-only">Status: </span>
            {statusNames[entry.status]}
          </Badge>
          {draft && (
            <CheckInControl
              tournamentId={entry.tournamentId}
              participantId={entry.participantId}
              name={entry.name}
              open={entry.checkInOpen}
              checkedIn={entry.checkedIn}
              checkIn={actions.checkIn}
            />
          )}
          {draft && mode === "viewing" && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Edit Entry Name for ${entry.name}`}
                onClick={() => setMode("editing")}
              >
                Edit Entry Name
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Drop out of ${entry.name}`}
                onClick={() => setMode("dropping")}
              >
                Drop
              </Button>
            </>
          )}
        </span>
      </div>
      {draft && mode === "editing" && (
        <EditEntryName entry={entry} edit={actions.edit} onDone={() => setMode("viewing")} />
      )}
      {draft && mode === "dropping" && (
        <DropEntry entry={entry} drop={actions.drop} onCancel={() => setMode("viewing")} />
      )}
    </li>
  );
}

function EditEntryName({
  entry,
  edit,
  onDone,
}: {
  entry: EnteredItem;
  edit: EnteredActions["edit"];
  onDone: () => void;
}) {
  const router = useRouter();
  const [entryName, setEntryName] = useState(entry.entryName);
  const inputId = useId();
  const reasonId = useId();
  const { state, run, retry, saving } = useOperation(edit, {
    onSaved: () => {
      onDone();
      router.refresh();
    },
  });
  const unchanged = entryName.trim() === entry.entryName;
  // The same rule the server enforces: the shared schema.
  const reason = submitBlocker({
    required: [{ what: "an Entry Name", missing: entryName.trim() === "" }],
    schema: editEntryNameInput,
    input: { tournamentId: entry.tournamentId, participantId: entry.participantId, entryName },
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (saving || unchanged || reason) return;
    void run({ tournamentId: entry.tournamentId, participantId: entry.participantId, entryName });
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2 sm:max-w-sm">
      <RequiredNote />
      <Label htmlFor={inputId} required>
        Entry Name for {entry.name}
      </Label>
      <Input
        id={inputId}
        required
        value={entryName}
        maxLength={100}
        autoComplete="off"
        autoFocus
        onChange={(e) => setEntryName(e.target.value)}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          size="sm"
          disabled={saving || unchanged || reason !== null}
          aria-describedby={reasonId}
        >
          Save
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onDone}>
          Cancel
        </Button>
        <SaveStatus state={state} onRetry={retry} />
      </div>
      <SubmitReason id={reasonId} reason={reason} />
    </form>
  );
}

function DropEntry({
  entry,
  drop,
  onCancel,
}: {
  entry: EnteredItem;
  drop: EnteredActions["drop"];
  onCancel: () => void;
}) {
  const router = useRouter();
  const { state, run, retry, saving } = useOperation(drop, { onSaved: () => router.refresh() });

  return (
    <div role="group" aria-label={`Drop out of ${entry.name}`} className="flex flex-col gap-2">
      <p className="text-sm">Drop out of {entry.name}? You can register again while registration is open.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={saving}
          onClick={() => void run({ tournamentId: entry.tournamentId, participantId: entry.participantId })}
        >
          Confirm drop
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={saving} onClick={onCancel}>
          Keep my entry
        </Button>
        <SaveStatus state={state} onRetry={retry} savedLabel="Dropped" />
      </div>
    </div>
  );
}
