import { randomUUID } from "node:crypto";
import type {
  BracketSide,
  Event,
  Participant,
  Player,
  Title,
  Tournament,
  TournamentStatus,
  User,
} from "@tournamentarc/db";
import type { MatchState } from "@tournamentarc/bracket-engine";
import { RESERVED_STAGE_SLUGS, uniqueSlugs } from "@tournamentarc/shared";
import { loadBracket, positionKey } from "../bracket-state";
import { createEvent } from "../events";
import { reportResult } from "../matches";
import { setSeeds } from "../seeds";
import { defineStages } from "../stages";
import { addStaff } from "../staff";
import { startStage } from "../start-stage";
import { createTournament, editTournamentSettings } from "../tournaments";
import type { EliminationFormat as Format } from "../tournament-format";
import type { TournamentFormat } from "@tournamentarc/shared";
import { db } from "./db";

// Builders for integration tests. Every row gets a unique name or email, so tests never collide.
// Prefer the real operations for setup; write rows directly only for state no operation reaches yet.

export function createUser(name = "User"): Promise<User> {
  return db.user.create({ data: { name, email: `${randomUUID()}@example.test` } });
}

export function createTitle(): Promise<Title> {
  return db.title.create({ data: { name: `Title ${randomUUID()}` } });
}

export function createPlayer(name = "Player"): Promise<Player> {
  return db.player.create({ data: { name } });
}

export interface TournamentSetup {
  tournament: Tournament;
  title: Title;
  /** Created the Tournament, so it's an Admin. */
  admin: User;
  organizer: User;
  /** A User with no role in the Tournament. */
  outsider: User;
}

/**
 * A Draft Tournament with one Admin and one Organizer. With `eventId`, it's put in that Event by
 * writing the column directly (the operations that move Tournaments into Events are a separate issue).
 */
export async function setUpTournament(
  options: { format?: TournamentFormat; eventId?: string } = {},
): Promise<TournamentSetup> {
  const [admin, organizer, outsider, title] = await Promise.all([
    createUser("Admin"),
    createUser("Organizer"),
    createUser("Outsider"),
    createTitle(),
  ]);
  const tournament = await createTournament(db, admin.id, {
    name: "Test Tournament",
    slug: `test-${randomUUID()}`,
    titleId: title.id,
    format: options.format ?? "DOUBLE_ELIMINATION",
  });
  await addStaff(db, admin.id, { tournamentId: tournament.id, userId: organizer.id, role: "ORGANIZER" });
  if (options.eventId) {
    await db.tournament.update({ where: { id: tournament.id }, data: { eventId: options.eventId } });
    tournament.eventId = options.eventId;
  }
  return { tournament, title, admin, organizer, outsider };
}

/**
 * Enters `count` new Players as Participants, writing the rows directly for speed. Returns them in
 * the order given, unseeded.
 */
export async function enterParticipants(tournamentId: string, count: number): Promise<Participant[]> {
  const players = await db.player.createManyAndReturn({
    data: Array.from({ length: count }, (_, i) => ({ name: `Player ${i + 1}` })),
  });
  return db.participant.createManyAndReturn({
    data: players.map((p) => ({ tournamentId, playerId: p.id, entryName: p.name })),
  });
}

export type StageInput = { name: string; cut: number | null; poolCount: number; defaultFirstTo: number };

/**
 * A Draft Tournament with `count` Participants seeded in the order entered ("Player 1" is Seed 1)
 * and the given Stages. Returns the Stage ids in play order.
 */
export async function setUpSeeded(options: { format: Format; count: number; stages: StageInput[] }) {
  const setup = await setUpTournament({ format: options.format });
  const { tournament, admin } = setup;
  const participants = await enterParticipants(tournament.id, options.count);
  const { stages } = await defineStages(db, admin.id, {
    tournamentId: tournament.id,
    stages: options.stages,
  });
  await setSeeds(db, admin.id, {
    tournamentId: tournament.id,
    participantIds: participants.map((p) => p.id),
  });
  return { ...setup, participants, stageIds: stages.map((s) => s.id) };
}

export interface EventSetup {
  event: Event;
  /** Created the Event, so it's an Event Admin. */
  admin: User;
  /** A User with no role in the Event. */
  outsider: User;
}

/** An Unpublished Event with one Event Admin, its creator, and no Tournaments. */
export async function setUpEvent(): Promise<EventSetup> {
  const [admin, outsider] = await Promise.all([createUser("Event Admin"), createUser("Outsider")]);
  const event = await createEvent(db, admin.id, {
    name: "Test Event",
    slug: `test-event-${randomUUID()}`,
    startDate: "2027-03-13",
    endDate: "2027-03-14",
    location: "Test Hall",
  });
  return { event, admin, outsider };
}

