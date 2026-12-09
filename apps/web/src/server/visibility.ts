import type { Prisma, Tournament } from "@tournamentarc/db";
import { staffedBy } from "./effective-role";
import { NotFoundError } from "./errors";
import type { Tx } from "./operation";

// Who can see a Tournament (ui-core spec §3, §5.3). A Published Tournament is visible to everyone,
// signed in or not. An Unpublished one only to its staff (Admins and Organizers, including
// those of its Event, events spec §3): to anyone else it
// doesn't exist, so its pages are a 404 and the reads treat it as not found. A deleted Tournament
// (ui-core spec §5.2) is visible to nobody, its staff included.
//
// A Tournament in an Event also needs its Event to be visible to the viewer (docs/specs/events.md
// §2.3): an Unpublished Event hides its Tournaments whatever their own state, from everyone but the
// staff of the Event or of the Tournament.
//
// Every public read and page checks visibility through this module, so the rule lives in one place.

/**
 * The acting viewer: a signed-in User's id, or `null` for a signed-out visitor. Not a Staff role
 * check: a viewer needs no role to see a Published Tournament.
 */
export type ViewerId = string | null;

const publishedEvent = { deletedAt: null, published: true } satisfies Prisma.EventWhereInput;

/**
 * A Prisma `where` filter matching the Tournaments `viewerId` can see. For lists, such as the home
 * page, and for combining with other conditions: `{ AND: [visibleTo(viewerId), { status: "STARTED" }] }`.
 */
export function visibleTo(viewerId: ViewerId): Prisma.TournamentWhereInput {
  if (viewerId === null) {
    return { deletedAt: null, published: true, OR: [{ eventId: null }, { event: publishedEvent }] };
  }
  const staff = staffedBy(viewerId);
  return {
    deletedAt: null,
    AND: [
      // Its own state: Published, or the viewer is staff.
      { OR: [{ published: true }, staff] },
      // Its Event's state: standalone, Published, or the viewer is staff.
      { OR: [{ eventId: null }, { event: publishedEvent }, staff] },
    ],
  };
}

/** Whether `viewerId` can see the Tournament. `false` for a Tournament that doesn't exist, too. */
export async function canViewTournament(tx: Tx, tournamentId: string, viewerId: ViewerId): Promise<boolean> {
  const found = await tx.tournament.findFirst({
    where: { AND: [{ id: tournamentId }, visibleTo(viewerId)] },
    select: { id: true },
  });
  return found !== null;
}

/**
 * The Tournament, if `viewerId` can see it. Otherwise throws NotFoundError, the same as for a
 * Tournament that doesn't exist, so an Unpublished Tournament's existence never leaks.
 */
export async function requireVisibleTournament(
  tx: Tx,
  tournamentId: string,
  viewerId: ViewerId,
): Promise<Tournament> {
  const tournament = await tx.tournament.findFirst({
    where: { AND: [{ id: tournamentId }, visibleTo(viewerId)] },
  });
  if (!tournament) throw new NotFoundError("Tournament", tournamentId);
  return tournament;
}
