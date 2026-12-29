import type { Role, TournamentStatus } from "@tournamentarc/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { signInHref } from "@/lib/auth/return-path";
import { MANAGE_PATH_HEADER, manageHref } from "@/lib/manage/sections";
import { getCurrentUser, type SignedInUser } from "./auth";
import { getDb } from "./db";
import { effectiveRoleOfRow, effectiveRoleSelect, staffedBy } from "./effective-role";
import type { Tx } from "./operation";
import { tournamentAt } from "./slugs";

// Who may open a Tournament's staff area, `/t/{tournament}/manage/*` or, for a Tournament in an Event,
// `/e/{event}/{tournament}/manage/*` (ui-core spec §3, docs/specs/events.md §4): signed out goes to
// sign-in and back; signed in but not its staff (an Event's staff are its Tournaments' staff) is a
// 404, the same as a Tournament that doesn't exist, so nobody learns an Unpublished one exists.

/** The Tournament as its staff area needs it, with the viewer's effective role (Tournament or Event). */
export interface StaffArea {
  tournamentId: string;
  name: string;
  slug: string;
  /** The slug of the Event it's in, or `null` for a standalone Tournament. */
  eventSlug: string | null;
  eventName: string | null;
  /**
   * Whether the viewer is also an Event Admin or Event Organizer of that Event, so can open its
   * dashboard (`/e/{event}/manage`, see findEventStaffArea). `false` for a standalone Tournament and for
   * Tournament-only staff.
   */
  eventStaff: boolean;
  status: TournamentStatus;
  /** How many times it has been reset to Draft. */
  resetCount: number;
  published: boolean;
  role: Role;
  /**
   * For a Tournament in an Event: each of the Event's Tournaments the viewer is staff of, with their
   * role in it, oldest first (this one included), for the Tournament switcher (events spec §6.4).
   * Empty for a standalone Tournament.
   */
  eventTournaments: StaffAreaTournament[];
}

export interface StaffAreaTournament {
  slug: string;
  name: string;
  status: TournamentStatus;
  published: boolean;
  role: Role;
}

/** What a `/manage` layout or page gets from requireStaffArea: the Tournament and who's looking. */
export interface StaffAreaContext extends StaffArea {
  user: SignedInUser;
}

/**
 * The Tournament at `slug` (in the Event at `eventSlug`, if given) if `userId` is its staff, else
 * `null` (also when there's no such Tournament).
 */
export async function findStaffArea(
  tx: Tx,
  userId: string,
  slug: string,
  eventSlug?: string | null,
): Promise<StaffArea | null> {
  const tournament = await tx.tournament.findFirst({
    where: tournamentAt(eventSlug, slug),
    select: {
      deletedAt: true,
      id: true,
      name: true,
      slug: true,
      status: true,
      resetCount: true,
      published: true,
      ...effectiveRoleSelect(userId),
      event: { select: { id: true, slug: true, name: true, ...effectiveRoleSelect(userId).event.select } },
    },
  });
  const role = effectiveRoleOfRow(tournament);
  // A deleted Tournament is a 404 for its staff too (ui-core spec §5.2).
  if (!tournament || tournament.deletedAt || !role) return null;
  const { id, name, status, resetCount, published, event } = tournament;
  const siblings = event
    ? await tx.tournament.findMany({
        where: { eventId: event.id, deletedAt: null, ...staffedBy(userId) },
        select: { slug: true, name: true, status: true, published: true, ...effectiveRoleSelect(userId) },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      })
    : [];
  return {
    tournamentId: id,
    name,
    slug: tournament.slug,
    eventSlug: event?.slug ?? null,
    eventName: event?.name ?? null,
    // Same rule as findEventStaffArea: a role on a live Event.
    eventStaff: !!event && !event.deletedAt && event.roles.length > 0,
    status,
    resetCount,
    published,
    role,
    eventTournaments: siblings.flatMap((t) => {
      const siblingRole = effectiveRoleOfRow(t);
      return siblingRole
        ? [{ slug: t.slug, name: t.name, status: t.status, published: t.published, role: siblingRole }]
        : [];
    }),
  };
}

/**
 * The staff area of the Tournament at `slug` (in the Event at `eventSlug`, for one in an Event) for
 * the signed-in User. Call it at the top of every `/manage` layout and page:
 *
 * ```ts
 * const { tournamentId, role, user } = await requireStaffArea(slug, eventSlug);
 * ```
 *
 * Signed out, it redirects to Discord sign-in and back to the page being visited (the proxy passes
 * that path in). Not staff of that Tournament, or no such Tournament: `notFound()`. Looked up once
 * per request however many components ask. `eventSlug` is `undefined` for `/t/…` routes.
 */
export const requireStaffArea = cache(
  async (slug: string, eventSlug: string | undefined): Promise<StaffAreaContext> => {
    const user = await getCurrentUser();
    if (!user) {
      const visited = (await headers()).get(MANAGE_PATH_HEADER);
      redirect(signInHref(visited ?? manageHref({ slug, eventSlug: eventSlug ?? null })));
    }
    const area = await findStaffArea(getDb(), user.id, slug, eventSlug);
    if (!area) notFound();
    return { ...area, user };
  },
);
