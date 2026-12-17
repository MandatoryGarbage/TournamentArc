import { describe, expect, it } from "vitest";
import { homePageData } from "./home-page";
import { dropEntry, registerForTournament, setRegistrationOpen } from "./self-registration";
import { db } from "./testing/db";
import { createUser, setTournamentStatus, setUpEvent, setUpTournament } from "./testing/fixtures";
import { enteredTournaments, myEntries } from "./tournament-lists";
import { publishTournament, unpublishTournament } from "./tournaments";

/** Nothing here is about live updates, so nothing is sent to Redis. */
const publisher = { publish: () => Promise.resolve() };

async function openTournament(name = "Weekly") {
  const setup = await setUpTournament();
  await db.tournament.update({ where: { id: setup.tournament.id }, data: { name } });
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  await setRegistrationOpen(db, setup.admin.id, { tournamentId: setup.tournament.id, open: true });
  return setup;
}

describe("the Entered section", () => {
  it("lists the standalone Tournaments the User's Player is entered in, with the Entry Name", async () => {
    const [a, b] = await Promise.all([openTournament("Weekly A"), openTournament("Weekly B")]);
    const user = await createUser("Alex Kim");
    const other = await createUser("Other");
    await registerForTournament(db, user.id, { tournamentId: a.tournament.id, entryName: "AK" }, publisher);
    await registerForTournament(db, user.id, { tournamentId: b.tournament.id }, publisher);
    await registerForTournament(db, other.id, { tournamentId: b.tournament.id }, publisher);

    const entered = await enteredTournaments(db, user.id);

    expect(entered.map((e) => [e.name, e.entryName, e.status]).sort()).toEqual([
      ["Weekly A", "AK", "DRAFT"],
      ["Weekly B", "Alex Kim", "DRAFT"],
    ]);
    expect(entered.every((e) => e.published && e.participantCount >= 1)).toBe(true);
    expect(await enteredTournaments(db, other.id)).toHaveLength(1);
  });

  it("drops a Tournament off once it Completes, or is deleted, and after the Player drops out", async () => {
    const [done, deleted, dropped, kept] = await Promise.all([
      openTournament("Done"),
      openTournament("Deleted"),
      openTournament("Dropped"),
      openTournament("Kept"),
    ]);
    const user = await createUser();
    const entries = new Map<string, string>();
    for (const t of [done, deleted, dropped, kept]) {
      const { participant } = await registerForTournament(
        db,
        user.id,
        { tournamentId: t.tournament.id },
        publisher,
      );
      entries.set(t.tournament.id, participant.id);
    }

    await setTournamentStatus(done.tournament.id, "COMPLETED");
    await db.tournament.update({ where: { id: deleted.tournament.id }, data: { deletedAt: new Date() } });
    await dropEntry(
      db,
      user.id,
      {
        tournamentId: dropped.tournament.id,
        participantId: entries.get(dropped.tournament.id)!,
      },
      publisher,
    );

    expect((await enteredTournaments(db, user.id)).map((e) => e.name)).toEqual(["Kept"]);
  });

  it("includes an Event's Tournaments, with their Event, and is on Home only for a signed-in User", async () => {
    const { event } = await setUpEvent();
    const inEvent = await setUpTournament({ eventId: event.id });
    const user = await createUser();
    const player = await db.player.create({ data: { name: "Linked", userId: user.id } });
    await db.participant.create({
      data: { tournamentId: inEvent.tournament.id, playerId: player.id, entryName: "Linked" },
    });

    expect((await enteredTournaments(db, user.id)).map((e) => [e.eventSlug, e.eventName])).toEqual([
      [event.slug, event.name],
    ]);
    expect((await homePageData(db, user.id)).entered).toHaveLength(1);
    expect((await homePageData(db, null)).entered).toBeNull();
  });

  it("marks a Tournament that's gone back to Unpublished", async () => {
    const setup = await openTournament("Hidden");
    const user = await createUser();
    await registerForTournament(db, user.id, { tournamentId: setup.tournament.id }, publisher);
    await unpublishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });

    expect((await enteredTournaments(db, user.id)).map((e) => [e.name, e.published])).toEqual([
      ["Hidden", false],
    ]);
  });
});

describe("myEntries for a Tournament", () => {
  it("names the Player, or the User when they have none yet, and finds the entry", async () => {
    const { tournament } = await openTournament();
    const user = await createUser("Alex Kim");
    const scope = { tournamentId: tournament.id };

    expect(await myEntries(db, user.id, scope)).toMatchObject({
      playerName: "Alex Kim",
      defaultEntryName: "Alex Kim",
      rows: [{ tournamentId: tournament.id, status: "DRAFT", registrationOpen: true, entry: null }],
    });

    const { participant } = await registerForTournament(
      db,
      user.id,
      { tournamentId: tournament.id, entryName: "AK" },
      publisher,
    );
    const { rows, defaultEntryName } = await myEntries(db, user.id, scope);
    // A standalone Tournament always starts the name from the Player's.
    expect(defaultEntryName).toBe("Alex Kim");
    expect(rows).toMatchObject([
      {
        checkInOpen: false,
        unavailableReason: null,
        entry: { participantId: participant.id, entryName: "AK", checkedIn: false, placement: null },
      },
    ]);
  });

  it("says registration is closed once it is closed, and never lists an Unpublished Tournament to a stranger", async () => {
    const { tournament, admin } = await openTournament();
    const user = await createUser();
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: false }, publisher);
    expect((await myEntries(db, user.id, { tournamentId: tournament.id })).rows).toMatchObject([
      { registrationOpen: false },
    ]);

    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    expect((await myEntries(db, user.id, { tournamentId: tournament.id })).rows).toEqual([]);
  });

  it("is refused for a scope that names neither an Event nor a Tournament", async () => {
    const user = await createUser();
    await expect(myEntries(db, user.id, {} as never)).rejects.toThrow();
  });
});
