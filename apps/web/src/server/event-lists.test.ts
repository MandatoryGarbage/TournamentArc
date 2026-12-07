import { describe, expect, it } from "vitest";
import { publishEvent } from "./events";
import { addStaff } from "./staff";
import { db } from "./testing/db";
import {
  createStages,
  createUser,
  giveEventRole,
  setTournamentStatus,
  setUpEvent,
  setUpTournament,
} from "./testing/fixtures";
import { homeList, myTournaments } from "./tournament-lists";

// Events on Home and in My Tournaments (docs/specs/events.md §6.4).

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

/** A Tournament, in the Event if given, optionally Published and started at `startedAt`. */
async function tournament(options: { eventId?: string; published?: boolean; startedAt?: Date } = {}) {
  const setup = await setUpTournament({ eventId: options.eventId });
  const { tournament } = setup;
  // Written directly: publishing a Tournament in an Event would publish the Event too.
  if (options.published)
    await db.tournament.update({ where: { id: tournament.id }, data: { published: true } });
  if (options.startedAt) {
    await createStages(tournament.id, [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }]);
    await db.stage.updateMany({
      where: { tournamentId: tournament.id },
      data: { status: "STARTED", startedAt: options.startedAt },
    });
    await setTournamentStatus(tournament.id, "STARTED");
  }
  return setup;
}

async function publishedEvent() {
  const setup = await setUpEvent();
  await publishEvent(db, setup.admin.id, { eventId: setup.event.id });
  return setup;
}

/** Other test files write to the same database, so look only at these entries. */
async function homeKeys(keys: string[]) {
  const entries = await homeList(db);
  return entries
    .map((e) => (e.kind === "event" ? e.eventId : e.tournamentId))
    .filter((id) => keys.includes(id));
}

describe("Home with Events", () => {
  it("shows a Published Event as one card with its Published Tournaments nested, not listed again", async () => {
    const { event } = await publishedEvent();
    const sf6 = await tournament({ eventId: event.id, published: true });
    const tekken = await tournament({ eventId: event.id, published: true });
    const hidden = await tournament({ eventId: event.id });
    const gone = await tournament({ eventId: event.id, published: true });
    await db.tournament.update({ where: { id: gone.tournament.id }, data: { deletedAt: new Date() } });

    const entries = await homeList(db);

    const card = entries.find((e) => e.kind === "event" && e.eventId === event.id);
    expect(card).toMatchObject({
      kind: "event",
      name: "Test Event",
      slug: event.slug,
      startDate: "2027-03-13",
      endDate: "2027-03-14",
      location: "Test Hall",
      status: "UPCOMING",
    });
    expect(card?.kind === "event" && card.tournaments.map((t) => [t.tournamentId, t.eventSlug])).toEqual([
      [sf6.tournament.id, event.slug],
      [tekken.tournament.id, event.slug],
    ]);
    // Only the card has them: no entry of their own, and the Unpublished and deleted ones aren't anywhere.
    const own = entries.filter((e) => e.kind === "tournament").map((e) => e.tournamentId);
    for (const t of [sf6, tekken, hidden, gone]) expect(own).not.toContain(t.tournament.id);
  });

  it("works the Event's status out from its Tournaments, Unpublished ones included", async () => {
    const { event } = await publishedEvent();
    await tournament({ eventId: event.id, published: true });
    const unpublished = await tournament({ eventId: event.id });
    const status = async () => {
      const card = (await homeList(db)).find((e) => e.kind === "event" && e.eventId === event.id);
      return card?.kind === "event" ? card.status : undefined;
    };

    expect(await status()).toBe("UPCOMING");
    await setTournamentStatus(unpublished.tournament.id, "STARTED");
    expect(await status()).toBe("IN_PROGRESS");
  });

  it("leaves out an Unpublished or deleted Event, and an Event whose Tournaments are all Unpublished or finished long ago", async () => {
    const unpublishedEvent = await setUpEvent();
    await tournament({ eventId: unpublishedEvent.event.id, published: true });
    const deleted = await publishedEvent();
    await tournament({ eventId: deleted.event.id, published: true });
    await db.event.update({ where: { id: deleted.event.id }, data: { deletedAt: new Date() } });
    const quiet = await publishedEvent();
    await tournament({ eventId: quiet.event.id });
    const old = await publishedEvent();
    const finished = await tournament({ eventId: old.event.id, published: true, startedAt: daysAgo(40) });
    await setTournamentStatus(finished.tournament.id, "COMPLETED");

    const keys = await homeKeys([unpublishedEvent.event.id, deleted.event.id, quiet.event.id, old.event.id]);

    expect(keys).toEqual([]);
  });

  it("keeps an Event listed with all its Published Tournaments while any is still going", async () => {
    const { event } = await publishedEvent();
    const finished = await tournament({ eventId: event.id, published: true, startedAt: daysAgo(40) });
    await setTournamentStatus(finished.tournament.id, "COMPLETED");
    const running = await tournament({ eventId: event.id, published: true, startedAt: daysAgo(1) });

    const card = (await homeList(db)).find((e) => e.kind === "event" && e.eventId === event.id);

    expect(card?.kind === "event" && card.tournaments.map((t) => t.tournamentId)).toEqual([
      finished.tournament.id,
      running.tournament.id,
    ]);
  });

  it("orders an Event with the standalone Tournaments by when its first Tournament started", async () => {
    const { event } = await publishedEvent();
    // Started 5 and 2 days ago: the Event counts from the first.
    await tournament({ eventId: event.id, published: true, startedAt: daysAgo(2) });
    await tournament({ eventId: event.id, published: true, startedAt: daysAgo(5) });
    const newer = await tournament({ published: true, startedAt: daysAgo(3) });
    const older = await tournament({ published: true, startedAt: daysAgo(7) });
    const newest = await tournament({ published: true, startedAt: daysAgo(1) });

    expect(
      await homeKeys([event.id, newer.tournament.id, older.tournament.id, newest.tournament.id]),
    ).toEqual([newest.tournament.id, newer.tournament.id, event.id, older.tournament.id]);
  });

  it("orders an Upcoming Event by its start date", async () => {
    const { event } = await publishedEvent();
    await tournament({ eventId: event.id, published: true });
    const started = await tournament({ published: true, startedAt: daysAgo(1) });

    // 2027-03-13 is after anything that started already.
    expect(await homeKeys([event.id, started.tournament.id])).toEqual([event.id, started.tournament.id]);

    await db.event.update({ where: { id: event.id }, data: { startDate: new Date("2020-01-01") } });
    expect(await homeKeys([event.id, started.tournament.id])).toEqual([started.tournament.id, event.id]);
  });
});

