import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bracketSnapshot } from "./bracket-snapshot";
import {
  EventForbiddenError,
  ForbiddenError,
  NotFoundError,
  SlugTakenError,
  StaffInviteUnusableError,
} from "./errors";
import { eventPage } from "./event-page";
import { findEventStaffArea } from "./event-staff-area";
import { acceptEventStaffInvite, createEventStaffInvite } from "./event-staff-invites";
import { createEvent, editEvent, publishEvent } from "./events";
import { lockTournament } from "./operation";
import { matchQueue } from "./match-queue";
import { findStaffArea } from "./staff-area";
import { acceptStaffInvite, createStaffInvite } from "./staff-invites";
import { startStage } from "./start-stage";
import { takeDownEvent, takeDownImage, takeDownTournament } from "./take-down";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createTitle,
  createUser,
  setUpEvent,
  setUpSeeded,
  setUpStartedStage,
  setUpTournament,
} from "./testing/fixtures";
import { homeTournaments, myTournamentItems } from "./testing/lists";
import { homeList, myTournaments } from "./tournament-lists";
import { tournamentPage } from "./tournament-page";
import { createTournament, publishTournament } from "./tournaments";
import { canViewTournament } from "./visibility";
import { findTournamentBySlug } from "./slugs";

// ADR-0005 (Moderation): a site admin can Take down any Tournament or Event, in any state. It's a soft
// delete (`deletedAt`) that also records who did it: everything treats it as not existing, its staff
// included, and its slug stays reserved.

/** The Discord ids of the site admins made so far: what `SITE_ADMIN_DISCORD_IDS` would hold. */
const ADMIN_IDS: string[] = [];

/** A User who signed in with a Discord account whose id is in ADMIN_IDS. */
async function siteAdminUser() {
  const user = await createUser("Site admin");
  const discordId = `site-admin-${randomUUID()}`;
  await db.account.create({ data: { userId: user.id, providerId: "discord", accountId: discordId } });
  ADMIN_IDS.push(discordId);
  return user;
}

const tournamentRow = (id: string) => db.tournament.findUniqueOrThrow({ where: { id } });
const eventRow = (id: string) => db.event.findUniqueOrThrow({ where: { id } });

async function createInEvent(eventId: string, adminId: string) {
  const title = await createTitle();
  return createTournament(db, adminId, {
    name: "Bracket",
    slug: `bracket-${randomUUID()}`,
    titleId: title.id,
    format: "SINGLE_ELIMINATION",
    eventId,
  });
}

