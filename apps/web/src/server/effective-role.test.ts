import type { Match } from "@tournamentarc/db";
import { describe, expect, it } from "vitest";
import { effectiveRole, effectiveRoleOf } from "./effective-role";
import { eventPage } from "./event-page";
import { removeEventStaff } from "./event-staff";
import { ForbiddenError, NotFoundError } from "./errors";
import { reportResult } from "./matches";
import { matchQueue } from "./match-queue";
import { findStaffArea } from "./staff-area";
import { addStaff, changeStaffRole, removeStaff } from "./staff";
import { createStaffInvite, listPendingStaffInvites, revokeStaffInvite } from "./staff-invites";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createUser,
  giveEventRole,
  setUpEvent,
  setUpStartedStage,
  setUpTournament,
} from "./testing/fixtures";
import { myTournaments } from "./tournament-lists";
import { requireVisibleTournament } from "./visibility";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

const winAsA = (userId: string, match: Match) =>
  reportResult(db, userId, {
    tournamentId: match.tournamentId,
    matchId: match.id,
    version: match.version,
    scoreA: match.firstTo,
    scoreB: 0,
  });

describe("effectiveRole", () => {
  it("is the higher of the Tournament role and the Event role", () => {
    const cases: [Parameters<typeof effectiveRole>, ReturnType<typeof effectiveRole>][] = [
      [[undefined, undefined], undefined],
      [["ORGANIZER", undefined], "ORGANIZER"],
      [["ADMIN", undefined], "ADMIN"],
      [[undefined, "EVENT_ORGANIZER"], "ORGANIZER"],
      [[undefined, "EVENT_ADMIN"], "ADMIN"],
      [["ORGANIZER", "EVENT_ORGANIZER"], "ORGANIZER"],
      [["ADMIN", "EVENT_ORGANIZER"], "ADMIN"],
      [["ORGANIZER", "EVENT_ADMIN"], "ADMIN"],
      [["ADMIN", "EVENT_ADMIN"], "ADMIN"],
    ];
    for (const [args, expected] of cases) expect(effectiveRole(...args)).toBe(expected);
  });
});

describe("effectiveRoleOf", () => {
  it("gives a Tournament role in a Tournament that's in no Event, and nothing to anyone else", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();

    expect(await effectiveRoleOf(db, tournament.id, admin.id)).toBe("ADMIN");
    expect(await effectiveRoleOf(db, tournament.id, organizer.id)).toBe("ORGANIZER");
    expect(await effectiveRoleOf(db, tournament.id, outsider.id)).toBeUndefined();
  });

  it("makes an Event Admin an Admin, and an Event Organizer an Organizer, of every Tournament in the Event", async () => {
    const { event, admin: eventAdmin, outsider: eventOrganizer } = await setUpEvent();
    await giveEventRole(event.id, eventOrganizer.id, "EVENT_ORGANIZER");
    const first = await setUpTournament({ eventId: event.id });
    const second = await setUpTournament({ eventId: event.id });
    const elsewhere = await setUpTournament();

    for (const { tournament } of [first, second]) {
      expect(await effectiveRoleOf(db, tournament.id, eventAdmin.id)).toBe("ADMIN");
      expect(await effectiveRoleOf(db, tournament.id, eventOrganizer.id)).toBe("ORGANIZER");
    }
    // A Tournament outside the Event isn't covered.
    expect(await effectiveRoleOf(db, elsewhere.tournament.id, eventAdmin.id)).toBeUndefined();
    expect(await effectiveRoleOf(db, elsewhere.tournament.id, eventOrganizer.id)).toBeUndefined();
  });

  it("applies the higher role when a User holds both", async () => {
    const { event } = await setUpEvent();
    const { tournament, admin, organizer } = await setUpTournament({ eventId: event.id });
    // The Tournament's Organizer is also an Event Admin: Admin. Its Admin is also an Event Organizer: Admin.
    await giveEventRole(event.id, organizer.id, "EVENT_ADMIN");
    await giveEventRole(event.id, admin.id, "EVENT_ORGANIZER");
    expect(await effectiveRoleOf(db, tournament.id, organizer.id)).toBe("ADMIN");
    expect(await effectiveRoleOf(db, tournament.id, admin.id)).toBe("ADMIN");

    // An Event Organizer who's a Tournament Admin of one Tournament is an Admin there and only an
    // Organizer in another.
    const other = await setUpTournament({ eventId: event.id });
    expect(await effectiveRoleOf(db, other.tournament.id, admin.id)).toBe("ORGANIZER");
  });

  it("ignores the Event role once the Event is deleted, and every role once the Tournament is", async () => {
    const { event, admin: eventAdmin } = await setUpEvent();
    const { tournament, admin } = await setUpTournament({ eventId: event.id });
    await db.event.update({ where: { id: event.id }, data: { deletedAt: new Date() } });

    expect(await effectiveRoleOf(db, tournament.id, eventAdmin.id)).toBeUndefined();
    expect(await effectiveRoleOf(db, tournament.id, admin.id)).toBe("ADMIN");

    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });
    expect(await effectiveRoleOf(db, tournament.id, admin.id)).toBeUndefined();
  });
});

