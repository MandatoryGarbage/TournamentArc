import { describe, expect, it } from "vitest";
import { addStaff } from "./staff";
import { db } from "./testing/db";
import { homeTournaments } from "./testing/lists";
import {
  createStages,
  enterParticipants,
  playStage,
  setTournamentStatus,
  setUpStartedStage,
  setUpTournament,
} from "./testing/fixtures";
import { homeList, myTournaments, RECENT_DAYS } from "./tournament-lists";
import { publishTournament } from "./tournaments";

const DAY_MS = 24 * 60 * 60 * 1000;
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
      status: "DRAFT",
      participantCount: 3,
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
      status: "DRAFT",
      participantCount: 2,
      published: false,
      role: "ORGANIZER",
    });
  });

  it("is empty for a User who is staff on nothing", async () => {
    const { outsider } = await publishedDraft();

    expect(await myTournaments(db, outsider.id)).toEqual([]);
  });
});
