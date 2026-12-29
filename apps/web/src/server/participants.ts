import type { StageCheck } from "@tournamentarc/bracket-engine";
import type { Participant } from "@tournamentarc/db";
import {
  addParticipantInput,
  editParticipantInput,
  removeParticipantInput,
  type AddParticipantInput,
  type EditParticipantInput,
  type RemoveParticipantInput,
} from "@tournamentarc/shared";
import { NotFoundError, RuleViolationError } from "./errors";
import { syncRegistrations } from "./event-registrations";
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";
import {
  livePublisher,
  participantsChangedEvents,
  publishAfterCommit,
  type LiveUpdatePublisher,
} from "./live-updates";
import { closeSeedGaps } from "./seeds";
import { runStageChecks } from "./stage-checks";

// Participants can only change while the Tournament is in Draft: once the first Stage starts,
// its Participants are locked (docs/specs/tournament-core.md §4.2).
//
// Adding or removing a Participant reruns the Stage checks (spec §4.1) and returns them, but never
// fails because of them: Participants arrive over time, so Stages are often blocked by too few
// Participants until registration closes. Start Stage is where the checks have to pass.

/**
 * The Stage checks rerun for the new number of Participants, or `null` when no Stages are defined.
 * Blocked problems and warnings are kept apart, as the engine reports them.
 */
export type ParticipantStageCheck = StageCheck | null;

export interface AddParticipantResult {
  participant: Participant;
  stageCheck: ParticipantStageCheck;
}

/**
 * Admin only. Picks an existing Player, or types a name to create a new one. A Player can be at
 * most one Participant in a Tournament.
 */
export async function addParticipant(
  db: Db,
  actingUserId: string,
  input: AddParticipantInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<AddParticipantResult> {
  const { tournamentId, player, entryName } = parseInput(addParticipantInput, input);

  const result = await db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    let playerId: string;
    if ("playerId" in player) {
      const existing = await tx.player.findUnique({
        where: { id: player.playerId },
        select: { id: true, userId: true },
      });
      // A Player linked to a User can only enter by the User registering. Refuse it like one that
      // doesn't exist, so its id can't be guessed or replayed.
      if (!existing || existing.userId !== null) throw new NotFoundError("Player", player.playerId);
      const entered = await tx.participant.findUnique({
        where: { tournamentId_playerId: { tournamentId, playerId: existing.id } },
        select: { id: true },
      });
      if (entered) {
        throw new RuleViolationError(
          "PLAYER_ALREADY_PARTICIPANT",
          "This Player is already a Participant in this Tournament",
        );
      }
      playerId = existing.id;
    } else {
      playerId = (await tx.player.create({ data: { name: player.name } })).id;
    }

    const participant = await tx.participant.create({ data: { tournamentId, playerId, entryName } });
    await syncRegistrationsInEvent(tx, tournamentId, playerId);
    return { participant, stageCheck: await runStageChecks(tx, tournamentId) };
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return result;
}

/** Admin only, while in Draft. Changes the Entry Name. Seeds are changed with Set Seeds. */
export async function editParticipant(
  db: Db,
  actingUserId: string,
  input: EditParticipantInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<Participant> {
  const { tournamentId, participantId, entryName } = parseInput(editParticipantInput, input);

  const participant = await db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    await requireParticipant(tx, tournamentId, participantId);

    return tx.participant.update({ where: { id: participantId }, data: { entryName } });
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return participant;
}

/**
 * Admin only, while in Draft. The Player stays, so they can be added again later. The seeded
 * Participants below move up to close the gap. Returns the rerun Stage checks.
 */
export async function removeParticipant(
  db: Db,
  actingUserId: string,
  input: RemoveParticipantInput,
  publisher: LiveUpdatePublisher = livePublisher(),
): Promise<{ stageCheck: ParticipantStageCheck }> {
  const { tournamentId, participantId } = parseInput(removeParticipantInput, input);

  const result = await db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    const { playerId } = await requireParticipant(tx, tournamentId, participantId);

    return deleteParticipants(tx, tournamentId, [{ id: participantId, playerId }]);
  });
  await publishAfterCommit(publisher, participantsChangedEvents(tournamentId));
  return result;
}

/**
 * Deletes the Participants, renumbers the remaining Seeds and keeps the Registrations in step, as an
 * Admin removing them would: the one place Participants are removed. The caller has locked the
 * Tournament and checked it's in Draft.
 */
export async function deleteParticipants(
  tx: Tx,
  tournamentId: string,
  participants: readonly { id: string; playerId: string }[],
): Promise<{ stageCheck: ParticipantStageCheck }> {
  await tx.participant.deleteMany({ where: { id: { in: participants.map((p) => p.id) }, tournamentId } });
  await closeSeedGaps(tx, tournamentId);
  await syncRegistrationsInEvent(
    tx,
    tournamentId,
    participants.map((p) => p.playerId),
  );
  return { stageCheck: await runStageChecks(tx, tournamentId) };
}

/** The Participant's Player. */
async function requireParticipant(
  tx: Tx,
  tournamentId: string,
  participantId: string,
): Promise<{ playerId: string }> {
  const participant = await tx.participant.findUnique({
    where: { id: participantId },
    select: { tournamentId: true, playerId: true },
  });
  if (participant?.tournamentId !== tournamentId) throw new NotFoundError("Participant", participantId);
  return participant;
}

/**
 * Keeps the Player's Registration in step (events spec §5.3) when the Tournament is in an Event: a
 * Player added gets one or has the Tournament added to it, and one removed has it taken off, which
 * removes a Registration left empty. Nothing to do for a standalone Tournament, which has none.
 */
async function syncRegistrationsInEvent(
  tx: Tx,
  tournamentId: string,
  playerIds: readonly string[] | string,
): Promise<void> {
  const { eventId } = await tx.tournament.findUniqueOrThrow({
    where: { id: tournamentId },
    select: { eventId: true },
  });
  if (eventId !== null)
    await syncRegistrations(tx, eventId, typeof playerIds === "string" ? [playerIds] : playerIds);
}
