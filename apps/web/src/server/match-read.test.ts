import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidInputError } from "./errors";
import { readMatch } from "./match-read";
import { db } from "./testing/db";
import { createUser, setUpStartedStage } from "./testing/fixtures";

// Offline reporting's read of one Match (ui-core spec §6.9) against the test database.

async function setUp() {
  const started = await setUpStartedStage({
    format: "SINGLE_ELIMINATION",
    count: 8,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
  });
  return { ...started, target: await started.match("WINNERS", 1, 1) };
}

describe("readMatch", () => {
  it("returns the Match, null for an unknown one or one of another Tournament", async () => {
    const { tournament, organizer, target } = await setUp();
    expect(
      await readMatch(db, organizer.id, { tournamentId: tournament.id, matchId: target.id }),
    ).toMatchObject({ id: target.id, version: target.version });
    expect(
      await readMatch(db, organizer.id, {
        tournamentId: tournament.id,
        matchId: "00000000-0000-4000-8000-000000000000",
      }),
    ).toBeNull();

    const other = await setUp();
    expect(
      await readMatch(db, organizer.id, { tournamentId: tournament.id, matchId: other.target.id }),
    ).toBeNull();
  });

  it("refuses someone who isn't Staff, and a Tournament that doesn't exist", async () => {
    const { tournament, target } = await setUp();
    const outsider = await createUser("Outsider");
    await expect(
      readMatch(db, outsider.id, { tournamentId: tournament.id, matchId: target.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      readMatch(db, outsider.id, { tournamentId: "missing", matchId: target.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("rejects malformed ids: an object that would be a Prisma filter, and an empty string", async () => {
    const { tournament, organizer, target } = await setUp();
    for (const matchId of [{ not: "" }, "", undefined]) {
      await expect(
        readMatch(db, organizer.id, { tournamentId: tournament.id, matchId } as never),
      ).rejects.toBeInstanceOf(InvalidInputError);
    }
    for (const tournamentId of [{ not: "" }, ""]) {
      await expect(
        readMatch(db, organizer.id, { tournamentId, matchId: target.id } as never),
      ).rejects.toBeInstanceOf(InvalidInputError);
    }
  });
});
