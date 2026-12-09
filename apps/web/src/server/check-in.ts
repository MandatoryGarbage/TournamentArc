import {
  checkInInput,
  checkInStateInput,
  setCheckInEnabledInput,
  type CheckInInput,
  type CheckInStateInput,
  type SetCheckInEnabledInput,
} from "@tournamentarc/shared";
import { NotFoundError, RuleViolationError } from "./errors";
import {
  livePublisher,
  participantsChangedEvents,
  publishAfterCommit,
  type LiveUpdatePublisher,
} from "./live-updates";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";
import { deleteParticipants, type ParticipantStageCheck } from "./participants";
import { lockTournamentOfPlayer, requireOwnEntry } from "./self-registration";

// Check-in (docs/specs/registration.md §6): how a Tournament confirms who's actually there before it
// starts. A Tournament has it on or off (`checkInEnabled`), and with it on an Admin opens and closes it
// by hand (`checkInOpen`). Everything here happens while the Tournament is in Draft, and starting Stage 1
// closes check-in (start-stage.ts). Each operation publishes `participants.changed` after commit, so
// the Participants screen updates without a reload.

const checkInOff = () =>
  new RuleViolationError("CHECK_IN_OFF", "Check-in isn't turned on for this Tournament");

/** Locks the Tournament for `required`, in Draft, with check-in turned on. */
async function lockForCheckIn(
  tx: Tx,
  tournamentId: string,
  actingUserId: string,
  required: "ADMIN" | "ORGANIZER",
) {
  requireDraft(await lockTournament(tx, tournamentId, actingUserId, required));
  const tournament = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { checkInEnabled: true, checkInOpen: true },
  });
  if (!tournament.checkInEnabled) throw checkInOff();
  return tournament;
}

/**
 * Admin only, while in Draft. Turns check-in on or off for the Tournament. Turning it off also closes
 * it; the check-ins already made are kept, in case it's turned on again.
 */