describe("My Tournaments with Events", () => {
  async function mineOf(userId: string) {
    return myTournaments(db, userId);
  }

  it("shows an Event where the User has an Event role as one card, with all its Tournaments, and not again on their own", async () => {
    const { event, admin } = await setUpEvent();
    const a = await tournament({ eventId: event.id, published: true });
    const b = await tournament({ eventId: event.id });
    // Their own Tournament role in it too: still only in the card.
    await addStaff(db, a.admin.id, { tournamentId: a.tournament.id, userId: admin.id, role: "ORGANIZER" });

    const mine = await mineOf(admin.id);

    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      kind: "event",
      eventId: event.id,
      slug: event.slug,
      role: "EVENT_ADMIN",
      published: false,
      status: "UPCOMING",
    });
    expect(
      mine[0]?.kind === "event" && mine[0].tournaments.map((t) => [t.tournamentId, t.published]),
    ).toEqual([
      [a.tournament.id, true],
      [b.tournament.id, false],
    ]);
  });

  it("shows an Event Organizer's card with their Event role", async () => {
    const { event } = await setUpEvent();
    const organizer = await createUser("Event Organizer");
    await giveEventRole(event.id, organizer.id, "EVENT_ORGANIZER");

    expect(await mineOf(organizer.id)).toMatchObject([{ kind: "event", role: "EVENT_ORGANIZER" }]);
  });

  it("shows a Tournament where the User only has a Tournament role on its own, with the Event's name", async () => {
    const { event } = await setUpEvent();
    await db.event.update({ where: { id: event.id }, data: { name: "FGC Monthly" } });
    const a = await tournament({ eventId: event.id, published: true });
    const other = await tournament({ eventId: event.id, published: true });
    const standalone = await tournament({ published: true });
    await addStaff(db, standalone.admin.id, {
      tournamentId: standalone.tournament.id,
      userId: a.organizer.id,
      role: "ORGANIZER",
    });
    await addStaff(db, other.admin.id, {
      tournamentId: other.tournament.id,
      userId: a.organizer.id,
      role: "ADMIN",
    });

    const mine = await mineOf(a.organizer.id);

    // No Event card: no Event role. Two Tournaments of the Event, and one that isn't in any.
    expect(mine.map((e) => e.kind)).toEqual(["tournament", "tournament", "tournament"]);
    const byId = new Map(mine.map((e) => [e.kind === "tournament" ? e.tournamentId : "", e]));
    expect(byId.get(a.tournament.id)).toMatchObject({
      eventName: "FGC Monthly",
      eventSlug: event.slug,
      role: "ORGANIZER",
    });
    expect(byId.get(other.tournament.id)).toMatchObject({ eventName: "FGC Monthly", role: "ADMIN" });
    expect(byId.get(standalone.tournament.id)).toMatchObject({ eventName: null, eventSlug: null });
  });

  it("leaves out an Event that was deleted, and its Tournaments that were", async () => {
    const { event, admin } = await setUpEvent();
    const kept = await tournament({ eventId: event.id });
    const gone = await tournament({ eventId: event.id });
    await db.tournament.update({ where: { id: gone.tournament.id }, data: { deletedAt: new Date() } });

    const card = (await mineOf(admin.id))[0];
    expect(card?.kind === "event" && card.tournaments.map((t) => t.tournamentId)).toEqual([
      kept.tournament.id,
    ]);

    await db.event.update({ where: { id: event.id }, data: { deletedAt: new Date() } });
    expect(await mineOf(admin.id)).toEqual([]);
  });

  it("orders Event cards and Tournaments together like Home", async () => {
    const { event, admin } = await setUpEvent();
    await tournament({ eventId: event.id, startedAt: daysAgo(4) });
    const newer = await tournament({ startedAt: daysAgo(2) });
    const older = await tournament({ startedAt: daysAgo(9) });
    for (const t of [newer, older]) {
      await addStaff(db, t.admin.id, { tournamentId: t.tournament.id, userId: admin.id, role: "ORGANIZER" });
    }

    const mine = await mineOf(admin.id);

    expect(mine.map((e) => (e.kind === "event" ? e.eventId : e.tournamentId))).toEqual([
      newer.tournament.id,
      event.id,
      older.tournament.id,
    ]);
  });
});
