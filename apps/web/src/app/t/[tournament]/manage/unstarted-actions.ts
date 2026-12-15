"use server";

import type { ReportUnstartedResultInput } from "@tournamentarc/shared";
import { runOperation } from "@/lib/operations/server";
import { requireUser } from "@/server/auth";
import { getDb } from "@/server/db";
import { reportUnstartedResult } from "@/server/report-unstarted";
import { revalidateManage, revalidatePublicPages } from "@/server/revalidate-tournament";

/**
 * Starts a Stage and records a result in it (Organizer or Admin, enforced by the operation). It
 * changes the staff area and the public pages, so both are revalidated.
 */
export async function reportUnstartedResultAction(input: ReportUnstartedResultInput) {
  return runOperation(async () => {
    await reportUnstartedResult(getDb(), (await requireUser()).id, input);
    revalidateManage();
    revalidatePublicPages();
  });
}
