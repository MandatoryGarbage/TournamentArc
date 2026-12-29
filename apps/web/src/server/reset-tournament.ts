import { resetTournamentInput, type ResetTournamentInput } from "@tournamentarc/shared";
import { RuleViolationError } from "./errors";
import { effectiveRoleOf } from "./effective-role";
import { livePublisher, publishAfterCommit, type LiveUpdatePublisher } from "./live-updates";
import { lockTournament, parseInput, requireStaffRole, type Db } from "./operation";

export const RESET_MESSAGE = "This Tournament was reset";

export const tournamentReset = () => new RuleViolationError("TOURNAMENT_RESET", RESET_MESSAGE);

/**
 * Admin only, from Started or Completed. Returns the Tournament to Draft in one transaction, deleting
 * everything produced by play: every Match with its result, the Tournament DQs and the Placements.
 * Participants (Entry Names, Seeds, check-in marks), Stages and their settings, and staff are kept, and
 * whether it's Published, registration and check-in are left as they are. It can't be undone.
 *
 * Counts the reset, which is how Queued reports made before it are told apart. After commit, publishes
 * `tournament.reset`.
 */
export async function resetTournament(
  db: Db,
  actingUserId: string,
  input: ResetTournamentInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  const { tournamentId } = parseInput(resetTournamentInput, input);

  await db.$transaction(async (tx) => {
    const { status } = await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    if (status === "DRAFT") {
      throw new RuleViolationError("TOURNAMENT_NOT_STARTED", "This Tournament hasn't started");
    }
    await tx.match.deleteMany({ where: { tournamentId } });
    await tx.placement.deleteMany({ where: { participant: { tournamentId } } });
    await tx.participant.updateMany({
      where: { tournamentId, tournamentDqAt: { not: null } },
      data: { tournamentDqAt: null, tournamentDqById: null },
    });
    await tx.stage.updateMany({
      where: { tournamentId },
      data: { status: "DRAFT", startedAt: null, startedById: null },
    });
    await tx.tournament.update({
      where: { id: tournamentId },
      data: { status: "DRAFT", resetCount: { increment: 1 } },
    });
  });
  await publishAfterCommit(publisher, [{ type: "tournament.reset", tournamentId }]);
}

/**
 * Organizer (or Admin). Refuses a Queued report entered before the Tournament's last reset
 * (`resetCount`, absent meaning none seen), so it's never applied to a new Match.
 */
export async function requireNotResetSince(
  db: Db,
  actingUserId: string,
  tournamentId: string,
  resetCount = 0,
): Promise<void> {
  requireStaffRole(await effectiveRoleOf(db, tournamentId, actingUserId), "ORGANIZER");
  if ((await resetCountOf(db, tournamentId)) > resetCount) throw tournamentReset();
}

/** How many times the Tournament has been reset. Doesn't check who's asking: the caller does. */
export async function resetCountOf(db: Db, tournamentId: string): Promise<number> {
  const tournament = await db.tournament.findUnique({
    where: { id: tournamentId },
    select: { resetCount: true },
  });
  return tournament?.resetCount ?? 0;
}
