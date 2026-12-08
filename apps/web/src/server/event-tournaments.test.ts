import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EventForbiddenError, ForbiddenError, NotFoundError, SlugTakenError } from "./errors";
import { eventPage } from "./event-page";
import { eventTournamentsSection } from "./event-tournaments-section";
import { moveTournamentIntoEvent, moveTournamentOutOfEvent } from "./event-tournaments";
import { createEvent, publishEvent, unpublishEvent } from "./events";
import { effectiveRoleOf } from "./effective-role";
import { findStaffArea } from "./staff-area";
import { startStage } from "./start-stage";
import { expectRuleViolation, rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { homeTournaments } from "./testing/lists";
import { createTitle, createUser, setUpEvent, setUpSeeded, setUpTournament } from "./testing/fixtures";
import { homeList } from "./tournament-lists";
import { tournamentPage, tournamentPageForVisitor } from "./tournament-page";
import {
  createTournament,
  deleteTournament,
  editTournamentSettings,
  publishTournament,
  unpublishTournament,
} from "./tournaments";
import { visibleTo } from "./visibility";

// docs/specs/events.md §2.3 (visibility, publishing), §2.5 (the Tournament operations), §6.1 (URLs).

async function createInEvent(eventId: string, adminId: string, slug?: string) {
  const title = await createTitle();
  return createTournament(db, adminId, {
    name: "Bracket",
    slug: slug ?? `bracket-${randomUUID()}`,
    titleId: title.id,
    format: "SINGLE_ELIMINATION",
    eventId,
  });
}

async function otherEvent(adminId: string) {
  return createEvent(db, adminId, {
    name: "Other",
    slug: `other-${randomUUID()}`,
    startDate: "2027-03-13",
    location: "Elsewhere",
  });
}

describe("Create a Tournament in the Event", () => {
  it("puts it in the Event, Unpublished, with no Admin of its own", async () => {
    const { event, admin } = await setUpEvent();

    const tournament = await createInEvent(event.id, admin.id);

    expect(tournament).toMatchObject({ eventId: event.id, published: false });
    expect(await db.tournamentRole.count({ where: { tournamentId: tournament.id } })).toBe(0);
    // The Event's Admin counts as its Admin.
    expect(await effectiveRoleOf(db, tournament.id, admin.id)).toBe("ADMIN");
  });

  it("is for Event Admins only", async () => {
    const { event, outsider } = await setUpEvent();
    expect(await rejectionOf(createInEvent(event.id, outsider.id))).toBeInstanceOf(EventForbiddenError);
    expect(await rejectionOf(createInEvent("no-such-event", outsider.id))).toBeInstanceOf(
      EventForbiddenError,
    );
  });

  it("suggests a free slug within the Event, never the reserved `manage`", async () => {
    const { event, admin } = await setUpEvent();
    const make = async () =>
      createTournament(db, admin.id, {
        name: "Bracket",
        titleId: (await createTitle()).id,
        format: "SINGLE_ELIMINATION",
        eventId: event.id,
      });
    expect((await make()).slug).toBe("bracket");
    expect((await make()).slug).toBe("bracket-2");

    const reserved = await rejectionOf(createInEvent(event.id, admin.id, "manage"));
    expect(reserved).toBeInstanceOf(SlugTakenError);
    expect((reserved as SlugTakenError).reserved).toBe(true);
    const named = await createTournament(db, admin.id, {
      name: "Manage",
      titleId: (await createTitle()).id,
      format: "SINGLE_ELIMINATION",
      eventId: event.id,
    });
    expect(named.slug).toBe("manage-2");
  });
});

describe("Tournament slugs", () => {
  it("are unique within an Event, and among standalone Tournaments", async () => {
    const { event, admin } = await setUpEvent();
    const slug = `sf6-${randomUUID()}`;
    const inEvent = await createInEvent(event.id, admin.id, slug);
    const standalone = (name: string) =>
      createTitle().then((title) =>
        createTournament(db, admin.id, { name, slug, titleId: title.id, format: "SINGLE_ELIMINATION" }),
      );

    // Taken in the Event, but free standalone, and in another Event.
    const taken = await rejectionOf(createInEvent(event.id, admin.id, slug));
    expect(taken).toBeInstanceOf(SlugTakenError);
    expect((taken as SlugTakenError).suggestion).toBe(`${slug}-2`);
    expect((await standalone("SF6")).eventId).toBeNull();
    expect(await rejectionOf(standalone("SF6 again"))).toBeInstanceOf(SlugTakenError);
    const elsewhere = await otherEvent(admin.id);
    expect((await createInEvent(elsewhere.id, admin.id, slug)).slug).toBe(inEvent.slug);
  });

  it("are held by the database too: no two in an Event, no two standalone", async () => {
    const { event, admin } = await setUpEvent();
    const a = await createInEvent(event.id, admin.id, "dup");
    const b = await createInEvent(event.id, admin.id, "other");
    await expect(db.tournament.update({ where: { id: b.id }, data: { slug: a.slug } })).rejects.toThrow();

    const one = await setUpTournament();
    const two = await setUpTournament();
    await expect(
      db.tournament.update({ where: { id: two.tournament.id }, data: { slug: one.tournament.slug } }),
    ).rejects.toThrow();
  });

  it("can change while Unpublished, checked within the Event", async () => {
    const { event, admin } = await setUpEvent();
    const a = await createInEvent(event.id, admin.id, "one");
    await createInEvent(event.id, admin.id, "two");

    expect(
      await rejectionOf(editTournamentSettings(db, admin.id, { tournamentId: a.id, slug: "two" })),
    ).toBeInstanceOf(SlugTakenError);
    // An Event Admin edits it as its Admin.
    const { tournament } = await editTournamentSettings(db, admin.id, { tournamentId: a.id, slug: "three" });
    expect(tournament.slug).toBe("three");
  });
});

describe("Move a Tournament in", () => {
  it("moves a standalone Unpublished Tournament into the Event, keeping its staff", async () => {
    const { event, admin } = await setUpEvent();
    const setup = await setUpTournament();
    await db.tournamentRole.create({
      data: { tournamentId: setup.tournament.id, userId: admin.id, role: "ADMIN" },
    });

    const moved = await moveTournamentIntoEvent(db, admin.id, {
      tournamentId: setup.tournament.id,
      eventId: event.id,
    });

    expect(moved).toMatchObject({ eventId: event.id, slug: setup.tournament.slug });
    expect(await effectiveRoleOf(db, moved.id, setup.organizer.id)).toBe("ORGANIZER");
  });

  it("needs an Event Admin who is also an Admin of the Tournament", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const setup = await setUpTournament();
    const input = { tournamentId: setup.tournament.id, eventId: event.id };

    // An Event Admin who isn't its Admin.
    expect(await rejectionOf(moveTournamentIntoEvent(db, admin.id, input))).toBeInstanceOf(ForbiddenError);
    // Its Admin who isn't an Event Admin.
    expect(await rejectionOf(moveTournamentIntoEvent(db, setup.admin.id, input))).toBeInstanceOf(
      EventForbiddenError,
    );
    expect(await rejectionOf(moveTournamentIntoEvent(db, outsider.id, input))).toBeInstanceOf(ForbiddenError);
  });

  it("is refused for a Published Tournament, and one already in an Event", async () => {
    const { event, admin } = await setUpEvent();
    const setup = await setUpTournament();
    await db.tournamentRole.create({
      data: { tournamentId: setup.tournament.id, userId: admin.id, role: "ADMIN" },
    });
    const input = { tournamentId: setup.tournament.id, eventId: event.id };

    await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
    await expectRuleViolation(moveTournamentIntoEvent(db, admin.id, input), "TOURNAMENT_PUBLISHED");

    await unpublishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
    await moveTournamentIntoEvent(db, admin.id, input);
    await expectRuleViolation(moveTournamentIntoEvent(db, admin.id, input), "TOURNAMENT_NOT_STANDALONE");
  });

  it("asks for a new slug when its own is taken in the Event", async () => {
    const { event, admin } = await setUpEvent();
    const setup = await setUpTournament();
    await db.tournamentRole.create({
      data: { tournamentId: setup.tournament.id, userId: admin.id, role: "ADMIN" },
    });
    await createInEvent(event.id, admin.id, setup.tournament.slug);
    const input = { tournamentId: setup.tournament.id, eventId: event.id };

    const taken = await rejectionOf(moveTournamentIntoEvent(db, admin.id, input));
    expect(taken).toBeInstanceOf(SlugTakenError);
    expect(
      (await db.tournament.findUniqueOrThrow({ where: { id: setup.tournament.id } })).eventId,
    ).toBeNull();

    const moved = await moveTournamentIntoEvent(db, admin.id, { ...input, slug: "my-new-slug" });
    expect(moved).toMatchObject({ eventId: event.id, slug: "my-new-slug" });
  });
});

