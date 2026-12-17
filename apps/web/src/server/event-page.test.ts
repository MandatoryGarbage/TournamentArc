import { eventStatus } from "@tournamentarc/shared";
import { describe, expect, it, vi } from "vitest";
import { NotFoundError } from "./errors";
import { eventVisibleTo } from "./event-visibility";
import { eventPage, eventPageForVisitor, eventStaffView } from "./event-page";
import { createEvent, deleteEvent, publishEvent } from "./events";
import { findEventBySlug } from "./event-slugs";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpEvent, setUpTournament } from "./testing/fixtures";
import { publishTournament } from "./tournaments";

// docs/specs/events.md §2.3 (who sees an Unpublished Event), §2.4 (status) and §6.2 (the page).

async function addTournament(eventId: string, options: { published?: boolean } = {}) {
  const setup = await setUpTournament();
  await db.tournament.update({ where: { id: setup.tournament.id }, data: { eventId } });
  if (options.published) await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  return setup;
}

describe("eventStatus", () => {
  it("is Upcoming with no Tournaments, and while none has started", () => {
    expect(eventStatus([])).toBe("UPCOMING");
    expect(eventStatus(["DRAFT"])).toBe("UPCOMING");
    expect(eventStatus(["DRAFT", "DRAFT", "DRAFT"])).toBe("UPCOMING");
  });

  it("is In Progress once one has started and not all are Completed", () => {
    expect(eventStatus(["STARTED"])).toBe("IN_PROGRESS");
    expect(eventStatus(["DRAFT", "STARTED"])).toBe("IN_PROGRESS");
    expect(eventStatus(["COMPLETED", "STARTED"])).toBe("IN_PROGRESS");
    // One Completed and another not yet started: it has started, and not all are Completed.
    expect(eventStatus(["COMPLETED", "DRAFT"])).toBe("IN_PROGRESS");
  });

  it("is Completed once every Tournament is", () => {
    expect(eventStatus(["COMPLETED"])).toBe("COMPLETED");
    expect(eventStatus(["COMPLETED", "COMPLETED"])).toBe("COMPLETED");
  });
});

describe("eventPage", () => {
  it("reads the header, with no stored status: a new Event is Upcoming with an empty Tournaments list", async () => {
    const { event, admin } = await setUpEvent();
    await db.event.update({ where: { id: event.id }, data: { description: "Bring a setup." } });
    await publishEvent(db, admin.id, { eventId: event.id });

    const page = await eventPage(db, null, { slug: event.slug });

    expect(page).toEqual({
      eventId: event.id,
      name: "Test Event",
      slug: event.slug,
      startDate: "2027-03-13",
      endDate: "2027-03-14",
      location: "Test Hall",
      timeZone: null,
      description: "Bring a setup.",
      descriptionImages: {},
      published: true,
      registrationOpen: false,
      checkInEnabledDefault: false,
      maxTournamentsPerPlayer: null,
      mainColor: null,
      accentColor: null,
      bannerImageId: null,
      logoImageId: null,
      status: "UPCOMING",
      viewerRole: null,
      tournaments: [],
      unpublishedTournamentCount: 0,
      players: [],
    });
  });

  it("works its status out from the Event's Tournaments as they change", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const first = await addTournament(event.id, { published: true });
    const second = await addTournament(event.id);
    const status = async () => (await eventPage(db, null, { slug: event.slug })).status;

    expect(await status()).toBe("UPCOMING");
    await setTournamentStatus(first.tournament.id, "STARTED");
    expect(await status()).toBe("IN_PROGRESS");
    await setTournamentStatus(first.tournament.id, "COMPLETED");
    // The second one hasn't started, so not every Tournament is Completed.
    expect(await status()).toBe("IN_PROGRESS");
    await setTournamentStatus(second.tournament.id, "COMPLETED");
    expect(await status()).toBe("COMPLETED");
    // A deleted Tournament isn't in the Event any more.
    await db.tournament.update({ where: { id: second.tournament.id }, data: { deletedAt: new Date() } });
    await setTournamentStatus(first.tournament.id, "STARTED");
    expect(await status()).toBe("IN_PROGRESS");
  });

  it("lists only the Event's Published Tournaments", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const published = await addTournament(event.id, { published: true });
    await addTournament(event.id);
    const standalone = await setUpTournament();
    await publishTournament(db, standalone.admin.id, { tournamentId: standalone.tournament.id });

    const page = await eventPage(db, null, { slug: event.slug });

    expect(page.tournaments).toEqual([
      {
        tournamentId: published.tournament.id,
        name: published.tournament.name,
        slug: published.tournament.slug,
        title: published.title.name,
        format: "DOUBLE_ELIMINATION",
        formatChain: ["DOUBLE_ELIMINATION"],
        status: "DRAFT",
        participantCount: 0,
        schedule: null,
        takesRegistrations: true,
        progress: null,
        top8: [],
      },
    ]);
  });

  describe("an Unpublished Event", () => {
    it("is not found by anyone signed out, like an Event that doesn't exist", async () => {
      const { event } = await setUpEvent();

      const hidden = await rejectionOf(eventPage(db, null, { slug: event.slug }));
      const missing = await rejectionOf(eventPage(db, null, { slug: `no-such-${event.slug}` }));

      expect(hidden).toBeInstanceOf(NotFoundError);
      expect(missing).toBeInstanceOf(NotFoundError);
      expect((hidden as NotFoundError).entity).toBe((missing as NotFoundError).entity);
    });

    it("is not found by a signed-in User with no role in it", async () => {
      const { event, outsider } = await setUpEvent();

      expect(await rejectionOf(eventPage(db, outsider.id, { slug: event.slug }))).toBeInstanceOf(
        NotFoundError,
      );
    });

    it("is shown to its Event Admin, with their role", async () => {
      const { event, admin } = await setUpEvent();

      const page = await eventPage(db, admin.id, { slug: event.slug });

      expect(page).toMatchObject({ published: false, viewerRole: "EVENT_ADMIN" });
    });

    it("is shown to an Event Organizer", async () => {
      const { event, outsider } = await setUpEvent();
      await db.eventRole.create({
        data: { eventId: event.id, userId: outsider.id, role: "EVENT_ORGANIZER" },
      });

      const page = await eventPage(db, outsider.id, { slug: event.slug });

      expect(page.viewerRole).toBe("EVENT_ORGANIZER");
    });

    it("is shown to staff of one of its Tournaments, with no Event role", async () => {
      const { event } = await setUpEvent();
      const { organizer, admin: tournamentAdmin } = await addTournament(event.id);

      for (const user of [organizer, tournamentAdmin]) {
        expect(await eventPage(db, user.id, { slug: event.slug })).toMatchObject({
          published: false,
          viewerRole: null,
        });
      }
    });

    it("is not shown for staff of a deleted Tournament of it", async () => {
      const { event } = await setUpEvent();
      const { admin: tournamentAdmin, tournament } = await addTournament(event.id);
      await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });

      expect(await rejectionOf(eventPage(db, tournamentAdmin.id, { slug: event.slug }))).toBeInstanceOf(
        NotFoundError,
      );
    });
  });

  it("is not found once deleted, even by its Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    await deleteEvent(db, admin.id, { eventId: event.id });

    expect(await rejectionOf(eventPage(db, admin.id, { slug: event.slug }))).toBeInstanceOf(NotFoundError);
    expect(await findEventBySlug(db, event.slug)).toBeNull();
  });

  it("is visible to everyone, signed in or not, once Published", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });

    expect((await eventPage(db, null, { slug: event.slug })).viewerRole).toBeNull();
    expect((await eventPage(db, outsider.id, { slug: event.slug })).viewerRole).toBeNull();
    expect((await eventPage(db, admin.id, { slug: event.slug })).viewerRole).toBe("EVENT_ADMIN");
  });
});

