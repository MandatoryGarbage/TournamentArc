import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { listPendingStaffInvites } from "@/server/staff-invites";
import type { SetupSectionProps } from "./section-props";
import { StaffPanel, type PendingInvite } from "./staff/staff-panel";

/** Staff (spec §5.7): who runs the Tournament, and the invite links for adding more. */
export async function StaffSection({ setup }: SetupSectionProps) {
  const user = await requireUser();
  const pending = await listPendingStaffInvites(getDb(), user.id, { tournamentId: setup.tournamentId });
  const invites: PendingInvite[] = pending.map((i) => ({
    id: i.id,
    role: i.role,
    expiresAt: i.expiresAt.toISOString(),
    createdByName: i.createdBy?.name ?? null,
  }));
  return <StaffPanel setup={setup} currentUserId={user.id} invites={invites} />;
}
