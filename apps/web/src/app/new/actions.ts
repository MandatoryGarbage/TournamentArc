"use server";

import { revalidateEventPages } from "@/server/revalidate-tournament";
import type { CreateTitleInput, CreateTournamentInput } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createTitle } from "@/server/titles";
import { createTournament } from "@/server/tournaments";

/** Creates the Tournament for the signed-in User, who becomes its Admin. Returns the slug to open. */
export async function createTournamentAction(input: CreateTournamentInput) {
  return runOperation(async () => {
    const user = await requireUser();
    const tournament = await createTournament(getDb(), user.id, input);
    revalidateEventPages();
    return { slug: tournament.slug };
  });
}

/** Adds a Title by name, for a site admin. Returns it so the form can pick it. */
export async function createTitleAction(input: CreateTitleInput) {
  return runOperation(async () => {
    const user = await requireUser();
    return createTitle(getDb(), user.id, input);
  });
}
