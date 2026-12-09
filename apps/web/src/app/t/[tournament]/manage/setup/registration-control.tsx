"use client";

import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";

export interface SetRegistrationOpenInput {
  tournamentId: string;
  open: boolean;
}

/**
 * The Registration toggle (registration spec §3.1), next to Publish: closed by default. It can be
 * opened only while the Tournament is Published and in Draft, so until then it says why it can't. A
 * Tournament that has started says registration is closed for good. Opening check-in closes it, and it
 * can't be opened again while check-in is open (registration spec §6.1).
 */
export function RegistrationControl({
  tournamentId,
  open,
  published,
  draft,
  checkInOpen = false,
  action,
}: {
  tournamentId: string;
  open: boolean;
  published: boolean;
  draft: boolean;
  /** Check-in is on and open. */
  checkInOpen?: boolean;
  action: (input: SetRegistrationOpenInput) => Promise<ActionResult<{ registrationOpen: boolean }>>;
}) {
  const { state, run, retry, saving } = useOperation(action);
  const canOpen = published && draft && !checkInOpen;
  const hint = !draft
    ? "Closed for good: the Tournament has started."
    : !published
      ? "Publish the Tournament to open it."
      : "Closed while check-in is open.";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Badge variant={open ? "default" : "secondary"}>
        <span className="sr-only">Registration: </span>
        {open ? "Registration open" : "Registration closed"}
      </Badge>
      {draft && (open || canOpen) && (
        <Button
          type="button"
          size="sm"
          variant={open ? "outline" : "default"}
          disabled={saving}
          onClick={() => void run({ tournamentId, open: !open })}
        >
          {open ? "Close registration" : "Open registration"}
        </Button>
      )}
      {!open && !canOpen && <span className="text-sm text-muted-foreground">{hint}</span>}
      <SaveStatus
        // Something else can change it since (opening check-in closes it): a "saved" that no longer
        // matches would contradict the badge, so it's dropped.
        state={state.status === "saved" && state.value.registrationOpen !== open ? { status: "idle" } : state}
        onRetry={retry}
        savedLabel={
          state.status === "saved" && state.value.registrationOpen
            ? "Registration is open"
            : "Registration is closed"
        }
      />
    </div>
  );
}
