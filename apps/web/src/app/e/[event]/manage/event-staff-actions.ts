"use server";

import { revalidatePath } from "next/cache";
import { eventManageHref } from "@/lib/manage/event-sections";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createEventStaffInvite, revokeEventStaffInvite } from "@/server/event-staff-invites";
import { changeEventStaffRole, removeEventStaff } from "@/server/event-staff";

// Server Actions for the Event dashboard's Staff section (events spec §3). Each save revalidates the
// dashboard, so the staff list and the pending invites come back fresh.

type EventRole = "EVENT_ADMIN" | "EVENT_ORGANIZER";

function revalidateStaff(slug: string): void {
  revalidatePath(eventManageHref(slug), "layout");
}

export async function changeEventStaffRoleAction({
  slug,
  ...input
}: {
  slug: string;
  eventId: string;
  userId: string;
  role: EventRole;
}) {
  return runOperation(async () => {
    const changed = await changeEventStaffRole(getDb(), (await requireUser()).id, input);
    revalidateStaff(slug);
    return { role: changed.role };
  });
}

export async function removeEventStaffAction({
  slug,
  ...input
}: {
  slug: string;
  eventId: string;
  userId: string;
}) {
  return runOperation(async () => {
    await removeEventStaff(getDb(), (await requireUser()).id, input);
    revalidateStaff(slug);
    return { removed: true as const };
  });
}

/** Gives the invite's token once: only its hash is stored, so the link can't be shown again. */
export async function createEventInviteAction({
  slug,
  ...input
}: {
  slug: string;
  eventId: string;
  role: EventRole;
}) {
  return runOperation(async () => {
    const { token, invite } = await createEventStaffInvite(getDb(), (await requireUser()).id, input);
    revalidateStaff(slug);
    return { token, role: invite.role, expiresAt: invite.expiresAt.toISOString() };
  });
}

export async function revokeEventInviteAction({
  slug,
  ...input
}: {
  slug: string;
  eventId: string;
  inviteId: string;
}) {
  return runOperation(async () => {
    await revokeEventStaffInvite(getDb(), (await requireUser()).id, input);
    revalidateStaff(slug);
    return { revoked: true as const };
  });
}
