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
  setAllEntryNames,
} from "@/server/self-registration";
import { myEntries, type EntriesScope } from "@/server/tournament-lists";

// Server Actions for a Player's own entries (docs/specs/registration.md §4.1, §5, §7): the Register
// control on a Tournament page and the Entered section of My Tournaments. Each change ends by
// revalidating the pages that list Participants, so they come back fresh.

/**
 * Who's looking, for the entry rows of an Event's page or a Tournament's: a SignedOutError when nobody
 * is, else their name and a row per Tournament. Read-only.
 */
export async function myEntriesAction(input: EntriesScope) {
  return runOperation(async () => myEntries(getDb(), (await requireUser()).id, input));
}

/**
 * Enters the acting User's Player in one Tournament (registration spec §4): a standalone Tournament, or
 * one of an Event's (which creates or extends their Registration). Each Enter is its own action.
 */
export async function enterAction(input: { tournamentId: string; entryName?: string }) {
  return runOperation(async () => {
    const userId = (await requireUser()).id;
    const db = getDb();
    const tournament = await db.tournament.findFirst({
      where: { id: input.tournamentId, deletedAt: null },
      select: { eventId: true },
    });
    const participant = tournament?.eventId
      ? (await registerForEvent(db, userId, { eventId: tournament.eventId, entries: [input] }))
          .participants[0]!
      : (await registerForTournament(db, userId, input)).participant;
    revalidateAfterEntryChange();
    return { participantId: participant.id, entryName: participant.entryName };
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

/** "Use this name for all my entries": one atomic operation per Event (registration spec §5.3). */
export async function setAllEntryNamesAction(input: { eventId: string; entryName: string }) {
  return runOperation(async () => {
    const result = await setAllEntryNames(getDb(), (await requireUser()).id, input);
    revalidateAfterEntryChange();
    return result;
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
