import { describe, expect, it } from "vitest";
import {
  EventForbiddenError,
  NotFoundError,
  StaffInviteUnusableError,
  type StaffInviteUnusableReason,
} from "./errors";
import { changeEventStaffRole, eventStaffList, removeEventStaff } from "./event-staff";
import {
  acceptEventStaffInvite,
  createEventStaffInvite,
  listPendingEventStaffInvites,
  revokeEventStaffInvite,
} from "./event-staff-invites";
import { acceptStaffInvite, createStaffInvite, STAFF_INVITE_LIFETIME_MS } from "./staff-invites";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, giveEventRole, setUpEvent, setUpTournament } from "./testing/fixtures";

async function eventRoleOf(eventId: string, userId: string) {
  const staff = await db.eventRole.findUnique({ where: { eventId_userId: { eventId, userId } } });
  return staff?.role ?? null;
}

async function expectUnusable(operation: Promise<unknown>, reason: StaffInviteUnusableReason) {
  const error = await rejectionOf(operation);
  expect(error).toBeInstanceOf(StaffInviteUnusableError);
  expect((error as StaffInviteUnusableError).reason).toBe(reason);
}

describe("createEventStaffInvite", () => {
  it("gives an Event Admin an unguessable token for an invite that expires in 7 days", async () => {
    const { event, admin } = await setUpEvent();

    const { invite, token } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(invite).toMatchObject({ role: "EVENT_ORGANIZER", createdBy: { id: admin.id } });
    expect(invite.expiresAt.getTime() - invite.createdAt.getTime()).toBe(STAFF_INVITE_LIFETIME_MS);
    // Only a hash is stored.
    const stored = await db.eventStaffInvite.findUniqueOrThrow({ where: { id: invite.id } });
    expect(stored.tokenHash).not.toContain(token);
  });

  it("refuses an Event Organizer, Tournament-only staff and others, without telling them if the Event exists", async () => {
    const { event, outsider } = await setUpEvent();
    await giveEventRole(event.id, outsider.id, "EVENT_ORGANIZER");
    const { admin: tournamentAdmin } = await setUpTournament({ eventId: event.id });
    const stranger = await createUser();

    for (const user of [outsider, tournamentAdmin, stranger]) {
      const error = await rejectionOf(
        createEventStaffInvite(db, user.id, { eventId: event.id, role: "EVENT_ADMIN" }),
      );
      expect(error).toBeInstanceOf(EventForbiddenError);
    }
    expect(
      await rejectionOf(
        createEventStaffInvite(db, stranger.id, { eventId: "no-such-event", role: "EVENT_ADMIN" }),
      ),
    ).toBeInstanceOf(EventForbiddenError);
  });
});

