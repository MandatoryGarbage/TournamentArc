"use server";

import { revalidatePath } from "next/cache";
import type { CorrectResultInput } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { correctResult } from "@/server/corrections";
import { correctionPreviewView } from "@/server/correction-view";
import { getDb } from "@/server/db";

// Server Actions for correcting a Completed Match from the Match panel (UI spec §6.5).

/** The Matches a winner-changing correction of this Match would clear, and any blocking it. */
export async function correctionPreviewAction(input: { tournamentId: string; matchId: string }) {
  return runOperation(async () => correctionPreviewView(getDb(), (await requireUser()).id, input));
}

/**
 * Corrects the Match's result. A winner-changing one that clears Matches needs `confirmedClears`,
 * the Matches from the preview the Organizer confirmed: without them, or if they've changed, it fails
 * with WinnerChangeNotConfirmedError and nothing is saved.
 */
export async function correctResultPanelAction({ slug, ...input }: CorrectResultInput & { slug: string }) {
  return runOperation(async () => {
    const { winnerChanged } = await correctResult(getDb(), (await requireUser()).id, input);
    revalidatePath(`/t/${slug}/manage`, "layout");
    return { winnerChanged };
  });
}
