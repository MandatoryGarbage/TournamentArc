"use server";

import { revalidatePath } from "next/cache";
import { runOperation } from "@/lib/operations/server";
import { eventHref, eventManageHref } from "@/lib/manage/event-sections";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { deleteEvent, editEvent, publishEvent, unpublishEvent } from "@/server/events";
import { revalidatePublicPages } from "@/server/revalidate-tournament";
import { setEventRegistrationOpen, setMaxTournamentsPerPlayer } from "@/server/self-registration";

// Server Actions for the Event dashboard: Settings and Publish. Other sections get their own actions files.

export interface SaveEventSettingsInput {
  eventId: string;
  /** The slug the page is at now, to revalidate it. */
  currentSlug: string;
  name?: string;
  slug?: string;
  startDate?: string;
  endDate?: string | null;
  location?: string;
  /** IANA time zone. */
  timeZone?: string;
  description?: string | null;
  checkInEnabledDefault?: boolean;
}

/**
 * Re-renders the Event's pages on the server after a change: the dashboard (its layout too, which
 * shows the name) and the public page, and Home, which lists Events later.
 */
function revalidateEvent(slug: string): void {
  revalidatePath(eventManageHref(slug), "layout");
  revalidatePath(eventHref(slug));
}

/** Saves the settings given. Returns the slug, which is new when the Event Admin changed it. */
export async function saveEventSettingsAction({ currentSlug, ...input }: SaveEventSettingsInput) {
  return runOperation(async () => {
    const event = await editEvent(getDb(), (await requireUser()).id, input);
    revalidateEvent(currentSlug);
    // Its Tournaments' start times are shown in its zone.
    if (input.timeZone !== undefined) revalidatePublicPages();
    if (event.slug !== currentSlug) revalidateEvent(event.slug);
    return { slug: event.slug };
  });
}

export interface SaveEventBrandingInput {
  eventId: string;
  /** The slug the page is at, to revalidate it. */
  currentSlug: string;
  /** `null` goes back to the default look. */
  mainColor?: string | null;
  accentColor?: string | null;
  /** The id of an Image the Event Admin uploaded; `null` removes it. */
  bannerImageId?: string | null;
  logoImageId?: string | null;
}

/** Saves the colors, banner and logo given (events spec §2.2). Revalidates the public page, and Tournament pages in the Event. */
export async function saveEventBrandingAction({ currentSlug, ...input }: SaveEventBrandingInput) {
  return runOperation(async () => {
    const event = await editEvent(getDb(), (await requireUser()).id, input);
    revalidateEvent(currentSlug);
    // A Tournament's public pages wear its Event's colors, so they change too.
    revalidatePath("/t/[tournament]", "layout");
    return { slug: event.slug };
  });
}

export async function setEventPublishedAction(input: { eventId: string; slug: string; published: boolean }) {
  return runOperation(async () => {
    const { eventId, slug, published } = input;
    const userId = (await requireUser()).id;
    await (published ? publishEvent : unpublishEvent)(getDb(), userId, { eventId });
    revalidateEvent(slug);
    revalidatePath("/");
    // Its Tournaments are Published or Unpublished with it.
    revalidatePublicPages();
    return { published };
  });
}

/** Opens or closes registration for the whole Event (registration spec §3.2). */
export async function setEventRegistrationOpenAction(input: {
  eventId: string;
  slug: string;
  open: boolean;
}) {
  return runOperation(async () => {
    const { eventId, slug, open } = input;
    await setEventRegistrationOpen(getDb(), (await requireUser()).id, { eventId, open });
    revalidateEvent(slug);
    return { registrationOpen: open };
  });
}

/**
 * Sets the Event's maximum Tournaments per Player (registration spec §3.3), `null` for no limit.
 * Returns how many Players are over it, so the Admin is told.
 */
export async function setMaxTournamentsPerPlayerAction(input: {
  eventId: string;
  slug: string;
  max: number | null;
}) {
  return runOperation(async () => {
    const { eventId, slug, max } = input;
    const result = await setMaxTournamentsPerPlayer(getDb(), (await requireUser()).id, { eventId, max });
    revalidateEvent(slug);
    return result;
  });
}

/**
 * Deletes the Event. Doesn't revalidate its own pages: they're a 404 now, so the client leaves them
 * for `/`.
 */
export async function deleteEventAction(input: { eventId: string }) {
  return runOperation(async () => {
    await deleteEvent(getDb(), (await requireUser()).id, input);
    revalidatePath("/");
    // Its Tournaments are deleted with it.
    revalidatePublicPages();
  });
}