describe("takeDownTournament", () => {
  it("lets a site admin take down a running Published Tournament, and records who", async () => {
    const { tournament, admin } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    expect(await tournamentRow(tournament.id)).toMatchObject({ status: "STARTED", published: true });
    const moderator = await siteAdminUser();

    await takeDownTournament(db, moderator.id, { tournamentId: tournament.id }, ADMIN_IDS);

    expect(await tournamentRow(tournament.id)).toMatchObject({
      deletedAt: expect.any(Date),
      takenDownById: moderator.id,
      published: true,
    });
    expect(await canViewTournament(db, tournament.id, null)).toBe(false);
    expect(await canViewTournament(db, tournament.id, admin.id)).toBe(false);
  });

  it("refuses everyone who isn't a site admin, its own Admin included, and changes nothing", async () => {
    const { tournament, admin, organizer, outsider } = await setUpTournament();

    for (const user of [admin, organizer, outsider]) {
      await expectRuleViolation(
        takeDownTournament(db, user.id, { tournamentId: tournament.id }, ADMIN_IDS),
        "NOT_SITE_ADMIN",
      );
    }
    expect(await tournamentRow(tournament.id)).toMatchObject({ deletedAt: null, takenDownById: null });
  });

  it("refuses everyone when no site admins are configured", async () => {
    const { tournament } = await setUpTournament();
    const user = await siteAdminUser();

    await expectRuleViolation(
      takeDownTournament(db, user.id, { tournamentId: tournament.id }, []),
      "NOT_SITE_ADMIN",
    );
  });

  it("doesn't care about status or whether it's Published, and does an Unpublished one too", async () => {
    const { tournament } = await setUpTournament();
    const moderator = await siteAdminUser();

    await takeDownTournament(db, moderator.id, { tournamentId: tournament.id }, ADMIN_IDS);

    expect((await tournamentRow(tournament.id)).deletedAt).toBeInstanceOf(Date);
  });

  it("says NotFoundError for one that doesn't exist or is already gone, and keeps the first time", async () => {
    const { tournament } = await setUpTournament();
    const moderator = await siteAdminUser();
    await takeDownTournament(db, moderator.id, { tournamentId: tournament.id }, ADMIN_IDS);
    const first = (await tournamentRow(tournament.id)).deletedAt;

    const again = await rejectionOf(
      takeDownTournament(db, moderator.id, { tournamentId: tournament.id }, ADMIN_IDS),
    );
    const missing = await rejectionOf(
      takeDownTournament(
        db,
        moderator.id,
        { tournamentId: "00000000-0000-4000-8000-000000000000" },
        ADMIN_IDS,
      ),
    );

    expect(again).toBeInstanceOf(NotFoundError);
    expect(missing).toBeInstanceOf(NotFoundError);
    expect((await tournamentRow(tournament.id)).deletedAt).toEqual(first);
  });

  it("is treated as not existing everywhere afterwards, its own staff included", async () => {
    const { tournament, admin, organizer, outsider } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    const moderator = await siteAdminUser();
    const invite = await createStaffInvite(db, admin.id, {
      tournamentId: tournament.id,
      role: "ORGANIZER",
    });
    await takeDownTournament(db, moderator.id, { tournamentId: tournament.id }, ADMIN_IDS);
    const tournamentId = tournament.id;

    for (const viewer of [null, admin.id, organizer.id, outsider.id, moderator.id]) {
      await expect(tournamentPage(db, viewer, { slug: tournament.slug })).rejects.toThrow(NotFoundError);
    }
    for (const user of [admin, organizer]) {
      expect(myTournamentItems(await myTournaments(db, user.id)).map((t) => t.tournamentId)).not.toContain(
        tournamentId,
      );
      expect(await findStaffArea(db, user.id, tournament.slug)).toBeNull();
      expect(
        await rejectionOf(db.$transaction((tx) => lockTournament(tx, tournamentId, user.id, "ORGANIZER"))),
      ).toBeInstanceOf(ForbiddenError);
      expect(await rejectionOf(bracketSnapshot(db, user.id, { tournamentId }))).toBeInstanceOf(
        ForbiddenError,
      );
      expect(await rejectionOf(matchQueue(db, user.id, { tournamentId }))).toBeInstanceOf(ForbiddenError);
    }
    expect(homeTournaments(await homeList(db)).map((t) => t.tournamentId)).not.toContain(tournamentId);
    expect(await findTournamentBySlug(db, tournament.slug)).toBeNull();

    const error = await rejectionOf(acceptStaffInvite(db, outsider.id, { token: invite.token }));
    expect(error).toBeInstanceOf(StaffInviteUnusableError);
  });

  it("can no longer be started, and keeps its slug reserved", async () => {
    const { tournament, admin, title } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    const moderator = await siteAdminUser();
    await takeDownTournament(db, moderator.id, { tournamentId: tournament.id }, ADMIN_IDS);

    const start = await rejectionOf(
      startStage(db, admin.id, { tournamentId: tournament.id, stageId: "any" }),
    );
    const create = await rejectionOf(
      createTournament(db, admin.id, {
        name: "New",
        slug: tournament.slug,
        titleId: title.id,
        format: "SINGLE_ELIMINATION",
      }),
    );

    expect(start).toBeInstanceOf(ForbiddenError);
    expect(create).toBeInstanceOf(SlugTakenError);
  });
});

