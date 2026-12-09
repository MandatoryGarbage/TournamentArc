"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { revalidateEventPages } from "@/server/revalidate-tournament";
import { deleteTournament } from "@/server/tournaments";

// Server Actions for the Tournaments section of the Event dashboard (events spec §6.3). Creating a
// Tournament in the Event is the Create Tournament form with an `eventId`.

/** Deletes a Tournament in the Event, from any state (a soft delete, as for a standalone one). */
export async function deleteEventTournamentAction(input: { tournamentId: string }) {
  return runOperation(async () => {
    await deleteTournament(getDb(), (await requireUser()).id, input);
    revalidateEventPages();
  });
}
