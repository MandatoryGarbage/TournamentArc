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
import { lockTournament, parseInput, requireDraft, type Db, type Tx } from "./operation";

// Participants can only change while the Tournament is in Draft: once the first Stage starts,
// its Participants are locked (docs/specs/tournament-core.md §4.2).

/**
 * Admin only. Picks an existing Player, or types a name to create a new one. A Player can be at
 * most one Participant in a Tournament.
 */
export async function addParticipant(
  db: Db,
  actingUserId: string,
  input: AddParticipantInput,
): Promise<Participant> {
  const { tournamentId, player, entryName } = parseInput(addParticipantInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));

    let playerId: string;
    if ("playerId" in player) {
      const existing = await tx.player.findUnique({ where: { id: player.playerId }, select: { id: true } });
      if (!existing) throw new NotFoundError("Player", player.playerId);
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

    return tx.participant.create({ data: { tournamentId, playerId, entryName } });
  });
}

/** Admin only, while in Draft. Changes the Entry Name. Seeds are changed with Set Seeds. */
export async function editParticipant(
  db: Db,
  actingUserId: string,
  input: EditParticipantInput,
): Promise<Participant> {
  const { tournamentId, participantId, entryName } = parseInput(editParticipantInput, input);

  return db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    await requireParticipant(tx, tournamentId, participantId);

    return tx.participant.update({ where: { id: participantId }, data: { entryName } });
  });
}

/** Admin only, while in Draft. The Player stays, so they can be added again later. */
export async function removeParticipant(
  db: Db,
  actingUserId: string,
  input: RemoveParticipantInput,
): Promise<void> {
  const { tournamentId, participantId } = parseInput(removeParticipantInput, input);

  await db.$transaction(async (tx) => {
    requireDraft(await lockTournament(tx, tournamentId, actingUserId, "ADMIN"));
    await requireParticipant(tx, tournamentId, participantId);

    await tx.participant.delete({ where: { id: participantId } });
  });
}

async function requireParticipant(tx: Tx, tournamentId: string, participantId: string): Promise<void> {
  const participant = await tx.participant.findUnique({
    where: { id: participantId },
    select: { tournamentId: true },
  });
  if (participant?.tournamentId !== tournamentId) throw new NotFoundError("Participant", participantId);
}
