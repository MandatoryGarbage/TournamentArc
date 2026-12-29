import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "./errors";
import { publishEvent } from "./events";
import type { LiveUpdatePublisher } from "./live-updates";
import { addParticipant, removeParticipant } from "./participants";
import { dropEntry, editEntryName, registerForTournament, setRegistrationOpen } from "./self-registration";
import { startStage } from "./start-stage";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, enterParticipants, setUpEvent, setUpSeeded, setUpTournament } from "./testing/fixtures";
import { publishTournament, unpublishTournament } from "./tournaments";

const singleStage = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];

/** A publisher that keeps what it was given instead of sending it to Redis. */
function recordingPublisher() {
  const events: LiveUpdateEvent[] = [];
  const publisher: LiveUpdatePublisher = {
    publish: (batch) => {
      events.push(...batch);
      return Promise.resolve();
    },
  };
  return { publisher, events };
}

/** A Published Tournament in Draft with registration open. */
async function openTournament() {
  const setup = await setUpTournament();
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  await setRegistrationOpen(db, setup.admin.id, { tournamentId: setup.tournament.id, open: true });
  return setup;
}

const isOpen = async (tournamentId: string) =>
  (await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } })).registrationOpen;

describe("setRegistrationOpen", () => {
  it("is closed by default, and an Admin opens and closes it while Published and in Draft", async () => {
    const { tournament, admin } = await setUpTournament();
    expect(await isOpen(tournament.id)).toBe(false);
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    expect(await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true })).toEqual({
      registrationOpen: true,
    });
    expect(await isOpen(tournament.id)).toBe(true);
    // Setting it again changes nothing.
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true });
    expect(await isOpen(tournament.id)).toBe(true);

    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: false });
    expect(await isOpen(tournament.id)).toBe(false);
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true });
    expect(await isOpen(tournament.id)).toBe(true);
  });

  it("can't be opened while Unpublished", async () => {
    const { tournament, admin } = await setUpTournament();
    await expectRuleViolation(
      setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true }),
      "TOURNAMENT_NOT_PUBLISHED",
    );
    expect(await isOpen(tournament.id)).toBe(false);
  });

  it("is closed by unpublishing, and stays closed when published again", async () => {
    const { tournament, admin } = await openTournament();

    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(await isOpen(tournament.id)).toBe(false);

    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    expect(await isOpen(tournament.id)).toBe(false);
  });

  it("is closed for good by starting Stage 1", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true });

    await startStage(
      db,
      admin.id,
      { tournamentId: tournament.id, stageId: stageIds[0]! },
      recordingPublisher().publisher,
    );

    expect(await isOpen(tournament.id)).toBe(false);
    await expectRuleViolation(
      setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });

  it("is only for a standalone Tournament", async () => {
    const { event, admin: eventAdmin } = await setUpEvent();
    const { tournament, admin } = await setUpTournament({ eventId: event.id });
    await publishEvent(db, eventAdmin.id, { eventId: event.id });

    await expectRuleViolation(
      setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true }),
      "TOURNAMENT_NOT_STANDALONE",
    );
  });

  it("is for Admins only", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();
    for (const user of [organizer, outsider]) {
      await expect(
        setRegistrationOpen(db, user.id, { tournamentId: tournament.id, open: true }),
      ).rejects.toThrow(ForbiddenError);
    }
  });
});

