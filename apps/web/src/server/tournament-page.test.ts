import { bracketAt, roundRobinAt } from "@/lib/page-segments";
import { bracketSide } from "./tournament-format";
import { describe, expect, it } from "vitest";
import { positionKey } from "./bracket-state";
import { loadBracket } from "./sequence-state";
import { dqFromTournament } from "./dq-from-tournament";
import { NotFoundError } from "./errors";
import { reportResult } from "./matches";
import { startStage } from "./start-stage";
import { rejectionOf } from "./testing/assertions";
import { db } from "./testing/db";
import {
  enterParticipants,
  playStage,
  setUpSeeded,
  setUpStartedStage,
  setUpTournament,
  type StageInput,
  createStages,
} from "./testing/fixtures";
import {
  pageMatchAt,
  tournamentPage,
  tournamentPageForVisitor,
  type TournamentPage,
} from "./tournament-page";
import { editTournamentSettings, publishTournament } from "./tournaments";

const poolsThenTop4: StageInput[] = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

/** Reports Participant A winning every Ready Match in one Pool until none is left, like playStage. */
async function playPool(tournamentId: string, poolId: string, reportedById: string): Promise<void> {
  for (;;) {
    const bracket = await loadBracket(db, tournamentId);
    if (bracket.status !== "ok") throw new Error("The Stages are blocked");
    const next = bracket.matches.find(
      (m) => m.status === "ready" && bracket.rows.get(positionKey(m.position))!.poolId === poolId,
    );
    if (!next) break;
    const row = bracket.rows.get(positionKey(next.position))!;
    await reportResult(db, reportedById, {
      tournamentId,
      matchId: row.id,
      version: row.version,
      scoreA: next.firstTo,
      scoreB: 0,
    });
  }
}

/** Each Pool's Qualifiers so far, as `side: Entry Name`. */
const qualifiersOf = (page: TournamentPage, stage = 0) =>
  page.stages[stage]!.pools.map((p) => p.qualifiers.map((q) => `${q.side}: ${q.entryName}`));

