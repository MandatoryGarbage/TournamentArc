import { describe, expect, it } from "vitest";
import { ForbiddenError } from "./errors";
import { previewBracket, type BracketPreview } from "./preview";
import { setSeeds } from "./seeds";
import { defineStages } from "./stages";
import { db } from "./testing/db";
import { enterParticipants, removeStages, setTournamentStatus, setUpTournament } from "./testing/fixtures";

type OkPreview = Extract<BracketPreview, { status: "ok" }>;

function expectOk(preview: BracketPreview): OkPreview {
  expect(preview.status).toBe("ok");
  return preview as OkPreview;
}

/** Entry Names in each first-Stage Pool, top Seed first. */
function poolNames(preview: OkPreview): string[][] {
  return preview.stages[0]!.pools.map((pool) => pool.participantsInPool!.map((p) => p.entryName));
}

describe("previewBracket", () => {
  it("shows Pool membership, which changes when Seeds change", async () => {
    // Single Elimination, 8 Participants in 2 Pools of 4, Top 4. The standard seed order puts
    // Seeds 1, 4, 5 and 8 in Pool 1 and Seeds 2, 3, 6 and 7 in Pool 2.
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    const participants = await enterParticipants(tournament.id, 8);
    const ids = participants.map((p) => p.id);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    await setSeeds(db, admin.id, { tournamentId: tournament.id, participantIds: ids });

    const before = expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));
    expect(poolNames(before)).toEqual([
      ["Player 1", "Player 4", "Player 5", "Player 8"],
      ["Player 2", "Player 3", "Player 6", "Player 7"],
    ]);

    // Swapping Seeds 1 and 2 moves each of them to the other Pool.
    await setSeeds(db, admin.id, {
      tournamentId: tournament.id,
      participantIds: [ids[1]!, ids[0]!, ...ids.slice(2)],
    });

    const after = expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));
    expect(poolNames(after)).toEqual([
      ["Player 2", "Player 4", "Player 5", "Player 8"],
      ["Player 1", "Player 3", "Player 6", "Player 7"],
    ]);
    expect(after.participants.slice(0, 2).map((p) => [p.seed, p.entryName])).toEqual([
      [1, "Player 2"],
      [2, "Player 1"],
    ]);
  });

  it("names the stored Stages and Pools, with only the first Stage's Pools filled in", async () => {
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    await enterParticipants(tournament.id, 8);
    const { stages } = await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    const preview = expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));

    expect(preview.stages.map((s) => [s.stageId, s.name, s.pools.map((p) => p.poolId)])).toEqual(
      stages.map((s) => [s.id, s.name, s.pools.map((p) => p.id)]),
    );
    expect(preview.stages[1]!.pools).toEqual([
      expect.objectContaining({ pool: 1, participantsInPool: null, byes: null, qualifiers: null }),
    ]);
    expect(preview.stages[0]!.pools.map((p) => p.qualifiers)).toEqual([
      { winners: 2, losers: 0 },
      { winners: 2, losers: 0 },
    ]);
  });

  it("shows the Byes in each Pool", async () => {
    // 6 Participants fill 6 of 8 Bracket slots: Seeds 1 and 2 face Byes, one in each Pool.
    const { tournament, admin } = await setUpTournament({ format: "SINGLE_ELIMINATION" });
    await enterParticipants(tournament.id, 6);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 2, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 2", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    const preview = expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));

    expect(preview.stages[0]!.pools.map((p) => [p.participants, p.byes])).toEqual([
      [3, 1],
      [3, 1],
    ]);
    expect(preview.layout.bracket.slots.filter((s) => s === null)).toHaveLength(2);
  });

  it("places unseeded Participants after the seeded ones, marked unseeded", async () => {
    const { tournament, admin } = await setUpTournament();
    const [a, b, c, d] = await enterParticipants(tournament.id, 4);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await db.participant.update({ where: { id: c!.id }, data: { seed: 5 } });
    await db.participant.update({ where: { id: a!.id }, data: { seed: 9 } });

    const preview = expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));

    // Rows inserted together share a creation time, so the unseeded ones are then ordered by id.
    const [first, second] = [b!.id, d!.id].sort();
    expect(preview.participants.map((p) => [p.participantId, p.seed, p.seeded])).toEqual([
      [c!.id, 5, true],
      [a!.id, 9, true],
      [first, 10, false],
      [second, 11, false],
    ]);
    expect(preview.stages[0]!.pools[0]!.participantsInPool).toHaveLength(4);
  });

  it("returns the warnings for the current Participants, apart from any blocked problems", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 12);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Bracket", cut: 8, poolCount: 1, defaultFirstTo: 2 },
        { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });

    const preview = expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));

    expect(preview.warnings).toEqual([expect.objectContaining({ code: "poolUnderTwiceQualifiers" })]);
  });

  it("returns the blocked problems instead of a layout", async () => {
    const { tournament, admin } = await setUpTournament();
    await removeStages(tournament.id);
    await enterParticipants(tournament.id, 3);

    const noStages = await previewBracket(db, admin.id, { tournamentId: tournament.id });
    expect(noStages).toMatchObject({
      status: "blocked",
      blocked: [expect.objectContaining({ code: "noStages" })],
      warnings: [],
    });
    expect(noStages.participants).toHaveLength(3);

    // Stages planned for more Participants than are entered so far.
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [
        { name: "Pools", cut: 8, poolCount: 2, defaultFirstTo: 2 },
        { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
      ],
    });
    expect(await previewBracket(db, admin.id, { tournamentId: tournament.id })).toMatchObject({
      status: "blocked",
      blocked: [expect.objectContaining({ code: "cutTooLarge", stage: 1 })],
    });
  });

  it("rejects Organizers", async () => {
    const { tournament, organizer } = await setUpTournament();

    await expect(previewBracket(db, organizer.id, { tournamentId: tournament.id })).rejects.toThrow(
      ForbiddenError,
    );
  });

  it("still works once the Tournament has started, since it only reads", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 2);
    await defineStages(db, admin.id, {
      tournamentId: tournament.id,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await setTournamentStatus(tournament.id, "STARTED");

    expectOk(await previewBracket(db, admin.id, { tournamentId: tournament.id }));
  });
});
