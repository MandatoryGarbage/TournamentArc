import type { Role, TournamentStatus } from "@tournamentarc/db";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { signInHref } from "@/lib/auth/return-path";
import { MANAGE_PATH_HEADER, manageHref } from "@/lib/manage/sections";
import { getCurrentUser, type SignedInUser } from "./auth";
import { getDb } from "./db";
import { effectiveRoleOfRow, effectiveRoleSelect } from "./effective-role";
import type { Tx } from "./operation";

// Who may open a Tournament's staff area, `/t/{tournament}/manage/*` (ui-core spec §3): signed out
// goes to sign-in and back; signed in but not its staff is a 404, the same as a Tournament that
// doesn't exist, so nobody learns an Unpublished one exists.

/** The Tournament as its staff area needs it, with the viewer's effective role (Tournament or Event). */
export interface StaffArea {
  tournamentId: string;
  name: string;
  slug: string;
  status: TournamentStatus;
  published: boolean;
  role: Role;
}

/** What a `/manage` layout or page gets from requireStaffArea: the Tournament and who's looking. */
export interface StaffAreaContext extends StaffArea {
  user: SignedInUser;
}

/** The Tournament with `slug` if `userId` is its staff, else `null` (also when there's no such slug). */
export async function findStaffArea(tx: Tx, userId: string, slug: string): Promise<StaffArea | null> {
  const tournament = await tx.tournament.findUnique({
    where: { slug },
    select: {
      deletedAt: true,
      id: true,
      name: true,
      slug: true,
      status: true,
      published: true,
      ...effectiveRoleSelect(userId),
    },
  });
  const role = effectiveRoleOfRow(tournament);
  // A deleted Tournament is a 404 for its staff too (ui-core spec §5.2).
  if (!tournament || tournament.deletedAt || !role) return null;
  const { id, name, status, published } = tournament;
  return { tournamentId: id, name, slug: tournament.slug, status, published, role };
}

/**
 * The staff area of the Tournament with `slug` for the signed-in User. Call it at the top of every
 * `/manage` layout and page:
 *
 * ```ts
 * const { tournamentId, role, user } = await requireStaffArea((await params).tournament);
 * ```
 *
 * Signed out, it redirects to Discord sign-in and back to the page being visited (the proxy passes
 * that path in). Not staff of that Tournament, or no such Tournament: `notFound()`. Looked up once
 * per request however many components ask.
 */
export const requireStaffArea = cache(async (slug: string): Promise<StaffAreaContext> => {
  const user = await getCurrentUser();
  if (!user) {
    const visited = (await headers()).get(MANAGE_PATH_HEADER);
    redirect(signInHref(visited ?? manageHref(slug)));
  }
  const area = await findStaffArea(getDb(), user.id, slug);
  if (!area) notFound();
  return { ...area, user };
});
