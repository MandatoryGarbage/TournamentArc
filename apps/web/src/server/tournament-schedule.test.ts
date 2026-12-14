import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InvalidInputError } from "./errors";
import { eventPage } from "./event-page";
import { editEvent } from "./events";
import { setupPage } from "./setup-page";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { createTitle, setUpEvent, setUpTournament } from "./testing/fixtures";
import { createTournament, editTournamentSettings, publishTournament } from "./tournaments";
import { tournamentPage } from "./tournament-page";

// docs/specs/ui-core.md §5.1 and docs/specs/events.md §2.6: a Tournament's start date and time.

const stored = (tournamentId: string) => db.tournament.findUniqueOrThrow({ where: { id: tournamentId } });

async function create(adminId: string, extra: Record<string, unknown> = {}) {
  const title = await createTitle();
  return createTournament(db, adminId, {
    name: "Weekly",
    slug: `weekly-${randomUUID()}`,
    titleId: title.id,
    format: "SINGLE_ELIMINATION",
    ...extra,
  });
}

/** An Event in New York on 2027-03-13 and 14, with its time zone set. */
async function eventInNewYork() {
  const setup = await setUpEvent();
  await editEvent(db, setup.admin.id, { eventId: setup.event.id, timeZone: "America/New_York" });
  return setup;
}

describe("a standalone Tournament's start", () => {
  it("is stored as a UTC instant with the venue's time zone", async () => {
    const { admin } = await setUpTournament();
    const tournament = await create(admin.id, {
      schedule: { startsAt: "2027-03-14T19:00", timeZone: "America/New_York" },
    });

    // 7 PM on the 14th in New York is on daylight saving time by then (EDT, UTC-4).
    expect(tournament.startsAt?.toISOString()).toBe("2027-03-14T23:00:00.000Z");
    expect(tournament.timeZone).toBe("America/New_York");
  });

  it("is optional: a Tournament without one has neither column", async () => {
    const { admin } = await setUpTournament();
    const tournament = await create(admin.id);

    expect(tournament.startsAt).toBeNull();
    expect(tournament.timeZone).toBeNull();
  });

  it("needs a time zone", async () => {
    const { admin } = await setUpTournament();

    expect(
      await rejectionOf(create(admin.id, { schedule: { startsAt: "2027-03-14T19:00" } })),
    ).toBeInstanceOf(InvalidInputError);
  });

  it("refuses a time zone that isn't an IANA name", async () => {
    const { admin } = await setUpTournament();

    const error = await rejectionOf(
      create(admin.id, { schedule: { startsAt: "2027-03-14T19:00", timeZone: "Mars/Olympus" } }),
    );
    expect(error).toBeInstanceOf(InvalidInputError);
  });

  it("refuses a date and time that don't exist", async () => {
    const { admin } = await setUpTournament();

    const error = await rejectionOf(
      create(admin.id, { schedule: { startsAt: "2027-02-30T19:00", timeZone: "UTC" } }),
    );
    expect(error).toBeInstanceOf(InvalidInputError);
  });

  it("can be changed and cleared by an Admin while in Draft", async () => {
    const { admin, tournament } = await setUpTournament();

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      schedule: { startsAt: "2027-03-14T19:00", timeZone: "America/Los_Angeles" },
    });
    expect((await stored(tournament.id)).startsAt?.toISOString()).toBe("2027-03-15T02:00:00.000Z");

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      schedule: { startsAt: "2027-03-15T10:30", timeZone: "Europe/London" },
    });
    const moved = await stored(tournament.id);
    expect(moved.startsAt?.toISOString()).toBe("2027-03-15T10:30:00.000Z");
    expect(moved.timeZone).toBe("Europe/London");

    await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, schedule: null });
    const cleared = await stored(tournament.id);
    expect(cleared.startsAt).toBeNull();
    expect(cleared.timeZone).toBeNull();
  });

  it("can't be changed once the Tournament has started", async () => {
    const { admin, tournament } = await setUpTournament();
    await db.tournament.update({ where: { id: tournament.id }, data: { status: "STARTED" } });

    await expectRuleViolation(
      editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        schedule: { startsAt: "2027-03-14T19:00", timeZone: "UTC" },
      }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });

  it("is read back on the Tournament page and the setup page, in its zone", async () => {
    const { admin, tournament } = await setUpTournament();
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      schedule: { startsAt: "2027-03-14T19:00", timeZone: "America/New_York" },
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const expected = { startsAt: "2027-03-14T23:00:00.000Z", timeZone: "America/New_York" };
    expect((await tournamentPage(db, null, { slug: tournament.slug })).schedule).toEqual(expected);
    expect((await setupPage(db, admin.id, { tournamentId: tournament.id })).schedule).toEqual(expected);
  });
});

