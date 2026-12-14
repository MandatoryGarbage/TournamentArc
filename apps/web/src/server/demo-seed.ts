import { seedTitles, type User } from "@tournamentarc/db";
import type { LiveUpdatePublisher } from "./live-updates";
import { callMatch, dqInMatch, reportResult } from "./matches";
import type { Db } from "./operation";
import type { EliminationFormat } from "./tournament-format";
import { addParticipant } from "./participants";
import { setSeeds } from "./seeds";
import { addStaff } from "./staff";
import { defineStages } from "./stages";
import { startStage } from "./start-stage";
import { createEvent, editEvent, publishEvent } from "./events";
import { createTournament, publishTournament } from "./tournaments";

// Demo data for looking at the app by hand (`pnpm db:seed:demo`, issue #86). Development only.
//
// Every Tournament is built through the server operations, as its Admin would build it, so every row
// is one the app could have written itself. The only direct writes are the placeholder Users (no
// operation creates a User: Better Auth does, on sign-in) and removing the previous demo Tournaments
// (there is no Delete Tournament operation).

/** Every demo Tournament's slug starts with this. Rerunning removes Tournaments with such a slug. */
export const DEMO_SLUG_PREFIX = "demo-";

export const PLACEHOLDER_ADMIN_EMAIL = "demo-admin@example.test";
export const PLACEHOLDER_ORGANIZER_EMAIL = "demo-organizer@example.test";
const PLACEHOLDER_EMAILS = [PLACEHOLDER_ADMIN_EMAIL, PLACEHOLDER_ORGANIZER_EMAIL];

/** The demo seed doesn't publish live updates: nobody is watching a Tournament that didn't exist. */
const noLiveUpdates: LiveUpdatePublisher = { publish: async () => {} };

/** Gamer tags for the Participants. Each is a Player's name, reused when the seed runs again. */
const TAGS = [
  "Ace", "Blitz", "Cinder", "Dusk", "Echo", "Flux", "Gale", "Haze", "Ion", "Jinx", "Kestrel", "Lumen",
  "Mako", "Nova", "Onyx", "Pyre", "Quill", "Rook", "Sable", "Talon", "Umbra", "Vex", "Wren", "Zephyr",
] as const; // prettier-ignore

interface DemoTournament {
  slug: string;
  name: string;
  title: string;
  format: EliminationFormat;
  participants: number;
  stages: { name: string; cut: number | null; poolCount: number; defaultFirstTo: number }[];
  seeded: boolean;
  published: boolean;
  /** Start Stage 1, then report this many results (one of them a DQ, if `dqAt` is set) and call one more Match. */
  play?: { results: number; dqAt?: number };
}

export const DEMO_TOURNAMENTS: readonly DemoTournament[] = [
  {
    slug: "demo-pools-to-top-8",
    name: "Demo: Pools to Top 8",
    title: "Street Fighter 6",
    format: "DOUBLE_ELIMINATION",
    participants: 24,
    stages: [
      { name: "Pools", cut: 8, poolCount: 4, defaultFirstTo: 2 },
      { name: "Top 8", cut: null, poolCount: 1, defaultFirstTo: 3 },
    ],
    seeded: true,
    published: true,
    play: { results: 12, dqAt: 2 },
  },
  {
    slug: "demo-single-elimination",
    name: "Demo: Single Elimination",
    title: "Tekken 8",
    format: "SINGLE_ELIMINATION",
    participants: 13,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    seeded: true,
    published: true,
    play: { results: 6 },
  },
  {
    slug: "demo-published-draft",
    name: "Demo: Published Draft",
    title: "Guilty Gear -Strive-",
    format: "DOUBLE_ELIMINATION",
    participants: 10,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    seeded: true,
    published: true,
  },
  {
    slug: "demo-unpublished-draft",
    name: "Demo: Unpublished Draft",
    title: "2XKO",
    format: "SINGLE_ELIMINATION",
    participants: 6,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    seeded: false,
    published: false,
  },
];

/**
 * Tournaments in the demo Events (`event` is the Event's slug). Created by the Event Admin, with no
 * Admin of their own: the Event's Admins count. Their slugs start with DEMO_SLUG_PREFIX too.
 */
