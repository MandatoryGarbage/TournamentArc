import { randomUUID } from "node:crypto";
import type {
  Format,
  Participant,
  Player,
  Title,
  Tournament,
  TournamentStatus,
  User,
} from "@tournamentarc/db";
import { reportResult, type MatchState, type ReportedResult } from "@tournamentarc/bracket-engine";
import { loadBracket, positionKey, saveProgression } from "../bracket-state";
import { addStaff } from "../staff";
import { createTournament } from "../tournaments";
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

/** A Draft Tournament with one Admin and one Organizer. */
export async function setUpTournament(options: { format?: Format } = {}): Promise<TournamentSetup> {
  const [admin, organizer, outsider, title] = await Promise.all([
    createUser("Admin"),
    createUser("Organizer"),
    createUser("Outsider"),
    createTitle(),
  ]);
  const tournament = await createTournament(db, admin.id, {
    name: "Test Tournament",
    titleId: title.id,
    format: options.format ?? "DOUBLE_ELIMINATION",
  });
  await addStaff(db, admin.id, { tournamentId: tournament.id, userId: organizer.id, role: "ORGANIZER" });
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

/**
 * Writes Stage rows directly, in play order, skipping the checks Define Stages runs. For Stages that
 * Define Stages would reject now, such as ones blocked by too few Participants.
 */
export async function createStages(
  tournamentId: string,
  stages: { name: string; cut: number | null; poolCount: number; defaultFirstTo: number }[],
): Promise<void> {
  await db.stage.createMany({ data: stages.map((s, i) => ({ ...s, tournamentId, position: i + 1 })) });
}

/**
 * Moves a Tournament out of Draft directly, without the Seeds and Stages Start Stage needs, so tests
 * can check the rules that only apply in Draft.
 */
export async function setTournamentStatus(tournamentId: string, status: TournamentStatus): Promise<void> {
  await db.tournament.update({ where: { id: tournamentId }, data: { status } });
}

/**
 * Reports a result for every Match of Stage `stage` until none is left Ready, through the engine
 * and saveProgression, and marks the Stage Completed. A stand-in until Report result exists.
 * `decide` picks each result: by default Participant A wins every Match by the most it can.
 */
export async function playStage(
  tournamentId: string,
  stage: number,
  reportedById: string,
  decide: (match: MatchState) => ReportedResult = (m) => ({
    outcome: "played",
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
    const progression = reportResult(bracket.running, bracket.matches, next.position, decide(next));
    if (progression.status !== "ok") throw new Error(progression.message);
    await saveProgression(db, bracket, progression, {
      reportedBy: { position: next.position, userId: reportedById },
    });
  }
  await db.stage.update({
    where: { tournamentId_position: { tournamentId, position: stage } },
    data: { status: "COMPLETED" },
  });
}
