import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EventForbiddenError, InvalidInputError, NotFoundError, SlugTakenError } from "./errors";
import { createEvent, deleteEvent, editEvent, publishEvent, unpublishEvent } from "./events";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, setUpEvent, setUpTournament } from "./testing/fixtures";
import { publishTournament } from "./tournaments";

// docs/specs/events.md §2.5: Create, Edit, Publish / Unpublish and Delete Event.

const missing = "00000000-0000-4000-8000-000000000000";
const slugOf = () => `event-${randomUUID()}`;

const stored = (eventId: string) => db.event.findUniqueOrThrow({ where: { id: eventId } });

/** Puts a Tournament into the Event. Moving Tournaments in is a later operation: write the link directly. */
async function addTournament(eventId: string, options: { published?: boolean } = {}) {
  const setup = await setUpTournament();
  await db.tournament.update({ where: { id: setup.tournament.id }, data: { eventId } });
  if (options.published) await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  return setup;
}

describe("createEvent", () => {
  it("creates an Unpublished Event, and makes the creator its first Event Admin", async () => {
    const user = await createUser();
    const slug = slugOf();

    const event = await createEvent(db, user.id, {
      name: "  FGC Monthly #12 ",
      slug,
      startDate: "2027-03-13",
      endDate: "2027-03-14",
      location: "Community Hall",
      description: "Bring a setup.",
    });

    expect(event).toMatchObject({
      name: "FGC Monthly #12",
      slug,
      location: "Community Hall",
      description: "Bring a setup.",
      published: false,
      deletedAt: null,
    });
    expect(event.startDate.toISOString()).toBe("2027-03-13T00:00:00.000Z");
    expect(event.endDate?.toISOString()).toBe("2027-03-14T00:00:00.000Z");
    const roles = await db.eventRole.findMany({ where: { eventId: event.id } });
    expect(roles).toEqual([expect.objectContaining({ userId: user.id, role: "EVENT_ADMIN" })]);
  });

  it("takes the end date and the description as optional, and stores neither", async () => {
    const user = await createUser();

    const event = await createEvent(db, user.id, {
      name: "One day",
      slug: slugOf(),
      startDate: "2027-03-13",
      location: "Hall",
      description: "   ",
    });

    expect(event.endDate).toBeNull();
    expect(event.description).toBeNull();
  });

  it("suggests a slug from the name when none is given, numbering it if it's taken", async () => {
    const user = await createUser();
    const name = `Weekly ${randomUUID()}`;
    const input = { name, startDate: "2027-03-13", location: "Hall" };

    const first = await createEvent(db, user.id, input);
    const second = await createEvent(db, user.id, input);

    expect(first.slug).toMatch(/^weekly-/);
    expect(second.slug).toBe(`${first.slug}-2`);
  });

  it("refuses a slug another Event has, and suggests a free one", async () => {
    const { event, admin } = await setUpEvent();

    const error = await rejectionOf(
      createEvent(db, admin.id, {
        name: "Another",
        slug: event.slug,
        startDate: "2027-03-13",
        location: "Hall",
      }),
    );

    expect(error).toBeInstanceOf(SlugTakenError);
    expect(error).toMatchObject({ slug: event.slug, suggestion: `${event.slug}-2`, entity: "Event" });
  });

  it("keeps a deleted Event's slug reserved", async () => {
    const { event, admin } = await setUpEvent();
    await deleteEvent(db, admin.id, { eventId: event.id });

    const error = await rejectionOf(
      createEvent(db, admin.id, {
        name: "Again",
        slug: event.slug,
        startDate: "2027-03-13",
        location: "Hall",
      }),
    );

    expect(error).toBeInstanceOf(SlugTakenError);
  });

  it("lets two Events saving the same new slug at once through only once", async () => {
    const [a, b] = await Promise.all([createUser(), createUser()]);
    const slug = slugOf();
    const input = { name: "Race", slug, startDate: "2027-03-13", location: "Hall" };

    const results = await Promise.allSettled([createEvent(db, a.id, input), createEvent(db, b.id, input)]);

    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(SlugTakenError);
  });

  it.each([
    ["an empty name", { name: "  " }],
    ["a slug that isn't one", { slug: "Not A Slug" }],
    ["no location", { location: "" }],
    ["a date that doesn't exist", { startDate: "2027-02-30" }],
    ["an end date before the start date", { endDate: "2027-03-12" }],
  ])("refuses %s", async (_, bad) => {
    const user = await createUser();

    const error = await rejectionOf(
      createEvent(db, user.id, {
        name: "Event",
        slug: slugOf(),
        startDate: "2027-03-13",
        location: "Hall",
        ...bad,
      }),
    );

    expect(error).toBeInstanceOf(InvalidInputError);
  });

  it("refuses a User that doesn't exist", async () => {
    const error = await rejectionOf(
      createEvent(db, missing, { name: "Event", startDate: "2027-03-13", location: "Hall" }),
    );

    expect(error).toBeInstanceOf(NotFoundError);
  });
});