describe("registerForTournament", () => {
  it("creates the User's Player, named after them and linked, and enters it under that name", async () => {
    const { tournament } = await openTournament();
    const user = await createUser("Alex Kim");
    const { publisher, events } = recordingPublisher();

    const { participant, playerCreated } = await registerForTournament(
      db,
      user.id,
      { tournamentId: tournament.id },
      publisher,
    );

    expect(playerCreated).toBe(true);
    const player = await db.player.findUniqueOrThrow({ where: { id: participant.playerId } });
    expect(player).toMatchObject({ name: "Alex Kim", userId: user.id });
    expect(participant).toMatchObject({ tournamentId: tournament.id, entryName: "Alex Kim", seed: 1 });
    expect(events).toEqual([{ type: "participants.changed", tournamentId: tournament.id }]);
  });

  it("reuses the Player on a second registration, with its own Entry Name", async () => {
    const first = await openTournament();
    const second = await openTournament();
    const user = await createUser("Alex Kim");

    const a = await registerForTournament(db, user.id, { tournamentId: first.tournament.id });
    const b = await registerForTournament(db, user.id, {
      tournamentId: second.tournament.id,
      entryName: "AK | Marth",
    });

    expect(b.playerCreated).toBe(false);
    expect(b.participant.playerId).toBe(a.participant.playerId);
    expect(b.participant.entryName).toBe("AK | Marth");
    expect(await db.player.count({ where: { userId: user.id } })).toBe(1);
  });

  it("never makes two Players for a User who registers twice at once", async () => {
    const [first, second] = await Promise.all([openTournament(), openTournament()]);
    const user = await createUser("Quick Fingers");

    await Promise.all([
      registerForTournament(db, user.id, { tournamentId: first.tournament.id }),
      registerForTournament(db, user.id, { tournamentId: second.tournament.id }),
    ]);

    expect(await db.player.count({ where: { userId: user.id } })).toBe(1);
    expect(await db.participant.count({ where: { player: { userId: user.id } } })).toBe(2);
  });

  it("gives each new Participant the next Seed after the last", async () => {
    const { tournament, admin } = await openTournament();
    const [a, b, c] = await Promise.all([createUser("A"), createUser("B"), createUser("C")]);
    const seeds = async () =>
      (
        await db.participant.findMany({ where: { tournamentId: tournament.id }, orderBy: { seed: "asc" } })
      ).map((p) => [p.entryName, p.seed]);

    await registerForTournament(db, a.id, { tournamentId: tournament.id });
    // An Admin adds one without a Seed: the next registration still goes after the last Seed.
    await addParticipant(
      db,
      admin.id,
      { tournamentId: tournament.id, player: { name: "Typed In" }, entryName: "Typed In" },
      recordingPublisher().publisher,
    );
    await registerForTournament(db, b.id, { tournamentId: tournament.id });
    await registerForTournament(db, c.id, { tournamentId: tournament.id });

    expect(await seeds()).toEqual([
      ["A", 1],
      ["B", 2],
      ["C", 3],
      ["Typed In", null],
    ]);
  });

  it("gives the next Seed after a drop closed the gap, with no duplicate", async () => {
    const { tournament } = await openTournament();
    const [a, b, c, d] = await Promise.all(["A", "B", "C", "D"].map((name) => createUser(name)));
    const entries = [];
    for (const user of [a!, b!, c!]) {
      entries.push(await registerForTournament(db, user.id, { tournamentId: tournament.id }));
    }

    await dropEntry(db, b!.id, { tournamentId: tournament.id, participantId: entries[1]!.participant.id });
    const { participant } = await registerForTournament(db, d!.id, { tournamentId: tournament.id });

    expect(participant.seed).toBe(3);
  });

  it("is refused while registration is closed, and once it's closed again", async () => {
    const { tournament, admin } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    const user = await createUser();

    await expectRuleViolation(
      registerForTournament(db, user.id, { tournamentId: tournament.id }),
      "REGISTRATION_CLOSED",
    );

    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true });
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: false });
    await expectRuleViolation(
      registerForTournament(db, user.id, { tournamentId: tournament.id }),
      "REGISTRATION_CLOSED",
    );
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(0);
  });

  it("is refused while Unpublished, as if the Tournament didn't exist", async () => {
    const { tournament, admin } = await openTournament();
    await unpublishTournament(db, admin.id, { tournamentId: tournament.id });
    const user = await createUser();

    await expect(registerForTournament(db, user.id, { tournamentId: tournament.id })).rejects.toThrow(
      NotFoundError,
    );
    // Even if the flag were somehow still set.
    await db.tournament.update({ where: { id: tournament.id }, data: { registrationOpen: true } });
    await expect(registerForTournament(db, user.id, { tournamentId: tournament.id })).rejects.toThrow(
      NotFoundError,
    );
  });

  it("is refused after Stage 1 has started", async () => {
    const { tournament, admin, stageIds } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: singleStage,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true });
    await startStage(
      db,
      admin.id,
      { tournamentId: tournament.id, stageId: stageIds[0]! },
      recordingPublisher().publisher,
    );
    const user = await createUser();

    await expectRuleViolation(
      registerForTournament(db, user.id, { tournamentId: tournament.id }),
      "REGISTRATION_CLOSED",
    );
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(4);
  });

  it("is refused when the Player is already entered", async () => {
    const { tournament } = await openTournament();
    const user = await createUser();
    await registerForTournament(db, user.id, { tournamentId: tournament.id });

    await expectRuleViolation(
      registerForTournament(db, user.id, { tournamentId: tournament.id, entryName: "Again" }),
      "PLAYER_ALREADY_PARTICIPANT",
    );
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(1);
  });

  it("is refused for an unknown Tournament, and for a blank Entry Name", async () => {
    const { tournament } = await openTournament();
    const user = await createUser();

    await expect(registerForTournament(db, user.id, { tournamentId: "missing" })).rejects.toThrow(
      NotFoundError,
    );
    await expect(
      registerForTournament(db, user.id, { tournamentId: tournament.id, entryName: "  " }),
    ).rejects.toThrow("Invalid input");
  });
});