export async function setCheckInEnabled(
  db: Db,
  actingUserId: string,
  input: SetCheckInEnabledInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<{ enabled: boolean }> {
  const { tournamentId, enabled } = parseInput(setCheckInEnabledInput, input);

  await db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    await tx.tournament.update({
      where: { id: tournamentId },
      data: enabled ? { checkInEnabled: true } : { checkInEnabled: false, checkInOpen: false },
    });
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return { enabled };
}

/**
 * Admin only, while in Draft, with check-in on. Opening an open check-in changes nothing. Opening it
 * closes a standalone Tournament's registration, and can't be reopened while check-in is open
 * (setRegistrationOpen); in an Event, the Tournament drops out of the Event's registration while its
 * check-in is open (registerForEvent). So nobody registers into a check-in already under way.
 */
export async function openCheckIn(
  db: Db,
  actingUserId: string,
  input: CheckInStateInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  await setOpen(db, actingUserId, input, true, publisher);
}

/** Admin only, while in Draft, with check-in on. Closing removes nobody (spec §6.3). */
export async function closeCheckIn(
  db: Db,
  actingUserId: string,
  input: CheckInStateInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  await setOpen(db, actingUserId, input, false, publisher);
}

async function setOpen(
  db: Db,
  actingUserId: string,
  input: CheckInStateInput,
  open: boolean,
  publisher: LiveUpdatePublisher,
): Promise<void> {
  const { tournamentId } = parseInput(checkInStateInput, input);
  await db.$transaction(async (tx) => {
    await lockForCheckIn(tx, tournamentId, actingUserId, "ADMIN");
    await tx.tournament.update({
      where: { id: tournamentId },
      data: open ? { checkInOpen: true, registrationOpen: false } : { checkInOpen: false },
    });
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
}

/**
 * Marks the Participant checked in by `checkedById`, now. The step every way of checking in shares: the
 * Organizer's operation below, and a Player checking themselves in. One already checked in keeps its
 * time and who did it. The caller has locked the Tournament and checked the rules for its own actor.
 */
export async function markCheckedIn(
  tx: Tx,
  tournamentId: string,
  participantId: string,
  checkedById: string,
): Promise<void> {
  const participant = await tx.participant.findUnique({
    where: { id: participantId },
    select: { tournamentId: true, checkedInAt: true },
  });
  if (participant?.tournamentId !== tournamentId) throw new NotFoundError("Participant", participantId);
  if (participant.checkedInAt) return;
  await tx.participant.update({
    where: { id: participantId },
    data: { checkedInAt: new Date(), checkedInById: checkedById },
  });
}

/**
 * Organizer (or Admin), while in Draft, with check-in on. Checks anyone in, for example at the venue
 * desk, whether or not check-in is open: a Player with no User can only be checked in this way.
 */
export async function checkInParticipant(
  db: Db,
  actingUserId: string,
  input: CheckInInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  const { tournamentId, participantId } = parseInput(checkInInput, input);
  await db.$transaction(async (tx) => {
    await lockForCheckIn(tx, tournamentId, actingUserId, "ORGANIZER");
    await markCheckedIn(tx, tournamentId, participantId, actingUserId);
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
}

/**
 * Any signed-in User, for their own entry (spec §6.2): a Player checks themselves in, but only while
 * check-in is open (an Organizer can check anyone in while it's closed). Someone else's entry, and one
 * whose Player has no User, is NotFoundError, the same as one that doesn't exist. Already checked in
 * changes nothing. Undoing is the Organizer's alone.
 */
export async function checkInSelf(
  db: Db,
  actingUserId: string,
  input: CheckInInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  const { tournamentId, participantId } = parseInput(checkInInput, input);
  await db.$transaction(async (tx) => {
    requireDraft(await lockTournamentOfPlayer(tx, tournamentId));
    await requireOwnEntry(tx, tournamentId, participantId, actingUserId);
    const { checkInEnabled, checkInOpen } = await tx.tournament.findUniqueOrThrow({
      where: { id: tournamentId },
      select: { checkInEnabled: true, checkInOpen: true },
    });
    if (!checkInEnabled) throw checkInOff();
    if (!checkInOpen) {
      throw new RuleViolationError("CHECK_IN_CLOSED", "Check-in isn't open for this Tournament");
    }
    await markCheckedIn(tx, tournamentId, participantId, actingUserId);
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
}

/** Organizer (or Admin), while in Draft, with check-in on. Undoes a check-in. */
export async function undoCheckIn(
  db: Db,
  actingUserId: string,
  input: CheckInInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<void> {
  const { tournamentId, participantId } = parseInput(checkInInput, input);
  await db.$transaction(async (tx) => {
    await lockForCheckIn(tx, tournamentId, actingUserId, "ORGANIZER");
    const participant = await tx.participant.findUnique({
      where: { id: participantId },
      select: { tournamentId: true },
    });
    if (participant?.tournamentId !== tournamentId) throw new NotFoundError("Participant", participantId);
    await tx.participant.update({
      where: { id: participantId },
      data: { checkedInAt: null, checkedInById: null },
    });
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
}

export interface RemoveNotCheckedInResult {
  /** How many Participants were removed. */
  removed: number;
  stageCheck: ParticipantStageCheck;
}

/**
 * Admin only, while in Draft, once check-in is closed (spec §6.3). Removes every Participant who hasn't
 * checked in, each as if the Admin had removed it, so Registrations are kept in step. Their Players stay.
 * Check-in has to be closed first, so nobody is removed who could still check themselves in.
 */
export async function removeNotCheckedIn(
  db: Db,
  actingUserId: string,
  input: CheckInStateInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<RemoveNotCheckedInResult> {
  const { tournamentId } = parseInput(checkInStateInput, input);
  const result = await db.$transaction(async (tx) => {
    const { checkInOpen } = await lockForCheckIn(tx, tournamentId, actingUserId, "ADMIN");
    if (checkInOpen) {
      throw new RuleViolationError(
        "CHECK_IN_STILL_OPEN",
        "Close check-in before removing the Participants who haven't checked in",
      );
    }
    const notCheckedIn = await tx.participant.findMany({
      where: { tournamentId, checkedInAt: null },
      select: { id: true, playerId: true },
    });
    const { stageCheck } = await deleteParticipants(tx, tournamentId, notCheckedIn);
    return { removed: notCheckedIn.length, stageCheck };
  });
  if (result.removed > 0) await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return result;
}
