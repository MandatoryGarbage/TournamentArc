import type { Tx } from "./operation";

// Keeping Registrations in step with Participants (docs/specs/events.md §5.3). A Registration stores
// only that a Player is entered in an Event: the Tournaments it covers are the Player's Participants in
// the Event's non-deleted Tournaments, read when needed. So there's one rule, and every operation that
// adds or removes a Participant, or moves a Tournament in or out of an Event, or deletes one, applies
// it after making its change, in the same transaction:
//
//   a Player has a Registration in an Event exactly when they're a Participant in at least one of the
//   Event's non-deleted Tournaments.

/**
 * The Event's Registration for each of these Players is created if they now have a Participant in one
 * of its Tournaments, and removed if they no longer do.
 */
export async function syncRegistrations(
  tx: Tx,
  eventId: string,
  playerIds: readonly string[],
): Promise<void> {
  for (const playerId of new Set(playerIds)) {
    // Two Tournaments of one Event can change at once, so each Player's Registration is serialised
    // on its own: otherwise one could remove it as empty just as the other adds to it.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`registration:${eventId}:${playerId}`}, 0))`;
    const entered = await tx.participant.count({
      where: { playerId, tournament: { eventId, deletedAt: null } },
    });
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
 * moved into the Event, or out of it or been deleted (pass the Event it was in), so that its
 * Participants count, or no longer count, towards their Registrations.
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