describe("editEvent", () => {
  it("lets an Event Admin change any field, and clear the end date and description", async () => {
    const { event, admin } = await setUpEvent();
    const slug = slugOf();

    const edited = await editEvent(db, admin.id, {
      eventId: event.id,
      name: "Renamed",
      slug,
      startDate: "2027-04-01",
      endDate: "2027-04-02",
      location: "Elsewhere",
      description: "New text",
    });
    expect(edited).toMatchObject({ name: "Renamed", slug, location: "Elsewhere", description: "New text" });
    expect(edited.startDate.toISOString()).toBe("2027-04-01T00:00:00.000Z");

    const cleared = await editEvent(db, admin.id, {
      eventId: event.id,
      endDate: null,
      description: null,
    });
    expect(cleared).toMatchObject({ name: "Renamed", slug, endDate: null, description: null });
  });

  it("changes only what's given", async () => {
    const { event, admin } = await setUpEvent();

    await editEvent(db, admin.id, { eventId: event.id, location: "Elsewhere" });

    expect(await stored(event.id)).toMatchObject({
      name: event.name,
      slug: event.slug,
      location: "Elsewhere",
      description: event.description,
    });
    expect((await stored(event.id)).startDate).toEqual(event.startDate);
  });

  it("refuses a User with no role, like an Event that doesn't exist", async () => {
    const { event, outsider } = await setUpEvent();

    const notStaff = await rejectionOf(editEvent(db, outsider.id, { eventId: event.id, name: "Hijacked" }));
    const noSuch = await rejectionOf(editEvent(db, outsider.id, { eventId: missing, name: "Hijacked" }));

    expect(notStaff).toBeInstanceOf(EventForbiddenError);
    expect((notStaff as EventForbiddenError).required).toBe("EVENT_ADMIN");
    expect(noSuch).toEqual(notStaff);
    expect((await stored(event.id)).name).toBe(event.name);
  });

  it("refuses an Event Organizer, who isn't an Event Admin", async () => {
    const { event, outsider } = await setUpEvent();
    await db.eventRole.create({ data: { eventId: event.id, userId: outsider.id, role: "EVENT_ORGANIZER" } });

    const error = await rejectionOf(editEvent(db, outsider.id, { eventId: event.id, name: "Nope" }));

    expect(error).toBeInstanceOf(EventForbiddenError);
    expect((await stored(event.id)).name).toBe(event.name);
  });

  it("refuses a Tournament's Admin who has no Event role", async () => {
    const { event } = await setUpEvent();
    const { admin: tournamentAdmin } = await addTournament(event.id);

    const error = await rejectionOf(editEvent(db, tournamentAdmin.id, { eventId: event.id, name: "Nope" }));

    expect(error).toBeInstanceOf(EventForbiddenError);
  });

  it("refuses a slug another Event has, and suggests a free one", async () => {
    const { event, admin } = await setUpEvent();
    const other = await setUpEvent();

    const error = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, slug: other.event.slug }));

    expect(error).toBeInstanceOf(SlugTakenError);
    expect(error).toMatchObject({ suggestion: `${other.event.slug}-2`, entity: "Event" });
    expect((await stored(event.id)).slug).toBe(event.slug);
  });

  it("accepts the Event's own slug again", async () => {
    const { event, admin } = await setUpEvent();

    const edited = await editEvent(db, admin.id, { eventId: event.id, slug: event.slug, name: "Same slug" });

    expect(edited).toMatchObject({ slug: event.slug, name: "Same slug" });
  });

  it("refuses to change the slug once Published, but still lets everything else change", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });

    await expectRuleViolation(
      editEvent(db, admin.id, { eventId: event.id, slug: slugOf() }),
      "EVENT_PUBLISHED",
    );
    const edited = await editEvent(db, admin.id, { eventId: event.id, slug: event.slug, name: "Still open" });

    expect(edited).toMatchObject({ slug: event.slug, name: "Still open" });
  });

  it("changes the slug again after going back to Unpublished", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    await unpublishEvent(db, admin.id, { eventId: event.id });
    const slug = slugOf();

    expect((await editEvent(db, admin.id, { eventId: event.id, slug })).slug).toBe(slug);
  });

  it("never lets the end date fall before the start date, whichever one moved", async () => {
    const { event, admin } = await setUpEvent(); // 2027-03-13 to 2027-03-14

    const earlyEnd = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, endDate: "2027-03-12" }));
    const lateStart = await rejectionOf(
      editEvent(db, admin.id, { eventId: event.id, startDate: "2027-03-15" }),
    );

    expect(earlyEnd).toBeInstanceOf(InvalidInputError);
    expect(lateStart).toBeInstanceOf(InvalidInputError);
    expect(await stored(event.id)).toMatchObject({ startDate: event.startDate, endDate: event.endDate });

    // Moving both together is fine.
    await editEvent(db, admin.id, { eventId: event.id, startDate: "2027-05-01", endDate: "2027-05-02" });
  });

  it("refuses a deleted Event, even for its Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    await deleteEvent(db, admin.id, { eventId: event.id });

    const error = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, name: "Back" }));

    expect(error).toBeInstanceOf(EventForbiddenError);
  });
});

