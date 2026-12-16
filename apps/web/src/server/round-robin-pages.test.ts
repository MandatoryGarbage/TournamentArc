import { bracketAt, roundRobinAt } from "@/lib/page-segments";
import { describe, expect, it } from "vitest";
import { callMatch, reportResult } from "./matches";
import { readCard } from "./og-card";
import { renderCard } from "./og/render";
import { setSeeds } from "./seeds";
import { startStage } from "./start-stage";
import { db } from "./testing/db";
import { enterParticipants, setUpTournament } from "./testing/fixtures";
import { tournamentPage } from "./tournament-page";
import { progressOf, progressSelect } from "./tournament-progress";
import { publishTournament } from "./tournaments";

// The round robin pages' reads (docs/specs/round-robin.md §7, #270): the Tournament page read's
// round robin data, the link-preview card and the progress line.

async function pool(count: number, start = true) {
  const setup = await setUpTournament({ format: "ROUND_ROBIN" });
  const participants = await enterParticipants(setup.tournament.id, count);
  await setSeeds(db, setup.admin.id, {
    tournamentId: setup.tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  await publishTournament(db, setup.admin.id, { tournamentId: setup.tournament.id });
  const [stage] = await db.stage.findMany({ where: { tournamentId: setup.tournament.id } });
  if (start) {
    await startStage(db, setup.admin.id, { tournamentId: setup.tournament.id, stageId: stage!.id });
  }
  const tournamentId = setup.tournament.id;
  const matches = () =>
    db.match.findMany({
      where: { tournamentId },
      include: { participantA: true, participantB: true },
      orderBy: [{ round: "asc" }, { position: "asc" }],
    });
  const between = async (a: number, b: number) => {
    const want = [`Player ${a}`, `Player ${b}`].sort().join();
    return (await matches()).find(
      (m) => [m.participantA!.entryName, m.participantB!.entryName].sort().join() === want,
    )!;
  };
  /** Player `a` beats `b` 2–`loserGames`. */
  const win = async (a: number, b: number, loserGames = 0) => {
    const m = await between(a, b);
    const aIsA = m.participantA!.entryName === `Player ${a}`;
    return reportResult(db, setup.admin.id, {
      tournamentId,
      matchId: m.id,
      version: m.version,
      scoreA: aIsA ? m.firstTo : loserGames,
      scoreB: aIsA ? loserGames : m.firstTo,
    });
  };
  return { ...setup, tournamentId, matches, between, win, slug: setup.tournament.slug };
}

describe("the Tournament page read of a round robin Tournament", () => {
  it("in Draft gives the Pool and its schedule from the Seeds, with no Matches", async () => {
    const p = await pool(4, false);
    const page = await tournamentPage(db, null, { slug: p.slug });
    expect(roundRobinAt(page)).not.toBeNull();
    expect(roundRobinAt(page)!.matches).toEqual([]);
    expect(roundRobinAt(page)!.stage.pools).toEqual([[1, 2, 3, 4]]);
    expect(roundRobinAt(page)!.participants.map((x) => x.entryName)).toEqual([
      "Player 1",
      "Player 2",
      "Player 3",
      "Player 4",
    ]);
    expect(page.blocked).toEqual([]);
  });

  it("in Draft with too few Participants explains instead of laying the Pool out", async () => {
    const p = await pool(2, false);
    const page = await tournamentPage(db, null, { slug: p.slug });
    expect(roundRobinAt(page)).toBeNull();
    expect(page.blocked.length).toBeGreaterThan(0);
  });

  it("once started carries every Match with its id and version, and the Pool's completion", async () => {
    const p = await pool(3);
    await p.win(1, 2);
    const page = await tournamentPage(db, null, { slug: p.slug });
    expect(roundRobinAt(page)!.matches).toHaveLength(3);
    const done = roundRobinAt(page)!.matches.filter((m) => m.status === "completed");
    expect(done).toHaveLength(1);
    expect(done[0]!.matchId).toEqual(expect.any(String));
    expect(page.stages[0]!.pools[0]!.complete).toBe(false);
    expect(page.placements).toEqual([]);

    await p.win(1, 3);
    await p.win(2, 3);
    const after = await tournamentPage(db, null, { slug: p.slug });
    expect(after.stages[0]!.pools[0]!.complete).toBe(true);
    expect(after.placements.map((x) => x.entryName)).toEqual(["Player 1", "Player 2", "Player 3"]);
  });
});

describe("the link-preview card of a round robin Pool", () => {
  it("shows the Standings, and its version changes with each result", async () => {
    const p = await pool(4);
    const target = { tournament: p.slug, stage: "pools" };
    const before = await readCard(db, target);
    expect(before!.card.body.kind).toBe("standings");

    await p.win(1, 2);
    const one = await readCard(db, target);
    expect(one!.version).not.toBe(before!.version);
    if (one!.card.body.kind !== "standings") throw new Error("expected standings");
    expect(one!.card.body.rows[0]).toMatchObject({ name: "Player 1", won: 1, lost: 0 });

    // A correction-sized change that moves no Standings still moves the version (Match versions).
    const m = await p.between(1, 2);
    expect(m.version).toBeGreaterThan(0);
    await p.win(3, 4, 1);
    expect((await readCard(db, target))!.version).not.toBe(one!.version);
  });

  it("is drawn as an image", async () => {
    const p = await pool(4);
    await p.win(1, 2);
    const read = await readCard(db, { tournament: p.slug, stage: "pools" });
    const response = await renderCard(db, read!.card, read!.branding, {});
    expect(response.headers.get("content-type")).toBe("image/png");
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(1000);
  });

  it("the Tournament card of a Completed one shows the Placements from the Standings", async () => {
    const p = await pool(3);
    await p.win(1, 2);
    await p.win(1, 3);
    await p.win(2, 3);
    const read = await readCard(db, { tournament: p.slug });
    expect(read!.card.body).toMatchObject({
      kind: "completed",
      podium: [
        { place: 1, name: "Player 1" },
        { place: 2, name: "Player 2" },
        { place: 3, name: "Player 3" },
      ],
    });
  });
});

describe("the progress line of a running round robin Tournament", () => {
  const progress = async (tournamentId: string) =>
    progressOf(
      await db.tournament.findUniqueOrThrow({ where: { id: tournamentId }, select: progressSelect }),
    );

  it('reads "Pools · 0 of 6 played" at the start, with k on now once Matches are called', async () => {
    const p = await pool(4);
    expect(await progress(p.tournamentId)).toBe("Pools · 0 of 6 played");

    for (const [a, b] of [
      [1, 2],
      [3, 4],
    ] as const) {
      const m = await p.between(a, b);
      await callMatch(db, p.admin.id, { tournamentId: p.tournamentId, matchId: m.id, version: m.version });
    }
    expect(await progress(p.tournamentId)).toBe("Pools · 0 of 6 played · 2 on now");

    await p.win(1, 2);
    expect(await progress(p.tournamentId)).toBe("Pools · 1 of 6 played · 1 on now");
  });

  it("is null before it starts and once it's Completed", async () => {
    const draft = await pool(3, false);
    expect(await progress(draft.tournamentId)).toBeNull();
    const p = await pool(3);
    await p.win(1, 2);
    await p.win(1, 3);
    await p.win(2, 3);
    expect(await progress(p.tournamentId)).toBeNull();
  });
});
