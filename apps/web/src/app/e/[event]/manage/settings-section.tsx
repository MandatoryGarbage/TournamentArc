"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { editEventInput } from "@tournamentarc/shared";
import { SaveStatus } from "@/components/save-status";
import { Button } from "@/components/ui/button";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import { eventManageHref } from "@/lib/manage/event-sections";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import type { EventPage } from "@/server/event-page";
import { EventFields, type EventDraft } from "../../event-fields";
import { EventSection } from "./event-section";
import type { SaveEventSettingsInput } from "./actions";

type SaveSettings = (input: SaveEventSettingsInput) => Promise<ActionResult<{ slug: string }>>;

function savedSettings(event: EventPage): EventDraft {
  return {
    name: event.name,
    slug: event.slug,
    startDate: event.startDate,
    endDate: event.endDate ?? "",
    location: event.location,
    timeZone: event.timeZone ?? "",
    description: event.description ?? "",
    checkInEnabledDefault: event.checkInEnabledDefault,
  };
}

/**
 * Settings (events spec §2.1, §6.3): name, slug while Unpublished, start and end date, location and
 * description. Saves on its own, and any of it can be changed at any time except the slug.
 */
export function EventSettingsSection({ event, action }: { event: EventPage; action: SaveSettings }) {
  const saved = savedSettings(event);
  // Remount whenever the saved values (or Published) change, so the form starts from what the server has.
  return (
    <SettingsForm
      key={JSON.stringify([saved, event.published])}
      event={event}
      saved={saved}
      action={action}
    />
  );
}

function SettingsForm({
  event,
  saved,
  action,
}: {
  event: EventPage;
  saved: EventDraft;
  action: SaveSettings;
}) {
  const router = useRouter();
  const reasonId = useId();
  const [draft, setDraft] = useState<EventDraft>(saved);
  const slugEditable = !event.published;

  const { state, run, retry, saving } = useOperation(action, {
    onSaved: ({ slug }) => {
      if (slug !== event.slug) router.replace(eventManageHref(slug));
    },
  });

  const changes = {
    ...(draft.name !== saved.name && { name: draft.name }),
    ...(slugEditable && draft.slug !== saved.slug && { slug: draft.slug }),
    ...(draft.startDate !== saved.startDate && { startDate: draft.startDate }),
    ...(draft.endDate !== saved.endDate && { endDate: draft.endDate === "" ? null : draft.endDate }),
    ...(draft.location !== saved.location && { location: draft.location }),
    ...(draft.timeZone !== saved.timeZone && draft.timeZone !== "" && { timeZone: draft.timeZone }),
    ...(draft.description !== saved.description && {
      description: draft.description.trim() === "" ? null : draft.description,
    }),
    ...(draft.checkInEnabledDefault !== saved.checkInEnabledDefault && {
      checkInEnabledDefault: draft.checkInEnabledDefault,
    }),
  };
  const dirty = Object.keys(changes).length > 0;
  // The same rule the server enforces: the shared schema, on the changes with the fields that go together.
  const reason = submitBlocker({
    required: [
      { what: "a name", missing: draft.name.trim() === "" },
      { what: "a slug", missing: draft.slug === "" },
      { what: "a start date", missing: draft.startDate === "" },
      { what: "a location", missing: draft.location.trim() === "" },
    ],
    schema: editEventInput,
    input: {
      eventId: event.eventId,
      ...changes,
      startDate: draft.startDate,
      endDate: draft.endDate === "" ? null : draft.endDate,
    },
  });
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;

  function submit(submitted: FormEvent) {
    submitted.preventDefault();
    if (!dirty || reason || saving) return;
    void run({ eventId: event.eventId, currentSlug: event.slug, ...changes });
  }

  return (
    <EventSection id="settings" title="Settings">
      <form onSubmit={submit} noValidate className="grid gap-4 md:grid-cols-2">
        <RequiredNote className="md:col-span-2" />
        <EventFields
          idPrefix="settings"
          draft={draft}
          onChange={setDraft}
          slugEditable={slugEditable}
          slugNote={
            event.published
              ? "Locked while Published, so shared links keep working."
              : `Its address is /e/${draft.slug || "…"}. You can change it until you publish.`
          }
          taken={taken}
          onUseSuggestion={(slug) => setDraft({ ...draft, slug })}
        />

        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <Button type="submit" disabled={!dirty || reason !== null || saving} aria-describedby={reasonId}>
            Save settings
          </Button>
          <SubmitReason id={reasonId} reason={reason} />
          <SaveStatus state={state} onRetry={retry} savedLabel="Settings saved" />
        </div>
      </form>
    </EventSection>
  );
}
