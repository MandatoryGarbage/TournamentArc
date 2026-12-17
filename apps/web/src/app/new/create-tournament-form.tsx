"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import {
  bracketFormatOf,
  createTournamentInput,
  DESCRIPTION_MAX_LENGTH,
  FORMAT_NAMES,
  SLUG_MAX_LENGTH,
  slugify,
  type CreateTitleInput,
  type ScheduleInput,
  type TournamentFormat,
} from "@tournamentarc/shared";
import { MarkdownField } from "@/components/markdown/markdown-field";
import { SaveStatus } from "@/components/save-status";
import { ScheduleField, useScheduleZone, type ScheduleEvent } from "@/components/schedule/schedule-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RequiredNote, SubmitReason } from "@/components/ui/required";
import { submitBlocker } from "@/lib/forms/submit-blocker";
import type { ActionResult } from "@/lib/operations/result";
import { useOperation } from "@/lib/operations/use-operation";
import { NO_SCHEDULE, scheduleToCreate, type ScheduleDraft } from "@/lib/schedule/draft";
import { tournamentHref, tournamentManageHref } from "@/lib/tournament-paths";
import { TitlePicker, type TitleOption } from "./title-picker";

type Format = TournamentFormat;

export interface CreateTournamentFormInput {
  name: string;
  slug: string;
  titleId: string;
  format: Format;
  grandFinalsReset: boolean;
  /** Markdown. Left out when empty. */
  description?: string;
  /** Its start date and time: with a time zone, unless it's in an Event, which has one. */
  schedule?: ScheduleInput;
  /** Set when creating it in an Event. */
  eventId?: string;
  /** Sent in an Event, where it starts as the Event's default. */
  checkInEnabled?: boolean;
}

const selectClass =
  "h-9 w-full rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm dark:bg-input/30 dark:[&>option]:bg-background";

