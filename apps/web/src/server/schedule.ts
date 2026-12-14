import {
  dateWithinEvent,
  formatDateOnly,
  instantToZonedDate,
  zonedTimeToInstant,
  type Schedule,
  type ScheduleInput,
} from "@tournamentarc/shared";
import { InvalidInputError, RuleViolationError } from "./errors";
import type { Tx } from "./operation";

// Tournament start times (docs/specs/ui-core.md §5.1, docs/specs/events.md §2.6): a UTC instant plus
// the venue's time zone. A standalone Tournament has its own zone. One in an Event uses the Event's,
// so its own `timeZone` stays null and changing the Event's zone moves how it's shown, not when it is.

export interface StartColumns {
  startsAt: Date | null;
  timeZone: string | null;
}

export const NO_START: StartColumns = { startsAt: null, timeZone: null };

/**
 * The columns to store for `schedule` on a Tournament in the Event `eventId` (or standalone, when
 * `null`). A standalone Tournament needs a zone of its own (InvalidInputError). One in an Event can't
 * have one, needs its Event to have a zone (RuleViolationError EVENT_TIME_ZONE_MISSING), and has to
 * start on a day the Event covers (RuleViolationError OUTSIDE_EVENT_DATES).
 */
export async function startColumns(
  tx: Tx,
  eventId: string | null,
  schedule: ScheduleInput,
): Promise<StartColumns> {
  if (eventId === null) {
    if (!schedule.timeZone) {
      throw new InvalidInputError([{ path: ["schedule", "timeZone"], message: "Pick a time zone" }]);
    }
    return {
      startsAt: zonedTimeToInstant(schedule.startsAt, schedule.timeZone),
      timeZone: schedule.timeZone,
    };
  }

  if (schedule.timeZone) {
    throw new InvalidInputError([
      {
        path: ["schedule", "timeZone"],
        message: "A Tournament in an Event starts in the Event's time zone",
      },
    ]);
  }
  const event = await tx.event.findUniqueOrThrow({
    where: { id: eventId },
    select: { name: true, timeZone: true, startDate: true, endDate: true },
  });
  if (!event.timeZone) {
    throw new RuleViolationError(
      "EVENT_TIME_ZONE_MISSING",
      `Set a time zone in the Settings of ${event.name} before scheduling its Tournaments`,
    );
  }
  const startsAt = zonedTimeToInstant(schedule.startsAt, event.timeZone);
  if (
    !dateWithinEvent(
      instantToZonedDate(startsAt, event.timeZone),
      formatDateOnly(event.startDate),
      event.endDate && formatDateOnly(event.endDate),
    )
  ) {
    throw new RuleViolationError(
      "OUTSIDE_EVENT_DATES",
      `A Tournament has to start within the Event's dates, ${formatDateOnly(event.startDate)}` +
        (event.endDate && event.endDate > event.startDate ? ` to ${formatDateOnly(event.endDate)}` : ""),
    );
  }
  return { startsAt, timeZone: null };
}

/**
 * Refuses an Event's new dates or time zone if a scheduled Draft Tournament in it would start outside its
 * dates, naming those Tournaments (RuleViolationError OUTSIDE_EVENT_DATES). Started and Completed ones
 * don't count: their start can no longer be changed, so they would block the edit for good.
 */
export async function requireScheduledTournamentsWithin(
  tx: Tx,
  eventId: string,
  event: { timeZone: string | null; startDate: Date; endDate: Date | null },
): Promise<void> {
  if (!event.timeZone) return;
  const scheduled = await tx.tournament.findMany({
    where: { eventId, deletedAt: null, status: "DRAFT", startsAt: { not: null } },
    select: { name: true, startsAt: true },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
  });
  const start = formatDateOnly(event.startDate);
  const end = event.endDate && formatDateOnly(event.endDate);
  const outside = scheduled.filter(
    (t) => !dateWithinEvent(instantToZonedDate(t.startsAt!, event.timeZone!), start, end),
  );
  if (outside.length > 0) {
    throw new RuleViolationError(
      "OUTSIDE_EVENT_DATES",
      `These Tournaments would start outside the Event's dates: ${outside.map((t) => t.name).join(", ")}. ` +
        "Reschedule or clear their start first",
    );
  }
}

/** A Tournament's start as the pages show it, or `null` when it has none. `eventTimeZone` is its Event's. */
export function scheduleOf(row: {
  startsAt: Date | null;
  timeZone: string | null;
  event?: { timeZone: string | null } | null;
}): Schedule | null {
  const timeZone = row.timeZone ?? row.event?.timeZone ?? null;
  return row.startsAt && timeZone ? { startsAt: row.startsAt.toISOString(), timeZone } : null;
}
