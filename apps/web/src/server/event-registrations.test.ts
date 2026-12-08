import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { EventForbiddenError } from "./errors";
import { eventPage } from "./event-page";
import { eventPlayersSection } from "./event-players";
import { moveTournamentIntoEvent, moveTournamentOutOfEvent } from "./event-tournaments";
import { createEvent, publishEvent } from "./events";
import { addParticipant, removeParticipant } from "./participants";
import { startStage } from "./start-stage";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import {
  createPlayer,
  createTitle,
  createUser,
  giveEventRole,
  playStage,
  setUpEvent,
  setUpSeeded,
  setUpTournament,
  type StageInput,
} from "./testing/fixtures";
import { createTournament, deleteTournament, publishTournament } from "./tournaments";

// docs/specs/events.md §5.3 (how Registrations are kept in step), §6.2 item 3 and §6.3 (the Players
// lists) and §7 (Placements across an Event). Every path that changes a Participant or the Tournaments
// of an Event is checked: afterwards a Player has a Registration exactly when they're a Participant in
// one of the Event's non-deleted Tournaments.

async function createInEvent(eventId: string, adminId: string, name = "Bracket") {
  const title = await createTitle();
  return createTournament(db, adminId, {
    name,
    slug: `bracket-${randomUUID()}`,
    titleId: title.id,
    format: "SINGLE_ELIMINATION",
    eventId,
  });
}

const enter = (adminId: string, tournamentId: string, player: { name: string } | { playerId: string }) =>
  addParticipant(db, adminId, { tournamentId, player, entryName: "name" in player ? player.name : "Tag" });

/** The Players holding a Registration in the Event, by name. */
async function registered(eventId: string): Promise<string[]> {
  const rows = await db.registration.findMany({ where: { eventId }, include: { player: true } });
  return rows.map((r) => r.player.name).sort();
}

describe("Adding a Participant to an Event's Tournament", () => {
  it("creates the Player's Registration", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);

    await enter(admin.id, tournament.id, { name: "Alex" });

    expect(await registered(event.id)).toEqual(["Alex"]);
  });

  it("adds the Tournament to the Registration the Player already has, so there's still one", async () => {
    const { event, admin } = await setUpEvent();
    const first = await createInEvent(event.id, admin.id, "SF6");
    const second = await createInEvent(event.id, admin.id, "Tekken");
    const alex = await createPlayer("Alex");

    await enter(admin.id, first.id, { playerId: alex.id });
    await enter(admin.id, second.id, { playerId: alex.id });

    expect(await db.registration.count({ where: { eventId: event.id } })).toBe(1);
    const section = await eventPlayersSection(db, admin.id, { eventId: event.id });
    expect(section.players.map((p) => p.entries.map((e) => e.tournamentName))).toEqual([["SF6", "Tekken"]]);
  });

  it("does nothing for a standalone Tournament, which has no Registrations", async () => {
    const { tournament, admin } = await setUpTournament();
    await enter(admin.id, tournament.id, { name: "Alex" });
    expect(
      await db.registration.count({
        where: { player: { participants: { some: { tournamentId: tournament.id } } } },
      }),
    ).toBe(0);
  });

  it("gives a Player no Registration in an Event they have no Participant in", async () => {
    const { event, admin } = await setUpEvent();
    const other = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    await createInEvent(other.event.id, other.admin.id);

    await enter(admin.id, tournament.id, { name: "Alex" });

    expect(await registered(other.event.id)).toEqual([]);
  });
});

describe("Removing a Participant", () => {
  it("takes that Tournament off the Registration and keeps the rest", async () => {
    const { event, admin } = await setUpEvent();
    const first = await createInEvent(event.id, admin.id, "SF6");
    const second = await createInEvent(event.id, admin.id, "Tekken");
    const alex = await createPlayer("Alex");
    const { participant } = await enter(admin.id, first.id, { playerId: alex.id });
    await enter(admin.id, second.id, { playerId: alex.id });

    await removeParticipant(db, admin.id, { tournamentId: first.id, participantId: participant.id });

    expect(await registered(event.id)).toEqual(["Alex"]);
    const { players } = await eventPlayersSection(db, admin.id, { eventId: event.id });
    expect(players[0]!.entries.map((e) => e.tournamentName)).toEqual(["Tekken"]);
  });

  it("removes the Registration when it's left empty, and the Player stays", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    const { participant } = await enter(admin.id, tournament.id, { name: "Alex" });

    await removeParticipant(db, admin.id, { tournamentId: tournament.id, participantId: participant.id });

    expect(await registered(event.id)).toEqual([]);
    expect(await db.player.count({ where: { id: participant.playerId } })).toBe(1);
  });
});

