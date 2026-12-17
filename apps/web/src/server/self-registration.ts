import type { Participant, TournamentStatus } from "@tournamentarc/db";
import {
  dropEntryInput,
  editEntryNameInput,
  registerForEventInput,
  registerInput,
  setEventRegistrationOpenInput,
  setMaxTournamentsPerPlayerInput,
  setRegistrationOpenInput,
  setAllEntryNamesInput,
  type DropEntryInput,
  type EditEntryNameInput,
  type RegisterForEventInput,
  type RegisterInput,
  type SetEventRegistrationOpenInput,
  type SetMaxTournamentsPerPlayerInput,
  type SetRegistrationOpenInput,
  type SetAllEntryNamesInput,
} from "@tournamentarc/shared";
import { NotFoundError, RuleViolationError } from "./errors";
import { lockEvent } from "./event-operation";
import { countEntriesInEvent, lockPlayerInEvent, syncRegistrations } from "./event-registrations";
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
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<{ registrationOpen: boolean }> {
  const { tournamentId, open } = parseInput(setRegistrationOpenInput, input);

  const result = await db.$transaction(async (tx) => {
    const locked = await lockTournament(tx, tournamentId, actingUserId, "ADMIN");
    const current = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: {
        published: true,
        eventId: true,
        registrationOpen: true,
        checkInEnabled: true,
        checkInOpen: true,
      },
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
      // Opening check-in closes registration (registration spec §6.1), so nobody registers into a
      // check-in already under way.
      if (current.checkInEnabled && current.checkInOpen) {
        throw new RuleViolationError(
          "CHECK_IN_OPEN",
          "Registration can't be opened while check-in is open. Close check-in first",
        );
      }
    }
    if (current.registrationOpen === open) return { registrationOpen: open, changed: false };
    await tx.tournament.update({ where: { id: tournamentId }, data: { registrationOpen: open } });
    return { registrationOpen: open, changed: true };
  });
  // The entry rows on the Tournament's page follow it (registration spec §8).
  if (result.changed) await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return { registrationOpen: result.registrationOpen };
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
 * Event Admin only (registration spec §3.2). Opens or closes registration for the whole Event, which
 * covers every one of its Published Tournaments still in Draft: a Tournament that starts drops out on
 * its own (see `registerForEvent`), and no Tournament has a switch of its own. It can be opened only
 * while the Event is Published (unpublishing it closes it again). Closing is allowed at any time.
 * Setting what it already is changes nothing.
 */
