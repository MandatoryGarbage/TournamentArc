import type { EventStaffRole } from "@tournamentarc/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { signInHref } from "@/lib/auth/return-path";
import { eventManageHref } from "@/lib/manage/event-sections";
import { MANAGE_PATH_HEADER } from "@/lib/manage/sections";
import { getCurrentUser, type SignedInUser } from "./auth";
import { getDb } from "./db";
import type { Tx } from "./operation";

// Who may open an Event's dashboard, `/e/{event}/manage` (docs/specs/events.md §4, §6.3): signed out
// goes to sign-in and back; signed in but not an Event Admin or Event Organizer (staff of only one of its
// Tournaments included) is a 404, the same as an Event that doesn't exist, so nobody learns an Unpublished
// one exists. Event Organizers get a read-only view: the page leaves out what only an Admin can change.

/** The Event as its dashboard needs it, with the viewer's Event role. */
export interface EventStaffArea {
  eventId: string;
  name: string;
  slug: string;
  published: boolean;
  role: EventStaffRole;
}

/** What an Event `/manage` layout or page gets from requireEventStaffArea: the Event and who's looking. */
export interface EventStaffAreaContext extends EventStaffArea {
  user: SignedInUser;
}

/** The Event with `slug` if `userId` is an Event Admin or Event Organizer of it, else `null` (also when there's no such slug). */
export async function findEventStaffArea(
  tx: Tx,
  userId: string,
  slug: string,
): Promise<EventStaffArea | null> {
  const event = await tx.event.findUnique({
    where: { slug },
    select: {
      deletedAt: true,
      id: true,
      name: true,
      slug: true,
      published: true,
      roles: { where: { userId }, select: { role: true } },
    },
  });
  const role = event?.roles[0]?.role;
  // A deleted Event is a 404 for its staff too.
  if (!event || event.deletedAt || !role) return null;
  return { eventId: event.id, name: event.name, slug: event.slug, published: event.published, role };
}

/**
 * The dashboard of the Event with `slug` for the signed-in User. Call it at the top of every Event
 * `/manage` layout and page:
 *
 * ```ts
 * const { eventId, user } = await requireEventStaffArea((await params).event);
 * ```
 *
 * Signed out, it redirects to Discord sign-in and back to the page being visited (the proxy passes
 * that path in). Not Event staff (a Tournament-only staff member included), or no such Event: `notFound()`. Looked up once per request
 * however many components ask.
 */
export const requireEventStaffArea = cache(async (slug: string): Promise<EventStaffAreaContext> => {
  const user = await getCurrentUser();
  if (!user) {
    const visited = (await headers()).get(MANAGE_PATH_HEADER);
    redirect(signInHref(visited ?? eventManageHref(slug)));
  }
  const area = await findEventStaffArea(getDb(), user.id, slug);
  if (!area) notFound();
  return { ...area, user };
});