describe("Move a Tournament out", () => {
  it("makes the moving Event Admin its Admin when it has none, and keeps the slug", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);

    const moved = await moveTournamentOutOfEvent(db, admin.id, { tournamentId: tournament.id });

    expect(moved).toMatchObject({ eventId: null, slug: tournament.slug });
    expect(await db.tournamentRole.findMany({ where: { tournamentId: tournament.id } })).toMatchObject([
      { userId: admin.id, role: "ADMIN" },
    ]);
  });

  it("lets the Event Admin choose which Event Admin stays on, who has to be one", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const second = await createUser("Second Admin");
    await db.eventRole.create({ data: { eventId: event.id, userId: second.id, role: "EVENT_ADMIN" } });
    const tournament = await createInEvent(event.id, admin.id);

    await expectRuleViolation(
      moveTournamentOutOfEvent(db, admin.id, { tournamentId: tournament.id, adminUserId: outsider.id }),
      "NOT_AN_EVENT_ADMIN",
    );
    await moveTournamentOutOfEvent(db, admin.id, { tournamentId: tournament.id, adminUserId: second.id });

    expect(await db.tournamentRole.findMany({ where: { tournamentId: tournament.id } })).toMatchObject([
      { userId: second.id, role: "ADMIN" },
    ]);
  });

  it("keeps the Admins it already has", async () => {
    const { event, admin } = await setUpEvent();
    const setup = await setUpTournament();
    await db.tournamentRole.create({
      data: { tournamentId: setup.tournament.id, userId: admin.id, role: "ADMIN" },
    });
    await moveTournamentIntoEvent(db, admin.id, { tournamentId: setup.tournament.id, eventId: event.id });

    await moveTournamentOutOfEvent(db, admin.id, { tournamentId: setup.tournament.id });

    const roles = await db.tournamentRole.findMany({ where: { tournamentId: setup.tournament.id } });
    expect(roles.map((r) => r.userId).sort()).toEqual([admin.id, setup.admin.id, setup.organizer.id].sort());
  });

  it("is for Event Admins only, Unpublished Tournaments only, and standalone slugs that are free", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    const standalone = await setUpTournament();

    expect(
      await rejectionOf(moveTournamentOutOfEvent(db, outsider.id, { tournamentId: tournament.id })),
    ).toBeInstanceOf(ForbiddenError);
    await expectRuleViolation(
      moveTournamentOutOfEvent(db, standalone.admin.id, { tournamentId: standalone.tournament.id }),
      "TOURNAMENT_NOT_IN_EVENT",
    );

    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await expectRuleViolation(
      moveTournamentOutOfEvent(db, admin.id, { tournamentId: tournament.id }),
      "TOURNAMENT_PUBLISHED",
    );
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });

    // Its slug is taken among standalone Tournaments: asks for a new one.
    await db.tournament.update({ where: { id: tournament.id }, data: { slug: standalone.tournament.slug } });
    expect(
      await rejectionOf(moveTournamentOutOfEvent(db, admin.id, { tournamentId: tournament.id })),
    ).toBeInstanceOf(SlugTakenError);
    const moved = await moveTournamentOutOfEvent(db, admin.id, {
      tournamentId: tournament.id,
      slug: `out-${randomUUID()}`,
    });
    expect(moved.eventId).toBeNull();
  });

  it("refuses an Admin of the Tournament who isn't an Event Admin", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    const own = await createUser("Own Admin");
    await db.tournamentRole.create({ data: { tournamentId: tournament.id, userId: own.id, role: "ADMIN" } });

    expect(
      await rejectionOf(moveTournamentOutOfEvent(db, own.id, { tournamentId: tournament.id })),
    ).toBeInstanceOf(EventForbiddenError);
  });
});

