import type { Prisma, PrismaClient, Role, TournamentStatus } from "@tournamentarc/db";
import type { z } from "zod";
import { effectiveRoleOf } from "./effective-role";
import { ForbiddenError, InvalidInputError, RuleViolationError } from "./errors";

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

/**
 * The one place the staff-only rule lives (docs/specs/tournament-core.md §3): `staffRole` is the
 * acting User's effective role in the Tournament (effective-role.ts: the higher of their Tournament
 * role and their role in its Event), or `undefined` if they have none or there's no such
 * Tournament. Either way it's ForbiddenError, so a User can't tell which Tournament ids exist.
 * An Organizer where an Admin is required is ForbiddenError too. An Admin also counts as an Organizer.
 */
export function requireStaffRole(staffRole: Role | undefined, required: Role): void {
  if (!staffRole || (required === "ADMIN" && staffRole !== "ADMIN")) throw new ForbiddenError(required);
}

export interface LockedTournament {
  id: string;
  status: TournamentStatus;
  published: boolean;
}

/**
 * Locks the Tournament row for the rest of the transaction, then checks that the acting User holds
 * `required` (an Admin also counts as an Organizer). ForbiddenError if not, or if there's no such
 * Tournament (see requireStaffRole).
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
    SELECT id, status, published FROM "Tournament" WHERE id = ${tournamentId} AND "deletedAt" IS NULL FOR UPDATE`;
  // A missing or deleted Tournament is refused like a User who isn't Staff of it.
  requireStaffRole(tournament && (await effectiveRoleOf(tx, tournamentId, actingUserId)), required);

  return tournament!;
}

export function requireStarted(tournament: LockedTournament): void {
  if (tournament.status !== "STARTED") {
    throw new RuleViolationError(
      "TOURNAMENT_NOT_STARTED",
      "This can only be done while the Tournament is Started",
    );
  }
}

/**
 * Results are paused while a Started Tournament is Unpublished (ui-core spec §5.3): reporting a
 * Match, a DQ or a correction is refused with RESULTS_PAUSED until it's Published again. Seating (call
 * and uncall) and everything else staff do is unaffected. A Draft or Completed Tournament isn't paused.
 * The offline queue treats this refusal as "hold and retry", not a Conflict (lib/offline/replay.ts).
 */
export function requireResultsOpen(tournament: LockedTournament): void {
  if (tournament.status === "STARTED" && !tournament.published) {
    throw new RuleViolationError(
      "RESULTS_PAUSED",
      "Unpublished, results paused: this Tournament is in progress but Unpublished, so Match results " +
        "can't be reported or corrected until it's Published again",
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
