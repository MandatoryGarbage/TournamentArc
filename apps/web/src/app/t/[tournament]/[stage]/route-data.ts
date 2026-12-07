import { notFound } from "next/navigation";
import { getCurrentUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { NotFoundError } from "@/server/errors";
import { stagePageForVisitor, type StagePage } from "@/server/stage-page";

/** The Stage or Pool page's read for a route. Unknown or Unpublished (for non-staff) is a 404. */
export async function loadStagePage(input: {
  event?: string;
  tournament: string;
  stage: string;
  pool?: string;
}): Promise<StagePage> {
  try {
    return await stagePageForVisitor(getDb(), async () => (await getCurrentUser())?.id ?? null, input);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
}
