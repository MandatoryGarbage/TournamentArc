import { z } from "zod";

// Start dates and times (docs/specs/ui-core.md §5.1, docs/specs/events.md §2.1). A Tournament's start
// is stored as a UTC instant plus the venue's IANA time zone, and entered as the wall-clock time at the
// venue (`YYYY-MM-DDTHH:mm`), which is what `<input type="datetime-local">` gives and takes.

// `Area/Location`, so UTC offsets and abbreviations such as `EST` aren't taken.
const ZONE_NAME = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/;

/**
 * Whether `zone` is an IANA time zone name we accept: UTC, or any the runtime can format in. That's more
 * than `Intl.supportedValuesOf` lists: browsers differ on which spelling they report (`Asia/Kolkata` or
 * `Asia/Calcutta`), and both have to be taken.
 */
export function isTimeZone(zone: string): boolean {
  if (zone === "UTC") return true;
  if (!ZONE_NAME.test(zone)) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** An IANA time zone name such as `America/New_York`. */
export const timeZone = z.string().refine(isTimeZone, "Pick a time zone from the list");

/** A date and time at the venue, as `YYYY-MM-DDTHH:mm` with no zone. */
export const localDateTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use a date and time like 2027-03-14T19:00")
  .refine((value) => {
    const date = new Date(`${value}:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "That date or time doesn't exist");

/**
 * A Tournament's start as given to the create and edit operations: the wall-clock time and, for a
 * standalone Tournament, its time zone. A Tournament in an Event takes its Event's zone, so it leaves
 * `timeZone` out. `null` (in the edit operation) clears it.
 */
export const scheduleInput = z.object({ startsAt: localDateTime, timeZone: timeZone.optional() });
export type ScheduleInput = z.input<typeof scheduleInput>;

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(zone, formatter);
  }
  return formatter;
}

/** The wall-clock fields of an instant in `zone`, as `Date.UTC` would take them. */
function wallClock(instant: number, zone: string): number {
  const parts: Record<string, number> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(instant))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
}

/** `YYYY-MM-DDTHH:mm` (or `YYYY-MM-DD`) as a Date in UTC with the same fields. */
const asUtc = (local: string): number =>
  Date.parse(local.length === 10 ? `${local}T00:00:00Z` : `${local}:00Z`);

/**
 * The instant a wall-clock time (`YYYY-MM-DDTHH:mm`) is in `zone`. A time that happens twice when
 * the clocks go back is read as the first; one that doesn't exist when they go forward is read as if
 * the clocks had already moved.
 */
export function zonedTimeToInstant(local: string, zone: string): Date {
  const wanted = asUtc(local);
  // The offsets a day either side: they differ only when the clocks change nearby.
  const day = 24 * 60 * 60 * 1000;
  const offset = (instant: number) => wallClock(instant, zone) - instant;
  const before = wanted - offset(wanted - day);
  const after = wanted - offset(wanted + day);
  const matches = [before, after].filter((instant) => wallClock(instant, zone) === wanted);
  // No match means the time falls in the gap when the clocks go forward: use the offset from before.
  return new Date(matches.length > 0 ? Math.min(...matches) : before);
}

/** An instant as the wall-clock time `YYYY-MM-DDTHH:mm` in `zone`. */
export function instantToZonedTime(instant: Date, zone: string): string {
  return new Date(wallClock(instant.getTime(), zone)).toISOString().slice(0, 16);
}

/** The calendar date (`YYYY-MM-DD`) of an instant in `zone`. */
export function instantToZonedDate(instant: Date, zone: string): string {
  return instantToZonedTime(instant, zone).slice(0, 10);
}

/**
 * The first and last `YYYY-MM-DD` day an Event covers, or whether `date` falls inside it. An Event
 * with no end date covers its start date only.
 */
export function dateWithinEvent(date: string, startDate: string, endDate: string | null): boolean {
  return date >= startDate && date <= (endDate ?? startDate);
}

/** A Tournament's start as the pages get it: the instant and the zone it's shown in. */
export interface Schedule {
  /** ISO 8601 instant, UTC. */
  startsAt: string;
  /** The venue's IANA time zone: the Tournament's own, or its Event's. */
  timeZone: string;
}
