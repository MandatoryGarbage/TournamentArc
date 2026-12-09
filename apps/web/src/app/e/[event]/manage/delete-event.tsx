"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Delete Event (events spec §2.5). Event Admin only, from any state, with or without Tournaments:
 * they're deleted with it. An Event whose Tournaments have all not started only needs a simple
 * confirm. If any has Started or Completed, the Event's name has to be typed, and the dialog says how
 * many are in progress and what's lost. Either way the Event Admin then lands on `/`. `action` is the
 * Server Action, passed in so tests can fake it.
 */
export function DeleteEvent({
  eventId,
  name,
  tournamentCount,
  inProgressCount,
  completedCount,
  action,
}: {
  eventId: string;
  name: string;
  /** Its Tournaments that still exist, in any state. */
  tournamentCount: number;
  inProgressCount: number;
  completedCount: number;
  action: (input: { eventId: string }) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => router.push("/") });
  // Stays locked after it saved, while the page navigates away.
  const busy = saving || state.status === "saved";
  const strong = inProgressCount + completedCount > 0;

  return (
    <Card aria-label="Delete Event">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Delete Event</h2>
        <p className="text-sm text-muted-foreground">
          Takes the Event&rsquo;s pages down for everyone, staff included, and deletes all its Tournaments
          with it. It can be deleted from any state, Published or not. Its slug stays reserved.
        </p>
        <div>
          <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
            Delete Event
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${name}?`}
        description={
          <>
            <p>
              {tournamentCount === 0
                ? "It has no Tournaments. "
                : `Its ${plural(tournamentCount, "Tournament", "Tournaments")} will be deleted with it. `}
              {strong && `${inProgressCount} in progress and ${completedCount} Completed. `}
              {strong
                ? "Deleting removes their Matches, results and Participants from the app for everyone, staff included."
                : "It disappears everywhere right away."}
            </p>
            <p>
              Its slug, and its Tournaments&rsquo; slugs, stay reserved, and there&rsquo;s no way to undo this
              from the app{strong ? ": only someone with access to the database can bring it back" : ""}.
            </p>
          </>
        }
        confirmLabel="Delete Event"
        destructive
        typeToConfirm={strong ? { value: name, label: "Type the Event’s name to confirm" } : undefined}
        busy={busy}
        status={<SaveStatus state={state} onRetry={retry} savedLabel="Deleted" />}
        onConfirm={() => void run({ eventId })}
      />
    </Card>
  );
}
