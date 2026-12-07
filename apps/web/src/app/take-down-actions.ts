"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import {
  revalidateEventPages,
  revalidateManage,
  revalidatePublicPages,
} from "@/server/revalidate-tournament";
import { takeDownEvent, takeDownTournament } from "@/server/take-down";

// Server Actions for a site admin's Take down (ADR-0005, Moderation), used from the public Tournament
// and Event pages. The pages are a 404 afterwards, so the client leaves them for `/`.

export async function takeDownTournamentAction(input: { tournamentId: string }) {
  return runOperation(async () => {
    await takeDownTournament(getDb(), (await requireUser()).id, input);
    revalidatePublicPages();
    revalidateManage();
    revalidateEventPages();
  });
}

export async function takeDownEventAction(input: { eventId: string }) {
  return runOperation(async () => {
    await takeDownEvent(getDb(), (await requireUser()).id, input);
    revalidatePublicPages();
    revalidateManage();
    revalidateEventPages();
  });
}