describe("acceptEventStaffInvite", () => {
  it("gives the User the invite's Event role and works once", async () => {
    const { event, admin } = await setUpEvent();
    const [first, second] = await Promise.all([createUser(), createUser()]);
    const { token } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    const accepted = await acceptEventStaffInvite(db, first.id, { token });

    expect(accepted).toEqual({
      event: { id: event.id, slug: event.slug, name: event.name },
      role: "EVENT_ORGANIZER",
      alreadyStaff: false,
    });
    expect(await eventRoleOf(event.id, first.id)).toBe("EVENT_ORGANIZER");

    await expectUnusable(acceptEventStaffInvite(db, second.id, { token }), "USED");
    expect(await eventRoleOf(event.id, second.id)).toBeNull();
    // Not even the one who used it can use it again.
    await expectUnusable(acceptEventStaffInvite(db, first.id, { token }), "USED");
  });

  it("can make an Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    const newcomer = await createUser();
    const { token } = await createEventStaffInvite(db, admin.id, { eventId: event.id, role: "EVENT_ADMIN" });

    await acceptEventStaffInvite(db, newcomer.id, { token });

    expect(await eventRoleOf(event.id, newcomer.id)).toBe("EVENT_ADMIN");
  });

  it("lets only one of two Users accepting at the same moment have it", async () => {
    const { event, admin } = await setUpEvent();
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const { token } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    const results = await Promise.allSettled([
      acceptEventStaffInvite(db, a.id, { token }),
      acceptEventStaffInvite(db, b.id, { token }),
    ]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.eventRole.count({ where: { eventId: event.id, userId: { in: [a.id, b.id] } } })).toBe(1);
  });

  it("refuses an expired invite", async () => {
    const { event, admin } = await setUpEvent();
    const newcomer = await createUser();
    const { token, invite } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });
    await db.eventStaffInvite.update({
      where: { id: invite.id },
      data: { expiresAt: new Date(Date.now() - 1) },
    });

    await expectUnusable(acceptEventStaffInvite(db, newcomer.id, { token }), "EXPIRED");
    expect(await eventRoleOf(event.id, newcomer.id)).toBeNull();
    expect(await listPendingEventStaffInvites(db, admin.id, { eventId: event.id })).toEqual([]);
  });

  it("refuses a revoked invite", async () => {
    const { event, admin } = await setUpEvent();
    const newcomer = await createUser();
    const { token, invite } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    await revokeEventStaffInvite(db, admin.id, { eventId: event.id, inviteId: invite.id });

    await expectUnusable(acceptEventStaffInvite(db, newcomer.id, { token }), "REVOKED");
    // Revoking it again, or revoking a used one, is refused too.
    await expectUnusable(
      revokeEventStaffInvite(db, admin.id, { eventId: event.id, inviteId: invite.id }),
      "REVOKED",
    );
  });

  it("refuses revoking a used invite, another Event's invite, and Event Organizers revoking at all", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await giveEventRole(event.id, outsider.id, "EVENT_ORGANIZER");
    const other = await setUpEvent();
    const newcomer = await createUser();
    const used = await createEventStaffInvite(db, admin.id, { eventId: event.id, role: "EVENT_ORGANIZER" });
    await acceptEventStaffInvite(db, newcomer.id, { token: used.token });
    const pending = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    await expectUnusable(
      revokeEventStaffInvite(db, admin.id, { eventId: event.id, inviteId: used.invite.id }),
      "USED",
    );
    expect(
      await rejectionOf(
        revokeEventStaffInvite(db, other.admin.id, { eventId: other.event.id, inviteId: pending.invite.id }),
      ),
    ).toBeInstanceOf(NotFoundError);
    expect(
      await rejectionOf(
        revokeEventStaffInvite(db, outsider.id, { eventId: event.id, inviteId: pending.invite.id }),
      ),
    ).toBeInstanceOf(EventForbiddenError);
  });

  it("keeps an existing role and leaves the invite pending", async () => {
    const { event, admin } = await setUpEvent();
    const { token } = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });

    // An Event Admin opening an Organizer invite doesn't get demoted, and it stays for someone else.
    const result = await acceptEventStaffInvite(db, admin.id, { token });

    expect(result).toMatchObject({ role: "EVENT_ADMIN", alreadyStaff: true });
    expect(await eventRoleOf(event.id, admin.id)).toBe("EVENT_ADMIN");
    expect(await listPendingEventStaffInvites(db, admin.id, { eventId: event.id })).toHaveLength(1);
  });

  it("is not found for an unknown token, a deleted Event, or a Tournament invite's token (and vice versa)", async () => {
    const { event, admin } = await setUpEvent();
    const newcomer = await createUser();
    await expectUnusable(acceptEventStaffInvite(db, newcomer.id, { token: "nope" }), "NOT_FOUND");

    const tournament = await setUpTournament({ eventId: event.id });
    const tournamentInvite = await createStaffInvite(db, tournament.admin.id, {
      tournamentId: tournament.tournament.id,
      role: "ORGANIZER",
    });
    await expectUnusable(
      acceptEventStaffInvite(db, newcomer.id, { token: tournamentInvite.token }),
      "NOT_FOUND",
    );
    const eventInvite = await createEventStaffInvite(db, admin.id, {
      eventId: event.id,
      role: "EVENT_ORGANIZER",
    });
    await expectUnusable(acceptStaffInvite(db, newcomer.id, { token: eventInvite.token }), "NOT_FOUND");

    await db.event.update({ where: { id: event.id }, data: { deletedAt: new Date() } });
    await expectUnusable(acceptEventStaffInvite(db, newcomer.id, { token: eventInvite.token }), "NOT_FOUND");
  });
});

describe("listPendingEventStaffInvites", () => {
  it("lists pending invites, soonest to expire first, for Event Admins only", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await giveEventRole(event.id, outsider.id, "EVENT_ORGANIZER");
    const first = await createEventStaffInvite(db, admin.id, { eventId: event.id, role: "EVENT_ORGANIZER" });
    const second = await createEventStaffInvite(db, admin.id, { eventId: event.id, role: "EVENT_ADMIN" });
    await db.eventStaffInvite.update({
      where: { id: second.invite.id },
      data: { expiresAt: new Date(Date.now() + 1000 * 60) },
    });

    const pending = await listPendingEventStaffInvites(db, admin.id, { eventId: event.id });

    expect(pending.map((i) => i.id)).toEqual([second.invite.id, first.invite.id]);
    expect(
      await rejectionOf(listPendingEventStaffInvites(db, outsider.id, { eventId: event.id })),
    ).toBeInstanceOf(EventForbiddenError);
  });
});

