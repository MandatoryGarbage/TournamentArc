import { randomUUID } from "node:crypto";
import type { Format, Player, Title, Tournament, TournamentStatus, User } from "@tournamentarc/db";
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
 * Moves a Tournament out of Draft directly. A stand-in until Start Stage exists, so tests can check
 * the rules that only apply in Draft.
 */
export async function setTournamentStatus(tournamentId: string, status: TournamentStatus): Promise<void> {
  await db.tournament.update({ where: { id: tournamentId }, data: { status } });
}
