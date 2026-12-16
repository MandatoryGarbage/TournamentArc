import { describe, expect, it } from "vitest";
import { addStaff } from "./staff";
import { db } from "./testing/db";
import { homeTournaments, myTournamentItems } from "./testing/lists";
import {
  createStages,
  enterParticipants,
  playStage,
  setTournamentStatus,
  setUpEvent,
  setUpStartedStage,
  setUpTournament,
} from "./testing/fixtures";
import { homeList, myTournaments, RECENT_DAYS } from "./tournament-lists";
import { publishTournament } from "./tournaments";

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY = DAY_MS;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

/** Other test files write Tournaments to the same database, so look only at these ones. */
async function homeIds(ids: string[], now?: Date): Promise<string[]> {
  return homeTournaments(await homeList(db, now))
    .map((t) => t.tournamentId)
    .filter((id) => ids.includes(id));
}

/** A Published Draft Tournament, created at `createdAt` if given. */
async function publishedDraft(createdAt?: Date) {
  const setup = await setUpTournament();
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  if (createdAt) await db.tournament.update({ where: { id: setup.tournament.id }, data: { createdAt } });
  return setup;
}

/**
 * A Published Started Tournament whose Stage 1 started at `startedAt`, written directly (no Seeds or
 * Matches needed for the lists).
 */
async function publishedStarted(startedAt: Date) {
  const setup = await publishedDraft();
  const { tournament } = setup;
  await createStages(tournament.id, [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }]);
  await db.stage.updateMany({
    where: { tournamentId: tournament.id },
    data: { status: "STARTED", startedAt },
  });
  await setTournamentStatus(tournament.id, "STARTED");
  return setup;
}

/** A Completed Tournament, played through with the real operations (which publish it). */
async function completed() {
  const setup = await setUpStartedStage({
    format: "SINGLE_ELIMINATION",
    count: 2,
    stages: [{ name: "Final", cut: null, poolCount: 1, defaultFirstTo: 1 }],
  });
  await playStage(setup.tournament.id, 1, setup.admin.id);
  return setup;
}

