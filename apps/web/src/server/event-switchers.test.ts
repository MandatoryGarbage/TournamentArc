import { describe, expect, it } from "vitest";
import { publishEvent } from "./events";
import { addStaff } from "./staff";
import { findStaffArea } from "./staff-area";
import { db } from "./testing/db";
import { createUser, giveEventRole, setUpEvent, setUpTournament } from "./testing/fixtures";
import { tournamentPage } from "./tournament-page";
import { publishTournament } from "./tournaments";

// What the two Tournament switchers read (docs/specs/events.md §6.4).

async function inEvent(eventId: string, name: string, options: { published?: boolean } = {}) {
  const setup = await setUpTournament({ eventId });
  await db.tournament.update({ where: { id: setup.tournament.id }, data: { name } });
  if (options.published) await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  return setup;
}

describe("the public switcher's Tournaments", () => {
  it("are the Event's Published Tournaments, oldest first, this one included", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const sf6 = await inEvent(event.id, "SF6", { published: true });
    await inEvent(event.id, "Hidden");
    const gone = await inEvent(event.id, "Gone", { published: true });
    await db.tournament.update({ where: { id: gone.tournament.id }, data: { deletedAt: new Date() } });
    const tekken = await inEvent(event.id, "Tekken", { published: true });

    const page = await tournamentPage(db, null, { slug: tekken.tournament.slug, eventSlug: event.slug });

    expect(page.eventTournaments).toEqual([
      { slug: sf6.tournament.slug, name: "SF6", status: "DRAFT" },
      { slug: tekken.tournament.slug, name: "Tekken", status: "DRAFT" },
    ]);
  });

  it("are empty for a standalone Tournament", async () => {
    const { tournament, admin } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    expect((await tournamentPage(db, null, { slug: tournament.slug })).eventTournaments).toEqual([]);
  });
});

describe("the staff switcher's Tournaments", () => {
  it("are those of the Event the User has a role in, by Tournament role or Event role, with that role", async () => {
    const { event } = await setUpEvent();
    const a = await inEvent(event.id, "A");
    const b = await inEvent(event.id, "B");
    const c = await inEvent(event.id, "C");
    const user = await createUser("Staff");
    await addStaff(db, a.admin.id, { tournamentId: a.tournament.id, userId: user.id, role: "ADMIN" });
    await addStaff(db, c.admin.id, { tournamentId: c.tournament.id, userId: user.id, role: "ORGANIZER" });

    const area = await findStaffArea(db, user.id, a.tournament.slug, event.slug);

    // Not B: no role in it.
    expect(area?.eventTournaments).toEqual([
      { slug: a.tournament.slug, name: "A", status: "DRAFT", published: false, role: "ADMIN" },
      { slug: c.tournament.slug, name: "C", status: "DRAFT", published: false, role: "ORGANIZER" },
    ]);
    expect(b.tournament.slug).not.toBe(a.tournament.slug);
  });

  it("are all of them for an Event role, at the Event role's level, and a higher Tournament role wins", async () => {
    const { event } = await setUpEvent();
    const a = await inEvent(event.id, "A");
    const b = await inEvent(event.id, "B");
    const user = await createUser("Event Organizer");
    await giveEventRole(event.id, user.id, "EVENT_ORGANIZER");
    await addStaff(db, a.admin.id, { tournamentId: a.tournament.id, userId: user.id, role: "ADMIN" });

    const area = await findStaffArea(db, user.id, b.tournament.slug, event.slug);

    expect(area?.eventTournaments).toEqual([
      { slug: a.tournament.slug, name: "A", status: "DRAFT", published: false, role: "ADMIN" },
      { slug: b.tournament.slug, name: "B", status: "DRAFT", published: false, role: "ORGANIZER" },
    ]);
  });

  it("leave out deleted Tournaments, and are empty for a standalone Tournament", async () => {
    const { event, admin } = await setUpEvent();
    const a = await inEvent(event.id, "A");
    const gone = await inEvent(event.id, "Gone");
    await db.tournament.update({ where: { id: gone.tournament.id }, data: { deletedAt: new Date() } });

    expect((await findStaffArea(db, admin.id, a.tournament.slug, event.slug))?.eventTournaments).toEqual([
      { slug: a.tournament.slug, name: "A", status: "DRAFT", published: false, role: "ADMIN" },
    ]);

    const alone = await setUpTournament();
    expect((await findStaffArea(db, alone.admin.id, alone.tournament.slug))?.eventTournaments).toEqual([]);
  });
});

describe("whether the staff area links to the Event's dashboard", () => {
  it("is true for an Event Admin or Organizer and false for Tournament-only staff or a standalone Tournament", async () => {
    const { event } = await setUpEvent();
    const a = await inEvent(event.id, "A");
    const eventAdmin = await createUser("Event Admin");
    const eventOrganizer = await createUser("Event Organizer");
    const tournamentOnly = await createUser("Tournament Only");
    await giveEventRole(event.id, eventAdmin.id, "EVENT_ADMIN");
    await giveEventRole(event.id, eventOrganizer.id, "EVENT_ORGANIZER");
    await addStaff(db, a.admin.id, {
      tournamentId: a.tournament.id,
      userId: tournamentOnly.id,
      role: "ADMIN",
    });
    const eventStaffOf = async (userId: string) =>
      (await findStaffArea(db, userId, a.tournament.slug, event.slug))?.eventStaff;

    expect(await eventStaffOf(eventAdmin.id)).toBe(true);
    expect(await eventStaffOf(eventOrganizer.id)).toBe(true);
    expect(await eventStaffOf(tournamentOnly.id)).toBe(false);

    const alone = await setUpTournament();
    expect((await findStaffArea(db, alone.admin.id, alone.tournament.slug))?.eventStaff).toBe(false);
  });
});
