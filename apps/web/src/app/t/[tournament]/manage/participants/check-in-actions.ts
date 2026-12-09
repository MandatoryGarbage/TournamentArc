"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import {
  checkInParticipant,
  closeCheckIn,
  openCheckIn,
  removeNotCheckedIn,
  undoCheckIn,
} from "@/server/check-in";
import { getDb } from "@/server/db";
import {
  revalidateEventPages,
  revalidateManage,
  revalidatePublicPages,
} from "@/server/revalidate-tournament";

// Server Actions for check-in on the Participants screen (registration spec §6). Each revalidates the
// staff area, so the screen it's on comes back fresh. The other devices hear about it from the live update.

interface TournamentInput {
  tournamentId: string;
}
interface ParticipantInput extends TournamentInput {
  participantId: string;
}

/** Opening check-in closes registration, so the public Tournament and Event pages (and with them the staff area) are revalidated. */
export async function openCheckInAction(input: TournamentInput) {
  return runOperation(async () => {
    await openCheckIn(getDb(), (await requireUser()).id, input);
    revalidatePublicPages();
    revalidateEventPages();
  });
}

/** A Tournament in an Event takes registrations again once its check-in closes. */
export async function closeCheckInAction(input: TournamentInput) {
  return runOperation(async () => {
    await closeCheckIn(getDb(), (await requireUser()).id, input);
    revalidatePublicPages();
    revalidateEventPages();
  });
}

export async function checkInParticipantAction(input: ParticipantInput) {
  return runOperation(async () => {
    await checkInParticipant(getDb(), (await requireUser()).id, input);
    revalidateManage();
  });
}

export async function undoCheckInAction(input: ParticipantInput) {
  return runOperation(async () => {
    await undoCheckIn(getDb(), (await requireUser()).id, input);
    revalidateManage();
  });
}

/** Removes the Participants who haven't checked in. Event pages list Players, so they are revalidated too. */
export async function removeNotCheckedInAction(input: TournamentInput) {
  return runOperation(async () => {
    const { removed } = await removeNotCheckedIn(getDb(), (await requireUser()).id, input);
    revalidateManage();
    revalidateEventPages();
    return { removed };
  });
}
