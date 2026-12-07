"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

/**
 * Delete Event (events spec §2.5). Event Admin only, and only while the Event is Unpublished and has
 * no Tournaments: otherwise the control is disabled, with a note saying what to do first. The Event
 * Admin confirms by typing the Event's name, then lands on `/`. `action` is the Server Action,
 * passed in so tests can fake it.
 */
export function DeleteEvent({
  eventId,
  name,
  published,
  action,
}: {
  eventId: string;
  name: string;
  published: boolean;
  action: (input: { eventId: string }) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => router.push("/") });
  const matches = typed === name;
  // Stays disabled after it saved, while the page navigates away.
  const busy = saving || state.status === "saved";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (matches && !busy) void run({ eventId });
  }

  return (
    <Card aria-label="Delete Event">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Delete Event</h2>
        <p className="text-sm text-muted-foreground">
          Takes the Event&rsquo;s pages down for everyone, staff included. Only an Unpublished Event with no
          Tournaments can be deleted. Its slug stays reserved.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="destructive"
            disabled={published}
            aria-describedby={published ? "delete-event-note" : undefined}
            onClick={() => setOpen(true)}
          >
            Delete Event
          </Button>
          {published && (
            <p id="delete-event-note" className="text-sm text-muted-foreground">
              Unpublish the Event first. A Published Event can&rsquo;t be deleted.
            </p>
          )}
        </div>
        {/* A refusal for an Event that still has Tournaments shows here, outside the dialog. */}
        {!open && state.status === "failed" && (
          <SaveStatus state={state} onRetry={retry} savedLabel="Deleted" />
        )}
      </CardContent>

      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (busy) return;
          setOpen(next);
          if (!next) setTyped("");
        }}
      >
        <DialogContent>
          <form onSubmit={submit} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Delete {name}?</DialogTitle>
              <DialogDescription>
                It disappears everywhere right away, and there&rsquo;s no way to undo it here.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="delete-event-confirm">Type the Event&rsquo;s name to confirm</Label>
              <Input
                id="delete-event-confirm"
                value={typed}
                autoComplete="off"
                onChange={(e) => setTyped(e.target.value)}
              />
            </div>
            <SaveStatus state={state} onRetry={retry} savedLabel="Deleted" />
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="destructive" disabled={!matches || busy}>
                Delete Event
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