describe("staff checks use the effective role", () => {
  it("lets an Event Organizer do Organizer work and refuses Admin work", async () => {
    const { event, outsider: eventOrganizer } = await setUpEvent();
    await giveEventRole(event.id, eventOrganizer.id, "EVENT_ORGANIZER");
    const { tournament, match } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await db.tournament.update({ where: { id: tournament.id }, data: { eventId: event.id } });

    expect(await matchQueue(db, eventOrganizer.id, { tournamentId: tournament.id })).not.toHaveLength(0);
    await winAsA(eventOrganizer.id, await match("WINNERS", 1, 1));
    expect(
      await rejectionOf(
        createStaffInvite(db, eventOrganizer.id, { tournamentId: tournament.id, role: "ORGANIZER" }),
      ),
    ).toBeInstanceOf(ForbiddenError);
  });

  it("lets an Event Admin run Admin work in the Event's Tournaments, invites included", async () => {
    const { event, admin: eventAdmin } = await setUpEvent();
    const { tournament } = await setUpTournament({ eventId: event.id });
    const newcomer = await createUser("Newcomer");

    const { invite } = await createStaffInvite(db, eventAdmin.id, {
      tournamentId: tournament.id,
      role: "ADMIN",
    });
    expect(await listPendingStaffInvites(db, eventAdmin.id, { tournamentId: tournament.id })).toHaveLength(1);
    await revokeStaffInvite(db, eventAdmin.id, { tournamentId: tournament.id, inviteId: invite.id });
    expect(await listPendingStaffInvites(db, eventAdmin.id, { tournamentId: tournament.id })).toHaveLength(0);
    await addStaff(db, eventAdmin.id, {
      tournamentId: tournament.id,
      userId: newcomer.id,
      role: "ORGANIZER",
    });
    expect(await effectiveRoleOf(db, tournament.id, newcomer.id)).toBe("ORGANIZER");
  });

  it("takes an Event role away from every Tournament at once, while they run, and keeps a Tournament role", async () => {
    const { event, admin: eventAdmin, outsider: floater } = await setUpEvent();
    await giveEventRole(event.id, floater.id, "EVENT_ORGANIZER");
    const one = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    const two = await setUpStartedStage({ format: "SINGLE_ELIMINATION", count: 4, stages: singleStage });
    for (const { tournament } of [one, two]) {
      await db.tournament.update({ where: { id: tournament.id }, data: { eventId: event.id } });
    }
    // The floater is also an Organizer of the second Tournament, in its own right.
    await addStaff(db, two.admin.id, {
      tournamentId: two.tournament.id,
      userId: floater.id,
      role: "ORGANIZER",
    });

    await winAsA(floater.id, await one.match("WINNERS", 1, 1));
    await winAsA(floater.id, await two.match("WINNERS", 1, 1));

    await removeEventStaff(db, eventAdmin.id, { eventId: event.id, userId: floater.id });

    // Gone from the first at once, still there in the second through the Tournament role.
    expect(await rejectionOf(winAsA(floater.id, await one.match("WINNERS", 1, 2)))).toBeInstanceOf(
      ForbiddenError,
    );
    await winAsA(floater.id, await two.match("WINNERS", 1, 2));
    expect(await effectiveRoleOf(db, two.tournament.id, floater.id)).toBe("ORGANIZER");
  });

  it("shows an Unpublished Tournament in an Event to the Event's staff only", async () => {
    const { event, admin: eventAdmin, outsider: eventOrganizer } = await setUpEvent();
    await giveEventRole(event.id, eventOrganizer.id, "EVENT_ORGANIZER");
    const { tournament, admin } = await setUpTournament({ eventId: event.id });
    const stranger = await createUser();

    for (const viewer of [eventAdmin.id, eventOrganizer.id, admin.id]) {
      expect((await requireVisibleTournament(db, tournament.id, viewer)).id).toBe(tournament.id);
    }
    expect(await rejectionOf(requireVisibleTournament(db, tournament.id, stranger.id))).toBeInstanceOf(
      NotFoundError,
    );
    expect(await rejectionOf(requireVisibleTournament(db, tournament.id, null))).toBeInstanceOf(
      NotFoundError,
    );
  });

  it("opens the Tournament's staff area for the Event's staff, and lists it in My Tournaments", async () => {
    const { event, admin: eventAdmin, outsider: eventOrganizer } = await setUpEvent();
    await giveEventRole(event.id, eventOrganizer.id, "EVENT_ORGANIZER");
    const { tournament } = await setUpTournament({ eventId: event.id });

    expect(await findStaffArea(db, eventAdmin.id, tournament.slug, event.slug)).toMatchObject({
      role: "ADMIN",
    });
    expect(await findStaffArea(db, eventOrganizer.id, tournament.slug, event.slug)).toMatchObject({
      role: "ORGANIZER",
    });
    // The Event is one card, with the Tournament nested in it.
    expect(await myTournaments(db, eventAdmin.id)).toMatchObject([
      { kind: "event", slug: event.slug, role: "EVENT_ADMIN", tournaments: [{ slug: tournament.slug }] },
    ]);
  });
});

