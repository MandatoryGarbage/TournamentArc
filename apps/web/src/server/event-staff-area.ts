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
// goes to sign-in and back; signed in but not an Event Admin is a 404, the same as an Event that
// doesn't exist, so nobody learns an Unpublished one exists. (Event Organizers will get a read-only
// view with the Event staff issue.)

/** The Event as its dashboard needs it, with the viewer's Event role. */
export interface EventStaffArea {
  eventId: string;
  name: string;
  slug: string;
  published: boolean;
  role: EventStaffRole;
}

/** What an Event `/manage` layout or page gets from requireEventAdminArea: the Event and who's looking. */
export interface EventStaffAreaContext extends EventStaffArea {
  user: SignedInUser;
}

/** The Event with `slug` if `userId` is an Event Admin of it, else `null` (also when there's no such slug). */
export async function findEventAdminArea(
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
      roles: { where: { userId, role: "EVENT_ADMIN" }, select: { role: true } },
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
 * const { eventId, user } = await requireEventAdminArea((await params).event);
 * ```
 *
 * Signed out, it redirects to Discord sign-in and back to the page being visited (the proxy passes
 * that path in). Not an Event Admin, or no such Event: `notFound()`. Looked up once per request
 * however many components ask.
 */
export const requireEventAdminArea = cache(async (slug: string): Promise<EventStaffAreaContext> => {
  const user = await getCurrentUser();
  if (!user) {
    const visited = (await headers()).get(MANAGE_PATH_HEADER);
    redirect(signInHref(visited ?? eventManageHref(slug)));
  }
  const area = await findEventAdminArea(getDb(), user.id, slug);
  if (!area) notFound();
  return { ...area, user };
});
