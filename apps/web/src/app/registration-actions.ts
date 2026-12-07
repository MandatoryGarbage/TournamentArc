"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { revalidateEventPages, revalidatePublicPages } from "@/server/revalidate-tournament";
import { checkInSelf } from "@/server/check-in";
import {
  dropEntry,
  editEntryName,
  registerForEvent,
  registerForTournament,
} from "@/server/self-registration";
import { myEventRegistration, myRegistration } from "@/server/tournament-lists";

// Server Actions for a Player's own entries (docs/specs/registration.md §4.1, §5, §7): the Register
// control on a Tournament page and the Entered section of My Tournaments. Each change ends by
// revalidating the pages that list Participants, so they come back fresh.

/** Who's looking: a SignedOutError when nobody is, else their name and entry. Read-only. */
export async function myRegistrationAction(input: { tournamentId: string }) {
  return runOperation(async () => myRegistration(getDb(), (await requireUser()).id, input.tournamentId));
}

export async function registerAction(input: { tournamentId: string; entryName?: string }) {
  return runOperation(async () => {
    const { participant } = await registerForTournament(getDb(), (await requireUser()).id, input);
    revalidateAfterEntryChange();
    return { participantId: participant.id, entryName: participant.entryName };
  });
}

/** Who's looking, for an Event's Register section: a SignedOutError when nobody is. Read-only. */
export async function myEventRegistrationAction(input: { eventId: string }) {
  return runOperation(async () => myEventRegistration(getDb(), (await requireUser()).id, input.eventId));
}

/** Registers for the ticked Tournaments of an Event (registration spec §4.2). */
export async function registerForEventAction(input: {
  eventId: string;
  entries: { tournamentId: string; entryName?: string }[];
}) {
  return runOperation(async () => {
    const { participants } = await registerForEvent(getDb(), (await requireUser()).id, input);
    revalidateAfterEntryChange();
    return {
      entries: participants.map((p) => ({
        tournamentId: p.tournamentId,
        participantId: p.id,
        entryName: p.entryName,
      })),
    };
  });
}

export async function editEntryNameAction(input: {
  tournamentId: string;
  participantId: string;
  entryName: string;
}) {
  return runOperation(async () => {
    const participant = await editEntryName(getDb(), (await requireUser()).id, input);
    revalidateAfterEntryChange();
    return { entryName: participant.entryName };
  });
}

export async function dropEntryAction(input: { tournamentId: string; participantId: string }) {
  return runOperation(async () => {
    await dropEntry(getDb(), (await requireUser()).id, input);
    revalidateAfterEntryChange();
    return { dropped: true as const };
  });
}

export async function checkInAction(input: { tournamentId: string; participantId: string }) {
  return runOperation(async () => {
    await checkInSelf(getDb(), (await requireUser()).id, input);
    revalidateAfterEntryChange();
    return { checkedIn: true as const };
  });
}

function revalidateAfterEntryChange(): void {
  revalidatePublicPages();
  revalidateEventPages();
}
