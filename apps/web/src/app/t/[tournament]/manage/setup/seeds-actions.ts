"use server";

import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { setSeeds, shuffleSeeds } from "@/server/seeds";
import { revalidateSetup } from "./revalidate";

// Server Actions for the Seeds section. Both are Admin only and refused once the Tournament has
// started (the operations check, not the UI).

export interface SaveSeedsInput {
  tournamentId: string;
  slug: string;
  /** Every Participant, top Seed first. */
  participantIds: string[];
}

export async function saveSeedsAction({ slug, tournamentId, participantIds }: SaveSeedsInput) {
  return runOperation(async () => {
    const saved = await setSeeds(getDb(), (await requireUser()).id, { tournamentId, participantIds });
    revalidateSetup(slug);
    return { participantIds: saved.map((p) => p.id) };
  });
}

export async function shuffleSeedsAction({ slug, tournamentId }: { slug: string; tournamentId: string }) {
  return runOperation(async () => {
    const saved = await shuffleSeeds(getDb(), (await requireUser()).id, { tournamentId });
    revalidateSetup(slug);
    return { participantIds: saved.map((p) => p.id) };
  });
}
