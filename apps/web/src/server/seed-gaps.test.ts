import { describe, expect, it } from "vitest";
import { removeNotCheckedIn } from "./check-in";
import { removeParticipant } from "./participants";
import { previewBracket } from "./preview";
import { dropEntry } from "./self-registration";
import { setSeeds } from "./seeds";
import { startStage } from "./start-stage";
import { expectRuleViolation } from "./testing/assertions";
import { db } from "./testing/db";
import { createUser, describeMatches, setTournamentStatus, setUpSeeded } from "./testing/fixtures";

// #332: removing Participants in Draft closes the gap, so the seeded ones are always 1..N.

const stages = [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }];
const seeded = (count: number) => setUpSeeded({ format: "SINGLE_ELIMINATION", count, stages });

async function seeds(tournamentId: string): Promise<[string, number | null][]> {
  const participants = await db.participant.findMany({
    where: { tournamentId },
    orderBy: [{ seed: "asc" }, { entryName: "asc" }],
  });
  return participants.map((p) => [p.entryName, p.seed]);
}

describe("Seeds after removing Participants", () => {
  it("closes the gap when an Admin removes one", async () => {
    const { tournament, admin, participants } = await seeded(4);

    await removeParticipant(db, admin.id, {
      tournamentId: tournament.id,
      participantId: participants[1]!.id,
    });

    expect(await seeds(tournament.id)).toEqual([
      ["Player 1", 1],
      ["Player 3", 2],
      ["Player 4", 3],
    ]);
  });

  it("closes the gap when a Player drops their own entry", async () => {
    const { tournament, participants } = await seeded(4);
    const user = await createUser();
    await db.player.update({ where: { id: participants[1]!.playerId }, data: { userId: user.id } });

    await dropEntry(db, user.id, { tournamentId: tournament.id, participantId: participants[1]!.id });

    expect(await seeds(tournament.id)).toEqual([
      ["Player 1", 1],
      ["Player 3", 2],
      ["Player 4", 3],
    ]);
  });

  it("closes several gaps when those not checked in are removed", async () => {
    const { tournament, admin, participants } = await seeded(6);
    await db.tournament.update({ where: { id: tournament.id }, data: { checkInEnabled: true } });
    await db.participant.updateMany({
      where: { id: { in: [1, 3, 5].map((i) => participants[i]!.id) } },
      data: { checkedInAt: new Date() },
    });

    await removeNotCheckedIn(db, admin.id, { tournamentId: tournament.id });

    expect(await seeds(tournament.id)).toEqual([
      ["Player 2", 1],
      ["Player 4", 2],
      ["Player 6", 3],
    ]);
  });

  it("shifts many Seeds at once when their rows are stored out of Seed order", async () => {
    const { tournament, admin, participants } = await seeded(6);
    const reversed = participants.map((p) => p.id).reverse();
    await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: reversed });

    await removeParticipant(db, admin.id, { tournamentId: tournament.id, participantId: reversed[0]! });

    expect(await seeds(tournament.id)).toEqual([
      ["Player 5", 1],
      ["Player 4", 2],
      ["Player 3", 3],
      ["Player 2", 4],
      ["Player 1", 5],
    ]);
  });

  it("leaves unseeded Participants unseeded", async () => {
    const { tournament, admin, participants } = await seeded(3);
    await db.participant.update({ where: { id: participants[2]!.id }, data: { seed: null } });

    await removeParticipant(db, admin.id, {
      tournamentId: tournament.id,
      participantId: participants[0]!.id,
    });

    expect(await seeds(tournament.id)).toEqual([
      ["Player 2", 1],
      ["Player 3", null],
    ]);
  });

  it("handles removing the last Seed, then the only Participant", async () => {
    const { tournament, admin, participants } = await seeded(2);

    await removeParticipant(db, admin.id, {
      tournamentId: tournament.id,
      participantId: participants[1]!.id,
    });
    expect(await seeds(tournament.id)).toEqual([["Player 1", 1]]);

    await removeParticipant(db, admin.id, {
      tournamentId: tournament.id,
      participantId: participants[0]!.id,
    });
    expect(await seeds(tournament.id)).toEqual([]);
  });

  it("projects and starts the same Bracket as a Tournament that never had a gap", async () => {
    const gapped = await seeded(5);
    const never = await seeded(4);
    await removeParticipant(db, gapped.admin.id, {
      tournamentId: gapped.tournament.id,
      participantId: gapped.participants[1]!.id,
    });
    // Player 1, 3, 4, 5 in one and 1, 2, 3, 4 in the other: give them the same names.
    for (const [i, name] of ["Player 1", "Player 2", "Player 3", "Player 4"].entries()) {
      const id = gapped.participants.filter((_, j) => j !== 1)[i]!.id;
      await db.participant.update({ where: { id }, data: { entryName: name } });
    }
    const projected = async (t: typeof never) => {
      const preview = await previewBracket(db, t.admin.id, { tournamentId: t.tournament.id });
      return JSON.stringify(preview, (key, value: unknown) => (/id$/i.test(key) ? undefined : value));
    };
    expect(await projected(gapped)).toEqual(await projected(never));

    for (const t of [gapped, never]) {
      await startStage(db, t.admin.id, { tournamentId: t.tournament.id, stageId: t.stageIds[0]! });
    }
    expect(await describeMatches(gapped.tournament.id)).toEqual(await describeMatches(never.tournament.id));
  });

  it("never renumbers a Started Tournament", async () => {
    const { tournament, admin, participants } = await seeded(3);
    await setTournamentStatus(tournament.id, "STARTED");

    await expectRuleViolation(
      removeParticipant(db, admin.id, { tournamentId: tournament.id, participantId: participants[0]!.id }),
      "TOURNAMENT_NOT_DRAFT",
    );

    expect((await seeds(tournament.id)).map(([, s]) => s)).toEqual([1, 2, 3]);
  });
});
