"use server";

import type { Role } from "@tournamentarc/db";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { effectiveRoleOf } from "@/server/effective-role";

/**
 * The signed-in User's Staff role in the Tournament, or `null` when signed out or not its staff (an
 * Event's staff are the staff of its Tournaments). Public pages ask this after they load, so a
 * Published Tournament's page itself never depends on the session (ui-core spec §3).
 */
export async function staffRoleAction(tournamentId: string): Promise<Role | null> {
  const user = await getCurrentUser();
  if (!user) return null;
  return (await effectiveRoleOf(getDb(), tournamentId, user.id)) ?? null;
}
