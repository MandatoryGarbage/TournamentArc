import { createHash, randomBytes } from "node:crypto";
import type { EventStaffInvite, EventStaffRole } from "@tournamentarc/db";
import {
  acceptStaffInviteInput,
  createEventStaffInviteInput,
  listPendingEventStaffInvitesInput,
  revokeEventStaffInviteInput,
  type AcceptStaffInviteInput,
  type CreateEventStaffInviteInput,
  type ListPendingEventStaffInvitesInput,
  type RevokeEventStaffInviteInput,
} from "@tournamentarc/shared";
import { eventRoleOf, lockEvent, requireEventRole } from "./event-operation";
import { NotFoundError, StaffInviteUnusableError } from "./errors";
import { parseInput, type Db, type Tx } from "./operation";
import { STAFF_INVITE_LIFETIME_MS } from "./staff-invites";

// Event Staff Invites (docs/specs/events.md §3.3): the same rules as Tournament Staff Invites
// (staff-invites.ts, ui-core spec §5.7). An Event Admin creates one for Event Admin or Event Organizer
// and copies its link, `/invite/{token}`, into Discord. The first signed-in User to accept it gets
// that Event role, and it can't be used again. It expires 7 days after it's created and can be revoked
// before then. Only a SHA-256 hash of the token is stored.
//
// Allowed at any time, including while the Event's Tournaments run.

/** An Event Staff Invite that hasn't been used, revoked or expired, as the Staff section lists it. */
export interface PendingEventStaffInvite {
  id: string;
  role: EventStaffRole;
  createdAt: Date;
  expiresAt: Date;
  /** Null if that User has since been deleted. */
  createdBy: { id: string; name: string } | null;
}

export interface CreatedEventStaffInvite {
  invite: PendingEventStaffInvite;
  /** Goes in the link, `/invite/{token}`. This is the only time it's available. */
  token: string;
}

export interface AcceptedEventStaffInvite {
  /** Where to send the User next: `/e/{slug}/manage`. */
  event: { id: string; slug: string; name: string };
  /** The Event role the User holds now. */
  role: EventStaffRole;
  /** True if the User already held an Event role: they keep it and the invite stays pending. */
  alreadyStaff: boolean;
}

const pendingSelect = {
  id: true,
  role: true,
  createdAt: true,
  expiresAt: true,
  createdBy: { select: { id: true, name: true } },
} as const;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Why the invite can't be used, or null if it's pending. Revoked and used come before expired. */
function unusableReason(invite: EventStaffInvite, now: Date): "USED" | "EXPIRED" | "REVOKED" | null {
  if (invite.revokedAt) return "REVOKED";
  if (invite.usedAt) return "USED";
  if (invite.expiresAt <= now) return "EXPIRED";
  return null;
}

/** Event Admin only. Creates an Event Staff Invite for `role` that expires in 7 days. */
export async function createEventStaffInvite(
  db: Db,
  actingUserId: string,
  input: CreateEventStaffInviteInput,
): Promise<CreatedEventStaffInvite> {
  const { eventId, role } = parseInput(createEventStaffInviteInput, input);

  return db.$transaction(async (tx) => {
    await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");

    // 256 random bits: unguessable, and short enough for a link.
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    const invite = await tx.eventStaffInvite.create({
      data: {
        eventId,
        role,
        tokenHash: hashToken(token),
        createdById: actingUserId,
        createdAt: now,
        expiresAt: new Date(now.getTime() + STAFF_INVITE_LIFETIME_MS),
      },
      select: pendingSelect,
    });
    return { invite, token };
  });
}

/** Event Admin only. Revokes a pending Event Staff Invite, so its link stops working. */
export async function revokeEventStaffInvite(
  db: Db,
  actingUserId: string,
  input: RevokeEventStaffInviteInput,
): Promise<void> {
  const { eventId, inviteId } = parseInput(revokeEventStaffInviteInput, input);

  await db.$transaction(async (tx) => {
    await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");

    const invite = await tx.eventStaffInvite.findFirst({ where: { id: inviteId, eventId } });
    if (!invite) throw new NotFoundError("Staff Invite", inviteId);

    const reason = unusableReason(invite, new Date());
    if (reason) throw new StaffInviteUnusableError(reason);

    await tx.eventStaffInvite.update({
      where: { id: inviteId },
      data: { revokedAt: new Date(), revokedById: actingUserId },
    });
  });
}

/** Event Admin only, read-only. The Event's pending Staff Invites, the soonest to expire first. */
export async function listPendingEventStaffInvites(
  db: Db,
  actingUserId: string,
  input: ListPendingEventStaffInvitesInput,
): Promise<PendingEventStaffInvite[]> {
  const { eventId } = parseInput(listPendingEventStaffInvitesInput, input);

  requireEventRole(await eventRoleOf(db, eventId, actingUserId), "EVENT_ADMIN");

  return db.eventStaffInvite.findMany({
    where: { eventId, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    select: pendingSelect,
  });
}

/**
 * Any signed-in User. Gives the acting User the invite's Event role and marks the invite used by
 * them. Throws StaffInviteUnusableError if no Event invite has that token (`NOT_FOUND`, which the
 * invite page takes as "try the Tournament invites"), or it's been used, has expired or was revoked.
 *
 * A User who already holds an Event role keeps it and the invite stays pending, like Tournament
 * Staff Invites: an Event Admin changes a role with Change Event Staff Role.
 */
export async function acceptEventStaffInvite(
  db: Db,
  actingUserId: string,
  input: AcceptStaffInviteInput,
): Promise<AcceptedEventStaffInvite> {
  const { token } = parseInput(acceptStaffInviteInput, input);
  const tokenHash = hashToken(token);

  return db.$transaction(async (tx) => {
    const found = await tx.eventStaffInvite.findUnique({ where: { tokenHash }, select: { eventId: true } });
    if (!found) throw new StaffInviteUnusableError("NOT_FOUND");

    // Every write to an invite or an Event role happens under its Event's lock, so two Users accepting
    // the same invite, or an Event Admin revoking it meanwhile, are serialised. Read it again once locked.
    const event = await lockEventRow(tx, found.eventId);
    // A deleted Event's invites stop working.
    if (!event) throw new StaffInviteUnusableError("NOT_FOUND");
    const invite = await tx.eventStaffInvite.findUniqueOrThrow({ where: { tokenHash } });

    const now = new Date();
    const reason = unusableReason(invite, now);
    if (reason) throw new StaffInviteUnusableError(reason);

    const existing = await tx.eventRole.findUnique({
      where: { eventId_userId: { eventId: event.id, userId: actingUserId } },
    });
    if (existing) return { event, role: existing.role, alreadyStaff: true };

    await tx.eventRole.create({ data: { eventId: event.id, userId: actingUserId, role: invite.role } });
    await tx.eventStaffInvite.update({
      where: { id: invite.id },
      data: { usedAt: now, usedById: actingUserId },
    });
    return { event, role: invite.role, alreadyStaff: false };
  });
}

/** Like lockEvent, without a role check: the acting User isn't staff yet. */
async function lockEventRow(
  tx: Tx,
  eventId: string,
): Promise<{ id: string; slug: string; name: string } | undefined> {
  const [event] = await tx.$queryRaw<{ id: string; slug: string; name: string }[]>`
    SELECT id, slug, name FROM "Event" WHERE id = ${eventId} AND "deletedAt" IS NULL FOR UPDATE`;
  return event;
}
