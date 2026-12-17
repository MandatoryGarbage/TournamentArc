import { z } from "zod";
import { timeZone } from "./schedule";
import { hasFewEnoughImages, TOO_MANY_DESCRIPTION_IMAGES } from "./images";
import { slug } from "./slugs";

// Events (docs/specs/events.md): the inputs to the Event operations, and how an Event's status is
// worked out. Shared so forms can validate with the same rules the server enforces.

const id = z.string().min(1);
const name = z.string().trim().min(1).max(100);
const location = z.string().trim().min(1).max(200);

/** Descriptions are Markdown, so tables and links need room. Event and Tournament descriptions share it. */
export const DESCRIPTION_MAX_LENGTH = 5000;
export const EVENT_DESCRIPTION_MAX_LENGTH = DESCRIPTION_MAX_LENGTH;
const description = z
  .string()
  .trim()
  .max(EVENT_DESCRIPTION_MAX_LENGTH)
  .refine(hasFewEnoughImages, TOO_MANY_DESCRIPTION_IMAGES);

/** An Event's main or accent color (spec §2.2): `#RRGGBB`, stored lowercase. Any color goes: no contrast checks. */
export const hexColor = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a color like #1d4ed8")
  .transform((value) => value.toLowerCase());

/** A date with no time (spec §2.1), as `YYYY-MM-DD`: what an `<input type="date">` gives and takes. */
export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2027-03-14")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "That date doesn't exist");

/** A `YYYY-MM-DD` string as the Date (midnight UTC) the database's date columns store. */
export function dateOnly(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/** A stored date as the `YYYY-MM-DD` string it was entered as. */
export function formatDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** `endDate` can't be before `startDate`. ISO dates compare correctly as text. */
const endNotBeforeStart = (value: { startDate?: string; endDate?: string | null }) =>
  value.startDate === undefined || !value.endDate || value.endDate >= value.startDate;
const endNotBeforeStartMessage = {
  message: "The end date can't be before the start date",
  path: ["endDate"],
};

/** The most Tournaments of one Event a Player can be entered in (registration spec §3.3). */
export const maxTournamentsPerPlayerField = z
  .number()
  .int("The limit must be a whole number")
  .min(1, "The limit must be at least 1")
  .max(1000, "The limit can't be more than 1000");

export const createEventInput = z
  .object({
    name,
    /** Defaults to a free slug suggested from the name. */
    slug: slug.optional(),
    startDate: isoDate,
    endDate: isoDate.optional(),
    location,
    /** The venue's time zone, which its Tournaments' start times are in. The form defaults it to the browser's. */
    timeZone: timeZone.optional(),
    /** Left out when empty. */
    description: description.optional(),
    /** What new Tournaments in the Event start with for check-in. Off if left out. */
    checkInEnabledDefault: z.boolean().optional(),
    /** Registration spec §3.3: a whole number of at least 1. Left out for no limit. */
    maxTournamentsPerPlayer: maxTournamentsPerPlayerField.optional(),
  })
  .refine(endNotBeforeStart, endNotBeforeStartMessage);
export type CreateEventInput = z.input<typeof createEventInput>;

/** Only the fields given are changed. `endDate` and `description` can be cleared with `null`. */
export const editEventInput = z
  .object({
    eventId: id,
    name: name.optional(),
    /** Only while the Event is Unpublished. */
    slug: slug.optional(),
    startDate: isoDate.optional(),
    endDate: isoDate.nullable().optional(),
    location: location.optional(),
    /** Changing it, or the dates, is refused if a scheduled Tournament would fall outside the dates. */
    timeZone: timeZone.optional(),
    description: description.nullable().optional(),
    /** The Branding (spec §2.2). `null` goes back to the default look. */
    mainColor: hexColor.nullable().optional(),
    accentColor: hexColor.nullable().optional(),
    /** The banner and logo (spec §2.2): the id of an Image the acting User uploaded, `null` to remove. */
    bannerImageId: id.nullable().optional(),
    logoImageId: id.nullable().optional(),
    /** Only new Tournaments read it: changing it touches no existing one. */
    checkInEnabledDefault: z.boolean().optional(),
  })
  .refine(endNotBeforeStart, endNotBeforeStartMessage);
export type EditEventInput = z.input<typeof editEventInput>;

export const publishEventInput = z.object({ eventId: id });
export type PublishEventInput = z.input<typeof publishEventInput>;

export const unpublishEventInput = z.object({ eventId: id });
export type UnpublishEventInput = z.input<typeof unpublishEventInput>;

export const deleteEventInput = z.object({ eventId: id });
export type DeleteEventInput = z.input<typeof deleteEventInput>;

/** The Event page, by the Event's slug. Any string: a slug no Event has (or one the viewer can't see) is not found. */
export const eventPageInput = z.object({ slug: z.string().min(1) });
export type EventPageInput = z.input<typeof eventPageInput>;

export const eventStaffRole = z.enum(["EVENT_ADMIN", "EVENT_ORGANIZER"]);

// Event staff and Event Staff Invites (spec §3). Same shapes as the Tournament ones in setup.ts.

export const changeEventStaffRoleInput = z.object({ eventId: id, userId: id, role: eventStaffRole });
export type ChangeEventStaffRoleInput = z.input<typeof changeEventStaffRoleInput>;

export const removeEventStaffInput = z.object({ eventId: id, userId: id });
export type RemoveEventStaffInput = z.input<typeof removeEventStaffInput>;

export const eventStaffListInput = z.object({ eventId: id });
export type EventStaffListInput = z.input<typeof eventStaffListInput>;

export const createEventStaffInviteInput = z.object({ eventId: id, role: eventStaffRole });
export type CreateEventStaffInviteInput = z.input<typeof createEventStaffInviteInput>;

export const revokeEventStaffInviteInput = z.object({ eventId: id, inviteId: id });
export type RevokeEventStaffInviteInput = z.input<typeof revokeEventStaffInviteInput>;

export const listPendingEventStaffInvitesInput = z.object({ eventId: id });
export type ListPendingEventStaffInvitesInput = z.input<typeof listPendingEventStaffInvitesInput>;

/** The Tournaments section of the Event dashboard (spec §6.3), by the Event's id. */
export const eventTournamentsSectionInput = z.object({ eventId: id });
export type EventTournamentsSectionInput = z.input<typeof eventTournamentsSectionInput>;

/** The Players section of the Event dashboard (spec §6.3), by the Event's id. */
export const eventPlayersSectionInput = z.object({ eventId: id });
export type EventPlayersSectionInput = z.input<typeof eventPlayersSectionInput>;

/** An Event's status (spec §2.4). Never stored: see `eventStatus`. */
export type EventStatus = "UPCOMING" | "IN_PROGRESS" | "COMPLETED";

/**
 * The Event's status, worked out from the statuses of its Tournaments (spec §2.4):
 * - Upcoming: none has started, and also when there are no Tournaments yet.
 * - Completed: every Tournament is Completed.
 * - In Progress: at least one has started and not all are Completed.
 */
export function eventStatus(tournamentStatuses: readonly ("DRAFT" | "STARTED" | "COMPLETED")[]): EventStatus {
  if (tournamentStatuses.length === 0) return "UPCOMING";
  if (tournamentStatuses.every((s) => s === "COMPLETED")) return "COMPLETED";
  return tournamentStatuses.some((s) => s !== "DRAFT") ? "IN_PROGRESS" : "UPCOMING";
}
