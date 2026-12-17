import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { closeCheckIn, openCheckIn, setCheckInEnabled } from "./check-in";
import type { LiveUpdatePublisher } from "./live-updates";
import { EventForbiddenError, NotFoundError, RuleViolationError } from "./errors";
import { publishEvent, unpublishEvent } from "./events";
import { eventPage } from "./event-page";
import { enteredTournaments, myEntries } from "./tournament-lists";
import {
  dropEntry,
  registerForEvent,
  setAllEntryNames,
  registerForTournament,
  setRegistrationOpen,
  setEventRegistrationOpen,
} from "./self-registration";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpEvent, setUpTournament } from "./testing/fixtures";
import { publishTournament } from "./tournaments";

/** Collects what's published, so the live updates can be checked. */
function recordingPublisher() {
  const events: LiveUpdateEvent[] = [];
  return {
    events,
    publisher: {
      publish: (published: readonly LiveUpdateEvent[]) => {
        events.push(...published);
        return Promise.resolve();
      },
    } satisfies LiveUpdatePublisher,
  };
}
const quiet = { publish: () => Promise.resolve() };

/** A Published Event with `count` Published Tournaments in Draft, and registration open. */
async function openEvent(count = 2, { open = true }: { open?: boolean } = {}) {
  const { event, admin, outsider } = await setUpEvent();
  const tournaments = [];
  for (let i = 0; i < count; i++) {
    const setup = await setUpTournament({ eventId: event.id });
    await db.tournament.update({ where: { id: setup.tournament.id }, data: { name: `Tournament ${i + 1}` } });
    tournaments.push(setup.tournament);
  }
  // Publishing the Event publishes its Tournaments with it.
  await publishEvent(db, admin.id, { eventId: event.id });
  if (open) await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: true });
  return { event, admin, outsider, tournaments };
}

const registrationsOf = (eventId: string) => db.registration.findMany({ where: { eventId } });

describe("setEventRegistrationOpen", () => {
  it("is for the Event Admin, and only while the Event is Published", async () => {
    const { event, admin, outsider } = await setUpEvent();

    await expect(
      setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: true }),
    ).rejects.toMatchObject({ rule: "EVENT_NOT_PUBLISHED" });
    await publishEvent(db, admin.id, { eventId: event.id });
    await expect(
      setEventRegistrationOpen(db, outsider.id, { eventId: event.id, open: true }),
    ).rejects.toBeInstanceOf(EventForbiddenError);

    expect(await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: true })).toEqual({
      registrationOpen: true,
    });
    expect((await eventPage(db, null, { slug: event.slug })).registrationOpen).toBe(true);
    expect(await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: false })).toEqual({
      registrationOpen: false,
    });
  });

  it("is closed again by unpublishing the Event", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: true });

    await unpublishEvent(db, admin.id, { eventId: event.id });
    await publishEvent(db, admin.id, { eventId: event.id });

    const page = await eventPage(db, admin.id, { slug: event.slug });
    expect(page.registrationOpen).toBe(false);
  });

  it("leaves a Tournament without a switch of its own", async () => {
    const { tournaments, admin } = await openEvent(1, { open: false });
    await expect(
      setRegistrationOpen(db, admin.id, { tournamentId: tournaments[0]!.id, open: true }),
    ).rejects.toMatchObject({ rule: "TOURNAMENT_NOT_STANDALONE" });
  });
});

