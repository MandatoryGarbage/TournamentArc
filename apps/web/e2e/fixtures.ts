import { randomBytes, randomUUID } from "node:crypto";
import { createPrismaClient, type PrismaClient } from "@tournamentarc/db";
import { test as base, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createAuth } from "../src/server/auth/config";
import type { LiveUpdatePublisher } from "../src/server/live-updates";
import { setSeeds } from "../src/server/seeds";
import { defineStages } from "../src/server/stages";
import { addStaff } from "../src/server/staff";
import { startStage } from "../src/server/start-stage";
import { createTournament } from "../src/server/tournaments";
import { E2E_AUTH_SECRET, WEB_ORIGIN, e2eDatabaseUrl } from "./env";

// Builders and browser contexts for end-to-end tests. Every Tournament, User and Title gets a unique
// name, so tests run in parallel without colliding, and none cleans up (global setup empties the
// e2e database). Setup goes through the real server operations, against the same database the
// running web app uses.

/** One Prisma client per worker process, on the e2e database. */
let sharedDb: PrismaClient | undefined;
export function e2eDb(): PrismaClient {
  sharedDb ??= createPrismaClient(e2eDatabaseUrl());
  return sharedDb;
}

/** Setup events aren't worth pushing to Redis: nothing is watching yet, and pages load fresh. */
const noPublisher: LiveUpdatePublisher = { publish: async () => {} };

export interface StageSpec {
  name: string;
  /** How many Participants advance to the next Stage; null for the last Stage. */
  cut: number | null;
  poolCount: number;
  defaultFirstTo: number;
}

export interface StartedTournamentOptions {
  /** Default SINGLE_ELIMINATION (this fixture's own default, not the create-Tournament form's). */
  format?: "SINGLE_ELIMINATION" | "DOUBLE_ELIMINATION";
  /** Participants in the Tournament, seeded in order ("Player 1" is Seed 1). Default 8. */
  participants?: number;
  /** Stages in play order. Default: one Stage, "Pools", with one Pool, First To 2. */
  stages?: StageSpec[];
}

export interface StartedTournament {
  id: string;
  slug: string;
  name: string;
  /** Created the Tournament, so it's its Admin. */
  admin: E2eUser;
  organizer: E2eUser;
  /** Stage ids in play order. Stage 1 is Started. */
  stageIds: string[];
  /** Entry Names, in Seed order. */
  entryNames: string[];
}

export interface E2eUser {
  id: string;
  name: string;
}

/** One Pool of 8, single elimination, Stage 1 started. */
export const SINGLE_POOL: StageSpec[] = [{ name: "Pools", cut: null, poolCount: 1, defaultFirstTo: 2 }];

/** Two Pools of 4 that cut to 4, then a one-Pool "Top 4" Stage: for the Stage-boundary case. */
export const TWO_STAGES: StageSpec[] = [
  { name: "Pools", cut: 4, poolCount: 2, defaultFirstTo: 2 },
  { name: "Top 4", cut: null, poolCount: 1, defaultFirstTo: 3 },
];

/** A new User row. */
export async function createUser(name: string): Promise<E2eUser> {
  const user = await e2eDb().user.create({ data: { name, email: `${randomUUID()}@example.test` } });
  return { id: user.id, name: user.name };
}

/**
 * A new Tournament with an Admin and an Organizer, `participants` seeded Participants and the given
 * Stages, with Stage 1 started: its Matches are Ready or Pending, and the Tournament is Published.
 */
export async function createStartedTournament(
  options: StartedTournamentOptions = {},
): Promise<StartedTournament> {
  const db = e2eDb();
  const count = options.participants ?? 8;
  const [admin, organizer, title] = await Promise.all([
    createUser("E2E Admin"),
    createUser("E2E Organizer"),
    db.title.create({ data: { name: `Title ${randomUUID()}` } }),
  ]);
  const name = `E2E ${randomUUID().slice(0, 8)}`;
  const tournament = await createTournament(db, admin.id, {
    name,
    slug: `e2e-${randomUUID()}`,
    titleId: title.id,
    format: options.format ?? "SINGLE_ELIMINATION",
  });
  await addStaff(db, admin.id, { tournamentId: tournament.id, userId: organizer.id, role: "ORGANIZER" });

  const players = await db.player.createManyAndReturn({
    data: Array.from({ length: count }, (_, i) => ({ name: `Player ${i + 1}` })),
  });
  const participants = await db.participant.createManyAndReturn({
    data: players.map((p) => ({ tournamentId: tournament.id, playerId: p.id, entryName: p.name })),
  });
  const { stages } = await defineStages(db, admin.id, {
    tournamentId: tournament.id,
    stages: options.stages ?? SINGLE_POOL,
  });
  await setSeeds(db, admin.id, {
    tournamentId: tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stages[0]!.id }, noPublisher);

  return {
    id: tournament.id,
    slug: tournament.slug,
    name,
    admin,
    organizer,
    stageIds: stages.map((s) => s.id),
    entryNames: participants.map((p) => p.entryName),
  };
}

let authCookieName: Promise<string> | undefined;

/** The name Better Auth gives its session cookie at the e2e web app's origin. */
function sessionCookieName(): Promise<string> {
  authCookieName ??= createAuth(e2eDb(), {
    baseURL: WEB_ORIGIN,
    secret: E2E_AUTH_SECRET,
    discord: undefined,
  }).$context.then((context) => context.authCookies.sessionToken.name);
  return authCookieName;
}

/** HMAC-SHA256, base64: how better-call signs cookie values. */
async function sign(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(E2E_AUTH_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Buffer.from(signature).toString("base64");
}

/**
 * Signs the User in on this context, with no Discord and no password typed: writes a Session row and
 * adds the signed session cookie the web app would have set. Reload or navigate after it.
 */
export async function signIn(context: BrowserContext, user: E2eUser): Promise<void> {
  const token = randomBytes(24).toString("base64url");
  await e2eDb().session.create({
    data: { userId: user.id, token, expiresAt: new Date(Date.now() + 86_400_000) },
  });
  await context.addCookies([
    {
      name: await sessionCookieName(),
      value: encodeURIComponent(`${token}.${await sign(token)}`),
      url: WEB_ORIGIN,
    },
  ]);
}

/** A new browser context with the User signed in. The caller closes it, or lets the test do so. */
export async function signedInContext(browser: Browser, user: E2eUser): Promise<BrowserContext> {
  const context = await browser.newContext();
  await signIn(context, user);
  return context;
}

/** A new browser context with nobody signed in: the "second viewer" of a public Tournament. */
export function spectatorContext(browser: Browser): Promise<BrowserContext> {
  return browser.newContext();
}

export interface E2eFixtures {
  /** A started single-elimination Tournament with one Pool of 8. */
  tournament: StartedTournament;
  /** The Organizer's page: signed in, in its own context (`organizerPage.context()`). */
  organizerPage: Page;
  /** A spectator's page: signed out, in its own context. */
  spectatorPage: Page;
}

/**
 * `test` with the fixtures above. Tests needing other options call `createStartedTournament`
 * themselves and use `signedInContext` / `spectatorContext`.
 */
export const test = base.extend<E2eFixtures>({
  tournament: async ({}, provide) => {
    await provide(await createStartedTournament());
  },
  organizerPage: async ({ browser, tournament }, provide) => {
    const context = await signedInContext(browser, tournament.organizer);
    await provide(await context.newPage());
    await context.close();
  },
  spectatorPage: async ({ browser }, provide) => {
    const context = await spectatorContext(browser);
    await provide(await context.newPage());
    await context.close();
  },
});

export { expect } from "@playwright/test";
