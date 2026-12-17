import type { Tx } from "./operation";

// Keeping Registrations in step with Participants (docs/specs/events.md §5.3). A Registration stores
// only that a Player is entered in an Event: the Tournaments it covers are the Player's Participants in
// the Event's non-deleted Tournaments, read when needed. So there's one rule, and every operation that
// adds or removes a Participant, or deletes or takes down one of the Event's Tournaments, applies
// it after making its change, in the same transaction:
//
//   a Player has a Registration in an Event exactly when they're a Participant in at least one of the
//   Event's non-deleted Tournaments.

/**
 * Serialises everything that changes one Player's entries in one Event, for the rest of the transaction.
 * Two Tournaments of an Event can change at once, so each Player's Registration is serialised on its own:
 * otherwise one could remove it as empty just as the other adds to it, and two registrations could both
 * pass the maximum Tournaments per Player (registration spec §3.3). Advisory locks are re-entrant
 * within a transaction, so taking it twice is harmless.
 */
export async function lockPlayerInEvent(tx: Tx, eventId: string, playerId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`registration:${eventId}:${playerId}`}, 0))`;
}

/**
 * How many of the Event's Tournaments the Player is entered in: every entry they hold, including
 * Tournaments that have started or Completed and entries an Admin added. A deleted Tournament doesn't
 * count (registration spec §3.3).
 */
export async function countEntriesInEvent(tx: Tx, eventId: string, playerId: string): Promise<number> {
  return tx.participant.count({ where: { playerId, tournament: { eventId, deletedAt: null } } });
}

/** Why a Player at or over the maximum can't enter another Tournament: the text beside a row and in the refusal. */
export function limitReachedMessage(max: number): string {
  return `You've reached the limit of ${max} Tournament${max === 1 ? "" : "s"} in this Event. Drop one to enter another`;
}

/**
 * The Event's Registration for each of these Players is created if they now have a Participant in one
 * of its Tournaments, and removed if they no longer do.
 */
export async function syncRegistrations(
  tx: Tx,
  eventId: string,
  playerIds: readonly string[],
): Promise<void> {
  // Sorted, so two transactions syncing overlapping Players (removing the no-shows of two of the
  // Event's Tournaments at once, say) take the per-Player locks below in the same order and can't
  // deadlock.
  for (const playerId of [...new Set(playerIds)].sort()) {
    await lockPlayerInEvent(tx, eventId, playerId);
    const entered = await countEntriesInEvent(tx, eventId, playerId);
    if (entered > 0) {
      await tx.registration.upsert({
        where: { playerId_eventId: { playerId, eventId } },
        create: { playerId, eventId },
        update: {},
      });
    } else {
      await tx.registration.deleteMany({ where: { playerId, eventId } });
    }
  }
}

/**
 * The same for every Player with a Participant in the Tournament. Call it after the Tournament has
 * been deleted or taken down (pass its Event), so that its Participants no longer count towards their
 * Registrations.
 */
export async function syncRegistrationsOfTournament(
  tx: Tx,
  eventId: string,
  tournamentId: string,
): Promise<void> {
  const participants = await tx.participant.findMany({ where: { tournamentId }, select: { playerId: true } });
  await syncRegistrations(
    tx,
    eventId,
    participants.map((p) => p.playerId),
  );
}