describe("registerForEvent", () => {
  it("registering for several Tournaments creates one Registration with a Participant in each, at the bottom", async () => {
    const { event, tournaments } = await openEvent(3);
    const [a, b, c] = tournaments as [
      (typeof tournaments)[0],
      (typeof tournaments)[0],
      (typeof tournaments)[0],
    ];
    // Someone is already in A and B, so the new Participants take the next Seeds.
    await db.participant.createMany({
      data: [
        {
          tournamentId: a.id,
          playerId: (await db.player.create({ data: { name: "Early" } })).id,
          entryName: "Early",
          seed: 1,
        },
        {
          tournamentId: b.id,
          playerId: (await db.player.create({ data: { name: "Early B" } })).id,
          entryName: "Early B",
          seed: 4,
        },
      ],
    });
    const user = await createUser("Alex Kim");
    const { events, publisher } = recordingPublisher();

    const { participants, playerCreated } = await registerForEvent(
      db,
      user.id,
      {
        eventId: event.id,
        entries: [{ tournamentId: a.id, entryName: "AK | Marth" }, { tournamentId: b.id }],
      },
      publisher,
    );

    expect(playerCreated).toBe(true);
    expect(participants.map((p) => [p.tournamentId, p.entryName, p.seed])).toEqual([
      [a.id, "AK | Marth", 2],
      [b.id, "Alex Kim", 5],
    ]);
    const player = await db.player.findUniqueOrThrow({ where: { userId: user.id } });
    expect(await registrationsOf(event.id)).toEqual([expect.objectContaining({ playerId: player.id })]);
    expect(events).toEqual(
      expect.arrayContaining([
        { type: "participants.changed", tournamentId: a.id },
        { type: "participants.changed", tournamentId: b.id },
      ]),
    );
    expect(events).toHaveLength(2);
    // It shows in the Event page's Players list, and the Tournament not ticked has nobody new.
    const page = await eventPage(db, null, { slug: event.slug });
    expect(page.players.map((p) => p.label)).toContain("AK | Marth");
    expect(await db.participant.count({ where: { tournamentId: c.id } })).toBe(0);
  });

  it("shows only Entry Names on the Event page, never the Player's own (Discord) name", async () => {
    const { event, tournaments } = await openEvent(1);
    const user = await createUser("Real Name From Discord");

    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id, entryName: "Tag" }] },
      quiet,
    );

    const page = await eventPage(db, null, { slug: event.slug });
    expect(page.players).toMatchObject([{ label: "Tag", entries: [{ entryName: "Tag" }] }]);
    expect(page.players[0]).not.toHaveProperty("hasAccount");
    expect(JSON.stringify(page)).not.toContain("Real Name From Discord");
  });

  it("adds more Tournaments to the same Registration later", async () => {
    const { event, tournaments } = await openEvent(2);
    const user = await createUser("Alex Kim");
    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
      quiet,
    );
    expect(
      (await myEntries(db, user.id, { eventId: event.id })).rows.flatMap((r) =>
        r.entry ? [r.tournamentId] : [],
      ),
    ).toEqual([tournaments[0]!.id]);

    const { playerCreated } = await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[1]!.id, entryName: "AK" }] },
      quiet,
    );

    expect(playerCreated).toBe(false);
    expect(await registrationsOf(event.id)).toHaveLength(1);
    expect(await db.player.count({ where: { userId: user.id } })).toBe(1);
    const mine = await myEntries(db, user.id, { eventId: event.id });
    expect(mine.playerName).toBe("Alex Kim");
    expect(mine.rows.flatMap((r) => (r.entry ? [[r.tournamentId, r.entry.entryName]] : [])).sort()).toEqual(
      [
        [tournaments[0]!.id, "Alex Kim"],
        [tournaments[1]!.id, "AK"],
      ].sort(),
    );
  });

  it("refuses a Tournament that has started, and enters the Player in none of them", async () => {
    const { event, tournaments } = await openEvent(2);
    await setTournamentStatus(tournaments[1]!.id, "STARTED");
    const user = await createUser();

    await expect(
      registerForEvent(
        db,
        user.id,
        {
          eventId: event.id,
          entries: [{ tournamentId: tournaments[0]!.id }, { tournamentId: tournaments[1]!.id }],
        },
        quiet,
      ),
    ).rejects.toMatchObject({ rule: "REGISTRATION_CLOSED" });

    expect(
      await db.participant.count({ where: { tournamentId: { in: tournaments.map((t) => t.id) } } }),
    ).toBe(0);
    expect(await registrationsOf(event.id)).toEqual([]);
    // The one still in Draft stays open on its own.
    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
      quiet,
    );
    expect(await registrationsOf(event.id)).toHaveLength(1);
  });

  it("refuses a Tournament while its check-in is open, and takes it back once check-in closes", async () => {
    const { event, admin, tournaments } = await openEvent(2);
    const checkingIn = { tournamentId: tournaments[1]!.id };
    await setCheckInEnabled(db, admin.id, { ...checkingIn, enabled: true });
    await openCheckIn(db, admin.id, checkingIn, quiet);
    const user = await createUser();
    const both = {
      eventId: event.id,
      entries: [{ tournamentId: tournaments[0]!.id }, checkingIn],
    };

    await expect(registerForEvent(db, user.id, both, quiet)).rejects.toMatchObject({
      rule: "REGISTRATION_CLOSED",
      message: expect.stringMatching(/check-in has started/),
    });
    expect(await registrationsOf(event.id)).toEqual([]);
    // The Event page offers only the other one.
    const page = await eventPage(db, null, { slug: event.slug });
    expect(page.tournaments.filter((t) => t.takesRegistrations).map((t) => t.tournamentId)).toEqual([
      tournaments[0]!.id,
    ]);

    await closeCheckIn(db, admin.id, checkingIn, quiet);
    await registerForEvent(db, user.id, both, quiet);
    expect(await db.participant.count({ where: { tournamentId: checkingIn.tournamentId } })).toBe(1);
  });

  it("refuses everything while the Event's registration is closed, and shows the Event as closed", async () => {
    const { event, admin, tournaments } = await openEvent(1);
    const user = await createUser();
    await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: false });

    await expect(
      registerForEvent(
        db,
        user.id,
        { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
        quiet,
      ),
    ).rejects.toMatchObject({ rule: "REGISTRATION_CLOSED" });
    expect((await eventPage(db, null, { slug: event.slug })).registrationOpen).toBe(false);
  });

  it("can't reach an Unpublished Event or Tournament, or one from another Event", async () => {
    const { event, admin, tournaments } = await openEvent(1);
    const user = await createUser();
    const hidden = await setUpTournament({ eventId: event.id });
    const other = await openEvent(1);

    await expect(
      registerForEvent(
        db,
        user.id,
        { eventId: event.id, entries: [{ tournamentId: hidden.tournament.id }] },
        quiet,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      registerForEvent(
        db,
        user.id,
        { eventId: event.id, entries: [{ tournamentId: other.tournaments[0]!.id }] },
        quiet,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const unpublished = await setUpEvent();
    await expect(
      registerForEvent(
        db,
        user.id,
        { eventId: unpublished.event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
        quiet,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    expect(admin.id).toBeTruthy();
  });

  it("refuses a Tournament the Player is already in, and a standalone-style registration into an Event", async () => {
    const { event, tournaments } = await openEvent(1);
    const user = await createUser();
    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
      quiet,
    );

    await expect(
      registerForEvent(
        db,
        user.id,
        { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
        quiet,
      ),
    ).rejects.toMatchObject({ rule: "PLAYER_ALREADY_PARTICIPANT" });
    await expect(
      registerForTournament(db, user.id, { tournamentId: tournaments[0]!.id }, quiet),
    ).rejects.toBeInstanceOf(RuleViolationError);
  });

  it("two Players registering for the same Tournaments at once get different Seeds", async () => {
    const { event, tournaments } = await openEvent(2);
    const users = await Promise.all([createUser("One"), createUser("Two"), createUser("Three")]);

    await Promise.all(
      users.map((user, i) =>
        registerForEvent(
          db,
          user.id,
          {
            eventId: event.id,
            // Opposite orders, to catch two registrations waiting on each other.
            entries: (i % 2 === 0 ? tournaments : tournaments.toReversed()).map((t) => ({
              tournamentId: t.id,
            })),
          },
          quiet,
        ),
      ),
    );

    for (const t of tournaments) {
      const seeds = (await db.participant.findMany({ where: { tournamentId: t.id } })).map((p) => p.seed);
      expect(seeds.toSorted()).toEqual([1, 2, 3]);
    }
    expect(await registrationsOf(event.id)).toHaveLength(3);
  });
});

describe("dropping out of an Event's Tournaments", () => {
  it("removes the Registration when the last Tournament is dropped", async () => {
    const { event, tournaments } = await openEvent(2);
    const user = await createUser();
    const { participants } = await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: tournaments.map((t) => ({ tournamentId: t.id })) },
      quiet,
    );

    await dropEntry(
      db,
      user.id,
      { tournamentId: tournaments[0]!.id, participantId: participants[0]!.id },
      quiet,
    );
    expect(await registrationsOf(event.id)).toHaveLength(1);
    expect((await myEntries(db, user.id, { eventId: event.id })).rows.filter((r) => r.entry)).toHaveLength(1);

    await dropEntry(
      db,
      user.id,
      { tournamentId: tournaments[1]!.id, participantId: participants[1]!.id },
      quiet,
    );
    expect(await registrationsOf(event.id)).toEqual([]);
    expect((await eventPage(db, null, { slug: event.slug })).players).toEqual([]);
    // The Player stays.
    expect(await db.player.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe("the Entered section with Events", () => {
  it("lists Event entries with their Event, next to standalone ones", async () => {
    const { event, tournaments } = await openEvent(2);
    const standalone = await setUpTournament();
    await publishTournament(db, standalone.admin.id, { tournamentId: standalone.tournament.id });
    await db.tournament.update({ where: { id: standalone.tournament.id }, data: { registrationOpen: true } });
    const user = await createUser("Alex Kim");
    await registerForTournament(db, user.id, { tournamentId: standalone.tournament.id }, quiet);
    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: tournaments.map((t) => ({ tournamentId: t.id })) },
      quiet,
    );

    const entered = await enteredTournaments(db, user.id);

    expect(entered.map((e) => [e.name, e.eventSlug, e.eventName]).sort()).toEqual(
      [
        ["Test Tournament", null, null],
        ["Tournament 1", event.slug, "Test Event"],
        ["Tournament 2", event.slug, "Test Event"],
      ].sort(),
    );
  });
});

describe("setAllEntryNames", () => {
  async function enteredInAll(count: number) {
    const setup = await openEvent(count);
    const user = await createUser("Alex Kim");
    const { participants } = await registerForEvent(
      db,
      user.id,
      {
        eventId: setup.event.id,
        entries: setup.tournaments.map((t, i) => ({ tournamentId: t.id, entryName: `Name ${i}` })),
      },
      quiet,
    );
    return { ...setup, user, participants };
  }
  const namesOf = async (userId: string) =>
    (await db.participant.findMany({ where: { player: { userId } }, orderBy: { createdAt: "asc" } })).map(
      (p) => p.entryName,
    );

  it("sets one Entry Name on every Draft entry and reports how many", async () => {
    const { event, user } = await enteredInAll(3);

    const result = await setAllEntryNames(db, user.id, { eventId: event.id, entryName: "  AK  " }, quiet);

    expect(result).toEqual({ changed: 3, skipped: 0 });
    // Trimmed, like any Entry Name.
    expect(await namesOf(user.id)).toEqual(["AK", "AK", "AK"]);
  });

  it("never touches a started or Completed Tournament, and counts it as skipped", async () => {
    const { event, user, tournaments } = await enteredInAll(3);
    await setTournamentStatus(tournaments[1]!.id, "STARTED");
    await setTournamentStatus(tournaments[2]!.id, "COMPLETED");

    const result = await setAllEntryNames(db, user.id, { eventId: event.id, entryName: "AK" }, quiet);

    expect(result).toEqual({ changed: 1, skipped: 2 });
    expect(await namesOf(user.id)).toEqual(["AK", "Name 1", "Name 2"]);
  });

  it("applies even after registration has closed, and while check-in is open", async () => {
    const { event, admin, user, tournaments } = await enteredInAll(2);
    await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: false });
    await setCheckInEnabled(db, admin.id, { tournamentId: tournaments[0]!.id, enabled: true });
    await openCheckIn(db, admin.id, { tournamentId: tournaments[0]!.id }, quiet);

    expect(await setAllEntryNames(db, user.id, { eventId: event.id, entryName: "AK" }, quiet)).toEqual({
      changed: 2,
      skipped: 0,
    });
  });

  it("changes only the acting Player's entries", async () => {
    const { event, user, tournaments } = await enteredInAll(2);
    const other = await createUser("Sam Lee");
    await registerForEvent(
      db,
      other.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id, entryName: "Sam" }] },
      quiet,
    );

    await setAllEntryNames(db, user.id, { eventId: event.id, entryName: "AK" }, quiet);

    expect(await namesOf(other.id)).toEqual(["Sam"]);
  });

  it("changes nothing in another Event", async () => {
    const { event, user } = await enteredInAll(1);
    const elsewhere = await openEvent(1);
    await registerForEvent(
      db,
      user.id,
      {
        eventId: elsewhere.event.id,
        entries: [{ tournamentId: elsewhere.tournaments[0]!.id, entryName: "Elsewhere" }],
      },
      quiet,
    );

    await setAllEntryNames(db, user.id, { eventId: event.id, entryName: "AK" }, quiet);

    expect(await namesOf(user.id)).toEqual(["AK", "Elsewhere"]);
  });

  it("refuses a blank or over-long name, and changes no entry", async () => {
    const { event, user } = await enteredInAll(3);

    for (const entryName of ["   ", "x".repeat(101)]) {
      await expect(setAllEntryNames(db, user.id, { eventId: event.id, entryName }, quiet)).rejects.toThrow();
    }

    expect(await namesOf(user.id)).toEqual(["Name 0", "Name 1", "Name 2"]);
  });

  it("gives zeros to a User with no entries in the Event, and refuses an Event that doesn't exist", async () => {
    const { event } = await enteredInAll(1);
    const stranger = await createUser();

    expect(await setAllEntryNames(db, stranger.id, { eventId: event.id, entryName: "AK" }, quiet)).toEqual({
      changed: 0,
      skipped: 0,
    });
    await expect(
      setAllEntryNames(db, stranger.id, { eventId: "no-such-event", entryName: "AK" }, quiet),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("sends the same live update as a rename, for each changed Tournament only", async () => {
    const { event, user, tournaments } = await enteredInAll(2);
    await setTournamentStatus(tournaments[1]!.id, "STARTED");
    const { events, publisher } = recordingPublisher();

    await setAllEntryNames(db, user.id, { eventId: event.id, entryName: "AK" }, publisher);

    expect(events).toEqual([{ type: "participants.changed", tournamentId: tournaments[0]!.id }]);
  });

  it("two of them at once leave every entry with the same name", async () => {
    const { event, user } = await enteredInAll(3);

    await Promise.all([
      setAllEntryNames(db, user.id, { eventId: event.id, entryName: "First" }, quiet),
      setAllEntryNames(db, user.id, { eventId: event.id, entryName: "Second" }, quiet),
    ]);

    expect(new Set(await namesOf(user.id)).size).toBe(1);
  });
});

describe("myEntries for an Event", () => {
  it("has a row for each Published Tournament, with what each allows, and starts the name from the latest entry", async () => {
    const { event, admin, tournaments } = await openEvent(4);
    const user = await createUser("Alex Kim");
    await setCheckInEnabled(db, admin.id, { tournamentId: tournaments[1]!.id, enabled: true });
    await openCheckIn(db, admin.id, { tournamentId: tournaments[1]!.id }, quiet);
    await setTournamentStatus(tournaments[2]!.id, "STARTED");

    const before = await myEntries(db, user.id, { eventId: event.id });
    expect(before.defaultEntryName).toBe("Alex Kim");
    expect(before.rows.map((r) => [r.name, r.status, r.registrationOpen, r.checkInOpen, r.entry])).toEqual([
      ["Tournament 1", "DRAFT", true, false, null],
      ["Tournament 2", "DRAFT", false, true, null],
      ["Tournament 3", "STARTED", false, false, null],
      ["Tournament 4", "DRAFT", true, false, null],
    ]);

    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id, entryName: "AK" }] },
      quiet,
    );
    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[3]!.id, entryName: "AK | Marth" }] },
      quiet,
    );
    const after = await myEntries(db, user.id, { eventId: event.id });
    expect(after.defaultEntryName).toBe("AK | Marth");
    expect(after.rows.map((r) => r.entry?.entryName ?? null)).toEqual(["AK", null, null, "AK | Marth"]);
  });

  it("keeps an entered row after registration closes, and says closed on the rest", async () => {
    const { event, admin, tournaments } = await openEvent(2);
    const user = await createUser();
    await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
      quiet,
    );

    await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: false }, quiet);

    expect(
      (await myEntries(db, user.id, { eventId: event.id })).rows.map((r) => [r.registrationOpen, !!r.entry]),
    ).toEqual([
      [false, true],
      [false, false],
    ]);
  });

  it("gives a Tournament inside an Event its own row, with the Event's registration deciding", async () => {
    const { event, tournaments } = await openEvent(2);
    const user = await createUser("Alex Kim");

    const { rows } = await myEntries(db, user.id, { tournamentId: tournaments[1]!.id });

    expect(rows).toMatchObject([
      { tournamentId: tournaments[1]!.id, eventSlug: event.slug, registrationOpen: true },
    ]);
  });

  it("shows a Placement once the entry has one", async () => {
    const { event, tournaments } = await openEvent(1);
    const user = await createUser();
    const { participants } = await registerForEvent(
      db,
      user.id,
      { eventId: event.id, entries: [{ tournamentId: tournaments[0]!.id }] },
      quiet,
    );
    await setTournamentStatus(tournaments[0]!.id, "COMPLETED");
    await db.placement.create({ data: { participantId: participants[0]!.id, number: 3, byDq: false } });

    expect((await myEntries(db, user.id, { eventId: event.id })).rows[0]!.entry?.placement).toBe(3);
  });
});

describe("opening and closing registration tells the live pages", () => {
  it("sends a participants.changed for the Tournament, or for each of the Event's", async () => {
    const standalone = await setUpTournament();
    await publishTournament(db, standalone.admin.id, { tournamentId: standalone.tournament.id });
    const { events, publisher } = recordingPublisher();

    await setRegistrationOpen(
      db,
      standalone.admin.id,
      { tournamentId: standalone.tournament.id, open: true },
      publisher,
    );
    // Setting what it already is says nothing.
    await setRegistrationOpen(
      db,
      standalone.admin.id,
      { tournamentId: standalone.tournament.id, open: true },
      publisher,
    );
    expect(events).toEqual([{ type: "participants.changed", tournamentId: standalone.tournament.id }]);

    const { event, admin, tournaments } = await openEvent(2, { open: false });
    const recorded = recordingPublisher();
    await setEventRegistrationOpen(db, admin.id, { eventId: event.id, open: true }, recorded.publisher);
    expect(recorded.events.map((e) => e.tournamentId).sort()).toEqual(tournaments.map((t) => t.id).sort());
  });
});
