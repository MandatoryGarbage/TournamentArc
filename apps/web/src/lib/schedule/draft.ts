import { instantToZonedTime, type Schedule, type ScheduleInput } from "@tournamentarc/shared";

/**
 * A Tournament's start as the forms edit it. `startsAt` is the wall-clock time at the venue
 * (`YYYY-MM-DDTHH:mm`), or `""` for none. `timeZone` is the standalone Tournament's zone, `""` until
 * one is chosen (the browser's is used then). A Tournament in an Event has the Event's zone, not its own.
 */
export interface ScheduleDraft {
  startsAt: string;
  timeZone: string;
}

export const NO_SCHEDULE: ScheduleDraft = { startsAt: "", timeZone: "" };

/** The draft a saved start gives. `inEvent`: the zone is the Event's, so the draft holds none. */
export function draftOf(schedule: Schedule | null, inEvent: boolean): ScheduleDraft {
  if (!schedule) return NO_SCHEDULE;
  return {
    startsAt: instantToZonedTime(new Date(schedule.startsAt), schedule.timeZone),
    timeZone: inEvent ? "" : schedule.timeZone,
  };
}

/**
 * What to send to create a Tournament with this start: `undefined` for none, and for a standalone
 * Tournament, the zone in use (`zone`: the one chosen, or else the browser's).
 */
export function scheduleToCreate(
  draft: ScheduleDraft,
  zone: string,
  inEvent: boolean,
): ScheduleInput | undefined {
  if (draft.startsAt === "") return undefined;
  return inEvent ? { startsAt: draft.startsAt } : { startsAt: draft.startsAt, timeZone: zone };
}

/**
 * What to send to change a saved start into `draft`: `undefined` when nothing changed, `null` to clear it.
 */
export function scheduleChange(
  saved: ScheduleDraft,
  draft: ScheduleDraft,
  zone: string,
  inEvent: boolean,
): ScheduleInput | null | undefined {
  if (draft.startsAt === "") return saved.startsAt === "" ? undefined : null;
  if (draft.startsAt === saved.startsAt && (inEvent || zone === saved.timeZone)) return undefined;
  return scheduleToCreate(draft, zone, inEvent);
}
