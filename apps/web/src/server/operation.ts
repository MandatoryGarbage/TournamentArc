import type { Prisma, PrismaClient, Role, TournamentStatus } from "@tournamentarc/db";
import type { z } from "zod";
import { ForbiddenError, InvalidInputError, NotFoundError, RuleViolationError } from "./errors";

// The shared pieces every operation is built from. An operation:
//   1. takes the database, the acting User's id and its input;
//   2. parses the input with its schema from @tournamentarc/shared;
//   3. runs in one transaction, starting with lockTournament when it acts on a Tournament.

export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

export function parseInput<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const result = schema.safeParse(input);
  if (!result.success) throw new InvalidInputError(result.error.issues);
  return result.data;
}

export interface LockedTournament {
  id: string;
  status: TournamentStatus;
}

/**
 * Locks the Tournament row for the rest of the transaction, then checks that the acting User holds
 * `required` (an Admin also counts as an Organizer).
 *
 * The lock serialises every operation on one Tournament, so rules that read before they write
 * ("not the last Admin", "still in Draft", "Player not already in it") can't race each other.
 */
export async function lockTournament(
  tx: Tx,
  tournamentId: string,
  actingUserId: string,
  required: Role,
): Promise<LockedTournament> {
  const [tournament] = await tx.$queryRaw<LockedTournament[]>`
    SELECT id, status FROM "Tournament" WHERE id = ${tournamentId} FOR UPDATE`;
  if (!tournament) throw new NotFoundError("Tournament", tournamentId);

  const staff = await tx.tournamentRole.findUnique({
    where: { tournamentId_userId: { tournamentId, userId: actingUserId } },
  });
  if (!staff || (required === "ADMIN" && staff.role !== "ADMIN")) throw new ForbiddenError(required);

  return tournament;
}

export function requireStarted(tournament: LockedTournament): void {
  if (tournament.status !== "STARTED") {
    throw new RuleViolationError(
      "TOURNAMENT_NOT_STARTED",
      "This can only be done while the Tournament is Started",
    );
  }
}

export function requireDraft(tournament: LockedTournament): void {
  if (tournament.status !== "DRAFT") {
    throw new RuleViolationError(
      "TOURNAMENT_NOT_DRAFT",
      "This can only be done while the Tournament is in Draft",
    );
  }
}
