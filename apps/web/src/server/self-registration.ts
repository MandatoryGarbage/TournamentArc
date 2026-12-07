import type { Participant, TournamentStatus } from "@tournamentarc/db";
import {
  dropEntryInput,
  editEntryNameInput,
  registerInput,
  setRegistrationOpenInput,
  type DropEntryInput,
  type EditEntryNameInput,
  type RegisterInput,
  type SetRegistrationOpenInput,
} from "@tournamentarc/shared";
import { NotFoundError, RuleViolationError } from "./errors";
import {
  livePublisher,
  participantsChangedEvents,
  publishAfterCommit,
  type LiveUpdatePublisher,
} from "./live-updates";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";
import { deleteParticipants } from "./participants";

// Self-registration for standalone Tournaments (docs/specs/registration.md §2, §3.1, §4.1, §5). The
// Admin's toggle is an ordinary Admin operation. What a Player does for themselves isn't: the acting
// User needn't have any role in the Tournament, so these lock the Tournament row (the same lock the
// Admin's operations take, so "registration is open" and "Stage 1 hasn't started" can't race them) and
// check ownership of the entry instead of a Staff role.

/**
 * Admin only (registration spec §3.1). Opens or closes registration. It can be opened only while the
 * Tournament is Published and in Draft, and only for a standalone Tournament (an Event has one switch
 * for all its Tournaments). Closing is allowed at any time, though unpublishing and starting Stage 1
 * already close it. Setting what it already is changes nothing.
 */
export async function setRegistrationOpen(
  db: Db,
  actingUserId: string,
  input: SetRegistrationOpenInput,
): Promise<{ registrationOpen: boolean }> {
  const { tournamentId, open } = parseInput(setRegistrationOpenInput, input);

  return db.$transaction(async (tx) => {
    const locked = await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    const current = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { published: true, eventId: true, registrationOpen: true },
    });
    if (open) {
      if (current.eventId !== null) throw notStandalone();
      if (!current.published) {
        throw new RuleViolationError(
          "TOURNAMENT_NOT_PUBLISHED",
          "Registration can only be opened while the Tournament is Published",
        );
      }
      requireDraft(locked);
    }
    if (current.registrationOpen === open) return { registrationOpen: open };
    await tx.tournament.update({ where: { id: tournamentId }, data: { registrationOpen: open } });
    return { registrationOpen: open };
  });
}

export interface RegisterResult {
  participant: Participant;
  /** Whether this registration created the User's Player (their first). */
  playerCreated: boolean;
}

/**
 * Any signed-in User (registration spec §2, §4.1). Enters their Player in a standalone Tournament
 * while registration is open. The first registration creates the Player, named after the User, and
 * links it; later ones reuse it. The Entry Name defaults to the Player's name. The new Participant
 * takes the next Seed after the current last one. Refused when registration is closed (which covers
 * Unpublished, and after Stage 1) and when the Player is already entered.
 *
 * An Unpublished or deleted Tournament is NotFoundError, so a User can't tell it exists.
 */