describe("homeList", () => {
  it("lists Published Tournaments with their name, slug, Title, Format, status and Participant count", async () => {
    const { tournament, title } = await publishedDraft();
    await enterParticipants(tournament.id, 3);

    const item = homeTournaments(await homeList(db)).find((t) => t.tournamentId === tournament.id);
    expect(item).toEqual({
      kind: "tournament",
      progress: null,
      tournamentId: tournament.id,
      name: "Test Tournament",
      slug: tournament.slug,
      eventSlug: null,
      title: { titleId: title.id, name: title.name },
      format: "DOUBLE_ELIMINATION",
      formatChain: ["DOUBLE_ELIMINATION"],
      status: "DRAFT",
      participantCount: 3,
      schedule: null,
    });
  });

  it("never lists an Unpublished Tournament, in any status", async () => {
    const draft = await setUpTournament();
    const started = await setUpTournament();
    await setTournamentStatus(started.tournament.id, "STARTED");
    const ids = [draft.tournament.id, started.tournament.id];

    expect(await homeIds(ids)).toEqual([]);
  });

  it("sorts newest first by when they started, Draft ones by when they were created", async () => {
    const newDraft = await publishedDraft();
    const startedYesterday = await publishedStarted(daysAgo(1));
    const startedTwoDaysAgo = await publishedStarted(daysAgo(2));
    const oldDraft = await publishedDraft(daysAgo(3));
    // Created most recently, but started long ago: it sorts by when it started.
    const startedLongAgo = await publishedStarted(daysAgo(30));

    const expected = [newDraft, startedYesterday, startedTwoDaysAgo, oldDraft, startedLongAgo].map(
      (s) => s.tournament.id,
    );
    expect(await homeIds(expected)).toEqual(expected);
  });

  describe("upcoming Tournaments with a start time", () => {
    const at = (days: number) => new Date(Date.now() + days * DAY_MS);

    /** A Published Draft Tournament scheduled to start at `startsAt` in New York. */
    async function scheduled(startsAt: Date, options: { createdAt?: Date } = {}) {
      const setup = await publishedDraft(options.createdAt);
      await db.tournament.update({
        where: { id: setup.tournament.id },
        data: { startsAt, timeZone: "America/New_York" },
      });
      return setup;
    }

    /** A Published Event whose Published Draft Tournaments start at each of `starts`. */
    async function eventWith(starts: Date[]) {
      const { event, admin } = await setUpEvent();
      await db.event.update({ where: { id: event.id }, data: { published: true } });
      for (const startsAt of starts) {
        const { tournament } = await setUpTournament({ eventId: event.id });
        await db.tournament.update({ where: { id: tournament.id }, data: { published: true, startsAt } });
      }
      return { eventId: event.id, adminId: admin.id };
    }

    it("sort first, soonest first, with the start on their card", async () => {
      const later = await scheduled(at(10));
      const soonestAt = at(2);
      const soonest = await scheduled(soonestAt);
      const newUndated = await publishedDraft();
      const started = await publishedStarted(daysAgo(1));
      const sooner = await scheduled(at(5), { createdAt: daysAgo(40) });

      const ids = [soonest, sooner, later, newUndated, started].map((s) => s.tournament.id);
      expect(await homeIds(ids)).toEqual(ids);

      const card = homeTournaments(await homeList(db)).find((t) => t.tournamentId === soonest.tournament.id);
      expect(card?.schedule).toEqual({
        startsAt: soonestAt.toISOString(),
        timeZone: "America/New_York",
      });
    });

    it("leave the other order alone: undated Draft ones by creation, Started ones by when they started", async () => {
      const newDraft = await publishedDraft();
      const startedYesterday = await publishedStarted(daysAgo(1));
      const oldDraft = await publishedDraft(daysAgo(3));
      const dated = await scheduled(at(30));

      const ids = [dated, newDraft, startedYesterday, oldDraft].map((s) => s.tournament.id);
      expect(await homeIds(ids)).toEqual(ids);
    });

    it("stop being upcoming once their start has passed, and then sort by it among the rest", async () => {
      const upcoming = await scheduled(at(1));
      const newUndated = await publishedDraft();
      const startedYesterday = await publishedStarted(daysAgo(1));
      const overdueTwoDays = await scheduled(daysAgo(2), { createdAt: daysAgo(40) });
      const undatedOld = await publishedDraft(daysAgo(3));
      const overdueFourDays = await scheduled(daysAgo(4));

      // Upcoming first; the rest newest first, the overdue ones by their start, not by creation.
      const ids = [upcoming, newUndated, startedYesterday, overdueTwoDays, undatedOld, overdueFourDays].map(
        (s) => s.tournament.id,
      );
      expect(await homeIds(ids)).toEqual(ids);
    });

    it("are upcoming only while the start is ahead of `now`", async () => {
      const soon = await scheduled(at(1));
      const later = await scheduled(at(5));
      const ids = [soon, later].map((s) => s.tournament.id);
      expect(await homeIds(ids)).toEqual(ids);
      // Four days on, `soon` has passed and `later` hasn't: it comes first.
      expect(await homeIds(ids, at(4))).toEqual([later.tournament.id, soon.tournament.id]);
    });

    it("lose the start once they've started", async () => {
      const overdue = await scheduled(at(-1));
      await createStages(overdue.tournament.id, [
        { name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 },
      ]);
      await db.stage.updateMany({
        where: { tournamentId: overdue.tournament.id },
        data: { status: "STARTED", startedAt: daysAgo(0) },
      });
      await setTournamentStatus(overdue.tournament.id, "STARTED");
      const card = homeTournaments(await homeList(db)).find((t) => t.tournamentId === overdue.tournament.id);
      expect(card?.schedule).toBeNull();
    });

    it(`leave Home ${RECENT_DAYS} days after their start if still Drafts, but stay in My Tournaments`, async () => {
      const yesterday = await scheduled(daysAgo(1));
      const fifteen = await scheduled(daysAgo(RECENT_DAYS + 1));
      const undated = await publishedDraft(daysAgo(100));
      const ids = [yesterday, fifteen, undated].map((s) => s.tournament.id);

      expect(await homeIds(ids)).toEqual([yesterday.tournament.id, undated.tournament.id]);
      // Just inside the window, and a day later.
      expect(await homeIds(ids, new Date(Date.now() - 2 * DAY_MS))).toContain(fifteen.tournament.id);

      const mine = (await myTournaments(db, fifteen.admin.id)).flatMap((e) =>
        e.kind === "tournament" ? [e.tournamentId] : [],
      );
      expect(mine).toEqual([fifteen.tournament.id]);
    });

    it("leave Home with their Event when they're all it has, and keep a stale Draft inside a live Event", async () => {
      const stale = await eventWith([daysAgo(RECENT_DAYS + 1)]);
      const mixed = await eventWith([daysAgo(RECENT_DAYS + 1), at(3)]);

      const events = (await homeList(db)).flatMap((e) => (e.kind === "event" ? [e] : []));
      expect(events.some((e) => e.eventId === stale.eventId)).toBe(false);
      const shown = events.find((e) => e.eventId === mixed.eventId);
      expect(shown?.tournaments).toHaveLength(2);

      // Still in My Tournaments.
      const mine = await myTournaments(db, stale.adminId);
      expect(mine.some((e) => e.kind === "event" && e.eventId === stale.eventId)).toBe(true);
    });

    it("ignore an Unpublished Tournament's start, in My Tournaments too", async () => {
      const setup = await setUpTournament();
      await db.tournament.update({
        where: { id: setup.tournament.id },
        data: { startsAt: at(1), timeZone: "UTC" },
      });
      const newer = await publishedDraft();
      await db.tournamentRole.create({
        data: { tournamentId: newer.tournament.id, userId: setup.admin.id, role: "ORGANIZER" },
      });

      // Both are the User's; the Unpublished one doesn't jump ahead, and the newer one comes first.
      const mine = myTournamentItems(await myTournaments(db, setup.admin.id));
      expect(mine.map((t) => t.tournamentId)).toEqual([newer.tournament.id, setup.tournament.id]);
      expect(mine[1]?.schedule?.timeZone).toBe("UTC");
    });
  });

  it(`lists a Completed Tournament only for ${RECENT_DAYS} days after its last Match`, async () => {
    const { tournament } = await completed();
    const status = await db.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
    expect(status).toMatchObject({ status: "COMPLETED", published: true });

    const inDays = (days: number) => new Date(Date.now() + days * DAY_MS);
    expect(await homeIds([tournament.id])).toEqual([tournament.id]);
    expect(await homeIds([tournament.id], inDays(RECENT_DAYS - 1))).toEqual([tournament.id]);
    expect(await homeIds([tournament.id], inDays(RECENT_DAYS + 1))).toEqual([]);
  });

  it("keeps listing Started Tournaments, however long ago they started", async () => {
    const { tournament } = await publishedStarted(daysAgo(365));

    expect(await homeIds([tournament.id])).toEqual([tournament.id]);
  });
});

