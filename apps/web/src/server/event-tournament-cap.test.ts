import { describe, expect, it } from "vitest";
import { addParticipant } from "./participants";
import { EventForbiddenError, InvalidInputError, RuleViolationError } from "./errors";
import { createEvent, publishEvent } from "./events";
import { eventPage } from "./event-page";
import { searchPlayers } from "./players";
import {
  dropEntry,
  registerForEvent,
  setEventRegistrationOpen,
  setMaxTournamentsPerPlayer,
} from "./self-registration";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpEvent, setUpTournament } from "./testing/fixtures";
import { myEntries } from "./tournament-lists";
import { deleteTournament } from "./tournaments";

// The maximum Tournaments per Player of an Event (docs/specs/registration.md §3.3).

const quiet = { publish: () => Promise.resolve() };

/** A Published Event with `count` Published Tournaments in Draft, registration open, and `max` as its limit. */
async function eventWithLimit(count: number, max: number | null) {
  const { event, admin, outsider } = await setUpEvent();
  const tournaments = [];
  for (let i = 0; i < count; i++) {
    tournaments.push((await setUpTournament({ eventId: event.id })).tournament);
  }
  await publishEvent(db, admin.id, { eventId: event.id });
  await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: true });
  if (max !== null) await setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max });
  return { event, admin, outsider, tournaments };
}

const enter = (userId: string, eventId: string, ...tournamentIds: string[]) =>
  registerForEvent(
    db,
    userId,
    { eventId, entries: tournamentIds.map((tournamentId) => ({ tournamentId })) },
    quiet,
  );

const entriesOf = (eventId: string, userId: string) =>
  db.participant.count({ where: { tournament: { eventId, deletedAt: null }, player: { userId } } });

