"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { moveTournamentIntoEvent, moveTournamentOutOfEvent } from "@/server/event-tournaments";
import { revalidateEventPages, revalidatePublicPages } from "@/server/revalidate-tournament";
import { deleteTournament } from "@/server/tournaments";

// Server Actions for the Tournaments section of the Event dashboard (events spec §6.3). Creating a
// Tournament in the Event is the Create Tournament form with an `eventId`.

export interface MoveInInput {
  eventId: string;
  tournamentId: string;
  /** A new slug in the Event, when the Tournament's own is taken there. */
  slug?: string;
}

export async function moveTournamentInAction(input: MoveInInput) {
  return runOperation(async () => {
    const tournament = await moveTournamentIntoEvent(getDb(), (await requireUser()).id, input);
    revalidateEventPages();
    revalidatePublicPages();
    return { slug: tournament.slug };
  });
}

export interface MoveOutInput {
  tournamentId: string;
  /** A new slug among standalone Tournaments, when the Tournament's own is taken there. */
  slug?: string;
  /** Which Event Admin stays on as its Admin, when it has none of its own. */
  adminUserId?: string;
}

export async function moveTournamentOutAction(input: MoveOutInput) {
  return runOperation(async () => {
    const tournament = await moveTournamentOutOfEvent(getDb(), (await requireUser()).id, input);
    revalidateEventPages();
    revalidatePublicPages();
    return { slug: tournament.slug };
  });
}

/** Deletes a Tournament in the Event, from any state (a soft delete, as for a standalone one). */
export async function deleteEventTournamentAction(input: { tournamentId: string }) {
  return runOperation(async () => {
    await deleteTournament(getDb(), (await requireUser()).id, input);
    revalidateEventPages();
  });
}