describe("a Tournament in an Event needs no Admin of its own", () => {
  it("lets its last Admin step down or leave, because the Event Admins count", async () => {
    const { event, admin: eventAdmin } = await setUpEvent();
    const { tournament, admin, organizer } = await setUpTournament({ eventId: event.id });

    // The only Tournament Admin steps down...
    await changeStaffRole(db, admin.id, { tournamentId: tournament.id, userId: admin.id, role: "ORGANIZER" });
    // ...and the Tournament still has no Admin of its own, so its last Organizer can't be locked out
    // by the rule either: the Event Admin covers it.
    await removeStaff(db, eventAdmin.id, { tournamentId: tournament.id, userId: admin.id });
    await removeStaff(db, eventAdmin.id, { tournamentId: tournament.id, userId: organizer.id });
    expect(await db.tournamentRole.count({ where: { tournamentId: tournament.id } })).toBe(0);
    expect(await effectiveRoleOf(db, tournament.id, eventAdmin.id)).toBe("ADMIN");
  });

  it("keeps the rule for a Tournament that's in no Event", async () => {
    const { tournament, admin } = await setUpTournament();

    await expectRuleViolation(
      removeStaff(db, admin.id, { tournamentId: tournament.id, userId: admin.id }),
      "LAST_ADMIN",
    );
  });
});

describe("the Event page", () => {
  it("shows Tournament-only staff just their own Tournament while the Event is Unpublished", async () => {
    const { event, admin: eventAdmin } = await setUpEvent();
    const mine = await setUpTournament({ eventId: event.id });
    const theirs = await setUpTournament({ eventId: event.id });

    const asTournamentStaff = await eventPage(db, mine.admin.id, { slug: event.slug });
    expect(asTournamentStaff.tournaments.map((t) => t.slug)).toEqual([mine.tournament.slug]);
    expect(asTournamentStaff.viewerRole).toBeNull();

    // Event staff aren't narrowed: the Event page lists what's Published (nothing is yet).
    const asEventAdmin = await eventPage(db, eventAdmin.id, { slug: event.slug });
    expect(asEventAdmin.viewerRole).toBe("EVENT_ADMIN");
    expect(asEventAdmin.tournaments).toEqual([]);

    expect(await rejectionOf(eventPage(db, (await createUser()).id, { slug: event.slug }))).toBeInstanceOf(
      NotFoundError,
    );
    expect(theirs.tournament.id).not.toBe(mine.tournament.id);
  });
});