describe("Delete a Tournament in the Event", () => {
  it("lets an Event Admin delete an Unpublished one, soft, keeping its slug reserved", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id, "gone");

    await deleteTournament(db, admin.id, { tournamentId: tournament.id });

    expect(
      (await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).deletedAt,
    ).not.toBeNull();
    expect(await rejectionOf(createInEvent(event.id, admin.id, "gone"))).toBeInstanceOf(SlugTakenError);
    expect(
      await rejectionOf(tournamentPage(db, admin.id, { slug: "gone", eventSlug: event.slug })),
    ).toBeInstanceOf(NotFoundError);
  });

  it("refuses anyone who isn't an Event Admin or its own Admin, and deletes a Published one for an Event Admin", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);

    expect(
      await rejectionOf(deleteTournament(db, outsider.id, { tournamentId: tournament.id })),
    ).toBeInstanceOf(ForbiddenError);
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await deleteTournament(db, admin.id, { tournamentId: tournament.id });
    expect(
      (await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).deletedAt,
    ).not.toBeNull();
  });

  it("lets an Admin of the Tournament delete it too", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    const own = await createUser("Own Admin");
    await db.tournamentRole.create({ data: { tournamentId: tournament.id, userId: own.id, role: "ADMIN" } });

    await deleteTournament(db, own.id, { tournamentId: tournament.id });

    expect(
      (await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).deletedAt,
    ).not.toBeNull();
  });
});

