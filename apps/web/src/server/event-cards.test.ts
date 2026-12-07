import { describe, expect, it } from "vitest";
import { eventPage } from "./event-page";
import { callMatch, reportResult } from "./matches";
import { publishEvent } from "./events";
import { db } from "./testing/db";
import { playStage, setUpEvent, setUpStartedStage } from "./testing/fixtures";
import { publishTournament } from "./tournaments";

// The Tournament cards of the Event page (docs/specs/events.md §6.2 item 2, §7): where a running
// Tournament is, and a Completed one's top 8.

const bracket = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

/** A started (or played out) Published Tournament in the Event. */
async function tournamentIn(
  eventId: string,
  options: { format: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION"; count: number; play?: boolean },
) {
  const setup = await setUpStartedStage({ format: options.format, count: options.count, stages: bracket });
  await db.tournament.update({ where: { id: setup.tournament.id }, data: { eventId } });
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  if (options.play) await playStage(setup.tournament.id, 1, setup.admin.id);
  return setup;
}

const cardOf = async (slug: string, tournamentId: string) =>
  (await eventPage(db, null, { slug })).tournaments.find((t) => t.tournamentId === tournamentId)!;

describe("a running Tournament's card", () => {
  it("says which Round is being played and how many Matches are on now", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const setup = await tournamentIn(event.id, { format: "DOUBLE_ELIMINATION", count: 8 });

    // Started, with every first-Round Match waiting to be called.
    expect((await cardOf(event.slug, setup.tournament.id)).progress).toBe("Round 1");

    for (const position of [1, 2, 3]) {
      const m = await setup.match("WINNERS", 1, position);
      await callMatch(db, setup.admin.id, {
        tournamentId: setup.tournament.id,
        matchId: m.id,
        version: m.version,
      });
    }
    expect((await cardOf(event.slug, setup.tournament.id)).progress).toBe("Round 1 · 3 on now");
  });

  it("moves on with the Tournament, and is gone once it's Completed", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const setup = await tournamentIn(event.id, { format: "SINGLE_ELIMINATION", count: 4 });

    for (const position of [1, 2]) {
      const m = await setup.match("WINNERS", 1, position);
      await callMatch(db, setup.admin.id, {
        tournamentId: setup.tournament.id,
        matchId: m.id,
        version: m.version,
      });
    }
    expect((await cardOf(event.slug, setup.tournament.id)).progress).toBe("Semis · 2 on now");

    // Report the two Matches that were called (playStage only takes Ready ones), then play the rest.
    for (const position of [1, 2]) {
      const m = await setup.match("WINNERS", 1, position);
      await reportResult(db, setup.admin.id, {
        tournamentId: setup.tournament.id,
        matchId: m.id,
        version: m.version,
        scoreA: m.firstTo,
        scoreB: 0,
      });
    }
    await playStage(setup.tournament.id, 1, setup.admin.id);
    const done = await cardOf(event.slug, setup.tournament.id);
    expect(done.status).toBe("COMPLETED");
    expect(done.progress).toBeNull();
  });

  it("has no progress in Draft", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const setup = await tournamentIn(event.id, { format: "SINGLE_ELIMINATION", count: 4 });
    await db.tournament.update({ where: { id: setup.tournament.id }, data: { status: "DRAFT" } });

    expect((await cardOf(event.slug, setup.tournament.id)).progress).toBeNull();
  });
});

describe("a Completed Tournament's card", () => {
  it("lists its top 8 Placements, best first, ties sharing a number, and nothing below 8th", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const setup = await tournamentIn(event.id, { format: "SINGLE_ELIMINATION", count: 16, play: true });

    const card = await cardOf(event.slug, setup.tournament.id);

    // Participant A (the better Seed) wins every Match: Seed 1 wins, Seed 2 is second, and so on.
    expect(card.top8.map((p) => p.number)).toEqual([1, 2, 3, 3, 5, 5, 5, 5]);
    expect(card.top8.slice(0, 2).map((p) => p.entryName)).toEqual(["Player 1", "Player 2"]);
    expect(card.progress).toBeNull();
  });

  it("has an empty top 8 until the Tournament is Completed", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const setup = await tournamentIn(event.id, { format: "SINGLE_ELIMINATION", count: 4 });

    expect((await cardOf(event.slug, setup.tournament.id)).top8).toEqual([]);
  });

  it("is updated by a correction that reopens the Tournament: no top 8 while it's open again", async () => {
    const { event, admin } = await setUpEvent();
    await publishEvent(db, admin.id, { eventId: event.id });
    const setup = await tournamentIn(event.id, { format: "SINGLE_ELIMINATION", count: 2, play: true });
    expect((await cardOf(event.slug, setup.tournament.id)).top8).toHaveLength(2);

    // Stored Placements go when it reopens; here, as the Tournament does by itself.
    await db.placement.deleteMany({ where: { participant: { tournamentId: setup.tournament.id } } });
    await db.tournament.update({ where: { id: setup.tournament.id }, data: { status: "STARTED" } });

    expect((await cardOf(event.slug, setup.tournament.id)).top8).toEqual([]);
  });
});