describe("Moving a Tournament in", () => {
  async function standaloneWith(names: string[]) {
    const { tournament, admin } = await setUpTournament();
    for (const name of names) await enter(admin.id, tournament.id, { name });
    const event = await createEvent(db, admin.id, {
      name: "Event",
      slug: `event-${randomUUID()}`,
      startDate: "2027-03-13",
      location: "Hall",
    });
    return { tournament, admin, event };
  }

  it("creates a Registration for each Participant's Player", async () => {
    const { tournament, admin, event } = await standaloneWith(["Alex", "Bo"]);

    await moveTournamentIntoEvent(db, admin.id, { tournamentId: tournament.id, eventId: event.id });

    expect(await registered(event.id)).toEqual(["Alex", "Bo"]);
  });

  it("adds the Tournament to a Registration a Player already has in the Event", async () => {
    const { tournament, admin, event } = await standaloneWith(["Alex"]);
    const inside = await createInEvent(event.id, admin.id, "Tekken");
    const alex = await db.player.findFirstOrThrow({
      where: { participants: { some: { tournamentId: tournament.id } } },
    });
    await enter(admin.id, inside.id, { playerId: alex.id });

    await moveTournamentIntoEvent(db, admin.id, { tournamentId: tournament.id, eventId: event.id });

    expect(await db.registration.count({ where: { eventId: event.id } })).toBe(1);
    const { players } = await eventPlayersSection(db, admin.id, { eventId: event.id });
    expect(players[0]!.entries).toHaveLength(2);
  });
});

describe("Moving a Tournament out", () => {
  it("removes it from every Registration, and removes the ones left empty", async () => {
    const { event, admin } = await setUpEvent();
    const staying = await createInEvent(event.id, admin.id, "SF6");
    const leaving = await createInEvent(event.id, admin.id, "Tekken");
    const both = await createPlayer("Alex");
    await enter(admin.id, staying.id, { playerId: both.id });
    await enter(admin.id, leaving.id, { playerId: both.id });
    await enter(admin.id, leaving.id, { name: "Bo" });

    await moveTournamentOutOfEvent(db, admin.id, { tournamentId: leaving.id });

    expect(await registered(event.id)).toEqual(["Alex"]);
    const { players } = await eventPlayersSection(db, admin.id, { eventId: event.id });
    expect(players[0]!.entries.map((e) => e.tournamentName)).toEqual(["SF6"]);
    // Its Participants stay in it, untouched.
    expect(await db.participant.count({ where: { tournamentId: leaving.id } })).toBe(2);
  });
});

describe("Deleting a Tournament", () => {
  it("is like moving it out: it leaves every Registration, and empty ones are removed", async () => {
    const { event, admin } = await setUpEvent();
    const staying = await createInEvent(event.id, admin.id, "SF6");
    const deleted = await createInEvent(event.id, admin.id, "Tekken");
    const both = await createPlayer("Alex");
    await enter(admin.id, staying.id, { playerId: both.id });
    await enter(admin.id, deleted.id, { playerId: both.id });
    await enter(admin.id, deleted.id, { name: "Bo" });

    await deleteTournament(db, admin.id, { tournamentId: deleted.id });

    expect(await registered(event.id)).toEqual(["Alex"]);
    const { players } = await eventPlayersSection(db, admin.id, { eventId: event.id });
    expect(players[0]!.entries.map((e) => e.tournamentName)).toEqual(["SF6"]);
  });
});