export const DEMO_EVENT_TOURNAMENTS: readonly (DemoTournament & { event: string })[] = [
  {
    event: "demo-event-published",
    slug: "demo-event-street-fighter",
    name: "Demo: Event Street Fighter 6",
    title: "Street Fighter 6",
    format: "DOUBLE_ELIMINATION",
    participants: 12,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    seeded: true,
    published: true,
    play: { results: 4 },
  },
  {
    event: "demo-event-published",
    slug: "demo-event-tekken",
    name: "Demo: Event Tekken 8 (Unpublished)",
    title: "Tekken 8",
    format: "SINGLE_ELIMINATION",
    participants: 6,
    stages: [{ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 2 }],
    seeded: false,
    published: false,
  },
];

interface DemoEvent {
  slug: string;
  name: string;
  startDate: string;
  endDate?: string;
  location: string;
  description?: string;
  /** Branding (events spec §2.2), `#rrggbb`. */
  mainColor?: string;
  accentColor?: string;
  published: boolean;
}

/**
 * The demo Events (DEMO_EVENT_TOURNAMENTS puts Tournaments in the first). Their slugs
 * start with DEMO_SLUG_PREFIX too.
 */
export const DEMO_EVENTS: readonly DemoEvent[] = [
  {
    slug: "demo-event-published",
    name: "Demo: FGC Monthly",
    startDate: "2027-03-13",
    endDate: "2027-03-14",
    location: "Community Hall, Main Street",
    description: "A weekend of brackets across a few Titles. Bring a setup if you have one.",
    mainColor: "#6d28d9",
    accentColor: "#f59e0b",
    published: true,
  },
  {
    slug: "demo-event-unpublished",
    name: "Demo: Summer Showdown",
    startDate: "2027-07-10",
    location: "Rooftop Arcade",
    published: false,
  },
];

export interface DemoSeedResult {
  /** Admin of every demo Tournament: the chosen User, or the placeholder Admin if there was none. */
  admin: User;
  /** False when no User had signed in, so the placeholder Admin was used. */
  adminIsRealUser: boolean;
  organizer: User;
  /** How many previous demo Tournaments were removed. */
  removed: number;
  tournaments: { id: string; slug: string; name: string }[];
  /** The Tournaments in the demo Events (DEMO_EVENT_TOURNAMENTS). */
  eventTournaments: { id: string; slug: string; name: string }[];
  /** The demo Events (DEMO_EVENTS), with `admin` as Event Admin of each. */
  events: { id: string; slug: string; name: string }[];
}

/**
 * Seeds the Titles, removes the previous demo Tournaments and creates them again (DEMO_TOURNAMENTS).
 * The Admin is the User with id `userId` if given (NotFound otherwise), else the User who signed up
 * most recently, else a placeholder Admin User.
 */
export async function seedDemo(db: Db, options: { userId?: string } = {}): Promise<DemoSeedResult> {
  await seedTitles(db);

  const chosen = await chooseAdmin(db, options.userId);
  const admin = chosen ?? (await placeholderUser(db, PLACEHOLDER_ADMIN_EMAIL, "Demo Admin"));
  const organizer = await placeholderUser(db, PLACEHOLDER_ORGANIZER_EMAIL, "Demo Organizer");

  // Every Tournament in a demo Event goes too, not only the ones the seed made: one created in, moved
  // into or soft-deleted inside a demo Event through the app would otherwise stop the Events being
  // deleted below (Tournament.eventId restricts it). It's demo scenery either way, so hard-deleting
  // is safer than detaching, which could leave a stray standalone Tournament with a clashing slug.
  const { count: removed } = await db.tournament.deleteMany({
    where: {
      OR: [{ slug: { startsWith: DEMO_SLUG_PREFIX } }, { event: { slug: { startsWith: DEMO_SLUG_PREFIX } } }],
    },
  });

  // Hard-deletes, like the Tournaments: the rows are demo data nobody else holds. Their roles go with them.
  await db.event.deleteMany({ where: { slug: { startsWith: DEMO_SLUG_PREFIX } } });

  const tournaments = [];
  for (const demo of DEMO_TOURNAMENTS) {
    tournaments.push(await createDemoTournament(db, admin.id, organizer.id, demo));
  }

  const events = [];
  const eventIds = new Map<string, string>();
  for (const demo of DEMO_EVENTS) {
    const event = await createDemoEvent(db, admin.id, demo);
    events.push(event);
    eventIds.set(event.slug, event.id);
  }

  const eventTournaments = [];
  for (const demo of DEMO_EVENT_TOURNAMENTS) {
    const eventId = eventIds.get(demo.event)!;
    eventTournaments.push(await createDemoTournament(db, admin.id, organizer.id, demo, eventId));
  }
  return {
    admin,
    adminIsRealUser: chosen !== null,
    organizer,
    removed,
    tournaments,
    eventTournaments,
    events,
  };
}

