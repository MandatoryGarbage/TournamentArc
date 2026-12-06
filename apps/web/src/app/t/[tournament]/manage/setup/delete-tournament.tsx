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
 * Delete Tournament (spec §5.2). Admin only, and only while the Tournament is Unpublished: a
 * Published one has the control disabled, with a note to unpublish first. The Admin confirms by typing
 * the Tournament's name, then lands on `/`. `action` is the Server Action, passed in so tests can fake it.
 */
export function DeleteTournament({
  tournamentId,
  name,
  published,
  action,
}: {
  tournamentId: string;
  name: string;
  published: boolean;
  action: (input: { tournamentId: string }) => Promise<ActionResult<void>>;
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
    if (matches && !busy) void run({ tournamentId });
  }

  return (
    <Card aria-label="Delete Tournament">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Delete Tournament</h2>
        <p className="text-sm text-muted-foreground">
          Removes the Tournament from My Tournaments and takes its pages down for everyone, staff included.
          Its slug stays reserved.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            variant="destructive"
            disabled={published}
            aria-describedby={published ? "delete-tournament-note" : undefined}
            onClick={() => setOpen(true)}
          >
            Delete Tournament
          </Button>
          {published && (
            <p id="delete-tournament-note" className="text-sm text-muted-foreground">
              Unpublish the Tournament first. A Published Tournament can&rsquo;t be deleted.
            </p>
          )}
        </div>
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
              <Label htmlFor="delete-tournament-confirm">Type the Tournament&rsquo;s name to confirm</Label>
              <Input
                id="delete-tournament-confirm"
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
                Delete Tournament
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
