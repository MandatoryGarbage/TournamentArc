"use server";

import type { Role } from "@tournamentarc/db";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { findStaffArea } from "@/server/staff-area";

/**
 * The signed-in User's Staff role in the Tournament with `slug`, or `null` when signed out or not
 * its staff. Public pages ask this after they load, so a Published Tournament's page itself never
 * depends on the session (ui-core spec §3).
 */
export async function staffRoleAction(slug: string): Promise<Role | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  return (await findStaffArea(getDb(), user.id, slug))?.role ?? null;
}