describe("a Tournament in an Event", () => {
  it("starts in the Event's time zone, which it doesn't copy", async () => {
    const { event, admin } = await eventInNewYork();
    const tournament = await create(admin.id, {
      eventId: event.id,
      schedule: { startsAt: "2027-03-13T19:00" },
    });

    expect(tournament.startsAt?.toISOString()).toBe("2027-03-14T00:00:00.000Z");
    expect(tournament.timeZone).toBeNull();

    await db.tournament.update({ where: { id: tournament.id }, data: { published: true } });
    await db.event.update({ where: { id: event.id }, data: { published: true } });
    const page = await eventPage(db, null, { slug: event.slug });
    expect(page.tournaments[0]?.schedule).toEqual({
      startsAt: "2027-03-14T00:00:00.000Z",
      timeZone: "America/New_York",
    });
  });

  it("takes no time zone of its own", async () => {
    const { event, admin } = await eventInNewYork();

    const error = await rejectionOf(
      create(admin.id, { eventId: event.id, schedule: { startsAt: "2027-03-13T19:00", timeZone: "UTC" } }),
    );
    expect(error).toBeInstanceOf(InvalidInputError);
  });

  it("can't be scheduled while the Event has no time zone", async () => {
    const { event, admin } = await setUpEvent();

    await expectRuleViolation(
      create(admin.id, { eventId: event.id, schedule: { startsAt: "2027-03-13T19:00" } }),
      "EVENT_TIME_ZONE_MISSING",
    );
  });

  it("has to start within the Event's dates, in the Event's zone", async () => {
    const { event, admin } = await eventInNewYork();
    const make = (startsAt: string) => create(admin.id, { eventId: event.id, schedule: { startsAt } });

    // The Event runs the 13th and 14th. 23:30 on the 14th in New York is already the 15th in UTC.
    expect((await make("2027-03-14T23:30")).startsAt?.toISOString()).toBe("2027-03-15T03:30:00.000Z");
    expect((await make("2027-03-13T00:00")).startsAt?.toISOString()).toBe("2027-03-13T05:00:00.000Z");
    await expectRuleViolation(make("2027-03-12T23:59"), "OUTSIDE_EVENT_DATES");
    await expectRuleViolation(make("2027-03-15T00:00"), "OUTSIDE_EVENT_DATES");
  });

  it("can be changed in Draft, and is checked again", async () => {
    const { event, admin } = await eventInNewYork();
    const tournament = await create(admin.id, { eventId: event.id });

    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      schedule: { startsAt: "2027-03-14T10:00" },
    });
    expect((await stored(tournament.id)).startsAt?.toISOString()).toBe("2027-03-14T14:00:00.000Z");

    await expectRuleViolation(
      editTournamentSettings(db, admin.id, {
        tournamentId: tournament.id,
        schedule: { startsAt: "2027-04-01T10:00" },
      }),
      "OUTSIDE_EVENT_DATES",
    );
  });
});

describe("changing an Event so a scheduled Tournament falls outside it", () => {
  async function scheduled(eventId: string, adminId: string, name: string, startsAt: string) {
    const tournament = await create(adminId, { eventId, name, schedule: { startsAt } });
    return tournament;
  }

  it("is refused, naming the Tournaments", async () => {
    const { event, admin } = await eventInNewYork();
    await scheduled(event.id, admin.id, "Early Bird", "2027-03-13T09:00");
    await scheduled(event.id, admin.id, "Grand Finals Night", "2027-03-14T20:00");
    await scheduled(event.id, admin.id, "Anytime", "2027-03-14T12:00");

    // Dropping the end date leaves the 13th only.
    const error = await rejectionOf(editEvent(db, admin.id, { eventId: event.id, endDate: null }));
    await expectRuleViolation(
      editEvent(db, admin.id, { eventId: event.id, endDate: null }),
      "OUTSIDE_EVENT_DATES",
    );
    expect((error as Error).message).toContain("Grand Finals Night");
    expect((error as Error).message).toContain("Anytime");
    expect((error as Error).message).not.toContain("Early Bird");
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).endDate).not.toBeNull();
  });

  it("is refused when moving the start date leaves one outside", async () => {
    const { event, admin } = await eventInNewYork();
    await scheduled(event.id, admin.id, "Early Bird", "2027-03-13T09:00");

    await expectRuleViolation(
      editEvent(db, admin.id, { eventId: event.id, startDate: "2027-03-14" }),
      "OUTSIDE_EVENT_DATES",
    );
  });

  it("is refused when a new time zone moves one onto another day", async () => {
    const { event, admin } = await eventInNewYork();
    // 23:30 in New York on the 14th is 04:30 on the 15th in London: outside the Event's dates there.
    const tournament = await scheduled(event.id, admin.id, "Late Night", "2027-03-14T23:30");

    const error = await rejectionOf(
      editEvent(db, admin.id, { eventId: event.id, timeZone: "Europe/London" }),
    );
    expect((error as Error).message).toContain("Late Night");
    // The Tournament is still at the same instant, and the Event keeps its zone.
    expect((await stored(tournament.id)).startsAt?.toISOString()).toBe("2027-03-15T03:30:00.000Z");
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).timeZone).toBe("America/New_York");
  });

  it("ignores a Started one, whose start can't be changed any more", async () => {
    const { event, admin } = await eventInNewYork();
    const tournament = await scheduled(event.id, admin.id, "Running", "2027-03-14T12:00");
    await db.tournament.update({ where: { id: tournament.id }, data: { status: "STARTED" } });

    const edited = await editEvent(db, admin.id, { eventId: event.id, endDate: null });
    expect(edited.endDate).toBeNull();
  });

  it("goes through when every scheduled Tournament still fits, and ignores deleted ones", async () => {
    const { event, admin } = await eventInNewYork();
    await scheduled(event.id, admin.id, "Fits", "2027-03-13T12:00");
    const gone = await scheduled(event.id, admin.id, "Gone", "2027-03-14T12:00");
    await db.tournament.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const edited = await editEvent(db, admin.id, { eventId: event.id, endDate: null });
    expect(edited.endDate).toBeNull();
  });
});