describe("myTournaments", () => {
  it("lists every Tournament the User is staff on, Published or not, with their role, and nothing else", async () => {
    const unpublished = await setUpTournament();
    const published = await publishedStarted(daysAgo(1));
    const done = await completed();
    // Someone else's Published Tournament, which the User isn't staff on.
    await publishedDraft();

    const user = unpublished.organizer;
    await addStaff(db, published.admin.id, {
      tournamentId: published.tournament.id,
      userId: user.id,
      role: "ADMIN",
    });
    await addStaff(db, done.admin.id, {
      tournamentId: done.tournament.id,
      userId: user.id,
      role: "ORGANIZER",
    });
    await enterParticipants(unpublished.tournament.id, 2);

    const mine = (await myTournaments(db, user.id)).filter((e) => e.kind === "tournament");
    expect(mine.map((t) => [t.tournamentId, t.role, t.published, t.status])).toEqual([
      // Started after the Draft one was created, so it comes first.
      [done.tournament.id, "ORGANIZER", true, "COMPLETED"],
      [unpublished.tournament.id, "ORGANIZER", false, "DRAFT"],
      [published.tournament.id, "ADMIN", true, "STARTED"],
    ]);
    expect(mine[1]).toEqual({
      kind: "tournament",
      eventName: null,
      progress: null,
      tournamentId: unpublished.tournament.id,
      name: "Test Tournament",
      slug: unpublished.tournament.slug,
      eventSlug: null,
      title: { titleId: unpublished.title.id, name: unpublished.title.name },
      format: "DOUBLE_ELIMINATION",
      formatChain: ["DOUBLE_ELIMINATION"],
      status: "DRAFT",
      participantCount: 2,
      published: false,
      schedule: null,
      role: "ORGANIZER",
    });
  });

  it("is empty for a User who is staff on nothing", async () => {
    const { outsider } = await publishedDraft();

    expect(await myTournaments(db, outsider.id)).toEqual([]);
  });
});
