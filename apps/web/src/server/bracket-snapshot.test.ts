import { describe, expect, it } from "vitest";
import { snapshotRoundKey } from "@/lib/offline/types";
import { bracketSnapshot } from "./bracket-snapshot";
import { ForbiddenError, InvalidInputError } from "./errors";
import { reportResult } from "./matches";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import { setUpSeeded, setUpStartedStage } from "./testing/fixtures";

// The Bracket snapshot (ui-core spec §6.9) against the test database.

const twoPools = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Finals", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

describe("bracketSnapshot", () => {
  it("describes a started single elimination Tournament with Pools", async () => {
    const { tournament, organizer, participants, stageIds } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: twoPools,
    });
    const snap = (await bracketSnapshot(db, organizer.id, { tournamentId: tournament.id }))!;

    expect(snap.tournamentId).toBe(tournament.id);
    // Seeds entered in order: "Player 1" is Seed 1.
    expect(snap.seeds).toEqual(Object.fromEntries(participants.map((p, i) => [p.id, i + 1])));
    expect(snap.stages.map((s) => [s.id, s.number, s.status])).toEqual([
      [stageIds[0], 1, "STARTED"],
      [stageIds[1], 2, "DRAFT"],
    ]);
    const stored = await db.pool.findMany({ orderBy: { number: "asc" } });
    expect(snap.stages[0]!.poolIds).toHaveLength(2);
    expect(snap.stages[1]!.poolIds).toHaveLength(1);
    for (const poolId of snap.stages.flatMap((s) => s.poolIds)) {
      expect(stored.map((p) => p.id)).toContain(poolId);
    }

    // Only Stage 1 has Matches yet, in Bracket order, matching what is stored.
    const rows = await db.match.findMany({
      where: { tournamentId: tournament.id },
      orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
    });
    expect(snap.matches.map((m) => m.id)).toEqual(rows.map((r) => r.id));
    expect(snap.matches.length).toBeGreaterThan(0);
    expect(snap.running!.layout.matches.length).toBeGreaterThan(0);
    expect(snap.running!.dqFromTournament).toEqual([]);
  });

  it("carries the display data the offline queue and Match panel draw from", async () => {
    const { tournament, organizer, participants, stageIds } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 8,
      stages: twoPools,
    });
    const snap = (await bracketSnapshot(db, organizer.id, { tournamentId: tournament.id }))!;

    // Seeded Participants, with the Entry Name and Seed the queue row shows.
    expect(snap.participants).toHaveLength(8);
    const first = snap.participants.find((p) => p.id === participants[0]!.id)!;
    expect(first).toEqual({ id: participants[0]!.id, entryName: participants[0]!.entryName, seed: 1 });

    // Every Pool with its number, label and Stage.
    const storedPools = await db.pool.findMany({ where: { stage: { tournamentId: tournament.id } } });
    expect(snap.pools).toHaveLength(storedPools.length);
    for (const pool of snap.pools) {
      const row = storedPools.find((p) => p.id === pool.id)!;
      expect(pool).toMatchObject({ number: row.number, label: row.label, stageId: row.stageId });
    }
    expect(snap.pools.find((p) => p.stageId === stageIds[0])!.stageName).toBe("Pools");
    expect(snap.pools.find((p) => p.stageId === stageIds[1])!.stageName).toBe("Finals");

    // A name for every stored Match's Round, the server's own.
    for (const m of snap.matches) expect(snap.roundNames[snapshotRoundKey(m.side, m.round)]).toBeTruthy();
  });

  it("names the Grand Finals Reset Round even though no Match exists for it yet", async () => {
    const { tournament, organizer } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    const snap = (await bracketSnapshot(db, organizer.id, { tournamentId: tournament.id }))!;
    expect(snap.matches.some((m) => m.side === "GRAND_FINALS" && m.round === 2)).toBe(false);
    expect(snap.roundNames[snapshotRoundKey("GRAND_FINALS", 1)]).toBe("Grand Finals");
    expect(snap.roundNames[snapshotRoundKey("GRAND_FINALS", 2)]).toBeTruthy();
    expect(snap.roundNames[snapshotRoundKey("GRAND_FINALS", 2)]).not.toBe(
      snap.roundNames[snapshotRoundKey("GRAND_FINALS", 1)],
    );
  });

  it("describes a double elimination Tournament in Bracket order", async () => {
    const { tournament, organizer } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    const snap = (await bracketSnapshot(db, organizer.id, { tournamentId: tournament.id }))!;
    const order = { ROUND_ROBIN: 0, WINNERS: 1, LOSERS: 2, GRAND_FINALS: 3 };
    const keys = snap.matches.map((m) => [order[m.side], m.round, m.position]);
    expect(keys).toEqual([...keys].sort((a, b) => a[0]! - b[0]! || a[1]! - b[1]! || a[2]! - b[2]!));
    expect(new Set(snap.matches.map((m) => m.side))).toEqual(new Set(["WINNERS", "LOSERS", "GRAND_FINALS"]));
    expect(Object.keys(snap.seeds)).toHaveLength(8);
    expect(snap.running!.layout.matches).toHaveLength(snap.matches.length);
  });

  it("is null before Stage 1 starts", async () => {
    const { tournament, admin } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    expect(await bracketSnapshot(db, admin.id, { tournamentId: tournament.id })).toBeNull();
  });

  it("lets an Admin read it, and refuses non-staff and an unknown Tournament", async () => {
    const { tournament, admin, outsider } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    expect(await bracketSnapshot(db, admin.id, { tournamentId: tournament.id })).not.toBeNull();
    await expect(bracketSnapshot(db, outsider.id, { tournamentId: tournament.id })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // A missing Tournament is refused the same way, so the read doesn't reveal which ids exist.
    const missing = await rejectionOf(
      bracketSnapshot(db, outsider.id, { tournamentId: "00000000-0000-4000-8000-000000000000" }),
    );
    const notStaff = await rejectionOf(bracketSnapshot(db, outsider.id, { tournamentId: tournament.id }));
    expect(missing).toBeInstanceOf(ForbiddenError);
    expect(missing).toEqual(notStaff);
  });

  it("reflects a report with new versions, and survives a JSON round trip", async () => {
    const { tournament, organizer, match } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    const read = () => bracketSnapshot(db, organizer.id, { tournamentId: tournament.id });
    const before = (await read())!;
    const target = await match("WINNERS", 1, 1);
    await reportResult(db, organizer.id, {
      tournamentId: tournament.id,
      matchId: target.id,
      version: target.version,
      scoreA: 3,
      scoreB: 1,
    });
    const after = (await read())!;

    const was = before.matches.find((m) => m.id === target.id)!;
    const now = after.matches.find((m) => m.id === target.id)!;
    expect(now).toMatchObject({ status: "COMPLETED", outcome: "PLAYED", scoreA: 3, scoreB: 1 });
    expect(now.version).toBe(was.version + 1);
    expect(typeof now.reportedAt).toBe("string");
    // The winner's next Match was written too.
    expect(after.matches.filter((m, i) => m.version !== before.matches[i]!.version).length).toBeGreaterThan(
      1,
    );

    expect(JSON.parse(JSON.stringify(after))).toEqual(after);
  });
});

describe("bracketSnapshot input", () => {
  it("rejects a malformed Tournament id", async () => {
    const { organizer } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }],
    });
    for (const tournamentId of ["", { not: "" }, undefined, 3]) {
      await expect(bracketSnapshot(db, organizer.id, { tournamentId } as never)).rejects.toBeInstanceOf(
        InvalidInputError,
      );
    }
  });
});
