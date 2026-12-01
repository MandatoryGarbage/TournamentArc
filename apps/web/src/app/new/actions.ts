"use server";

import { revalidatePath } from "next/cache";
import type { CreateTournamentInput } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { createTournament } from "@/server/tournaments";

/** Creates the Tournament for the signed-in User, who becomes its Admin. Returns the slug to open. */
export async function createTournamentAction(input: CreateTournamentInput) {
  return runOperation(async () => {
    const user = await requireUser();
    const tournament = await createTournament(getDb(), user.id, input);
    revalidatePath("/");
    return { slug: tournament.slug };
  });
}