export async function registerForTournament(
  db: Db,
  actingUserId: string,
  input: RegisterInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<RegisterResult> {
  const { tournamentId, entryName } = parseInput(registerInput, input);

  const result = await db.$transaction(async (tx) => {
    const tournament = await lockTournamentOfPlayer(tx, tournamentId);
    if (!tournament.published) throw new NotFoundError("Tournament", tournamentId);
    if (tournament.eventId !== null) throw notStandalone();
    if (!tournament.registrationOpen || tournament.status !== "DRAFT") {
      throw new RuleViolationError("REGISTRATION_CLOSED", "Registration for this Tournament is closed");
    }

    const { player, created } = await playerOf(tx, actingUserId);
    const entered = await tx.participant.findUnique({
      where: { tournamentId_playerId: { tournamentId, playerId: player.id } },
      select: { id: true },
    });
    if (entered) {
      throw new RuleViolationError("PLAYER_ALREADY_PARTICIPANT", "You have already entered this Tournament");
    }

    // The Tournament's lock keeps two registrations from taking the same Seed.
    const last = await tx.participant.aggregate({ where: { tournamentId }, _max: { seed: true } });
    const participant = await tx.participant.create({
      data: {
        tournamentId,
        playerId: player.id,
        entryName: entryName ?? player.name,
        seed: (last._max.seed ?? 0) + 1,
      },
    });
    return { participant, playerCreated: created };
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return result;
}

/**
 * Changes the Entry Name of the acting User's own entry (registration spec §5) until the Tournament starts, even after registration has closed. Anyone else's entry
 * is NotFoundError, the same as one that doesn't exist.
 */
export async function editEntryName(
  db: Db,
  actingUserId: string,
  input: EditEntryNameInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<Participant> {
  const { tournamentId, participantId, entryName } = parseInput(editEntryNameInput, input);

  const participant = await db.$transaction(async (tx) => {
    requireDraft(await lockTournamentOfPlayer(tx, tournamentId));
    await requireOwnEntry(tx, tournamentId, participantId, actingUserId);
    return tx.participant.update({ where: { id: participantId }, data: { entryName } });
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return participant;
}

/**
 * The Player behind the acting User drops out of their entry until the Tournament starts, even after
 * registration has closed (registration spec §5). Removes that Participant only; the Player stays.
 * Anyone else's entry is NotFoundError, the same as one that doesn't exist.
 */
export async function dropEntry(
  db: Db,
  actingUserId: string,
  input: DropEntryInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  const { tournamentId, participantId } = parseInput(dropEntryInput, input);

  await db.$transaction(async (tx) => {
    requireDraft(await lockTournamentOfPlayer(tx, tournamentId));
    const { playerId } = await requireOwnEntry(tx, tournamentId, participantId, actingUserId);
    await deleteParticipants(tx, tournamentId, [{ id: participantId, playerId }]);
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
}

interface LockedForPlayer {
  id: string;
  status: TournamentStatus;
  published: boolean;
  eventId: string | null;
  registrationOpen: boolean;
}

/** Locks the Tournament row for the transaction, like `lockTournament` but for any User. */
export async function lockTournamentOfPlayer(tx: Tx, tournamentId: string): Promise<LockedForPlayer> {
  const [tournament] = await tx.$queryRaw<LockedForPlayer[]>`
    SELECT id, status, published, "eventId", "registrationOpen" FROM "Tournament"
    WHERE id = ${tournamentId} AND "deletedAt" IS NULL FOR UPDATE`;
  if (!tournament) throw new NotFoundError("Tournament", tournamentId);
  return tournament;
}

/**
 * The User's Player, created and linked on the first call (registration spec §2). Serialised per
 * User, so two first registrations at once can't make two Players (the unique index would refuse the
 * second, but this way it simply waits and finds the first).
 */
async function playerOf(
  tx: Tx,
  userId: string,
): Promise<{ player: { id: string; name: string }; created: boolean }> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`player:${userId}`}, 0))`;
  const existing = await tx.player.findUnique({ where: { userId }, select: { id: true, name: true } });
  if (existing) return { player: existing, created: false };
  const user = await tx.user.findUnique({ where: { id: userId }, select: { name: true } });
  if (!user) throw new NotFoundError("User", userId);
  const player = await tx.player.create({
    data: { name: user.name, userId },
    select: { id: true, name: true },
  });
  return { player, created: true };
}

/** The entry's Player, if the Participant is in this Tournament and belongs to the acting User's Player. */
export async function requireOwnEntry(
  tx: Tx,
  tournamentId: string,
  participantId: string,
  actingUserId: string,
): Promise<{ playerId: string }> {
  const participant = await tx.participant.findUnique({
    where: { id: participantId },
    select: { tournamentId: true, playerId: true, player: { select: { userId: true } } },
  });
  if (participant?.tournamentId !== tournamentId || participant.player.userId !== actingUserId) {
    throw new NotFoundError("Participant", participantId);
  }
  return { playerId: participant.playerId };
}

function notStandalone(): RuleViolationError {
  return new RuleViolationError(
    "TOURNAMENT_NOT_STANDALONE",
    "Registration for a Tournament in an Event is opened for the whole Event",
  );
}