describe("self-registration against the maximum Tournaments per Player", () => {
  it("refuses the entry past the maximum, saying why", async () => {
    const { event, tournaments } = await eventWithLimit(4, 2);
    const user = await createUser();

    await enter(user.id, event.id, tournaments[0]!.id);
    await enter(user.id, event.id, tournaments[1]!.id);
    const refused = await enter(user.id, event.id, tournaments[2]!.id).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(RuleViolationError);
    expect(refused).toMatchObject({ rule: "TOURNAMENT_LIMIT_REACHED" });
    expect((refused as Error).message).toBe(
      "You've reached the limit of 2 Tournaments in this Event. Drop one to enter another",
    );
    expect(await entriesOf(event.id, user.id)).toBe(2);
  });

  it("refuses a batch that would go over, all or nothing", async () => {
    const { event, tournaments } = await eventWithLimit(4, 2);
    const user = await createUser();
    await enter(user.id, event.id, tournaments[0]!.id);

    await expect(enter(user.id, event.id, tournaments[1]!.id, tournaments[2]!.id)).rejects.toMatchObject({
      rule: "TOURNAMENT_LIMIT_REACHED",
      message: "You can enter 1 Tournament more in this Event, not 2: the limit is 2 Tournaments",
    });
    expect(await entriesOf(event.id, user.id)).toBe(1);
  });

  it("is per Player: another Player is unaffected", async () => {
    const { event, tournaments } = await eventWithLimit(3, 1);
    const [a, b] = [await createUser(), await createUser()];

    await enter(a.id, event.id, tournaments[0]!.id);
    await enter(b.id, event.id, tournaments[0]!.id);
    await expect(enter(a.id, event.id, tournaments[1]!.id)).rejects.toMatchObject({
      rule: "TOURNAMENT_LIMIT_REACHED",
    });
  });

  it("behaves as before with no limit", async () => {
    const { event, tournaments } = await eventWithLimit(4, null);
    const user = await createUser();

    await enter(user.id, event.id, ...tournaments.map((t) => t.id));
    expect(await entriesOf(event.id, user.id)).toBe(4);
  });

  it("is freed by dropping an entry", async () => {
    const { event, tournaments } = await eventWithLimit(3, 1);
    const user = await createUser();
    const { participants } = await enter(user.id, event.id, tournaments[0]!.id);
    await expect(enter(user.id, event.id, tournaments[1]!.id)).rejects.toMatchObject({
      rule: "TOURNAMENT_LIMIT_REACHED",
    });

    await dropEntry(
      db,
      user.id,
      { tournamentId: tournaments[0]!.id, participantId: participants[0]!.id },
      quiet,
    );
    await enter(user.id, event.id, tournaments[1]!.id);
    expect(await entriesOf(event.id, user.id)).toBe(1);
  });

  it("counts entries in Tournaments that have started or Completed, which dropping can't free", async () => {
    const { event, tournaments } = await eventWithLimit(4, 2);
    const user = await createUser();
    await enter(user.id, event.id, tournaments[0]!.id, tournaments[1]!.id);
    await setTournamentStatus(tournaments[0]!.id, "STARTED");
    await setTournamentStatus(tournaments[1]!.id, "COMPLETED");

    await expect(enter(user.id, event.id, tournaments[2]!.id)).rejects.toMatchObject({
      rule: "TOURNAMENT_LIMIT_REACHED",
    });
  });

  it("counts entries an Admin added for the same Player", async () => {
    const { event, tournaments } = await eventWithLimit(3, 2);
    const user = await createUser();
    const { participants } = await enter(user.id, event.id, tournaments[0]!.id);
    // An entry the Admin added for this very Player (a Player linked to a User afterwards, say).
    await db.participant.create({
      data: { tournamentId: tournaments[1]!.id, playerId: participants[0]!.playerId, entryName: "Added" },
    });

    await expect(enter(user.id, event.id, tournaments[2]!.id)).rejects.toMatchObject({
      rule: "TOURNAMENT_LIMIT_REACHED",
    });
  });

  it("is freed when a Tournament the Player is in is deleted, and nobody is removed", async () => {
    const { event, admin, tournaments } = await eventWithLimit(3, 2);
    const user = await createUser();
    await enter(user.id, event.id, tournaments[0]!.id, tournaments[1]!.id);

    await deleteTournament(db, admin.id, { tournamentId: tournaments[0]!.id });
    expect(await entriesOf(event.id, user.id)).toBe(1);
    await enter(user.id, event.id, tournaments[2]!.id);
    expect(await entriesOf(event.id, user.id)).toBe(2);
  });

  it("holds under concurrent requests from one Player", async () => {
    const { event, tournaments } = await eventWithLimit(8, 3);
    const user = await createUser();

    // Eight registrations at once, one per Tournament, each in its own transaction.
    const results = await Promise.allSettled(tournaments.map((t) => enter(user.id, event.id, t.id)));

    const refused = results.filter((r) => r.status === "rejected");
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(refused).toHaveLength(5);
    for (const r of refused) {
      expect((r as PromiseRejectedResult).reason).toMatchObject({ rule: "TOURNAMENT_LIMIT_REACHED" });
    }
    expect(await entriesOf(event.id, user.id)).toBe(3);
    expect(await db.registration.count({ where: { eventId: event.id } })).toBe(1);
  });

  it("holds when a Player's first registrations race, and for several Players at once", async () => {
    const { event, tournaments } = await eventWithLimit(4, 2);
    const users = [await createUser(), await createUser(), await createUser()];

    // Each User fires four at once, none of them with a Player yet: twelve requests in all.
    await Promise.allSettled(users.flatMap((u) => tournaments.map((t) => enter(u.id, event.id, t.id))));

    for (const u of users) expect(await entriesOf(event.id, u.id)).toBe(2);
    expect(await db.player.count({ where: { userId: { in: users.map((u) => u.id) } } })).toBe(3);
  });

  it("holds against the limit being lowered at the same moment", async () => {
    const { event, admin, tournaments } = await eventWithLimit(5, 5);
    const user = await createUser();

    await Promise.allSettled([
      setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max: 2 }),
      ...tournaments.map((t) => enter(user.id, event.id, t.id)),
    ]);

    // Whichever order they took, the Player never ends up above the limit in force when they entered.
    const held = await entriesOf(event.id, user.id);
    expect(held).toBeGreaterThanOrEqual(2);
    expect(held).toBeLessThanOrEqual(5);
    await expect(enter(user.id, event.id, tournaments[0]!.id)).rejects.toBeInstanceOf(RuleViolationError);
  });
});