describe("tournamentPage", () => {
  it("is not found for an Unpublished Tournament to anyone who isn't its staff, like an unknown slug", async () => {
    const { tournament, outsider } = await setUpTournament();

    for (const viewer of [null, outsider.id]) {
      const error = await rejectionOf(tournamentPage(db, viewer, { slug: tournament.slug }));
      expect(error).toBeInstanceOf(NotFoundError);
      expect(error).toMatchObject({ entity: "Tournament", id: tournament.slug });
    }
    const unknown = await rejectionOf(tournamentPage(db, null, { slug: "no-such-tournament" }));
    expect(unknown).toBeInstanceOf(NotFoundError);
    expect(unknown).toMatchObject({ entity: "Tournament", id: "no-such-tournament" });
  });

  it("gives an Unpublished Tournament's staff the full read, with their Staff role", async () => {
    const { tournament, title, admin, organizer } = await setUpTournament({ format: "SINGLE_ELIMINATION" });

    const asAdmin = await tournamentPage(db, admin.id, { slug: tournament.slug });
    expect(asAdmin).toMatchObject({
      tournamentId: tournament.id,
      name: "Test Tournament",
      slug: tournament.slug,
      title: { titleId: title.id, name: title.name },
      format: "SINGLE_ELIMINATION",
      status: "DRAFT",
      published: false,
      viewerRole: "ADMIN",
      projected: true,
    });
    expect((await tournamentPage(db, organizer.id, { slug: tournament.slug })).viewerRole).toBe("ORGANIZER");
  });

  it("gives no Staff role to a signed-out visitor or a User who isn't staff", async () => {
    const { tournament, admin, outsider } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    for (const viewer of [null, outsider.id]) {
      const page = await tournamentPage(db, viewer, { slug: tournament.slug });
      expect(page).toMatchObject({ tournamentId: tournament.id, published: true, viewerRole: null });
    }
  });

  it("returns the Projected Bracket and the Participants in Seed order for a Published Tournament in Draft", async () => {
    const { tournament, admin, participants, stageIds } = await setUpSeeded({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: poolsThenTop4,
    });
    await publishTournament(db, admin.id, { tournamentId: tournament.id });

    const page = await tournamentPage(db, null, { slug: tournament.slug });

    expect(page.status).toBe("DRAFT");
    expect(page.projected).toBe(true);
    expect(page.blocked).toEqual([]);
    expect(page.participants.map((p) => [p.seed, p.entryName])).toEqual(
      participants.map((p, i) => [i + 1, p.entryName]),
    );
    // No Match exists yet: the Bracket is drawn from the layout alone.
    expect(page.matches).toEqual([]);
    expect(page.placements).toEqual([]);
    expect(page.stages.map((s) => [s.stageId, s.name, s.slug, s.number, s.status])).toEqual([
      [stageIds[0], "Pools", "pools", 1, "DRAFT"],
      [stageIds[1], "Top 4", "top-4", 2, "DRAFT"],
    ]);
    for (const pool of page.stages[0]!.pools) {
      expect(pool).toMatchObject({
        complete: false,
        qualifiers: [],
        qualifierCount: { winners: 1, losers: 1 },
      });
    }

    const bracket = bracketAt(page)!;
    expect(bracket.matches).toEqual([]);
    expect(bracket.reset).toBe(true);
    expect(bracket.stageNames).toEqual(["Pools", "Top 4"]);
    expect(bracket.participants).toEqual(
      participants.map((p, i) => ({ seed: i + 1, entryName: p.entryName, dqFromTournament: false })),
    );
    // The same layout Preview Bracket gives: every Seed placed, both Stages, Grand Finals Reset slot.
    expect(bracket.layout.bracket.format).toBe("doubleElimination");
    expect([...bracket.layout.bracket.slots].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(bracket.layout.stages.map((s) => s.pools.length)).toEqual([2, 1]);
    expect(bracket.layout.grandFinalsReset).not.toBeNull();
  });

  it("lists unseeded Participants last, after every seeded one, in Draft", async () => {
    const { tournament, admin, participants } = await setUpSeeded({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    const [late] = await enterParticipants(tournament.id, 1);

    const page = await tournamentPage(db, admin.id, { slug: tournament.slug });

    expect(page.participants.map((p) => [p.participantId, p.seed])).toEqual([
      ...participants.map((p, i) => [p.id, i + 1]),
      [late!.id, null],
    ]);
    // The Projected Bracket still places them, with a placeholder Seed after the last stored one.
    expect(bracketAt(page)!.participants.at(-1)).toMatchObject({ seed: 5, entryName: late!.entryName });
  });

  it("returns no Bracket, and why, when the Stages can't be laid out yet", async () => {
    const { tournament, admin } = await setUpTournament();
    await enterParticipants(tournament.id, 3);
    // A Cut larger than the Participants there are.
    await createStages(tournament.id, [
      { name: "Pools", cut: 8, poolCount: 2, defaultFirstTo: 2 },
      { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ]);

    const page = await tournamentPage(db, admin.id, { slug: tournament.slug });

    expect(bracketAt(page)).toBeNull();
    expect(page.blocked.length).toBeGreaterThan(0);
    expect(page.stages).toHaveLength(2);
  });

  it("returns every Match of a Started Double Elimination Tournament with Pools, ready to act on", async () => {
    const { tournament, organizer, stageIds } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: poolsThenTop4,
    });

    const page = await tournamentPage(db, organizer.id, { slug: tournament.slug });

    const stored = await db.match.findMany({
      where: { tournamentId: tournament.id },
      orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
      include: { participantA: true, participantB: true },
    });
    expect(stored.length).toBeGreaterThan(0);
    expect(page.status).toBe("STARTED");
    expect(page.projected).toBe(false);
    expect(page.stages.map((s) => s.status)).toEqual(["STARTED", "DRAFT"]);
    expect(page.matches).toEqual(
      stored.map((m) => ({
        matchId: m.id,
        version: m.version,
        stageId: stageIds[0],
        poolId: m.poolId,
        bracketId: stageIds[0],
        position: {
          side: { WINNERS: "winners", LOSERS: "losers", GRAND_FINALS: "grandFinals" }[bracketSide(m.side)],
          round: m.round,
          position: m.position,
        },
        side: m.side,
        round: m.round,
        status: m.status,
        firstTo: 2,
        participantA: m.participantA && {
          participantId: m.participantA.id,
          entryName: m.participantA.entryName,
          seed: m.participantA.seed,
        },
        participantB: m.participantB && {
          participantId: m.participantB.id,
          entryName: m.participantB.entryName,
          seed: m.participantB.seed,
        },
        result: null,
      })),
    );
    // The Bracket gets every Match state, and a staff screen can map a chosen Match back to its row.
    expect(bracketAt(page)!.matches).toHaveLength(stored.length);
    const first = bracketAt(page)!.matches[0]!;
    expect(pageMatchAt(page, first.position)).toMatchObject({ matchId: stored[0]!.id, version: 0 });
    expect(pageMatchAt(page, { side: "grandFinals", round: 1, position: 1 })).toBeUndefined();
  });

  it("returns each Pool's Qualifiers so far, results and Placements so far", async () => {
    const { tournament, admin, organizer } = await setUpStartedStage({
      format: "DOUBLE_ELIMINATION",
      count: 8,
      stages: poolsThenTop4,
    });
    const before = await tournamentPage(db, null, { slug: tournament.slug });
    const [pool1, pool2] = before.stages[0]!.pools;
    expect(qualifiersOf(before)).toEqual([[], []]);
    expect(before.placements).toEqual([]);
    expect([pool1!.section, pool2!.section]).toEqual([
      { kind: "pool", stage: 1, pool: 1 },
      { kind: "pool", stage: 1, pool: 2 },
    ]);

    await playPool(tournament.id, pool1!.poolId, organizer.id);
    const midway = await tournamentPage(db, null, { slug: tournament.slug });

    const [mid1, mid2] = midway.stages[0]!.pools;
    expect(mid1).toMatchObject({ complete: true, number: 1, label: null });
    expect(mid1!.qualifiers.map((q) => q.side)).toEqual(["winners", "losers"]);
    expect(mid1!.qualifiers.every((q) => q.nextStage === 2)).toBe(true);
    expect(mid2).toMatchObject({ complete: false, qualifiers: [] });
    // Every Completed Match in Pool 1 has its result, the Matches in Pool 2 don't.
    for (const m of midway.matches) {
      if (m.poolId === mid1!.poolId) {
        expect(m).toMatchObject({ status: "COMPLETED", result: { outcome: "PLAYED", scoreA: 2, scoreB: 0 } });
        expect(m.result!.winnerId).toBe(m.participantA!.participantId);
        expect(m.version).toBeGreaterThan(0);
      } else {
        expect(m.result).toBeNull();
      }
    }
    // Pool 1's two knocked-out Participants already have Placements.
    expect(midway.placements).toHaveLength(2);
    const qualified = new Set(mid1!.qualifiers.map((q) => q.participantId));
    expect(midway.placements.some((p) => qualified.has(p.participantId))).toBe(false);

    await playPool(tournament.id, pool2!.poolId, organizer.id);
    const done = await tournamentPage(db, null, { slug: tournament.slug });
    expect(done.stages.map((s) => s.status)).toEqual(["COMPLETED", "DRAFT"]);
    expect(done.stages[0]!.pools.map((p) => p.complete)).toEqual([true, true]);
    expect(done.placements).toHaveLength(4);

    // The Qualifiers are exactly who Stage 2 starts with.
    await startStage(db, admin.id, { tournamentId: tournament.id, stageId: done.stages[1]!.stageId });
    const next = await tournamentPage(db, null, { slug: tournament.slug });
    const inStage2 = next.matches
      .filter((m) => m.stageId === next.stages[1]!.stageId)
      .flatMap((m) => [m.participantA?.participantId, m.participantB?.participantId])
      .filter((id) => id !== undefined);
    const qualifiers = next.stages[0]!.pools.flatMap((p) => p.qualifiers.map((q) => q.participantId));
    expect(qualifiers).toHaveLength(4);
    expect(new Set(inStage2)).toEqual(new Set(qualifiers));
    // The last Stage sends no one on.
    expect(next.stages[1]!.pools[0]).toMatchObject({ qualifierCount: null, qualifiers: [] });
  });

  it("marks Participants DQ'd from the Tournament, in the list and in the Bracket", async () => {
    const { tournament, organizer, participants } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    const dqd = participants[3]!;
    await dqFromTournament(db, organizer.id, { tournamentId: tournament.id, participantId: dqd.id });

    const page = await tournamentPage(db, null, { slug: tournament.slug });

    expect(page.participants.find((p) => p.participantId === dqd.id)!.dqFromTournament).toBe(true);
    expect(page.participants.filter((p) => p.dqFromTournament)).toHaveLength(1);
    expect(bracketAt(page)!.participants.find((p) => p.seed === 4)!.dqFromTournament).toBe(true);
    const dqMatch = page.matches.find((m) => m.result?.outcome === "DQ")!;
    expect(dqMatch.result).toMatchObject({ dqParticipantId: dqd.id, winnerId: participants[0]!.id });
  });

  it("returns final Placements once the Tournament is Completed", async () => {
    const { tournament, organizer, participants } = await setUpStartedStage({
      format: "SINGLE_ELIMINATION",
      count: 4,
      stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    });
    await playStage(tournament.id, 1, organizer.id);

    const page = await tournamentPage(db, null, { slug: tournament.slug });

    expect(page.status).toBe("COMPLETED");
    expect(page.placements.map((p) => [p.entryName, p.number])).toEqual([
      [participants[0]!.entryName, 1],
      [participants[1]!.entryName, 2],
      [participants[2]!.entryName, 3],
      [participants[3]!.entryName, 3],
    ]);
  });
});

describe("tournamentPageForVisitor", () => {
  /** Who's signed in, as the page would ask: counts how often it's asked. */
  const signedIn = (userId: string | null) => {
    const ask = { count: 0, currentUserId: async () => (ask.count++, userId) };
    return ask;
  };

  it("is not found for an Unpublished Tournament signed out and for a User who isn't its staff", async () => {
    const { tournament, outsider } = await setUpTournament();

    for (const viewer of [null, outsider.id]) {
      const error = await rejectionOf(
        tournamentPageForVisitor(db, signedIn(viewer).currentUserId, { slug: tournament.slug }),
      );
      expect(error).toBeInstanceOf(NotFoundError);
    }
  });

  it("returns the description, or null when there is none", async () => {
    const { tournament, admin } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    const read = () => tournamentPageForVisitor(db, signedIn(null).currentUserId, { slug: tournament.slug });

    expect((await read()).description).toBeNull();
    await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, description: "**Rules**" });
    expect((await read()).description).toBe("**Rules**");
    await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, description: "" });
    expect((await read()).description).toBeNull();
  });

  it("keeps an Unpublished Tournament's description from anyone who isn't its staff", async () => {
    const { tournament, admin, outsider } = await setUpTournament();
    await editTournamentSettings(db, admin.id, { tournamentId: tournament.id, description: "Secret plans" });

    for (const viewer of [null, outsider.id]) {
      const error = await rejectionOf(
        tournamentPageForVisitor(db, signedIn(viewer).currentUserId, { slug: tournament.slug }),
      );
      expect(error).toBeInstanceOf(NotFoundError);
    }
    const page = await tournamentPageForVisitor(db, signedIn(admin.id).currentUserId, {
      slug: tournament.slug,
    });
    expect(page.description).toBe("Secret plans");
  });

  it("shows an Unpublished Tournament to its staff", async () => {
    const { tournament, admin, organizer } = await setUpTournament();

    for (const [user, role] of [
      [admin, "ADMIN"],
      [organizer, "ORGANIZER"],
    ] as const) {
      const page = await tournamentPageForVisitor(db, signedIn(user.id).currentUserId, {
        slug: tournament.slug,
      });
      expect(page).toMatchObject({ tournamentId: tournament.id, published: false, viewerRole: role });
    }
  });

  it("never asks who's signed in for a Published Tournament", async () => {
    const { tournament, admin } = await setUpTournament();
    await publishTournament(db, admin.id, { tournamentId: tournament.id });
    const ask = signedIn(admin.id);

    const page = await tournamentPageForVisitor(db, ask.currentUserId, { slug: tournament.slug });

    expect(page).toMatchObject({ tournamentId: tournament.id, published: true });
    expect(ask.count).toBe(0);
  });

  it("is not found for an unknown slug, signed in or not", async () => {
    const { admin } = await setUpTournament();
    for (const viewer of [null, admin.id]) {
      const error = await rejectionOf(
        tournamentPageForVisitor(db, signedIn(viewer).currentUserId, { slug: "no-such-tournament" }),
      );
      expect(error).toBeInstanceOf(NotFoundError);
    }
  });
});
