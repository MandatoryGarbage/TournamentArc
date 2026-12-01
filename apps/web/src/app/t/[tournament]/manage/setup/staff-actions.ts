"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { changeStaffRole, removeStaff } from "@/server/staff";
import { createStaffInvite, revokeStaffInvite } from "@/server/staff-invites";
import { revalidateSetup } from "./revalidate";

// Server Actions for the Staff section (spec §5.7). Each save ends with revalidateSetup, so the
// staff list and the pending invites come back fresh.

type Role = "ADMIN" | "ORGANIZER";

export async function changeStaffRoleAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  userId: string;
  role: Role;
}) {
  return runOperation(async () => {
    const changed = await changeStaffRole(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { role: changed.role };
  });
}

export async function removeStaffAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  userId: string;
}) {
  return runOperation(async () => {
    await removeStaff(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { removed: true as const };
  });
}

/** Gives the invite's token once: only its hash is stored, so the link can't be shown again. */
export async function createInviteAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  role: Role;
}) {
  return runOperation(async () => {
    const { token, invite } = await createStaffInvite(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { token, role: invite.role, expiresAt: invite.expiresAt.toISOString() };
  });
}

export async function revokeInviteAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  inviteId: string;
}) {
  return runOperation(async () => {
    await revokeStaffInvite(getDb(), (await requireUser()).id, input);
    revalidateSetup(slug);
    return { revoked: true as const };
  });
}
