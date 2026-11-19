import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidInputError } from "./errors";
import { setSeeds, shuffleSeeds } from "./seeds";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { enterParticipants, setTournamentStatus, setUpTournament } from "./testing/fixtures";

async function seedOrder(tournamentId: string): Promise<(string | null)[]> {
  const participants = await db.participant.findMany({ where: { tournamentId }, orderBy: { seed: "asc" } });
  return participants.map((p) => (p.seed === null ? null : p.id));
}

describe("setSeeds", () => {
  it("gives Seeds 1, 2, 3… in the order given", async () => {
    const { tournament, admin } = await setUpTournament();
    const [a, b, c] = await enterParticipants(tournament.id, 3);

    const seeded = await setSeeds(db, admin.id, {
      tournamentId: tournament.id,
      participantIds: [c!.id, a!.id, b!.id],
    });

    expect(seeded.map((p) => [p.id, p.seed])).toEqual([
      [c!.id, 1],
      [a!.id, 2],
      [b!.id, 3],
    ]);
  });

  it("reorders Seeds that are already set", async () => {
    const { tournament, admin } = await setUpTournament();
    const ids = (await enterParticipants(tournament.id, 4)).map((p) => p.id);
    await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: ids });

    const reversed = [...ids].reverse();
    await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: reversed });

    expect(await seedOrder(tournament.id)).toEqual(reversed);
  });

  it("rejects an order that leaves out a Participant or names one from another Tournament", async () => {
    const [mine, theirs] = await Promise.all([setUpTournament(), setUpTournament()]);
    const ids = (await enterParticipants(mine.tournament.id, 3)).map((p) => p.id);
    const [stranger] = await enterParticipants(theirs.tournament.id, 1);

    for (const participantIds of [
      ids.slice(0, 2),
      [...ids.slice(0, 2), stranger!.id],
      [...ids, stranger!.id],
    ]) {
      await expectRuleViolation(
        setSeeds(db, mine.admin.id, { tournamentId: mine.tournament.id, participantIds }),
        "SEEDS_INCOMPLETE",
      );
    }
    expect(await seedOrder(mine.tournament.id)).toEqual([null, null, null]);
    expect(await seedOrder(theirs.tournament.id)).toEqual([null]);
  });

  it("rejects a Participant listed twice", async () => {
    const { tournament, admin } = await setUpTournament();
    const [a, b] = await enterParticipants(tournament.id, 2);

    await expect(
      setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: [a!.id, b!.id, a!.id] }),
    ).rejects.toThrow(InvalidInputError);
  });

  it("rejects Organizers", async () => {
    const { tournament, organizer } = await setUpTournament();
    const ids = (await enterParticipants(tournament.id, 2)).map((p) => p.id);

    await expect(
      setSeeds(db, organizer.id, { tournamentId: tournament.id, participantIds: ids }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("is rejected once the Tournament has started", async () => {
    const { tournament, admin } = await setUpTournament();
    const ids = (await enterParticipants(tournament.id, 2)).map((p) => p.id);
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(
      setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: ids }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });
});

describe("shuffleSeeds", () => {
  it("gives every Participant a Seed in a random order", async () => {
    const { tournament, admin } = await setUpTournament();
    const participants = await enterParticipants(tournament.id, 5);
    // Always picks the first remaining item, which rotates the list by one.
    const seeded = await shuffleSeeds(db, admin.id, { tournamentId: tournament.id }, () => 0);

    expect(seeded.map((p) => p.seed)).toEqual([1, 2, 3, 4, 5]);
    expect(new Set(seeded.map((p) => p.id))).toEqual(new Set(participants.map((p) => p.id)));
    expect(await seedOrder(tournament.id)).toEqual(seeded.map((p) => p.id));
  });

  it("produces different orders for different random numbers", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 6);

    const low = await shuffleSeeds(db, admin.id, { tournamentId: tournament.id }, () => 0);
    const high = await shuffleSeeds(db, admin.id, { tournamentId: tournament.id }, () => 0.999);

    expect(high.map((p) => p.id)).not.toEqual(low.map((p) => p.id));
  });

  it("rejects Organizers, and is rejected once the Tournament has started", async () => {
    const { tournament, admin, organizer } = await setUpTournament();
    await enterParticipants(tournament.id, 2);

    await expect(shuffleSeeds(db, organizer.id, { tournamentId: tournament.id })).rejects.toThrow(
      ForbiddenError,
    );
    await setTournamentStatus(tournament.id, "STARTED");
    await expectRuleViolation(
      shuffleSeeds(db, admin.id, { tournamentId: tournament.id }),
      "TOURNAMENT_NOT_DRAFT",
    );
  });
});