describe("the Player's own entry", () => {
  async function registered(entryName?: string) {
    const setup = await openTournament();
    const user = await createUser("Alex Kim");
    const { participant } = await registerForTournament(db, user.id, {
      tournamentId: setup.tournament.id,
      entryName,
    });
    return { ...setup, user, participant };
  }

  it("lets the Player change the Entry Name, even after registration has closed", async () => {
    const { tournament, admin, user, participant } = await registered();
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: false });
    const { publisher, events } = recordingPublisher();

    const edited = await editEntryName(
      db,
      user.id,
      { tournamentId: tournament.id, participantId: participant.id, entryName: "AK | Marth" },
      publisher,
    );

    expect(edited).toMatchObject({ entryName: "AK | Marth", seed: 1 });
    expect(events).toEqual([{ type: "participants.changed", tournamentId: tournament.id }]);
  });

  it("lets the Player drop out, which removes the Participant and keeps the Player", async () => {
    const { tournament, user, participant } = await registered();
    const { publisher, events } = recordingPublisher();

    await dropEntry(db, user.id, { tournamentId: tournament.id, participantId: participant.id }, publisher);

    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(0);
    expect(await db.player.findUnique({ where: { userId: user.id } })).not.toBeNull();
    expect(events).toEqual([{ type: "participants.changed", tournamentId: tournament.id }]);
    // They can register again while it's open.
    await registerForTournament(db, user.id, { tournamentId: tournament.id });
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(1);
  });

  it("lets nobody else change or drop it, not even the Tournament's Admin", async () => {
    const { tournament, admin, organizer, outsider, participant } = await registered();
    const rival = await createUser("Rival");
    await registerForTournament(db, rival.id, { tournamentId: tournament.id });

    for (const user of [rival, admin, organizer, outsider]) {
      const input = { tournamentId: tournament.id, participantId: participant.id };
      await expect(editEntryName(db, user.id, { ...input, entryName: "Mine now" })).rejects.toThrow(
        NotFoundError,
      );
      await expect(dropEntry(db, user.id, input)).rejects.toThrow(NotFoundError);
    }
    expect(await db.participant.findUniqueOrThrow({ where: { id: participant.id } })).toMatchObject({
      entryName: "Alex Kim",
    });
  });

  it("can't reach a Participant through another Tournament's id", async () => {
    const { user, participant } = await registered();
    const other = await setUpTournament();

    await expect(
      dropEntry(db, user.id, { tournamentId: other.tournament.id, participantId: participant.id }),
    ).rejects.toThrow(NotFoundError);
  });

  it("can't touch an entry an Admin typed in, which has no User", async () => {
    const { tournament, admin } = await openTournament();
    const user = await createUser();
    const { participant } = await addParticipant(
      db,
      admin.id,
      { tournamentId: tournament.id, player: { name: user.name }, entryName: "Typed" },
      recordingPublisher().publisher,
    );

    await expect(
      dropEntry(db, user.id, { tournamentId: tournament.id, participantId: participant.id }),
    ).rejects.toThrow(NotFoundError);
  });

  it("can't be changed or dropped once the Tournament has started", async () => {
    const setup = await setUpSeeded({ format: "SINGLE_ELIMINATION", count: 3, stages: singleStage });
    const { tournament, admin, stageIds } = setup;
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    await setRegistrationOpen(db, admin.id, { tournamentId: tournament.id, open: true });
    const user = await createUser();
    const { participant } = await registerForTournament(db, user.id, { tournamentId: tournament.id });
    // Three seeded Participants and the new one at Seed 4: Stage 1 can start.
    await startStage(
      db,
      admin.id,
      { tournamentId: tournament.id, stageId: stageIds[0]! },
      recordingPublisher().publisher,
    );

    await expectRuleViolation(
      editEntryName(db, user.id, {
        tournamentId: tournament.id,
        participantId: participant.id,
        entryName: "Late",
      }),
      "TOURNAMENT_NOT_DRAFT",
    );
    await expectRuleViolation(
      dropEntry(db, user.id, { tournamentId: tournament.id, participantId: participant.id }),
      "TOURNAMENT_NOT_DRAFT",
    );
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(4);
  });
});

describe("an Admin adding and removing Participants", () => {
  it("sends the same live-update event as a Player registering", async () => {
    const { tournament, admin } = await setUpTournament();
    const [participant] = await enterParticipants(tournament.id, 1);
    const { publisher, events } = recordingPublisher();

    await addParticipant(
      db,
      admin.id,
      { tournamentId: tournament.id, player: { name: "New" }, entryName: "New" },
      publisher,
    );
    await removeParticipant(
      db,
      admin.id,
      { tournamentId: tournament.id, participantId: participant!.id },
      publisher,
    );

    expect(events).toEqual([
      { type: "participants.changed", tournamentId: tournament.id },
      { type: "participants.changed", tournamentId: tournament.id },
    ]);
  });
});

it("a User can have only one Player", async () => {
  const user = await createUser();
  await db.player.create({ data: { name: "One", userId: user.id } });
  await expect(db.player.create({ data: { name: "Two", userId: user.id } })).rejects.toThrow();
  // Players an Admin typed in have no User, and there can be any number of them.
  await db.player.createMany({ data: [{ name: "A" }, { name: "B" }] });
});