describe("setMaxTournamentsPerPlayer", () => {
  it("is for the Event Admin, and takes a whole number of at least 1 or null", async () => {
    const { event, admin, outsider } = await setUpEvent();

    await expect(
      setMaxTournamentsPerPlayer(db, outsider.id, { eventId: event.id, max: 3 }),
    ).rejects.toBeInstanceOf(EventForbiddenError);
    for (const max of [0, -1, 1.5]) {
      await expect(
        setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max }),
      ).rejects.toBeInstanceOf(InvalidInputError);
    }

    expect(await setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max: 3 })).toEqual({
      maxTournamentsPerPlayer: 3,
      playersOverLimit: 0,
    });
    expect((await eventPage(db, admin.id, { slug: event.slug })).maxTournamentsPerPlayer).toBe(3);
    expect(await setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max: null })).toEqual({
      maxTournamentsPerPlayer: null,
      playersOverLimit: 0,
    });
    expect((await eventPage(db, admin.id, { slug: event.slug })).maxTournamentsPerPlayer).toBeNull();
  });

  it("can be set when the Event is created, and defaults to no limit", async () => {
    const { admin } = await setUpEvent();
    const input = { name: "Cap Event", startDate: "2027-03-13", location: "Hall" };

    const limited = await createEvent(db, admin.id, { ...input, maxTournamentsPerPlayer: 3 });
    const unlimited = await createEvent(db, admin.id, input);

    expect(limited.maxTournamentsPerPlayer).toBe(3);
    expect(unlimited.maxTournamentsPerPlayer).toBeNull();
    await expect(createEvent(db, admin.id, { ...input, maxTournamentsPerPlayer: 0 })).rejects.toBeInstanceOf(
      InvalidInputError,
    );
  });

  it("is refused by the database below 1", async () => {
    const { event } = await setUpEvent();
    await expect(
      db.event.update({ where: { id: event.id }, data: { maxTournamentsPerPlayer: 0 } }),
    ).rejects.toThrow();
  });

  it("removes nobody when lowered, says how many Players are over, and they can't add more", async () => {
    const { event, admin, tournaments } = await eventWithLimit(4, null);
    const [a, b, c] = [await createUser(), await createUser(), await createUser()];
    await enter(a.id, event.id, tournaments[0]!.id, tournaments[1]!.id, tournaments[2]!.id);
    await enter(
      b.id,
      event.id,
      tournaments[0]!.id,
      tournaments[1]!.id,
      tournaments[2]!.id,
      tournaments[3]!.id,
    );
    await enter(c.id, event.id, tournaments[0]!.id);

    const result = await setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max: 2 });

    expect(result).toEqual({ maxTournamentsPerPlayer: 2, playersOverLimit: 2 });
    expect(await entriesOf(event.id, a.id)).toBe(3);
    expect(await entriesOf(event.id, b.id)).toBe(4);
    expect(await db.registration.count({ where: { eventId: event.id } })).toBe(3);
    await expect(enter(c.id, event.id, tournaments[1]!.id, tournaments[2]!.id)).rejects.toMatchObject({
      rule: "TOURNAMENT_LIMIT_REACHED",
    });
    await enter(c.id, event.id, tournaments[1]!.id);
  });

  it("doesn't count a Player at the limit as over it, nor entries in deleted Tournaments", async () => {
    const { event, admin, tournaments } = await eventWithLimit(3, null);
    const user = await createUser();
    await enter(user.id, event.id, tournaments[0]!.id, tournaments[1]!.id, tournaments[2]!.id);
    await deleteTournament(db, admin.id, { tournamentId: tournaments[2]!.id });

    expect(await setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max: 2 })).toMatchObject({
      playersOverLimit: 0,
    });
    expect(await setMaxTournamentsPerPlayer(db, admin.id, { eventId: event.id, max: 1 })).toMatchObject({
      playersOverLimit: 1,
    });
  });
});