describe("changeEventStaffRole and removeEventStaff", () => {
  it("lets an Event Admin change and remove Event staff, and keeps their Tournament roles", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await giveEventRole(event.id, outsider.id, "EVENT_ORGANIZER");
    const { tournament, admin: tournamentAdmin } = await setUpTournament({ eventId: event.id });
    await giveEventRole(event.id, tournamentAdmin.id, "EVENT_ORGANIZER");

    await changeEventStaffRole(db, admin.id, { eventId: event.id, userId: outsider.id, role: "EVENT_ADMIN" });
    expect(await eventRoleOf(event.id, outsider.id)).toBe("EVENT_ADMIN");

    await removeEventStaff(db, admin.id, { eventId: event.id, userId: tournamentAdmin.id });
    expect(await eventRoleOf(event.id, tournamentAdmin.id)).toBeNull();
    expect(
      await db.tournamentRole.findUnique({
        where: { tournamentId_userId: { tournamentId: tournament.id, userId: tournamentAdmin.id } },
      }),
    ).toMatchObject({ role: "ADMIN" });
  });

  it("always keeps at least one Event Admin", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await giveEventRole(event.id, outsider.id, "EVENT_ORGANIZER");

    await expectRuleViolation(
      removeEventStaff(db, admin.id, { eventId: event.id, userId: admin.id }),
      "LAST_EVENT_ADMIN",
    );
    await expectRuleViolation(
      changeEventStaffRole(db, admin.id, { eventId: event.id, userId: admin.id, role: "EVENT_ORGANIZER" }),
      "LAST_EVENT_ADMIN",
    );
    expect(await eventRoleOf(event.id, admin.id)).toBe("EVENT_ADMIN");

    // With a second Event Admin, the first can step down or leave.
    await changeEventStaffRole(db, admin.id, { eventId: event.id, userId: outsider.id, role: "EVENT_ADMIN" });
    await removeEventStaff(db, admin.id, { eventId: event.id, userId: admin.id });
    expect(await eventRoleOf(event.id, admin.id)).toBeNull();
    await expectRuleViolation(
      removeEventStaff(db, outsider.id, { eventId: event.id, userId: outsider.id }),
      "LAST_EVENT_ADMIN",
    );
  });

  it("refuses Event Organizers and Tournament staff, and an unknown member", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await giveEventRole(event.id, outsider.id, "EVENT_ORGANIZER");
    const { admin: tournamentAdmin } = await setUpTournament({ eventId: event.id });

    for (const user of [outsider, tournamentAdmin]) {
      expect(
        await rejectionOf(removeEventStaff(db, user.id, { eventId: event.id, userId: admin.id })),
      ).toBeInstanceOf(EventForbiddenError);
      expect(
        await rejectionOf(
          changeEventStaffRole(db, user.id, { eventId: event.id, userId: outsider.id, role: "EVENT_ADMIN" }),
        ),
      ).toBeInstanceOf(EventForbiddenError);
    }
    expect(
      await rejectionOf(removeEventStaff(db, admin.id, { eventId: event.id, userId: tournamentAdmin.id })),
    ).toBeInstanceOf(NotFoundError);
  });
});

describe("eventStaffList", () => {
  it("shows both levels: Event roles first, with their Tournament roles, then Tournament-only staff", async () => {
    const { event, admin, outsider: eventOrganizer } = await setUpEvent();
    await giveEventRole(event.id, eventOrganizer.id, "EVENT_ORGANIZER");
    const { tournament, admin: tournamentAdmin, organizer } = await setUpTournament({ eventId: event.id });
    // The Event Organizer is also an Admin of the Tournament: "Event Organizer · Admin here".
    await db.tournamentRole.create({
      data: { tournamentId: tournament.id, userId: eventOrganizer.id, role: "ADMIN" },
    });
    // A Tournament outside the Event doesn't count.
    await setUpTournament();

    const list = await eventStaffList(db, admin.id, { eventId: event.id });

    expect(list.map((m) => [m.userId, m.eventRole, m.tournamentRoles.map((t) => t.role)])).toEqual([
      [admin.id, "EVENT_ADMIN", []],
      [eventOrganizer.id, "EVENT_ORGANIZER", ["ADMIN"]],
      [tournamentAdmin.id, null, ["ADMIN"]],
      [organizer.id, null, ["ORGANIZER"]],
    ]);
    // Event Organizers can read it too; Tournament-only staff and others can't.
    expect(await eventStaffList(db, eventOrganizer.id, { eventId: event.id })).toHaveLength(4);
    expect(await rejectionOf(eventStaffList(db, tournamentAdmin.id, { eventId: event.id }))).toBeInstanceOf(
      EventForbiddenError,
    );
  });
});