/** The Create Tournament form (spec §5.1). `action` is the Server Action, passed in so tests can fake it. */
export function CreateTournamentForm({
  titles,
  action,
  canCreateTitle = false,
  event,
  createTitle,
}: {
  titles: TitleOption[];
  /** Create it in this Event instead of standalone: it gets no Admin of its own, the Event's Admins count. */
  event?: ScheduleEvent & { eventId: string; checkInEnabledDefault: boolean };
  /** A site admin can add a Title by typing its name. */
  canCreateTitle?: boolean;
  createTitle: (input: CreateTitleInput) => Promise<ActionResult<TitleOption>>;
  action: (input: CreateTournamentFormInput) => Promise<ActionResult<{ slug: string }>>;
}) {
  const router = useRouter();
  const reasonId = useId();
  const [name, setName] = useState("");
  const [slugText, setSlugText] = useState("");
  // Once the slug has been typed in, it stops following the name. Emptying it and typing a name follows again.
  const [slugEdited, setSlugEdited] = useState(false);
  const [titleId, setTitleId] = useState("");
  const [format, setFormat] = useState<Format>("DOUBLE_ELIMINATION");
  const [grandFinalsReset, setGrandFinalsReset] = useState(true);
  const [description, setDescription] = useState("");
  const [schedule, setSchedule] = useState<ScheduleDraft>(NO_SCHEDULE);
  const zone = useScheduleZone(schedule);
  // In an Event it starts as the Event's default, so what will happen is visible.
  const [checkInEnabled, setCheckInEnabled] = useState(event?.checkInEnabledDefault ?? false);

  const { state, run, retry, saving } = useOperation(action, {
    onSaved: ({ slug }) => router.push(tournamentManageHref({ slug, eventSlug: event?.slug ?? null })),
  });

  const slug = slugEdited ? slugText : name.trim() ? slugify(name, "tournament") : "";
  const input: CreateTournamentFormInput = {
    name,
    slug,
    titleId,
    format,
    // The Reset only applies to Double Elimination, and is on by default.
    grandFinalsReset: bracketFormatOf(format) === "DOUBLE_ELIMINATION" ? grandFinalsReset : true,
    ...(description.trim() !== "" && { description }),
    ...(schedule.startsAt !== "" && { schedule: scheduleToCreate(schedule, zone, event !== undefined) }),
    ...(event && { eventId: event.eventId, checkInEnabled }),
  };
  // The same rule the server enforces: the shared schema.
  const reason = submitBlocker({
    required: [
      { what: "a name", missing: name.trim() === "" },
      { what: "a slug", missing: slug === "" && name.trim() !== "" },
      { what: "a Title", missing: titleId === "" },
      { what: "a time zone", missing: schedule.startsAt !== "" && zone === "" },
    ],
    schema: createTournamentInput,
    input,
  });
  const taken = state.status === "failed" && state.error.kind === "SlugTakenError" ? state.error : null;

  function submit(submitted: FormEvent) {
    submitted.preventDefault();
    if (reason || saving) return;
    void run(input);
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      <RequiredNote />
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tournament-name" required>
          Name
        </Label>
        <Input
          id="tournament-name"
          required
          value={name}
          maxLength={100}
          autoComplete="off"
          onChange={(e) => {
            setName(e.target.value);
            // A slug that was emptied has nothing of its own: follow the name again.
            if (slugText === "") setSlugEdited(false);
          }}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tournament-slug" required>
          Slug
        </Label>
        <Input
          id="tournament-slug"
          required
          value={slug}
          maxLength={SLUG_MAX_LENGTH}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={taken ? true : undefined}
          onChange={(e) => {
            setSlugText(e.target.value);
            setSlugEdited(true);
          }}
        />
        <p className="text-sm text-muted-foreground">
          Its address will be {tournamentHref({ slug: slug || "…", eventSlug: event?.slug ?? null })}. You can
          change it until you publish.
        </p>
        {taken && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => {
              setSlugText(taken.suggestion);
              setSlugEdited(true);
            }}
          >
            Use &quot;{taken.suggestion}&quot;
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tournament-title" required>
          Title
        </Label>
        <TitlePicker
          id="tournament-title"
          required
          titles={titles}
          value={titleId}
          onChange={setTitleId}
          canCreate={canCreateTitle}
          createTitle={createTitle}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tournament-format" required>
          Format
        </Label>
        <select
          id="tournament-format"
          required
          className={selectClass}
          value={format}
          onChange={(e) => setFormat(e.target.value as Format)}
        >
          <option value="DOUBLE_ELIMINATION">Double Elimination</option>
          <option value="SINGLE_ELIMINATION">Single Elimination</option>
          <option value="ROUND_ROBIN">{FORMAT_NAMES.ROUND_ROBIN}</option>
          <option value="ROUND_ROBIN_SINGLE_ELIMINATION">
            {FORMAT_NAMES.ROUND_ROBIN_SINGLE_ELIMINATION}
          </option>
          <option value="ROUND_ROBIN_DOUBLE_ELIMINATION">
            {FORMAT_NAMES.ROUND_ROBIN_DOUBLE_ELIMINATION}
          </option>
        </select>
      </div>

      {bracketFormatOf(format) === "DOUBLE_ELIMINATION" && (
        <div className="flex items-start gap-3">
          <input
            id="tournament-reset"
            type="checkbox"
            className="mt-1 size-4 accent-primary"
            checked={grandFinalsReset}
            onChange={(e) => setGrandFinalsReset(e.target.checked)}
          />
          <div className="flex flex-col gap-0.5">
            <Label htmlFor="tournament-reset">Grand Finals Reset</Label>
            <p className="text-sm text-muted-foreground">
              If the Losers Bracket winner wins the first Grand Finals set, a second one decides it.
            </p>
          </div>
        </div>
      )}

      <ScheduleField idPrefix="tournament" draft={schedule} onChange={setSchedule} event={event} />

      {event && (
        <div className="flex items-start gap-3">
          <input
            id="tournament-check-in"
            type="checkbox"
            className="mt-1 size-4 accent-primary"
            checked={checkInEnabled}
            onChange={(e) => setCheckInEnabled(e.target.checked)}
          />
          <div className="flex flex-col gap-0.5">
            <Label htmlFor="tournament-check-in">Use check-in for this Tournament</Label>
            <p className="text-sm text-muted-foreground">
              Starts as the Event&rsquo;s setting. Opening check-in is still up to you.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="tournament-description">Description</Label>
        <MarkdownField
          id="tournament-description"
          value={description}
          maxLength={DESCRIPTION_MAX_LENGTH}
          onChange={setDescription}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={reason !== null || saving} aria-describedby={reasonId}>
          Create Tournament
        </Button>
        <SubmitReason id={reasonId} reason={reason} />
        <SaveStatus state={state} onRetry={retry} savedLabel="Created" />
      </div>
    </form>
  );
}