describe("takeDownEvent", () => {
  async function eventWithTournaments() {
    const { event, admin, outsider } = await setUpEvent();
    const first = await createInEvent(event.id, admin.id);
    const second = await createInEvent(event.id, admin.id);
    await publishEvent(db, admin.id, { eventId: event.id });
    await publishTournament(db, admin.id, { tournamentId: first.id });
    return { event, admin, outsider, first, second };
  }

  it("lets a site admin take down an Event, and every Tournament in it", async () => {
    const { event, first, second } = await eventWithTournaments();
    const moderator = await siteAdminUser();

    await takeDownEvent(db, moderator.id, { eventId: event.id }, ADMIN_IDS);

    expect(await eventRow(event.id)).toMatchObject({
      deletedAt: expect.any(Date),
      takenDownById: moderator.id,
    });
    for (const t of [first, second]) {
      expect(await tournamentRow(t.id)).toMatchObject({
        deletedAt: expect.any(Date),
        takenDownById: moderator.id,
      });
    }
  });

  it("leaves a Tournament an Admin deleted earlier as it was", async () => {
    const { event, second } = await eventWithTournaments();
    const earlier = new Date("2026-01-01T00:00:00Z");
    await db.tournament.update({ where: { id: second.id }, data: { deletedAt: earlier } });
    const moderator = await siteAdminUser();

    await takeDownEvent(db, moderator.id, { eventId: event.id }, ADMIN_IDS);

    expect(await tournamentRow(second.id)).toMatchObject({ deletedAt: earlier, takenDownById: null });
  });

  it("refuses everyone who isn't a site admin, an Event Admin included", async () => {
    const { event, admin, outsider } = await eventWithTournaments();

    for (const user of [admin, outsider]) {
      await expectRuleViolation(
        takeDownEvent(db, user.id, { eventId: event.id }, ADMIN_IDS),
        "NOT_SITE_ADMIN",
      );
    }
    expect(await eventRow(event.id)).toMatchObject({ deletedAt: null, takenDownById: null });
    expect(
      (await db.tournament.findMany({ where: { eventId: event.id, deletedAt: { not: null } } })).length,
    ).toBe(0);
  });

  it("says NotFoundError for one that's already gone", async () => {
    const { event } = await eventWithTournaments();
    const moderator = await siteAdminUser();
    await takeDownEvent(db, moderator.id, { eventId: event.id }, ADMIN_IDS);

    expect(
      await rejectionOf(takeDownEvent(db, moderator.id, { eventId: event.id }, ADMIN_IDS)),
    ).toBeInstanceOf(NotFoundError);
  });

  it("is treated as not existing afterwards, and so are its Tournaments, for everyone", async () => {
    const { event, admin, outsider, first, second } = await eventWithTournaments();
    const moderator = await siteAdminUser();
    const invite = await createEventStaffInvite(db, admin.id, { eventId: event.id, role: "EVENT_ORGANIZER" });
    await takeDownEvent(db, moderator.id, { eventId: event.id }, ADMIN_IDS);

    for (const viewer of [null, admin.id, outsider.id, moderator.id]) {
      await expect(eventPage(db, viewer, { slug: event.slug })).rejects.toThrow(NotFoundError);
      for (const t of [first, second]) {
        await expect(tournamentPage(db, viewer, { slug: t.slug, eventSlug: event.slug })).rejects.toThrow(
          NotFoundError,
        );
      }
    }
    expect(await findEventStaffArea(db, admin.id, event.slug)).toBeNull();
    for (const t of [first, second]) {
      expect(await findStaffArea(db, admin.id, t.slug, event.slug)).toBeNull();
      expect(await canViewTournament(db, t.id, admin.id)).toBe(false);
    }
    const mine = await myTournaments(db, admin.id);
    expect(mine.filter((e) => e.kind === "event")).toEqual([]);
    expect(myTournamentItems(mine)).toEqual([]);
    expect(homeTournaments(await homeList(db)).map((t) => t.tournamentId)).not.toContain(first.id);
    expect((await homeList(db)).filter((e) => e.kind === "event" && e.eventId === event.id)).toEqual([]);

    const accept = await rejectionOf(acceptEventStaffInvite(db, outsider.id, { token: invite.token }));
    expect(accept).toBeInstanceOf(StaffInviteUnusableError);
    const edit = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, name: "Renamed" }));
    expect(edit).toBeInstanceOf(EventForbiddenError);
  });

  it("keeps the Event's slug reserved", async () => {
    const { event, admin } = await eventWithTournaments();
    const moderator = await siteAdminUser();
    await takeDownEvent(db, moderator.id, { eventId: event.id }, ADMIN_IDS);

    const error = await rejectionOf(
      createEvent(db, admin.id, {
        name: "Again",
        slug: event.slug,
        startDate: "2027-03-13",
        location: "Somewhere",
      }),
    );

    expect(error).toBeInstanceOf(SlugTakenError);
  });
});

describe("takeDownImage", () => {
  async function anImage() {
    const user = await createUser();
    return db.image.create({ data: { kind: "AVATAR", uploadedById: user.id, variants: {} } });
  }

  it("marks the Image removed at once, with who did it", async () => {
    const image = await anImage();
    const admin = await createUser("Site admin");

    await takeDownImage(db, admin.id, { imageId: image.id }, [await discordIdOf(admin.id)]);

    const row = await db.image.findUniqueOrThrow({ where: { id: image.id } });
    expect(row.removedAt).toBeInstanceOf(Date);
    expect(row.takenDownById).toBe(admin.id);
  });

  it("puts a User whose avatar it was back to their Discord one", async () => {
    const image = await anImage();
    const userId = image.uploadedById!;
    await db.user.update({ where: { id: userId }, data: { avatarImageId: image.id } });
    const admin = await createUser("Site admin");

    await takeDownImage(db, admin.id, { imageId: image.id }, [await discordIdOf(admin.id)]);

    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).avatarImageId).toBeNull();
  });

  it("is for site admins only, whatever the input", async () => {
    const image = await anImage();
    const user = await createUser();

    await expectRuleViolation(takeDownImage(db, user.id, { imageId: image.id }, []), "NOT_SITE_ADMIN");
    await expectRuleViolation(takeDownImage(db, user.id, {} as { imageId: string }, []), "NOT_SITE_ADMIN");
    expect((await db.image.findUniqueOrThrow({ where: { id: image.id } })).removedAt).toBeNull();
  });

  it("is NotFound for an Image that's missing, removed or already taken down, and keeps its removal date", async () => {
    const image = await anImage();
    const admin = await createUser("Site admin");
    const ids = [await discordIdOf(admin.id)];
    await takeDownImage(db, admin.id, { imageId: image.id }, ids);
    const removedAt = (await db.image.findUniqueOrThrow({ where: { id: image.id } })).removedAt;

    expect(await rejectionOf(takeDownImage(db, admin.id, { imageId: image.id }, ids))).toBeInstanceOf(
      NotFoundError,
    );
    expect(await rejectionOf(takeDownImage(db, admin.id, { imageId: "nope" }, ids))).toBeInstanceOf(
      NotFoundError,
    );
    expect((await db.image.findUniqueOrThrow({ where: { id: image.id } })).removedAt).toEqual(removedAt);
  });
});

async function discordIdOf(userId: string): Promise<string> {
  const accountId = `discord-${userId}`;
  await db.account.create({ data: { userId, providerId: "discord", accountId } });
  return accountId;
}