describe("staff adding a Participant over the maximum", () => {
  it("is allowed, and the type-ahead gives what Add Participant warns with", async () => {
    const { event, admin, tournaments } = await eventWithLimit(3, 2);
    await addParticipant(db, admin.id, {
      tournamentId: tournaments[0]!.id,
      player: { name: "Typed Tina" },
      entryName: "Tina",
    });
    const tina = await db.player.findFirstOrThrow({ where: { name: "Typed Tina" } });
    await addParticipant(db, admin.id, {
      tournamentId: tournaments[1]!.id,
      player: { playerId: tina.id },
      entryName: "Tina",
    });

    const [atLimit] = await searchPlayers(db, admin.id, {
      tournamentId: tournaments[2]!.id,
      query: "Typed Tina",
    });
    expect(atLimit).toMatchObject({ name: "Typed Tina", eventEntryCount: 2, eventLimit: 2 });

    // Over it: the add still goes through.
    await addParticipant(db, admin.id, {
      tournamentId: tournaments[2]!.id,
      player: { playerId: tina.id },
      entryName: "Tina",
    });
    expect(await db.participant.count({ where: { playerId: tina.id } })).toBe(3);
    expect(await db.registration.count({ where: { eventId: event.id, playerId: tina.id } })).toBe(1);
  });

  it("counts only the Player being added, not a same-named one, and has no counts outside an Event", async () => {
    const { admin, tournaments } = await eventWithLimit(2, 1);
    await addParticipant(db, admin.id, {
      tournamentId: tournaments[0]!.id,
      player: { name: "Twin" },
      entryName: "Twin",
    });
    await db.player.create({ data: { name: "Twin" } });

    const results = await searchPlayers(db, admin.id, { tournamentId: tournaments[1]!.id, query: "Twin" });
    expect(results.map((r) => r.eventEntryCount).toSorted()).toEqual([0, 1]);

    const standalone = await setUpTournament();
    await db.player.create({ data: { name: "Solo Sam" } });
    const [solo] = await searchPlayers(db, standalone.admin.id, {
      tournamentId: standalone.tournament.id,
      query: "Solo Sam",
    });
    expect(solo).toMatchObject({ eventEntryCount: null, eventLimit: null });
  });
});

describe("the rows of a Player against the maximum Tournaments per Player", () => {
  const atLimit = "You've reached the limit of 2 Tournaments in this Event. Drop one to enter another";

  it("counts the entries as the server does and gives the rows that aren't entered the reason at the limit", async () => {
    const { event, tournaments } = await eventWithLimit(3, 2);
    const user = await createUser();
    await enter(user.id, event.id, tournaments[0]!.id);

    const before = await myEntries(db, user.id, { eventId: event.id });
    expect(before.limit).toEqual({ max: 2, used: 1 });
    expect(before.rows.every((r) => r.unavailableReason === null)).toBe(true);

    await enter(user.id, event.id, tournaments[1]!.id);
    const full = await myEntries(db, user.id, { eventId: event.id });
    expect(full.limit).toEqual({ max: 2, used: 2 });
    const reasons = full.rows.map((r) => [r.entry !== null, r.unavailableReason]);
    expect(reasons).toEqual(
      expect.arrayContaining([
        [true, null],
        [false, atLimit],
      ]),
    );
    expect(full.rows.filter((r) => r.entry === null).map((r) => r.unavailableReason)).toEqual([atLimit]);
  });

  it("counts a started Tournament, frees a place on a drop, and says nothing with no limit", async () => {
    const { event, tournaments } = await eventWithLimit(3, 2);
    const user = await createUser();
    await enter(user.id, event.id, tournaments[0]!.id);
    await enter(user.id, event.id, tournaments[1]!.id);
    await setTournamentStatus(tournaments[0]!.id, "STARTED");

    const full = await myEntries(db, user.id, { eventId: event.id });
    expect(full.limit).toEqual({ max: 2, used: 2 });

    const drop = full.rows.find((r) => r.tournamentId === tournaments[1]!.id)!.entry!;
    await dropEntry(
      db,
      user.id,
      { tournamentId: tournaments[1]!.id, participantId: drop.participantId },
      quiet,
    );
    const freed = await myEntries(db, user.id, { eventId: event.id });
    expect(freed.limit).toEqual({ max: 2, used: 1 });
    expect(freed.rows.every((r) => r.unavailableReason === null)).toBe(true);

    const none = await eventWithLimit(2, null);
    expect((await myEntries(db, user.id, { eventId: none.event.id })).limit).toBeNull();
  });
});
