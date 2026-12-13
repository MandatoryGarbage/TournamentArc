"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { slugify } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { useBrowserTimeZone } from "@/lib/schedule/browser-time-zone";
import { eventManageHref } from "@/lib/manage/event-sections";
import { EventFields, type EventDraft } from "@/app/e/event-fields";

export interface CreateEventFormInput {
  name: string;
  slug: string;
  startDate: string;
  endDate?: string;
  location: string;
  timeZone?: string;
  description?: string;
  checkInEnabledDefault?: boolean;
}

/** The Create Event form (events spec §2.5). `action` is the Server Action, passed in so tests can fake it. */
export function CreateEventForm({
  action,
}: {
  action: (input: CreateEventFormInput) => Promise<ActionResult<{ slug: string }>>;
}) {
  const router = useRouter();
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
  const browserZone = useBrowserTimeZone();
  const timeZone = draft.timeZone || browserZone || "";
  // Once the slug has been typed in, it stops following the name. Emptying it and typing a name follows again.
  const [slugEdited, setSlugEdited] = useState(false);

  const { state, run, retry, saving } = useOperation(action, {
    onSaved: ({ slug }) => router.push(eventManageHref(slug)),
  });

  const slug = slugEdited ? draft.slug : draft.name.trim() ? slugify(draft.name, "event") : "";
  const ready =
    draft.name.trim() !== "" && slug !== "" && draft.startDate !== "" && draft.location.trim() !== "";
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;
  // Stays disabled after it saved, while the page navigates away.
  const busy = saving || state.status === "saved";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    void run({
      name: draft.name,
      slug,
      startDate: draft.startDate,
      ...(draft.endDate && { endDate: draft.endDate }),
      location: draft.location,
      ...(timeZone && { timeZone }),
      ...(draft.description.trim() && { description: draft.description }),
      ...(draft.checkInEnabledDefault && { checkInEnabledDefault: true }),
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-5 md:grid-cols-2">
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

      <div className="flex flex-wrap items-center gap-3 md:col-span-2">
        <Button type="submit" disabled={!ready || busy}>
          Create Event
        </Button>
        <SaveStatus state={state} onRetry={retry} savedLabel="Created" />
      </div>
    </form>
  );
}
