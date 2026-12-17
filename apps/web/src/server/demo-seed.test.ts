import { bracketAt, roundRobinAt } from "@/lib/page-segments";
import { SEEDED_TITLES } from "@tournamentarc/db";
import { beforeAll, describe, expect, it } from "vitest";
import { DEMO_SLUG_PREFIX, PLACEHOLDER_ORGANIZER_EMAIL, seedDemo, type DemoSeedResult } from "./demo-seed";
import { createUser } from "./testing/fixtures";
import { db } from "./testing/db";
import { tournamentFormat } from "./tournament-format";
import { tournamentPage } from "./tournament-page";

// The demo seed (`pnpm db:seed:demo`) against the test database. Other test files never use a
// `demo-` slug, so these are the only demo Tournaments there.

const demoTournaments = () =>
  db.tournament.findMany({
    where: { slug: { startsWith: DEMO_SLUG_PREFIX }, eventId: null },
    include: { roles: true, stages: { select: { format: true }, orderBy: { position: "asc" } } },
    orderBy: { slug: "asc" },
  });

const page = (slug: string, viewerId: string) => tournamentPage(db, viewerId, { slug });

describe("seedDemo", () => {
  let admin: Awaited<ReturnType<typeof createUser>>;
  let result: DemoSeedResult;

  beforeAll(async () => {
    admin = await createUser("Signed-in User");
    await seedDemo(db, { userId: admin.id });
    // A second run replaces the first one's Tournaments.
    result = await seedDemo(db, { userId: admin.id });
  }, 120_000);

  it("seeds the Titles", async () => {
    const titles = await db.title.findMany({ where: { name: { in: [...SEEDED_TITLES] } } });
    expect(titles).toHaveLength(SEEDED_TITLES.length);
  });

  it("leaves one set of the four standalone demo Tournaments, in the right states, after running twice", async () => {
    expect(result.removed).toBe(6);
    const tournaments = await demoTournaments();
    expect(tournaments.map((t) => [t.slug, tournamentFormat(t.stages), t.status, t.published])).toEqual([
      ["demo-pools-to-top-8", "DOUBLE_ELIMINATION", "STARTED", true],
      ["demo-published-draft", "DOUBLE_ELIMINATION", "DRAFT", true],
      ["demo-single-elimination", "SINGLE_ELIMINATION", "STARTED", true],
      ["demo-unpublished-draft", "SINGLE_ELIMINATION", "DRAFT", false],
    ]);
    expect(result.tournaments.map((t) => t.id).sort()).toEqual(tournaments.map((t) => t.id).sort());
  });

  it("makes the given User Admin of every demo Tournament, with the placeholder Organizer", async () => {
    expect(result.adminIsRealUser).toBe(true);
    expect(result.organizer.email).toBe(PLACEHOLDER_ORGANIZER_EMAIL);
    for (const t of await demoTournaments()) {
      expect(t.roles.map((r) => [r.userId, r.role]).sort()).toEqual(
        [
          [admin.id, "ADMIN"],
          [result.organizer.id, "ORGANIZER"],
        ].sort(),
      );
    }
  });

  it("leaves one set of the demo Events, one Published and one not, with the User as Event Admin", async () => {
    const events = await db.event.findMany({
      where: { slug: { startsWith: DEMO_SLUG_PREFIX } },
      include: { roles: true },
      orderBy: { slug: "asc" },
    });

    expect(events.map((e) => [e.slug, e.published])).toEqual([
      ["demo-event-published", true],
      ["demo-event-unpublished", false],
    ]);
    expect(events.map((e) => [e.mainColor, e.accentColor])).toEqual([
      ["#6d28d9", "#f59e0b"],
      [null, null],
    ]);
    expect(result.events.map((e) => e.id).sort()).toEqual(events.map((e) => e.id).sort());
    for (const event of events) {
      expect(event.roles.map((r) => [r.userId, r.role])).toEqual([[admin.id, "EVENT_ADMIN"]]);
    }
  });

  it("puts Tournaments in the published demo Event, with no Admin of their own", async () => {
    const event = await db.event.findUniqueOrThrow({ where: { slug: "demo-event-published" } });
    const inEvent = await db.tournament.findMany({
      where: { eventId: event.id },
      include: { roles: true },
      orderBy: { slug: "asc" },
    });

    expect(inEvent.map((t) => [t.slug, t.published])).toEqual([
      ["demo-event-street-fighter", true],
      ["demo-event-tekken", false],
    ]);
    expect(inEvent.every((t) => t.roles.length === 1 && t.roles[0]!.role === "ORGANIZER")).toBe(true);
    expect(result.eventTournaments.map((t) => t.slug).sort()).toEqual(inEvent.map((t) => t.slug));
    expect((await db.event.findUniqueOrThrow({ where: { id: event.id } })).published).toBe(true);
  });

  it("registers the same Players in both of the demo Event's Tournaments, once each", async () => {
    const event = await db.event.findUniqueOrThrow({ where: { slug: "demo-event-published" } });
    const registrations = await db.registration.findMany({
      where: { eventId: event.id },
      include: { player: { include: { participants: { where: { tournament: { eventId: event.id } } } } } },
    });

    // The Tekken Tournament's six Players are among the Street Fighter 6 Tournament's twelve.
    expect(registrations).toHaveLength(12);
    expect(registrations.filter((r) => r.player.participants.length === 2)).toHaveLength(6);
  });

  it("reuses the Players when run again", async () => {
    const aces = await db.player.findMany({ where: { name: "Ace" } });
    expect(aces).toHaveLength(1);
  });

  it("starts the Pools Stage of the Double Elimination Tournament and plays part of it", async () => {
    const t = await page("demo-pools-to-top-8", admin.id);
    expect(t.participants).toHaveLength(24);
    expect(t.stages.map((s) => [s.name, s.status, s.cut, s.pools.length])).toEqual([
      ["Pools", "STARTED", 8, 4],
      ["Top 8", "DRAFT", null, 1],
    ]);
    expect(t.stages[0]!.pools.map((p) => p.qualifierCount)).toEqual(Array(4).fill({ winners: 1, losers: 1 }));

    const byStatus = countBy(t.matches.map((m) => m.status));
    expect(byStatus.COMPLETED).toBe(12);
    expect(byStatus.IN_PROGRESS).toBe(1);
    expect(byStatus.READY).toBeGreaterThan(0);
    expect(byStatus.PENDING).toBeGreaterThan(0);
    expect(t.matches.every((m) => m.stageId === t.stages[0]!.stageId)).toBe(true);
    expect(t.matches.filter((m) => m.result?.outcome === "DQ")).toHaveLength(1);
    // Every Match in the Pools has a Pool of that Stage.
    const poolIds = new Set(t.stages[0]!.pools.map((p) => p.poolId));
    expect(t.matches.every((m) => poolIds.has(m.poolId))).toBe(true);
  });

  it("starts the Single Elimination Tournament with Byes and plays part of it", async () => {
    const t = await page("demo-single-elimination", admin.id);
    expect(t.participants).toHaveLength(13);
    expect(t.stages.map((s) => s.status)).toEqual(["STARTED"]);

    const byStatus = countBy(t.matches.map((m) => m.status));
    expect(byStatus.COMPLETED).toBe(6);
    expect(byStatus.IN_PROGRESS).toBe(1);
    // In Single Elimination each played Match knocks one Participant out, with a Placement.
    expect(t.placements).toHaveLength(6);
    const losers = t.matches
      .filter((m) => m.status === "COMPLETED")
      .map((m) => (m.result!.winnerId === m.participantA!.participantId ? m.participantB : m.participantA)!);
    expect(t.placements.map((p) => p.participantId).sort()).toEqual(
      losers.map((p) => p.participantId).sort(),
    );
  });

  it("leaves the Published Draft seeded, so its Projected Bracket shows", async () => {
    const t = await page("demo-published-draft", admin.id);
    expect(t.participants).toHaveLength(10);
    expect(t.participants.map((p) => p.seed)).toEqual(Array.from({ length: 10 }, (_, i) => i + 1));
    expect(t.projected).toBe(true);
    expect(bracketAt(t)).not.toBeNull();
    expect(t.matches).toEqual([]);
  });

  it("hides the Unpublished Draft from everyone but its staff", async () => {
    const outsider = await createUser("Outsider");
    await expect(page("demo-unpublished-draft", outsider.id)).rejects.toThrow();
    const t = await page("demo-unpublished-draft", admin.id);
    expect(t.participants.length).toBeGreaterThan(0);
    expect(t.participants.every((p) => p.seed === null)).toBe(true);
  });

  it("refuses a --user that doesn't exist", async () => {
    await expect(seedDemo(db, { userId: "no-such-user" })).rejects.toThrow("no-such-user");
  });

  it("resets even when a demo Event holds Tournaments it didn't create, deleted ones included", async () => {
    const demoEvent = await db.event.findFirstOrThrow({ where: { slug: "demo-event-published" } });
    const title = await db.title.findFirstOrThrow();
    const make = (slug: string, deletedAt: Date | null) =>
      db.tournament.create({
        data: {
          name: slug,
          slug,
          titleId: title.id,
          eventId: demoEvent.id,
          deletedAt,
          stages: {
            create: {
              position: 1,
              name: "Bracket",
              slug: "bracket",
              format: "SINGLE_ELIMINATION",
              poolCount: 1,
              defaultFirstTo: 2,
              pools: { create: { number: 1 } },
            },
          },
        },
      });
    const added = await make("someone-added-this", null);
    const softDeleted = await make("someone-deleted-this", new Date());

    await expect(seedDemo(db, { userId: admin.id })).resolves.toBeDefined();

    expect(await db.tournament.count({ where: { id: { in: [added.id, softDeleted.id] } } })).toBe(0);
    expect(await db.event.count({ where: { slug: { startsWith: DEMO_SLUG_PREFIX } } })).toBe(2);
  }, 30_000);
});

function countBy(values: string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const v of values) counts[v] = (counts[v] ?? 0) + 1;
  return counts;
}
