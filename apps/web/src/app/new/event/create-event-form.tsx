"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { createEventInput, slugify } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { useBrowserTimeZone } from "@/lib/schedule/browser-time-zone";
import { eventManageHref } from "@/lib/manage/event-sections";
import { EventFields, type EventDraft } from "@/app/e/event-fields";
import { MaxTournamentsField, parseMaxTournaments } from "@/app/e/max-tournaments-field";

export interface CreateEventFormInput {
  name: string;
  slug: string;
  startDate: string;
  endDate?: string;
  location: string;
  timeZone?: string;
  description?: string;
  checkInEnabledDefault?: boolean;
  maxTournamentsPerPlayer?: number;
}

/** The Create Event form (events spec §2.5). `action` is the Server Action, passed in so tests can fake it. */
export function CreateEventForm({
  action,
}: {
  action: (input: CreateEventFormInput) => Promise<ActionResult<{ slug: string }>>;
}) {
  const router = useRouter();
  const reasonId = useId();
  const [draft, setDraft] = useState<EventDraft>({
    name: "",
    slug: "",
    startDate: "",
    endDate: "",
    location: "",
    timeZone: "",
    description: "",
    checkInEnabledDefault: false,
  });
  const [maxTournaments, setMaxTournaments] = useState("");
  const browserZone = useBrowserTimeZone();
  const timeZone = draft.timeZone || browserZone || "";
  // Once the slug has been typed in, it stops following the name. Emptying it and typing a name follows again.
  const [slugEdited, setSlugEdited] = useState(false);

  const { state, run, retry, saving } = useOperation(action, {
    onSaved: ({ slug }) => router.push(eventManageHref(slug)),
  });

  const slug = slugEdited ? draft.slug : draft.name.trim() ? slugify(draft.name, "event") : "";
  const input: CreateEventFormInput = {
    name: draft.name,
    slug,
    startDate: draft.startDate,
    ...(draft.endDate && { endDate: draft.endDate }),
    location: draft.location,
    ...(timeZone && { timeZone }),
    ...(draft.description.trim() && { description: draft.description }),
    ...(draft.checkInEnabledDefault && { checkInEnabledDefault: true }),
    ...(maxTournaments !== "" && { maxTournamentsPerPlayer: parseMaxTournaments(maxTournaments)! }),
  };
  // The same rule the server enforces: the shared schema.
  const reason = submitBlocker({
    required: [
      { what: "a name", missing: draft.name.trim() === "" },
      { what: "a slug", missing: slug === "" && draft.name.trim() !== "" },
      { what: "a start date", missing: draft.startDate === "" },
      { what: "a location", missing: draft.location.trim() === "" },
    ],
    schema: createEventInput,
    input,
  });
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;
  // Stays disabled after it saved, while the page navigates away.
  const busy = saving || state.status === "saved";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (reason || busy) return;
    void run(input);
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-5 md:grid-cols-2">
      <RequiredNote className="md:col-span-2" />
      <EventFields
        idPrefix="event"
        defaultToBrowserZone
        draft={{ ...draft, slug }}
        onChange={(next) => {
          setDraft(next);
          if (next.slug !== slug) {
            setSlugEdited(true);
          } else if (next.slug === "") {
            // A slug that was emptied has nothing of its own: follow the name again.
            setSlugEdited(false);
          }
        }}
        slugNote={`Its address will be /e/${slug || "…"}. You can change it until you publish.`}
        taken={taken}
        onUseSuggestion={(suggestion) => {
          setDraft({ ...draft, slug: suggestion });
          setSlugEdited(true);
        }}
      />

      <div className="md:col-span-2">
        <MaxTournamentsField id="event-max-tournaments" value={maxTournaments} onChange={setMaxTournaments} />
      </div>

      <div className="flex flex-wrap items-center gap-3 md:col-span-2">
        <Button type="submit" disabled={reason !== null || busy} aria-describedby={reasonId}>
          Create Event
        </Button>
        <SubmitReason id={reasonId} reason={reason} />
        <SaveStatus state={state} onRetry={retry} savedLabel="Created" />
      </div>
    </form>
  );
}
