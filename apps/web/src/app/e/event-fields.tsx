"use client";

import { EVENT_DESCRIPTION_MAX_LENGTH, SLUG_MAX_LENGTH } from "@tournamentarc/shared";
import { MarkdownField } from "@/components/markdown/markdown-field";
import { TimeZoneSelect } from "@/components/schedule/time-zone-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBrowserTimeZone } from "@/lib/schedule/browser-time-zone";

/** The Event fields as the forms edit them (docs/specs/events.md §2.1). Dates are `YYYY-MM-DD`, empty for none. */
export interface EventDraft {
  name: string;
  slug: string;
  startDate: string;
  endDate: string;
  location: string;
  /** IANA name, `""` for none yet. Its Tournaments start in it (events spec §2.6). */
  timeZone: string;
  description: string;
  /** What check-in starts as on new Tournaments in the Event (registration spec §6.1). */
  checkInEnabledDefault: boolean;
}

/**
 * The fields of an Event, shared by Create Event and the dashboard's Settings. `idPrefix` keeps the
 * ids apart. The slug is read-only when `slugEditable` is false, with `slugNote` saying why or what
 * address it makes. `taken` is a suggestion from a SlugTakenError, offered as a one-click fix.
 */
export function EventFields({
  idPrefix,
  draft,
  onChange,
  slugEditable = true,
  slugNote,
  taken,
  onUseSuggestion,
  defaultToBrowserZone = false,
}: {
  idPrefix: string;
  draft: EventDraft;
  onChange: (draft: EventDraft) => void;
  slugEditable?: boolean;
  slugNote: string;
  taken?: { suggestion: string } | null;
  onUseSuggestion?: (slug: string) => void;
  /** Create Event: a zone not chosen yet is the browser's. */
  defaultToBrowserZone?: boolean;
}) {
  const set = (patch: Partial<EventDraft>) => onChange({ ...draft, ...patch });
  const browserZone = useBrowserTimeZone();
  const zone = draft.timeZone || (defaultToBrowserZone ? (browserZone ?? "") : "");

  return (
    <>
      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label htmlFor={`${idPrefix}-name`} required>
          Name
        </Label>
        <Input
          id={`${idPrefix}-name`}
          required
          value={draft.name}
          maxLength={100}
          autoComplete="off"
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label htmlFor={`${idPrefix}-slug`} required>
          Slug
        </Label>
        <Input
          id={`${idPrefix}-slug`}
          required
          value={draft.slug}
          maxLength={SLUG_MAX_LENGTH}
          disabled={!slugEditable}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-invalid={taken ? true : undefined}
          onChange={(e) => set({ slug: e.target.value })}
        />
        <p className="text-sm text-muted-foreground">{slugNote}</p>
        {taken && onUseSuggestion && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            onClick={() => onUseSuggestion(taken.suggestion)}
          >
            Use &quot;{taken.suggestion}&quot;
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-start`} required>
          Start date
        </Label>
        <Input
          id={`${idPrefix}-start`}
          required
          type="date"
          value={draft.startDate}
          onChange={(e) => set({ startDate: e.target.value })}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-end`}>End date</Label>
        <Input
          id={`${idPrefix}-end`}
          type="date"
          value={draft.endDate}
          min={draft.startDate || undefined}
          onChange={(e) => set({ endDate: e.target.value })}
        />
        <p className="text-sm text-muted-foreground">For Events that last more than a day.</p>
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label htmlFor={`${idPrefix}-location`} required>
          Location
        </Label>
        <Input
          id={`${idPrefix}-location`}
          required
          value={draft.location}
          maxLength={200}
          autoComplete="off"
          onChange={(e) => set({ location: e.target.value })}
        />
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label htmlFor={`${idPrefix}-time-zone`}>Time zone</Label>
        <TimeZoneSelect
          id={`${idPrefix}-time-zone`}
          value={zone}
          onChange={(timeZone) => set({ timeZone })}
        />
        <p className="text-sm text-muted-foreground">
          Where the Event is. Its Tournaments&apos; start times are in this zone, within the Event&apos;s
          dates.
        </p>
      </div>

      <div className="flex flex-col gap-1.5 md:col-span-2">
        <Label htmlFor={`${idPrefix}-description`}>Description</Label>
        <MarkdownField
          id={`${idPrefix}-description`}
          value={draft.description}
          maxLength={EVENT_DESCRIPTION_MAX_LENGTH}
          onChange={(description) => set({ description })}
        />
      </div>

      <div className="flex items-start gap-3 md:col-span-2">
        <input
          id={`${idPrefix}-check-in-default`}
          type="checkbox"
          className="mt-1 size-4 accent-primary"
          checked={draft.checkInEnabledDefault}
          onChange={(e) => set({ checkInEnabledDefault: e.target.checked })}
        />
        <div className="flex flex-col gap-0.5">
          <Label htmlFor={`${idPrefix}-check-in-default`}>Require check-in for new Tournaments</Label>
          <p className="text-sm text-muted-foreground">
            New Tournaments in this Event start with check-in turned on, not open. Each one can still turn it
            off, and Tournaments already in the Event don&rsquo;t change.
          </p>
        </div>
      </div>
    </>
  );
}
