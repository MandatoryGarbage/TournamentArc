import { describe, expect, it } from "vitest";
import { ForbiddenError, NotFoundError } from "./errors";
import { addParticipant, editParticipant, removeParticipant } from "./participants";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { createPlayer, setTournamentStatus, setUpTournament } from "./testing/fixtures";

describe("addParticipant", () => {
  it("creates a new Player when the Admin types a name", async () => {
    const { tournament, admin } = await setUpTournament();

    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex Kim" },
      entryName: "AK",
    });

    expect(participant).toMatchObject({ tournamentId: tournament.id, entryName: "AK", seed: null });
    const player = await db.player.findUniqueOrThrow({ where: { id: participant.playerId } });
    expect(player).toMatchObject({ name: "Alex Kim", userId: null });
  });

  it("enters an existing Player, who can use a different Entry Name in each Tournament", async () => {
    const [first, second] = await Promise.all([setUpTournament(), setUpTournament()]);
    const player = await createPlayer("Alex Kim");

    const a = await addParticipant(db, first.admin.id, {
      tournamentId: first.tournament.id,
      player: { playerId: player.id },
      entryName: "AK",
    });
    const b = await addParticipant(db, second.admin.id, {
      tournamentId: second.tournament.id,
      player: { playerId: player.id },
      entryName: "AK | Marth",
    });

    expect([a.playerId, b.playerId]).toEqual([player.id, player.id]);
    expect([a.entryName, b.entryName]).toEqual(["AK", "AK | Marth"]);
  });

  it("rejects a Player who is already a Participant in the Tournament", async () => {
    const { tournament, admin } = await setUpTournament();
    const player = await createPlayer();
    await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { playerId: player.id },
      entryName: "One",
    });

    await expectRuleViolation(
      addParticipant(db, admin.id, {
        tournamentId: tournament.id,
        player: { playerId: player.id },
        entryName: "Two",
      }),
      "PLAYER_ALREADY_PARTICIPANT",
    );
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(1);
  });

  it("rejects an unknown Player", async () => {
    const { tournament, admin } = await setUpTournament();
    await expect(
      addParticipant(db, admin.id, {
        tournamentId: tournament.id,
        player: { playerId: "missing" },
        entryName: "X",
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it("rejects Organizers and Users who aren't staff", async () => {
    const { tournament, organizer, outsider } = await setUpTournament();

    for (const actor of [organizer, outsider]) {
      await expect(
        addParticipant(db, actor.id, {
          tournamentId: tournament.id,
          player: { name: "Alex" },
          entryName: "Alex",
        }),
      ).rejects.toThrow(ForbiddenError);
    }
    expect(await db.participant.count({ where: { tournamentId: tournament.id } })).toBe(0);
  });

  it("is rejected once the Tournament has started, without creating a Player", async () => {
    const { tournament, admin } = await setUpTournament();
    await setTournamentStatus(tournament.id, "STARTED");
    const name = `Late ${tournament.id}`;

    await expectRuleViolation(
      addParticipant(db, admin.id, { tournamentId: tournament.id, player: { name }, entryName: "Late" }),
      "TOURNAMENT_NOT_DRAFT",
    );
    expect(await db.player.count({ where: { name } })).toBe(0);
  });
});

describe("editParticipant", () => {
  it("lets an Admin change the Entry Name while the Tournament is in Draft", async () => {
    const { tournament, admin } = await setUpTournament();
    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex" },
      entryName: "Old",
    });

    const edited = await editParticipant(db, admin.id, {
      tournamentId: tournament.id,
      participantId: participant.id,
      entryName: "New",
    });

    expect(edited).toMatchObject({ id: participant.id, entryName: "New", playerId: participant.playerId });
  });

  it("rejects Organizers", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex" },
      entryName: "Old",
    });

    await expect(
      editParticipant(db, organizer.id, {
        tournamentId: tournament.id,
        participantId: participant.id,
        entryName: "New",
      }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("is rejected once the Tournament has started", async () => {
    const { tournament, admin } = await setUpTournament();
    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex" },
      entryName: "Old",
    });
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(
      editParticipant(db, admin.id, {
        tournamentId: tournament.id,
        participantId: participant.id,
        entryName: "New",
      }),
      "TOURNAMENT_NOT_DRAFT",
    );
    expect((await db.participant.findUniqueOrThrow({ where: { id: participant.id } })).entryName).toBe("Old");
  });

  it("can't reach a Participant in another Tournament", async () => {
    const [mine, theirs] = await Promise.all([setUpTournament(), setUpTournament()]);
    const participant = await addParticipant(db, theirs.admin.id, {
      tournamentId: theirs.tournament.id,
      player: { name: "Alex" },
      entryName: "Theirs",
    });

    await expect(
      editParticipant(db, mine.admin.id, {
        tournamentId: mine.tournament.id,
        participantId: participant.id,
        entryName: "Mine",
      }),
    ).rejects.toThrow(NotFoundError);
  });
});

describe("removeParticipant", () => {
  it("lets an Admin remove a Participant while in Draft, keeping the Player", async () => {
    const { tournament, admin } = await setUpTournament();
    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex" },
      entryName: "Alex",
    });

    await removeParticipant(db, admin.id, { tournamentId: tournament.id, participantId: participant.id });

    expect(await db.participant.findUnique({ where: { id: participant.id } })).toBeNull();
    expect(await db.player.findUnique({ where: { id: participant.playerId } })).not.toBeNull();
  });

  it("rejects Organizers", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex" },
      entryName: "Alex",
    });

    await expect(
      removeParticipant(db, organizer.id, { tournamentId: tournament.id, participantId: participant.id }),
    ).rejects.toThrow(ForbiddenError);
    expect(await db.participant.findUnique({ where: { id: participant.id } })).not.toBeNull();
  });

  it("is rejected once the Tournament has started", async () => {
    const { tournament, admin } = await setUpTournament();
    const participant = await addParticipant(db, admin.id, {
      tournamentId: tournament.id,
      player: { name: "Alex" },
      entryName: "Alex",
    });
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(
      removeParticipant(db, admin.id, { tournamentId: tournament.id, participantId: participant.id }),
      "TOURNAMENT_NOT_DRAFT",
    );
    expect(await db.participant.findUnique({ where: { id: participant.id } })).not.toBeNull();
  });
});