describe("Publishing a Tournament publishes its Event", () => {
  it("does, and so does starting its Stage 1", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).published).toBe(false);

    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).published).toBe(true);

    // Unpublishing the Tournament leaves the Event as it is; unpublishing the Event takes its Tournaments too.
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).published).toBe(true);
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await unpublishEvent(db, admin.id, { eventId: event.id });
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).published).toBe(false);
    expect((await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).published).toBe(false);

    const seeded = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await db.tournament.update({ where: { id: seeded.tournament.id }, data: { eventId: event.id } });
    await startStage(db, seeded.admin.id, {
      tournamentId: seeded.tournament.id,
      stageId: seeded.stageIds[0]!,
    });
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).published).toBe(true);
  });

  it("leaves a standalone Tournament's publishing as it was", async () => {
    const setup = await setUpTournament();
    await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
    expect((await db.tournament.findUniqueOrThrow({ where: { id: setup.tournament.id } })).published).toBe(
      true,
    );
  });
});

describe("An Unpublished Event hides its Tournaments", () => {
  async function publishedInUnpublishedEvent() {
    const { event, admin, outsider } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    // The Event goes back to Unpublished underneath it, as only a hand-edit could do.
    await db.event.update({ where: { id: event.id }, data: { published: false } });
    return { event, admin, outsider, tournament };
  }

  it("whatever the Tournament's own state, for everyone but staff", async () => {
    const { event, admin, outsider, tournament } = await publishedInUnpublishedEvent();
    const at = { slug: tournament.slug, eventSlug: event.slug };

    expect(await rejectionOf(tournamentPage(db, null, at))).toBeInstanceOf(NotFoundError);
    expect(await rejectionOf(tournamentPage(db, outsider.id, at))).toBeInstanceOf(NotFoundError);
    expect((await tournamentPage(db, admin.id, at)).tournamentId).toBe(tournament.id);
    expect(await db.tournament.count({ where: { AND: [{ id: tournament.id }, visibleTo(null)] } })).toBe(0);
    expect(
      await db.tournament.count({ where: { AND: [{ id: tournament.id }, visibleTo(outsider.id)] } }),
    ).toBe(0);
    expect(await db.tournament.count({ where: { AND: [{ id: tournament.id }, visibleTo(admin.id)] } })).toBe(
      1,
    );
    expect(homeTournaments(await homeList(db)).some((t) => t.tournamentId === tournament.id)).toBe(false);
  });

  it("shows them again once the Event is Published, but an Unpublished one stays hidden", async () => {
    const { event, admin, outsider, tournament } = await publishedInUnpublishedEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    // Added once the Event is Published: it stays Unpublished until its own Admin Publishes it.
    const hidden = await createInEvent(event.id, admin.id);

    expect((await tournamentPage(db, null, { slug: tournament.slug, eventSlug: event.slug })).name).toBe(
      tournament.name,
    );
    expect(
      await rejectionOf(tournamentPage(db, outsider.id, { slug: hidden.slug, eventSlug: event.slug })),
    ).toBeInstanceOf(NotFoundError);
    expect(homeTournaments(await homeList(db)).find((t) => t.tournamentId === tournament.id)?.eventSlug).toBe(
      event.slug,
    );
    expect((await eventPage(db, null, { slug: event.slug })).tournaments.map((t) => t.tournamentId)).toEqual([
      tournament.id,
    ]);
  });

  it("is a 404 for the staff area of a Tournament to anyone who isn't staff", async () => {
    const { event, admin, outsider, tournament } = await publishedInUnpublishedEvent();

    expect((await findStaffArea(db, admin.id, tournament.slug, event.slug))?.role).toBe("ADMIN");
    expect(await findStaffArea(db, outsider.id, tournament.slug, event.slug)).toBeNull();
  });
});

