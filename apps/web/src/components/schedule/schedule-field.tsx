"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { eventManageHref } from "@/lib/manage/event-sections";
import { useBrowserTimeZone } from "@/lib/schedule/browser-time-zone";
import type { ScheduleDraft } from "@/lib/schedule/draft";
import { TimeZoneSelect } from "./time-zone-select";

/** The Event a Tournament is in, as far as picking its start goes (docs/specs/events.md §2.6). */
export interface ScheduleEvent {
  slug: string;
  /** `null` until an Event Admin sets one: then Tournaments can't be scheduled. */
  timeZone: string | null;
  /** `YYYY-MM-DD`: a Tournament starts within these dates, in the Event's zone. */
  startDate: string;
  endDate: string | null;
}

/** The zone a draft means: the one chosen, or else the browser's, or `""` while that isn't known yet. */
export function useScheduleZone(draft: ScheduleDraft): string {
  const browserZone = useBrowserTimeZone();
  return draft.timeZone || browserZone || "";
}

/**
 * An optional start date and time (ui-core spec §5.1). A standalone Tournament picks the time and its
 * time zone, which starts as the browser's. One in an Event picks a time within the Event's dates in the
 * Event's zone, or is told to set the Event's zone first. Clearing it leaves the Tournament undated.
 */
export function ScheduleField({
  idPrefix,
  draft,
  onChange,
  event,
  disabled,
}: {
  idPrefix: string;
  draft: ScheduleDraft;
  onChange: (draft: ScheduleDraft) => void;
  /** Set for a Tournament in an Event. */
  event?: ScheduleEvent;
  disabled?: boolean;
}) {
  const zone = useScheduleZone(draft);
  const noZone = event !== undefined && event.timeZone === null;

  return (
    <fieldset className="flex flex-col gap-1.5" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-medium">Start date and time</legend>
      {noZone ? (
        <p className="text-sm text-muted-foreground">
          Set the Event&apos;s time zone in its{" "}
          <Link href={`${eventManageHref(event.slug)}#settings`} className="underline">
            Settings
          </Link>{" "}
          first, then you can schedule its Tournaments.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-starts-at`} className="sr-only">
                Start date and time
              </Label>
              <Input
                id={`${idPrefix}-starts-at`}
                type="datetime-local"
                value={draft.startsAt}
                min={event && `${event.startDate}T00:00`}
                max={event && `${event.endDate ?? event.startDate}T23:59`}
                onChange={(e) => onChange({ ...draft, startsAt: e.target.value })}
              />
            </div>
            {draft.startsAt !== "" && (
              <Button type="button" variant="outline" onClick={() => onChange({ ...draft, startsAt: "" })}>
                Clear
              </Button>
            )}
          </div>
          {event ? (
            <p className="text-sm text-muted-foreground">
              In the Event&apos;s time zone, {event.timeZone}. It has to be within the Event&apos;s dates.
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${idPrefix}-time-zone`} required={draft.startsAt !== ""}>
                Time zone
              </Label>
              <TimeZoneSelect
                id={`${idPrefix}-time-zone`}
                required={draft.startsAt !== ""}
                value={zone}
                onChange={(timeZone) => onChange({ ...draft, timeZone })}
              />
              <p className="text-sm text-muted-foreground">
                The venue&apos;s. Viewers elsewhere see their own time beside it.
              </p>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
