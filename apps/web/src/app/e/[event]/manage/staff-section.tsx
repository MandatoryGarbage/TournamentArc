import type { EventStaffRole } from "@tournamentarc/db";
import { getDb } from "@/server/db";
import { eventStaffList } from "@/server/event-staff";
import { listPendingEventStaffInvites } from "@/server/event-staff-invites";
import { EventStaffPanel, type PendingEventInvite } from "./staff/event-staff-panel";

/**
 * Staff (events spec §3): who runs the Event and its Tournaments, and the invite links for adding more.
 * An Event Organizer sees the list but can't change it, and doesn't see the invites.
 */
export async function EventStaffSection({
  eventId,
  slug,
  role,
  currentUserId,
}: {
  eventId: string;
  slug: string;
  /** The viewer's Event role. */
  role: EventStaffRole;
  currentUserId: string;
}) {
  const db = getDb();
  const members = await eventStaffList(db, currentUserId, { eventId });
  const pending =
    role === "EVENT_ADMIN" ? await listPendingEventStaffInvites(db, currentUserId, { eventId }) : [];
  const invites: PendingEventInvite[] = pending.map((i) => ({
    id: i.id,
    role: i.role,
    expiresAt: i.expiresAt.toISOString(),
    createdByName: i.createdBy?.name ?? null,
  }));
  return (
    <EventStaffPanel
      eventId={eventId}
      slug={slug}
      readOnly={role !== "EVENT_ADMIN"}
      currentUserId={currentUserId}
      members={members}
      invites={invites}
    />
  );
}
