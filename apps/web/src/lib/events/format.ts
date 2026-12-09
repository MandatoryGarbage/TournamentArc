import type { EventStatus } from "@tournamentarc/shared";

/** An Event's status as the badge says it (docs/specs/events.md §2.4). */
export const eventStatusNames: Record<EventStatus, string> = {
  UPCOMING: "Upcoming",
  IN_PROGRESS: "In Progress",
  COMPLETED: "Completed",
};

const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthDayYear = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** A `YYYY-MM-DD` date as `Mar 14, 2027`. Dates carry no time zone, so it's always read as UTC. */
export function formatEventDate(date: string): string {
  return monthDayYear.format(new Date(`${date}T00:00:00Z`));
}

/**
 * The Event's dates: `Mar 14, 2027` for one day, `Mar 14 – 15, 2027` for a weekend in one month, and the
 * whole of both dates when they're further apart.
 */
export function formatEventDates(startDate: string, endDate: string | null): string {
  if (!endDate || endDate === startDate) return formatEventDate(startDate);
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  if (start.getUTCFullYear() === end.getUTCFullYear() && start.getUTCMonth() === end.getUTCMonth()) {
    return `${monthDay.format(start)} – ${end.getUTCDate()}, ${start.getUTCFullYear()}`;
  }
  return `${formatEventDate(startDate)} – ${formatEventDate(endDate)}`;
}
