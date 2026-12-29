"use client";

import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

/**
 * Reset Tournament: returns a started or Completed Tournament to Draft. Admin only (the setup page
 * is), and always confirmed by typing its name, saying what's deleted. `action` is the Server Action,
 * passed in so tests can fake it.
 */
export function ResetTournament({
  tournamentId,
  name,
  resultCount,
  eventRegistrationOpen,
  action,
}: {
  tournamentId: string;
  name: string;
  /** Matches that have a result, all of which will be deleted. */
  resultCount: number;
  /** It's in a Published Event with registration open, so Players can register for it again at once. */
  eventRegistrationOpen: boolean;
  action: (input: { tournamentId: string }) => Promise<ActionResult<void>>;
}) {
  const [open, setOpen] = useState(false);
  const { state, run, retry, saving } = useOperation(action, {
    onSaved: () => {
      setOpen(false);
      toast(`${name} is back in Draft`);
    },
  });
  const results = resultCount === 1 ? "1 Match has a result" : `${resultCount} Matches have results`;

  return (
    <Card aria-label="Reset Tournament">
      <CardContent className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Reset Tournament</h2>
        <p className="text-sm text-muted-foreground">
          Returns the Tournament to Draft so its settings, Stages, Participants and Seeds can be edited again.
          All Matches and results are deleted.
        </p>
        <div>
          <Button type="button" variant="destructive" onClick={() => setOpen(true)}>
            Reset Tournament
          </Button>
        </div>
      </CardContent>

      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Reset ${name}?`}
        description={
          <>
            <p>
              {results}. Every Match, result, DQ and Placement is deleted, and this can&rsquo;t be undone.
              Participants, Seeds, Stages and settings are kept.
            </p>
            <p>
              It stays Published if it is, and check-in stays closed.{" "}
              {eventRegistrationOpen
                ? "The Event\u2019s registration is open, so Players can register for it again right away."
                : "Registration stays closed until you open it."}
            </p>
          </>
        }
        confirmLabel="Reset Tournament"
        destructive
        typeToConfirm={{ value: name, label: "Type the Tournament’s name to confirm" }}
        busy={saving}
        status={<SaveStatus state={state} onRetry={retry} savedLabel="Reset" />}
        onConfirm={() => void run({ tournamentId })}
      />
    </Card>
  );
}