/** The User given by id, or the newest User who isn't a placeholder, or null if there is none. */
async function chooseAdmin(db: Db, userId: string | undefined): Promise<User | null> {
  if (userId !== undefined) {
    const user = await db.user.findUnique({ where: { id: userId } });
    if (!user) throw new Error(`There's no User with id ${userId}`);
    return user;
  }
  return db.user.findFirst({
    where: { email: { notIn: PLACEHOLDER_EMAILS } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  });
}

function placeholderUser(db: Db, email: string, name: string): Promise<User> {
  return db.user.upsert({ where: { email }, create: { email, name }, update: {} });
}

async function createDemoEvent(db: Db, adminId: string, demo: DemoEvent) {
  const { published, mainColor, accentColor, ...fields } = demo;
  const event = await createEvent(db, adminId, fields);
  if (mainColor || accentColor) await editEvent(db, adminId, { eventId: event.id, mainColor, accentColor });
  if (published) await publishEvent(db, adminId, { eventId: event.id });
  return { id: event.id, slug: event.slug, name: event.name };
}

async function createDemoTournament(
  db: Db,
  adminId: string,
  organizerId: string,
  demo: DemoTournament,
  eventId?: string,
) {
  const title = await db.title.findUniqueOrThrow({ where: { name: demo.title } });
  const tournament = await createTournament(db, adminId, {
    name: demo.name,
    slug: demo.slug,
    titleId: title.id,
    format: demo.format,
    ...(eventId && { eventId }),
  });
  const tournamentId = tournament.id;
  await addStaff(db, adminId, { tournamentId, userId: organizerId, role: "ORGANIZER" });

  const participantIds: string[] = [];
  for (const tag of TAGS.slice(0, demo.participants)) {
    const existing = await db.player.findFirst({ where: { name: tag }, orderBy: { createdAt: "asc" } });
    const { participant } = await addParticipant(db, adminId, {
      tournamentId,
      player: existing ? { playerId: existing.id } : { name: tag },
      entryName: tag,
    });
    participantIds.push(participant.id);
  }

  const { stages } = await defineStages(db, adminId, { tournamentId, stages: demo.stages });
  if (demo.seeded) await setSeeds(db, adminId, { tournamentId, participantIds });
  if (demo.published) await publishTournament(db, adminId, { tournamentId });

  if (demo.play) {
    await startStage(
      db,
      adminId,
      { tournamentId, stageId: stages[0]!.id, acceptWarnings: true },
      noLiveUpdates,
    );
    await playSome(db, organizerId, tournamentId, demo.play);
  }
  return { id: tournamentId, slug: tournament.slug, name: tournament.name };
}

/**
 * Reports `results` results as the Organizer, each on the first Ready Match (earliest Round first,
 * spread across the Pools), then calls the next Ready Match. Result `dqAt` (from 0) is a DQ in the
 * Match instead of a Score. The higher Seed usually wins, with an upset every few Matches.
 */
async function playSome(
  db: Db,
  organizerId: string,
  tournamentId: string,
  play: NonNullable<DemoTournament["play"]>,
) {
  const nextReady = () =>
    db.match.findFirst({
      where: { tournamentId, status: "READY" },
      include: { participantA: true, participantB: true },
      orderBy: [{ round: "asc" }, { side: "asc" }, { pool: { number: "asc" } }, { position: "asc" }],
    });

  for (let i = 0; i < play.results; i++) {
    const match = await nextReady();
    if (!match) throw new Error(`Only ${i} of the demo results could be reported`);
    const target = { tournamentId, matchId: match.id, version: match.version };
    if (i === play.dqAt) {
      await dqInMatch(db, organizerId, { ...target, dqParticipantId: match.participantBId! }, noLiveUpdates);
      continue;
    }
    const aSeed = match.participantA?.seed ?? 0;
    const bSeed = match.participantB?.seed ?? 0;
    const upset = i % 4 === 3;
    const aWins = aSeed < bSeed !== upset;
    const loserGames = i % match.firstTo;
    await reportResult(
      db,
      organizerId,
      { ...target, scoreA: aWins ? match.firstTo : loserGames, scoreB: aWins ? loserGames : match.firstTo },
      noLiveUpdates,
    );
  }

  const toCall = await nextReady();
  if (!toCall) throw new Error("No demo Match was left Ready to call");
  await callMatch(
    db,
    organizerId,
    { tournamentId, matchId: toCall.id, version: toCall.version },
    noLiveUpdates,
  );
}