/** Gives a User an Event role directly, without an invite. */
export async function giveEventRole(
  eventId: string,
  userId: string,
  role: "EVENT_ADMIN" | "EVENT_ORGANIZER",
): Promise<void> {
  await db.eventRole.create({ data: { eventId, userId, role } });
}

/** `side round.position: A v B (status)`, with Participants by Entry Name, in Bracket order. */
export async function describeMatches(tournamentId: string, poolIds?: string[]): Promise<string[]> {
  const matches = await db.match.findMany({
    where: { tournamentId, ...(poolIds && { poolId: { in: poolIds } }) },
    include: { participantA: true, participantB: true },
    orderBy: [{ side: "asc" }, { round: "asc" }, { position: "asc" }],
  });
  return matches.map(
    (m) =>
      `${m.side} ${m.round}.${m.position}: ${m.participantA?.entryName ?? "?"} v ` +
      `${m.participantB?.entryName ?? "?"} (${m.status})`,
  );
}

/**
 * Writes Stage rows directly, in play order, skipping the checks Define Stages runs. For Stages that
 * Define Stages would reject now, such as ones blocked by too few Participants.
 */
export async function createStages(
  tournamentId: string,
  stages: { name: string; cut: number | null; poolCount: number; defaultFirstTo: number }[],
): Promise<void> {
  const slugs = uniqueSlugs(
    stages.map((s) => s.name),
    "stage",
    RESERVED_STAGE_SLUGS,
  );
  // Replaces the default "Bracket" Stage a new Tournament starts with, keeping its Format.
  const { format } = await db.stage.findFirstOrThrow({ where: { tournamentId }, select: { format: true } });
  // In one transaction: Tournaments are never seen without a Stage, as Home lists them in parallel tests.
  await db.$transaction([
    db.stage.deleteMany({ where: { tournamentId } }),
    db.stage.createMany({
      data: stages.map((s, i) => ({ ...s, format, tournamentId, position: i + 1, slug: slugs[i]! })),
    }),
  ]);
}

/**
 * Moves a Tournament out of Draft directly, without the Seeds and Stages Start Stage needs, so tests
 * can check the rules that only apply in Draft.
 */
export async function setTournamentStatus(tournamentId: string, status: TournamentStatus): Promise<void> {
  await db.tournament.update({ where: { id: tournamentId }, data: { status } });
}

/**
 * Reports a result for every Match of Stage `stage` with Report result, one at a time until none is
 * left Ready, which completes the Stage. `decide` picks each Score from the Match as the engine
 * sees it (Participants by Seed): by default Participant A wins every Match by the most it can.
 */
export async function playStage(
  tournamentId: string,
  stage: number,
  reportedById: string,
  decide: (match: MatchState) => { scoreA: number; scoreB: number } = (m) => ({
    scoreA: m.firstTo,
    scoreB: 0,
  }),
): Promise<void> {
  for (;;) {
    const bracket = await loadBracket(db, tournamentId);
    if (bracket.status !== "ok") throw new Error("The Stages are blocked");
    const inStage = new Set(
      bracket.running.layout.matches.filter((m) => m.stage === stage).map((m) => positionKey(m.position)),
    );
    const next = bracket.matches.find((m) => m.status === "ready" && inStage.has(positionKey(m.position)));
    if (!next) break;
    const row = bracket.rows.get(positionKey(next.position))!;
    await reportResult(db, reportedById, {
      tournamentId,
      matchId: row.id,
      version: row.version,
      ...decide(next),
    });
  }
}

/**
 * Like setUpSeeded, with Stage 1 started (and Grand Finals Reset set first, if given). `match` reads
 * the stored Match at a position in the Bracket, as it is now.
 */
export async function setUpStartedStage(options: {
  format: Format;
  count: number;
  stages: StageInput[];
  grandFinalsReset?: boolean;
}) {
  const setup = await setUpSeeded(options);
  const { tournament, admin, stageIds } = setup;
  if (options.grandFinalsReset !== undefined) {
    await editTournamentSettings(db, admin.id, {
      tournamentId: tournament.id,
      grandFinalsReset: options.grandFinalsReset,
    });
  }
  await startStage(db, admin.id, { tournamentId: tournament.id, stageId: stageIds[0]! });
  const match = (side: BracketSide, round: number, position: number) =>
    db.match.findUniqueOrThrow({
      where: { tournamentId_side_round_position: { tournamentId: tournament.id, side, round, position } },
    });
  return { ...setup, match };
}
