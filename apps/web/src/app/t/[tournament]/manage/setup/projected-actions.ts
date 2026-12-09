"use server";

import { revalidatePublicPages } from "@/server/revalidate-tournament";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { startStage } from "@/server/start-stage";
import { revalidateSetup } from "./revalidate";

export interface StartFirstStageInput {
  tournamentId: string;
  /** The slug the page is at, to revalidate it. */
  slug: string;
  stageId: string;
  /** The Stage checks' warnings the Admin accepted in the confirmation. */
  acceptWarnings: boolean;
}

/**
 * Starts Stage 1 (Admin only, enforced by the operation). That starts and Publishes the Tournament
 * and locks its Participants, Seeds and Stages, so the staff area and public pages are revalidated.
 */
export async function startFirstStageAction({ slug, ...input }: StartFirstStageInput) {
  return runOperation(async () => {
    await startStage(getDb(), (await requireUser()).id, input);
    revalidateSetup();
    revalidatePublicPages();
  });
}
