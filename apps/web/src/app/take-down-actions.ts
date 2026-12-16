"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import {
  revalidateEventPages,
  revalidateManage,
  revalidatePublicPages,
} from "@/server/revalidate-tournament";
import type { TakeDownTarget } from "@tournamentarc/shared";
import { takeDownEvent, takeDownTournament } from "@/server/take-down";
import { lookUpTakeDownTarget } from "@/server/take-down-lookup";

// Server Actions for a site admin's Take down (ADR-0005, Moderation), used from the public Tournament
// and Event pages (the client leaves them for `/`, as they're a 404 afterwards) and from the Take down
// page (`/admin/take-down`), which also looks things up.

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

/** What a pasted link or slug points to, for the Take down page. Site admins only. */
export async function lookUpTakeDownTargetAction(input: TakeDownTarget) {
  return runOperation(async () => lookUpTakeDownTarget(getDb(), (await requireUser()).id, input));
}
