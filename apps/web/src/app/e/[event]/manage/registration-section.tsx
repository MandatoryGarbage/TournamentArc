"use client";

import { useId, useState, type FormEvent } from "react";
import { SaveStatus } from "@/components/save-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SubmitReason } from "@/components/ui/required";
import { setMaxTournamentsPerPlayerInput } from "@tournamentarc/shared";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { MaxTournamentsField, parseMaxTournaments } from "../../max-tournaments-field";
import { EventSection } from "./event-section";

export interface SetEventRegistrationOpenInput {
  eventId: string;
  slug: string;
  open: boolean;
}

export interface SetMaxTournamentsPerPlayerFormInput {
  eventId: string;
  slug: string;
  /** `null` for no limit. */
  max: number | null;
}

export interface SetMaxTournamentsPerPlayerFormResult {
  maxTournamentsPerPlayer: number | null;
  playersOverLimit: number;
}

/**
 * The Registration section (registration spec §3.2, events spec §6.3): one switch for the whole Event.
 * While it's open, Players can register for any of the Event's Published Tournaments still in Draft,
 * and each one drops out on its own while its check-in is open, and when its Stage 1 starts. It can be opened only while the Event is
 * Published, so until then it says why it can't. Below it, the maximum Tournaments per Player (§3.3), saved
 * on its own: lowering it removes nobody, and the save says how many Players are over the new limit.
 * `action` and `setMax` are the Server Actions, passed in so tests can fake them.
 */
export function EventRegistrationSection({
  eventId,
  slug,
  open,
  published,
  maxTournamentsPerPlayer,
  action,
  setMax,
}: {
  eventId: string;
  slug: string;
  open: boolean;
  published: boolean;
  /** What it is now: `null` for no limit. */
  maxTournamentsPerPlayer: number | null;
  action: (input: SetEventRegistrationOpenInput) => Promise<ActionResult<{ registrationOpen: boolean }>>;
  setMax: (
    input: SetMaxTournamentsPerPlayerFormInput,
  ) => Promise<ActionResult<SetMaxTournamentsPerPlayerFormResult>>;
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
      <MaxTournaments eventId={eventId} slug={slug} saved={maxTournamentsPerPlayer} setMax={setMax} />
    </EventSection>
  );
}

function MaxTournaments({
  eventId,
  slug,
  saved,
  setMax,
}: {
  eventId: string;
  slug: string;
  saved: number | null;
  setMax: (
    input: SetMaxTournamentsPerPlayerFormInput,
  ) => Promise<ActionResult<SetMaxTournamentsPerPlayerFormResult>>;
}) {
  const [typed, setTyped] = useState(saved === null ? "" : String(saved));
  const { state, run, retry, saving } = useOperation(setMax);
  const reasonId = useId();
  const next = parseMaxTournaments(typed);
  const dirty = next !== saved;
  const reason = submitBlocker({ schema: setMaxTournamentsPerPlayerInput, input: { eventId, max: next } });

  function submit(submitted: FormEvent) {
    submitted.preventDefault();
    if (!dirty || saving || reason !== null) return;
    void run({ eventId, slug, max: next });
  }

  return (
    <form onSubmit={submit} noValidate className="mt-5 flex flex-col gap-3 border-t pt-4">
      <MaxTournamentsField id="registration-max-tournaments" value={typed} onChange={setTyped} />
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          size="sm"
          aria-describedby={reasonId}
          disabled={!dirty || saving || reason !== null}
        >
          Save limit
        </Button>
        <SubmitReason id={reasonId} reason={reason} />
        <SaveStatus
          state={state}
          onRetry={retry}
          savedLabel={state.status === "saved" ? savedLimitMessage(state.value) : "Saved"}
        />
      </div>
    </form>
  );
}

/** What the save says: the new limit, and how many Players are over it (registration spec §3.3). */
export function savedLimitMessage({
  maxTournamentsPerPlayer: max,
  playersOverLimit: over,
}: SetMaxTournamentsPerPlayerFormResult): string {
  if (max === null) return "No limit on Tournaments per Player";
  const saved = `Limit saved: ${max} Tournament${max === 1 ? "" : "s"} per Player.`;
  if (over === 0) return saved;
  return `${saved} ${over} Player${over === 1 ? " is" : "s are"} over it. They keep their entries and can't enter more until they drop below ${max}.`;
}