describe("The Event page's Players", () => {
  async function eventWithTwoTournaments() {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    // Created in a Published Event, so they stay Unpublished.
    const sf6 = await createInEvent(event.id, admin.id, "SF6");
    const tekken = await createInEvent(event.id, admin.id, "Tekken");
    const alex = await createPlayer("Alex");
    await enter(admin.id, sf6.id, { playerId: alex.id });
    await enter(admin.id, tekken.id, { playerId: alex.id });
    return { event, admin, sf6, tekken, alex };
  }

  it("has one row per Registration, listing only the Published Tournaments", async () => {
    const { event, admin, sf6 } = await eventWithTwoTournaments();
    await publishTournament(db, admin.id, { tournamentId: sf6.id });

    const page = await eventPage(db, null, { slug: event.slug });

    expect(page.players).toHaveLength(1);
    expect(page.players[0]).toMatchObject({ name: "Alex" });
    expect(page.players[0]!.entries.map((e) => e.tournamentName)).toEqual(["SF6"]);
  });

  it("leaves out a Player whose Tournaments are all Unpublished", async () => {
    const { event } = await eventWithTwoTournaments();

    const page = await eventPage(db, null, { slug: event.slug });

    expect(page.players).toEqual([]);
  });

  it("shows no Placement until the Tournament is Completed", async () => {
    const { event, admin, sf6 } = await eventWithTwoTournaments();
    await publishTournament(db, admin.id, { tournamentId: sf6.id });
    const participant = await db.participant.findFirstOrThrow({ where: { tournamentId: sf6.id } });
    // A stale row on a Tournament that isn't Completed isn't shown.
    await db.placement.create({ data: { participantId: participant.id, number: 1, byDq: false } });

    const page = await eventPage(db, null, { slug: event.slug });

    expect(page.players[0]!.entries[0]!.placement).toBeNull();
  });

  const stages: StageInput[] = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

  it("shows each Placement once its Tournament is Completed", async () => {
    const { tournament, admin, organizer, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages,
    });
    const event = await createEvent(db, admin.id, {
      name: "Event",
      slug: `event-${randomUUID()}`,
      startDate: "2027-03-13",
      location: "Hall",
    });
    await moveTournamentIntoEvent(db, admin.id, { tournamentId: tournament.id, eventId: event.id });
    const other = await createInEvent(event.id, admin.id, "Tekken");
    const player1 = await db.player.findFirstOrThrow({
      where: { name: "Player 1", participants: { some: { tournamentId: tournament.id } } },
    });
    await enter(admin.id, other.id, { playerId: player1.id });
    await publishEvent(db, admin.id, { eventId: event.id });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await publishTournament(db, admin.id, { tournamentId: other.id });

    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
    const before = await eventPage(db, null, { slug: event.slug });
    expect(before.players).toHaveLength(4);
    expect(before.players.flatMap((p) => p.entries.map((e) => e.placement))).toEqual(Array(5).fill(null));

    await playStage(tournament.id, 1, organizer.id);

    const page = await eventPage(db, null, { slug: event.slug });
    const placementsOf = (name: string) =>
      page.players.find((p) => p.name === name)!.entries.map((e) => [e.tournamentName, e.placement]);
    // Participant A wins every Match, so Seed 1 wins and Seed 2 is knocked out first of the finalists.
    expect(placementsOf("Player 1")).toEqual([
      [tournament.name, 1],
      ["Tekken", null],
    ]);
    expect(placementsOf("Player 2")).toEqual([[tournament.name, 2]]);
    expect(
      page.players
        .flatMap((p) => p.entries.map((e) => e.placement))
        .filter((n) => n !== null)
        .sort(),
    ).toEqual([1, 2, 3, 3]);
  });
});

describe("The Event dashboard's Players", () => {
  it("lists every Tournament, Published or not, for Event Admins and Event Organizers", async () => {
    const { event, admin, outsider } = await setUpEvent();
    const organizer = await createUser("Organizer");
    await giveEventRole(event.id, organizer.id, "EVENT_ORGANIZER");
    const tournament = await createInEvent(event.id, admin.id, "SF6");
    await enter(admin.id, tournament.id, { name: "Alex" });

    for (const userId of [admin.id, organizer.id]) {
      const { players } = await eventPlayersSection(db, userId, { eventId: event.id });
      expect(players).toMatchObject([
        { name: "Alex", hasAccount: false, entries: [{ tournamentName: "SF6", published: false }] },
      ]);
    }
    expect(await rejectionOf(eventPlayersSection(db, outsider.id, { eventId: event.id }))).toBeInstanceOf(
      EventForbiddenError,
    );
  });

  it("is refused to staff of only one of the Tournaments", async () => {
    const { event, admin } = await setUpEvent();
    const tournament = await createInEvent(event.id, admin.id);
    const tournamentOnly = await createUser("Tournament Organizer");
    await db.tournamentRole.create({
      data: { tournamentId: tournament.id, userId: tournamentOnly.id, role: "ORGANIZER" },
    });

    expect(
      await rejectionOf(eventPlayersSection(db, tournamentOnly.id, { eventId: event.id })),
    ).toBeInstanceOf(EventForbiddenError);
  });
});
