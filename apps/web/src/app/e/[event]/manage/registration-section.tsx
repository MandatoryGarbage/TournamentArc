"use client";

import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { EventSection } from "./event-section";

export interface SetEventRegistrationOpenInput {
  eventId: string;
  slug: string;
  open: boolean;
}

/**
 * The Registration section (registration spec §3.2, events spec §6.3): one switch for the whole Event.
 * While it's open, Players can register for any of the Event's Published Tournaments still in Draft,
 * and each one drops out on its own while its check-in is open, and when its Stage 1 starts. It can be opened only while the Event is
 * Published, so until then it says why it can't. `action` is the Server Action, passed in so tests can
 * fake it.
 */
export function EventRegistrationSection({
  eventId,
  slug,
  open,
  published,
  action,
}: {
  eventId: string;
  slug: string;
  open: boolean;
  published: boolean;
  action: (input: SetEventRegistrationOpenInput) => Promise<ActionResult<{ registrationOpen: boolean }>>;
}) {
  const { state, run, retry, saving } = useOperation(action);
  const canOpen = published;

  return (
    <EventSection
      id="registration"
      title="Registration"
      description="Players register themselves for the Event's Published Tournaments that haven't started. Each one drops out of registration while its check-in is open, and for good when its first Stage starts."
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={open ? "default" : "secondary"}>
          <span className="sr-only">Registration: </span>
          {open ? "Registration open" : "Registration closed"}
        </Badge>
        {(open || canOpen) && (
          <Button
            type="button"
            size="sm"
            variant={open ? "outline" : "default"}
            disabled={saving}
            onClick={() => void run({ eventId, slug, open: !open })}
          >
            {open ? "Close registration" : "Open registration"}
          </Button>
        )}
        {!open && !canOpen && (
          <span className="text-sm text-muted-foreground">Publish the Event to open it.</span>
        )}
        <SaveStatus
          state={state}
          onRetry={retry}
          savedLabel={
            state.status === "saved" && state.value.registrationOpen
              ? "Registration is open"
              : "Registration is closed"
          }
        />
      </div>
    </EventSection>
  );
}
