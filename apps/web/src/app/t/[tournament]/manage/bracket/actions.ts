"use server";

import { revalidateManage, revalidatePublicPages } from "@/server/revalidate-tournament";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { startStage } from "@/server/start-stage";

/**
 * Starts a later Stage (Admin only, enforced by the operation). Revalidates the staff area and the
 * public pages, so the Stage shows as Started and its Matches appear. The operation publishes the
 * live updates itself.
 */
export async function startStageAction({
  slug,
  ...input
}: {
  slug: string;
  tournamentId: string;
  stageId: string;
}) {
  return runOperation(async () => {
    await startStage(getDb(), (await requireUser()).id, input);
    revalidateManage();
    revalidatePublicPages();
  });
}