describe("publishEvent and unpublishEvent", () => {
  it("lets an Event Admin publish and unpublish an Event", async () => {
    const { event, admin } = await setUpEvent();

    expect((await publishEvent(db, admin.id, { eventId: event.id })).published).toBe(true);
    expect((await stored(event.id)).published).toBe(true);
    expect((await unpublishEvent(db, admin.id, { eventId: event.id })).published).toBe(false);
    expect((await stored(event.id)).published).toBe(false);
  });

  it("changes nothing when it's already in that state", async () => {
    const { event, admin } = await setUpEvent();

    expect((await unpublishEvent(db, admin.id, { eventId: event.id })).published).toBe(false);
    await publishEvent(db, admin.id, { eventId: event.id });
    expect((await publishEvent(db, admin.id, { eventId: event.id })).published).toBe(true);
  });

  it("refuses anyone who isn't an Event Admin, for both", async () => {
    const { event, admin, outsider } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });

    expect(await rejectionOf(publishEvent(db, outsider.id, { eventId: event.id }))).toBeInstanceOf(
      EventForbiddenError,
    );
    expect(await rejectionOf(unpublishEvent(db, outsider.id, { eventId: event.id }))).toBeInstanceOf(
      EventForbiddenError,
    );
    expect((await stored(event.id)).published).toBe(true);
  });

  it("refuses to unpublish while one of its Tournaments is Published", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const { tournament } = await addTournament(event.id, { published: true });

    await expectRuleViolation(
      unpublishEvent(db, admin.id, { eventId: event.id }),
      "EVENT_HAS_PUBLISHED_TOURNAMENT",
    );
    expect((await stored(event.id)).published).toBe(true);

    // Once the Tournament is Unpublished again, so can the Event be.
    await db.tournament.update({ where: { id: tournament.id }, data: { published: false } });
    expect((await unpublishEvent(db, admin.id, { eventId: event.id })).published).toBe(false);
  });

  it("lets a Published Event with only Unpublished Tournaments go back to Unpublished", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    await addTournament(event.id);

    expect((await unpublishEvent(db, admin.id, { eventId: event.id })).published).toBe(false);
  });

  it("doesn't count a deleted Published Tournament", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const { tournament } = await addTournament(event.id, { published: true });
    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });

    expect((await unpublishEvent(db, admin.id, { eventId: event.id })).published).toBe(false);
  });
});

describe("deleteEvent", () => {
  it("lets an Event Admin delete an Unpublished, empty Event, and keeps the row", async () => {
    const { event, admin } = await setUpEvent();

    await deleteEvent(db, admin.id, { eventId: event.id });

    expect((await stored(event.id)).deletedAt).toBeInstanceOf(Date);
  });

  it("refuses anyone who isn't an Event Admin, like an Event that doesn't exist", async () => {
    const { event, outsider } = await setUpEvent();

    const notStaff = await rejectionOf(deleteEvent(db, outsider.id, { eventId: event.id }));
    const noSuch = await rejectionOf(deleteEvent(db, outsider.id, { eventId: missing }));

    expect(notStaff).toBeInstanceOf(EventForbiddenError);
    expect(noSuch).toEqual(notStaff);
    expect((await stored(event.id)).deletedAt).toBeNull();
  });

  it("refuses a Published Event, until it's unpublished", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });

    await expectRuleViolation(deleteEvent(db, admin.id, { eventId: event.id }), "EVENT_PUBLISHED");
    expect((await stored(event.id)).deletedAt).toBeNull();

    await unpublishEvent(db, admin.id, { eventId: event.id });
    await deleteEvent(db, admin.id, { eventId: event.id });
    expect((await stored(event.id)).deletedAt).toBeInstanceOf(Date);
  });

  it("refuses an Event that still has a Tournament, even an Unpublished one", async () => {
    const { event, admin } = await setUpEvent();
    await addTournament(event.id);

    await expectRuleViolation(deleteEvent(db, admin.id, { eventId: event.id }), "EVENT_NOT_EMPTY");
    expect((await stored(event.id)).deletedAt).toBeNull();
  });

  it("lets an Event whose only Tournament was deleted be deleted", async () => {
    const { event, admin } = await setUpEvent();
    const { tournament } = await addTournament(event.id);
    await db.tournament.update({ where: { id: tournament.id }, data: { deletedAt: new Date() } });

    await deleteEvent(db, admin.id, { eventId: event.id });

    expect((await stored(event.id)).deletedAt).toBeInstanceOf(Date);
  });

  it("refuses to delete an Event twice", async () => {
    const { event, admin } = await setUpEvent();
    await deleteEvent(db, admin.id, { eventId: event.id });

    const error = await rejectionOf(deleteEvent(db, admin.id, { eventId: event.id }));

    expect(error).toBeInstanceOf(EventForbiddenError);
  });
});
