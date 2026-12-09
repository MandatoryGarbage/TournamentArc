import { createHash, randomBytes } from "node:crypto";
import type { Role, StaffInvite } from "@tournamentarc/db";
import {
  acceptStaffInviteInput,
  createStaffInviteInput,
  listPendingStaffInvitesInput,
  revokeStaffInviteInput,
  type AcceptStaffInviteInput,
  type CreateStaffInviteInput,
  type ListPendingStaffInvitesInput,
  type RevokeStaffInviteInput,
} from "@tournamentarc/shared";
import { effectiveRoleOf } from "./effective-role";
import { NotFoundError, StaffInviteUnusableError } from "./errors";
import { lockTournament, parseInput, requireStaffRole, type Db, type Tx } from "./operation";

// Staff Invites (docs/specs/ui-core.md §5.7, CONTEXT.md). An Admin creates one for a role and copies
// its link, `/invite/{token}`, into Discord. The first signed-in User to accept it gets that role, and
// it can't be used again. It expires 7 days after it's created and can be revoked before then.
//
// Only a SHA-256 hash of the token is stored, so the token is given out once, by Create Invite. An
// Admin who loses the link revokes the invite and creates another.
//
// Like the other staff operations, these are allowed at any time, including while the Tournament runs.

export const STAFF_INVITE_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** A Staff Invite that hasn't been used, revoked or expired, as the Staff section lists it. */
export interface PendingStaffInvite {
  id: string;
  role: Role;
  createdAt: Date;
  expiresAt: Date;
  /** Null if that User has since been deleted. */
  createdBy: { id: string; name: string } | null;
}

export interface CreatedStaffInvite {
  invite: PendingStaffInvite;
  /** Goes in the link, `/invite/{token}`. This is the only time it's available. */
  token: string;
}

/** The Tournament an invite is for, with the slugs of its URL. */
interface InvitedTournament {
  id: string;
  slug: string;
  name: string;
  eventSlug: string | null;
}

export interface AcceptedStaffInvite {
  /** Where to send the User next: its `/manage` (`tournamentManageHref`); `eventSlug` is the Event it's in. */
  tournament: InvitedTournament;
  /** The role the User holds in the Tournament now. */
  role: Role;
  /**
   * True if the User was already staff. They keep the role they had (accepting never changes a
   * role: an Admin changes it with Change Staff Role), and the invite stays pending for whoever it
   * was meant for.
   */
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
function unusableReason(invite: StaffInvite, now: Date): "USED" | "EXPIRED" | "REVOKED" | null {
  if (invite.revokedAt) return "REVOKED";
  if (invite.usedAt) return "USED";
  if (invite.expiresAt <= now) return "EXPIRED";
  return null;
}

/** Admin only. Creates a Staff Invite for `role` that expires in 7 days, and returns its token. */
export async function createStaffInvite(
  db: Db,
  actingUserId: string,
  input: CreateStaffInviteInput,
): Promise<CreatedStaffInvite> {
  const { tournamentId, role } = parseInput(createStaffInviteInput, input);

  return db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    // 256 random bits: unguessable, and short enough for a link.
    const token = randomBytes(32).toString("base64url");
    const now = new Date();
    const invite = await tx.staffInvite.create({
      data: {
        tournamentId,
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

/** Admin only. Revokes a pending Staff Invite, so its link stops working. */
export async function revokeStaffInvite(
  db: Db,
  actingUserId: string,
  input: RevokeStaffInviteInput,
): Promise<void> {
  const { tournamentId, inviteId } = parseInput(revokeStaffInviteInput, input);

  await db.$transaction(async (tx) => {
    await lockTournament(tx, tournamentId, actingUserId, "ADMIN");

    const invite = await tx.staffInvite.findFirst({ where: { id: inviteId, tournamentId } });
    if (!invite) throw new NotFoundError("Staff Invite", inviteId);

    const reason = unusableReason(invite, new Date());
    if (reason) throw new StaffInviteUnusableError(reason);

    await tx.staffInvite.update({
      where: { id: inviteId },
      data: { revokedAt: new Date(), revokedById: actingUserId },
    });
  });
}

/**
 * Admin only, read-only. The Tournament's pending Staff Invites, the soonest to expire first. Like
 * the other reads it doesn't take the Tournament's lock.
 */
export async function listPendingStaffInvites(
  db: Db,
  actingUserId: string,
  input: ListPendingStaffInvitesInput,
): Promise<PendingStaffInvite[]> {
  const { tournamentId } = parseInput(listPendingStaffInvitesInput, input);

  requireStaffRole(await effectiveRoleOf(db, tournamentId, actingUserId), "ADMIN");

  return db.staffInvite.findMany({
    where: { tournamentId, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    select: pendingSelect,
  });
}

/**
 * Any signed-in User. Gives the acting User the invite's role in its Tournament and marks the invite
 * used by them. Throws StaffInviteUnusableError if no invite has that token, or it's been used, has
 * expired or was revoked.
 *
 * A User who's already staff keeps their role and the invite stays pending: see
 * `AcceptedStaffInvite.alreadyStaff`.
 */
export async function acceptStaffInvite(
  db: Db,
  actingUserId: string,
  input: AcceptStaffInviteInput,
): Promise<AcceptedStaffInvite> {
  const { token } = parseInput(acceptStaffInviteInput, input);
  const tokenHash = hashToken(token);

  return db.$transaction(async (tx) => {
    const found = await tx.staffInvite.findUnique({ where: { tokenHash }, select: { tournamentId: true } });
    if (!found) throw new StaffInviteUnusableError("NOT_FOUND");

    // Every write to an invite or a role happens under its Tournament's lock, so two Users accepting
    // the same invite, or an Admin revoking it meanwhile, are serialised. Read it again once locked.
    const tournament = await lockTournamentRow(tx, found.tournamentId);
    // A deleted Tournament's Staff Invites stop working (ui-core spec §5.2).
    if (!tournament) throw new StaffInviteUnusableError("NOT_FOUND");
    const invite = await tx.staffInvite.findUniqueOrThrow({ where: { tokenHash } });

    const now = new Date();
    const reason = unusableReason(invite, now);
    if (reason) throw new StaffInviteUnusableError(reason);

    const existing = await tx.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId: actingUserId } },
    });
    if (existing) return { tournament, role: existing.role, alreadyStaff: true };

    await tx.tournamentRole.create({
      data: { tournamentId: tournament.id, userId: actingUserId, role: invite.role },
    });
    await tx.staffInvite.update({
      where: { id: invite.id },
      data: { usedAt: now, usedById: actingUserId },
    });
    return { tournament, role: invite.role, alreadyStaff: false };
  });
}

/** Like lockTournament, without a role check: the acting User isn't staff yet. */
async function lockTournamentRow(tx: Tx, tournamentId: string): Promise<InvitedTournament | undefined> {
  const [tournament] = await tx.$queryRaw<InvitedTournament[]>`
    SELECT t.id, t.slug, t.name, (SELECT e.slug FROM "Event" e WHERE e.id = t."eventId") AS "eventSlug"
    FROM "Tournament" t
    WHERE t.id = ${tournamentId} AND t."deletedAt" IS NULL FOR UPDATE OF t`;
  return tournament;
}