export async function setEventRegistrationOpen(
  db: Db,
  actingUserId: string,
  input: SetEventRegistrationOpenInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<{ registrationOpen: boolean }> {
  const { eventId, open } = parseInput(setEventRegistrationOpenInput, input);

  const tournamentIds = await db.$transaction(async (tx) => {
    const locked = await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");
    if (open && !locked.published) {
      throw new RuleViolationError(
        "EVENT_NOT_PUBLISHED",
        "Registration can only be opened while the Event is Published",
      );
    }
    await tx.event.update({ where: { id: eventId }, data: { registrationOpen: open } });
    const tournaments = await tx.tournament.findMany({
      where: { eventId, deletedAt: null },
      select: { id: true },
    });
    return tournaments.map((t) => t.id);
  });
  // The entry rows on the Event's page and each Tournament's page follow it (registration spec §8).
  await publishAfterCommit(
    publisher,
    tournamentIds.flatMap((id) => participantsChangedEvents(id)),
  );
  return { registrationOpen: open };
}

export interface SetMaxTournamentsPerPlayerResult {
  /** What it is now: `null` for no limit. */
  maxTournamentsPerPlayer: number | null;
  /**
   * How many Players hold more entries in the Event than the new maximum. They keep every entry and can't
   * add more until they drop below it; the Admin is told (registration spec §3.3). Always 0 for no limit.
   */
  playersOverLimit: number;
}

/**
 * Event Admin only (registration spec §3.3). Sets the most of the Event's Tournaments one Player can be
 * entered in: a whole number of at least 1, or `null` for no limit. Lowering it removes nobody. The Event
 * is locked, so a registration under way sees either the old maximum or the new one, never a mix.
 */
export async function setMaxTournamentsPerPlayer(
  db: Db,
  actingUserId: string,
  input: SetMaxTournamentsPerPlayerInput,
): Promise<SetMaxTournamentsPerPlayerResult> {
  const { eventId, max } = parseInput(setMaxTournamentsPerPlayerInput, input);

  return db.$transaction(async (tx) => {
    await lockEvent(tx, eventId, actingUserId, "EVENT_ADMIN");
    await tx.event.update({ where: { id: eventId }, data: { maxTournamentsPerPlayer: max } });
    return {
      maxTournamentsPerPlayer: max,
      playersOverLimit: max === null ? 0 : await countPlayersOverLimit(tx, eventId, max),
    };
  });
}

/** How many Players are entered in more of the Event's Tournaments than `max`. */
export async function countPlayersOverLimit(tx: Tx, eventId: string, max: number): Promise<number> {
  const over = await tx.participant.groupBy({
    by: ["playerId"],
    where: { tournament: { eventId, deletedAt: null } },
    having: { playerId: { _count: { gt: max } } },
  });
  return over.length;
}

export interface RegisterForEventResult {
  participants: Participant[];
  /** Whether this registration created the User's Player (their first). */
  playerCreated: boolean;
}

/**
 * Any signed-in User (registration spec §2, §4.2). Enters their Player in each ticked Tournament of an
 * Event while the Event's registration is open: creates the Player's Registration for the Event, or
 * adds to it, with one Participant per Tournament, each at the bottom of that Tournament's Seeds. The
 * Entry Name of each defaults to the Player's name.
 *
 * All or nothing. Each Tournament must be Published, in this Event and still in Draft (one that has
 * started has dropped out of registration: REGISTRATION_CLOSED), and the Player mustn't already be
 * entered in it. An Unpublished Event, or a Tournament that isn't a Published one of this Event, is
 * NotFoundError, so a User can't tell it exists.
 */
export async function registerForEvent(
  db: Db,
  actingUserId: string,
  input: RegisterForEventInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<RegisterForEventResult> {
  const { eventId, entries } = parseInput(registerForEventInput, input);

  const result = await db.$transaction(async (tx) => {
    // Tournaments first (in a fixed order, so two registrations can't wait on each other), then the
    // Event, as every operation that touches both does.
    const tournaments: LockedForPlayer[] = [];
    for (const { tournamentId } of entries.toSorted((a, b) => (a.tournamentId < b.tournamentId ? -1 : 1))) {
      tournaments.push(await lockTournamentOfPlayer(tx, tournamentId));
    }
    const [event] = await tx.$queryRaw<
      { published: boolean; registrationOpen: boolean; maxTournamentsPerPlayer: number | null }[]
    >`
      SELECT published, "registrationOpen", "maxTournamentsPerPlayer" FROM "Event"
      WHERE id = ${eventId} AND "deletedAt" IS NULL FOR SHARE`;
    if (!event?.published) throw new NotFoundError("Event", eventId);
    for (const t of tournaments) {
      if (!t.published || t.eventId !== eventId) throw new NotFoundError("Tournament", t.id);
    }
    if (!event.registrationOpen) {
      throw new RuleViolationError("REGISTRATION_CLOSED", "Registration for this Event is closed");
    }
    const started = tournaments.find((t) => t.status !== "DRAFT");
    if (started) {
      throw new RuleViolationError(
        "REGISTRATION_CLOSED",
        `Registration for ${started.name} is closed: it has started`,
      );
    }
    // Opening a Tournament's check-in closes registration for it (registration spec §6.1).
    const checkingIn = tournaments.find((t) => t.checkInEnabled && t.checkInOpen);
    if (checkingIn) {
      throw new RuleViolationError(
        "REGISTRATION_CLOSED",
        `Registration for ${checkingIn.name} is closed: its check-in has started`,
      );
    }

    const { player, created } = await playerOf(tx, actingUserId);
    const already = await tx.participant.findFirst({
      where: { playerId: player.id, tournamentId: { in: tournaments.map((t) => t.id) } },
      select: { tournament: { select: { name: true } } },
    });
    if (already) {
      throw new RuleViolationError(
        "PLAYER_ALREADY_PARTICIPANT",
        `You have already entered ${already.tournament.name}`,
      );
    }

    // The maximum Tournaments per Player (registration spec §3.3). The Player's own lock makes two
    // requests from them take turns, so the second counts the first's entries (each statement sees what
    // the first committed). The Event's share lock above keeps an Admin from changing the maximum meanwhile.
    const max = event.maxTournamentsPerPlayer;
    if (max !== null) {
      await lockPlayerInEvent(tx, eventId, player.id);
      const held = await countEntriesInEvent(tx, eventId, player.id);
      if (held + entries.length > max) throw tournamentLimitReached(max, held, entries.length);
    }

    const participants: Participant[] = [];
    for (const { tournamentId, entryName } of entries) {
      // The Tournament's lock keeps two registrations from taking the same Seed.
      const last = await tx.participant.aggregate({ where: { tournamentId }, _max: { seed: true } });
      participants.push(
        await tx.participant.create({
          data: {
            tournamentId,
            playerId: player.id,
            entryName: entryName ?? player.name,
            seed: (last._max.seed ?? 0) + 1,
          },
        }),
      );
    }
    await syncRegistrations(tx, eventId, [player.id]);
    return { participants, playerCreated: created };
  });
  await publishAfterCommit(
    publisher,
    entries.flatMap((e) => participantsChangedEvents(e.tournamentId)),
  );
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

export interface SetAllEntryNamesResult {
  /** Entries in Draft that now have the name. */
  changed: number;
  /** Entries left alone because their Tournament has started or Completed. */
  skipped: number;
}

/**
 * Any signed-in User (registration spec §5.3). Sets one Entry Name on every one of their Player's
 * entries in the Event that is still in Draft, in one transaction: all of them change or none do. It
 * never touches an entry in a Tournament that has started or Completed, which it counts as skipped.
 * Each Tournament is locked first (in a fixed order, like `registerForEvent`), so one starting at the
 * same moment is either skipped or renamed, never half-way. An Event that doesn't exist is
 * NotFoundError; a User with no entries in it gets `{ changed: 0, skipped: 0 }`.
 */
export async function setAllEntryNames(
  db: Db,
  actingUserId: string,
  input: SetAllEntryNamesInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<SetAllEntryNamesResult> {
  const { eventId, entryName } = parseInput(setAllEntryNamesInput, input);

  const { result, changedTournamentIds } = await db.$transaction(async (tx) => {
    const event = await tx.event.findFirst({ where: { id: eventId, deletedAt: null }, select: { id: true } });
    if (!event) throw new NotFoundError("Event", eventId);
    const player = await tx.player.findUnique({ where: { userId: actingUserId }, select: { id: true } });
    const none = { result: { changed: 0, skipped: 0 }, changedTournamentIds: [] as string[] };
    if (!player) return none;

    const inEvent = { playerId: player.id, tournament: { eventId, deletedAt: null } };
    const tournamentIds = (await tx.participant.findMany({ where: inEvent, select: { tournamentId: true } }))
      .map((p) => p.tournamentId)
      .toSorted();
    const locked = new Map<string, LockedForPlayer>();
    for (const tournamentId of tournamentIds) {
      locked.set(tournamentId, await lockTournamentOfPlayer(tx, tournamentId));
    }
    // Read again under the locks: an entry may have been dropped since.
    const entries = await tx.participant.findMany({
      where: inEvent,
      select: { id: true, tournamentId: true },
    });
    const draft = entries.filter((e) => locked.get(e.tournamentId)?.status === "DRAFT");
    if (draft.length > 0) {
      await tx.participant.updateMany({ where: { id: { in: draft.map((e) => e.id) } }, data: { entryName } });
    }
    return {
      result: { changed: draft.length, skipped: entries.length - draft.length },
      changedTournamentIds: draft.map((e) => e.tournamentId),
    };
  });
  await publishAfterCommit(
    publisher,
    changedTournamentIds.flatMap((id) => participantsChangedEvents(id)),
  );
  return result;
}

interface LockedForPlayer {
  id: string;
  name: string;
  status: TournamentStatus;
  published: boolean;
  eventId: string | null;
  registrationOpen: boolean;
  checkInEnabled: boolean;
  checkInOpen: boolean;
}

/** Locks the Tournament row for the transaction, like `lockTournament` but for any User. */
export async function lockTournamentOfPlayer(tx: Tx, tournamentId: string): Promise<LockedForPlayer> {
  const [tournament] = await tx.$queryRaw<LockedForPlayer[]>`
    SELECT id, name, status, published, "eventId", "registrationOpen", "checkInEnabled", "checkInOpen"
    FROM "Tournament"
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

/**
 * The refusal the Register section shows beside a row ("limit reached"): the reason reads on its own,
 * and a Player who is over the maximum is told so.
 */
function tournamentLimitReached(max: number, held: number, adding: number): RuleViolationError {
  const tournaments = (n: number) => `${n} Tournament${n === 1 ? "" : "s"}`;
  return new RuleViolationError(
    "TOURNAMENT_LIMIT_REACHED",
    held >= max
      ? `You've reached the limit of ${tournaments(max)} in this Event. Drop one to enter another`
      : `You can enter ${tournaments(max - held)} more in this Event, not ${adding}: the limit is ${tournaments(max)}`,
  );
}

function notStandalone(): RuleViolationError {
  return new RuleViolationError(
    "TOURNAMENT_NOT_STANDALONE",
    "Registration for a Tournament in an Event is opened for the whole Event",
  );
}
