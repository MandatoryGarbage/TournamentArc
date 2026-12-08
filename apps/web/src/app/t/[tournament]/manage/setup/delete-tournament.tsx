"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

/**
 * Delete Tournament (spec §5.2). Admin only, from any state, Published or not. A Tournament in Draft
 * only needs a simple confirm. One that has Started or Completed needs its name typed, and the dialog
 * spells out what's lost. Either way the Admin then lands on `/`. `action` is the Server Action,
 * passed in so tests can fake it.
 */
export function DeleteTournament({
  tournamentId,
  name,
  status,
  action,
}: {
  tournamentId: string;
  name: string;
  status: "DRAFT" | "STARTED" | "COMPLETED";
  action: (input: { tournamentId: string }) => Promise<ActionResult<void>>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { state, run, retry, saving } = useOperation(action, { onSaved: () => router.push("/") });
  // Stays locked after it saved, while the page navigates away.
  const busy = saving || state.status === "saved";
  const strong = status !== "DRAFT";

  return (
    <Card aria-label="Delete Tournament">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Delete Tournament</h2>
        <p className="text-sm text-muted-foreground">
          Removes the Tournament from My Tournaments and takes its pages down for everyone, staff included. It
          can be deleted from any state, Published or not. Its slug stays reserved.
        </p>
        <div>
          <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
            Delete Tournament
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Delete ${name}?`}
        description={
          strong ? (
            <>
              <p>
                {status === "STARTED" ? "This Tournament is in progress. " : "This Tournament is Completed. "}
                Deleting it removes its Matches, results and Participants from the app for everyone, staff
                included, and takes its pages down right away.
              </p>
              <p>
                Its slug stays reserved, and there&rsquo;s no way to undo this from the app: only someone with
                access to the database can bring it back.
              </p>
            </>
          ) : (
            <p>It disappears everywhere right away, and there&rsquo;s no way to undo it here.</p>
          )
        }
        confirmLabel="Delete Tournament"
        destructive
        typeToConfirm={strong ? { value: name, label: "Type the Tournament’s name to confirm" } : undefined}
        busy={busy}
        status={<SaveStatus state={state} onRetry={retry} savedLabel="Deleted" />}
        onConfirm={() => void run({ tournamentId })}
      />
    </Card>
  );
}