describe("unpublished Tournament count", () => {
  it("counts the Event's Unpublished Tournaments for its staff only, on both reads", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    await addTournament(event.id, { published: true });
    await addTournament(event.id);

    // The page read for a Published Event runs signed out, so its count is 0: the staff view supplies it.
    expect((await eventPage(db, null, { slug: event.slug })).unpublishedTournamentCount).toBe(0);
    expect((await eventPage(db, outsider.id, { slug: event.slug })).unpublishedTournamentCount).toBe(0);
    expect((await eventPage(db, admin.id, { slug: event.slug })).unpublishedTournamentCount).toBe(1);
    expect(await eventStaffView(db, event.id, admin.id)).toEqual({
      role: "EVENT_ADMIN",
      unpublishedTournamentCount: 1,
    });
    expect(await eventStaffView(db, event.id, outsider.id)).toEqual({
      role: null,
      unpublishedTournamentCount: 0,
    });
  });
});

describe("eventPageForVisitor", () => {
  it("never asks who's signed in for a Published Event", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const currentUserId = vi.fn(async () => admin.id);

    const page = await eventPageForVisitor(db, currentUserId, { slug: event.slug });

    expect(page.viewerRole).toBeNull();
    expect(currentUserId).not.toHaveBeenCalled();
  });

  it("shows an Unpublished Event to its staff and 404s everyone else", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const input = { slug: event.slug };

    expect((await eventPageForVisitor(db, async () => admin.id, input)).viewerRole).toBe("EVENT_ADMIN");
    expect(await rejectionOf(eventPageForVisitor(db, async () => outsider.id, input))).toBeInstanceOf(
      NotFoundError,
    );
    expect(await rejectionOf(eventPageForVisitor(db, async () => null, input))).toBeInstanceOf(NotFoundError);
  });
});

describe("eventVisibleTo", () => {
  it("matches Published Events for a signed-out viewer, and the viewer's own Unpublished ones", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const slugBase = `visible-${crypto.randomUUID()}`;
    const draft = await createEvent(db, owner.id, {
      name: "Draft",
      slug: `${slugBase}-draft`,
      startDate: "2027-03-13",
      location: "Hall",
    });
    const live = await createEvent(db, owner.id, {
      name: "Live",
      slug: `${slugBase}-live`,
      startDate: "2027-03-13",
      location: "Hall",
    });
    await publishEvent(db, owner.id, { eventId: live.id });
    const slugs = async (viewerId: string | null) =>
      (
        await db.event.findMany({
          where: { AND: [eventVisibleTo(viewerId), { slug: { startsWith: slugBase } }] },
        })
      )
        .map((e) => e.slug)
        .sort();

    expect(await slugs(null)).toEqual([live.slug]);
    expect(await slugs(stranger.id)).toEqual([live.slug]);
    expect(await slugs(owner.id)).toEqual([draft.slug, live.slug].sort());
  });
});