describe("Where a Tournament is served", () => {
  it("serves one in an Event only at /e/{event}/{tournament}, and a standalone one only at /t/{tournament}", async () => {
    const { event, admin } = await setUpEvent();
    const inEvent = await createInEvent(event.id, admin.id, "sf6");
    await publishTournament(db, admin.id, { tournamentId: inEvent.id });
    const standalone = await setUpTournament();
    await publishTournament(db, standalone.admin.id, { tournamentId: standalone.tournament.id });
    const visitor = async (input: { slug: string; eventSlug?: string }) =>
      tournamentPageForVisitor(db, async () => null, input);

    expect((await visitor({ slug: "sf6", eventSlug: event.slug })).eventSlug).toBe(event.slug);
    expect(await rejectionOf(visitor({ slug: "sf6" }))).toBeInstanceOf(NotFoundError);
    expect((await visitor({ slug: standalone.tournament.slug })).eventSlug).toBeNull();
    expect(
      await rejectionOf(visitor({ slug: standalone.tournament.slug, eventSlug: event.slug })),
    ).toBeInstanceOf(NotFoundError);

    // Its staff area is /e/… only, too.
    expect(await findStaffArea(db, admin.id, "sf6")).toBeNull();
    expect(await findStaffArea(db, admin.id, "sf6", event.slug)).toMatchObject({
      eventSlug: event.slug,
      eventName: event.name,
      role: "ADMIN",
    });
  });
});

describe("The Event's Tournaments section", () => {
  it("lists the Event's Tournaments, the standalone ones the Event Admin could move in, and the Event's Admins", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const inEvent = await createInEvent(event.id, admin.id);
    const mine = await setUpTournament();
    await db.tournamentRole.create({
      data: { tournamentId: mine.tournament.id, userId: admin.id, role: "ADMIN" },
    });
    const notMine = await setUpTournament();

    const section = await eventTournamentsSection(db, admin.id, { eventId: event.id });

    expect(section.tournaments).toMatchObject([
      {
        tournamentId: inEvent.id,
        status: "DRAFT",
        published: false,
        participantCount: 0,
        hasOwnAdmin: false,
      },
    ]);
    expect(section.movableIn.map((t) => t.tournamentId)).toEqual([mine.tournament.id]);
    expect(section.movableIn.map((t) => t.tournamentId)).not.toContain(notMine.tournament.id);
    expect(section.eventAdmins).toEqual([{ userId: admin.id, name: "Event Admin", you: true }]);
    expect(await rejectionOf(eventTournamentsSection(db, outsider.id, { eventId: event.id }))).toBeInstanceOf(
      EventForbiddenError,
    );
  });

  it("gives the Event page's cards their Title, Format, status and Participant count", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const page = await eventPage(db, null, { slug: event.slug });

    expect(page.tournaments).toMatchObject([
      { tournamentId: tournament.id, format: "SINGLE_ELIMINATION", status: "DRAFT", participantCount: 0 },
    ]);
    expect(typeof page.tournaments[0]!.title).toBe("string");
  });
});
