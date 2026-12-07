import type { Prisma } from "@tournamentarc/db";
import type { ViewerId } from "./visibility";

// Who can see an Event (docs/specs/events.md §2.3, §4). A Published Event is visible to everyone,
// signed in or not. An Unpublished one only to staff of the Event, or of any of its Tournaments: to
// anyone else it doesn't exist, so its pages are a 404. A deleted Event is visible to nobody, its
// staff included.
//
// Every public Event read and page checks visibility through this module, like visibility.ts does
// for Tournaments, so the rule lives in one place.

/**
 * A Prisma `where` filter matching the Events `viewerId` can see. For lists and for combining with
 * other conditions: `{ AND: [eventVisibleTo(viewerId), { slug }] }`.
 */
export function eventVisibleTo(viewerId: ViewerId): Prisma.EventWhereInput {
  if (viewerId === null) return { deletedAt: null, published: true };
  return {
    deletedAt: null,
    OR: [
      { published: true },
      { roles: { some: { userId: viewerId } } },
      { tournaments: { some: { deletedAt: null, roles: { some: { userId: viewerId } } } } },
    ],
  };
}
