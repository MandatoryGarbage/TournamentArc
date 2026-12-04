"use server";

import { revalidatePath } from "next/cache";
import type { BracketSnapshot, QueuedReportResponse, QueuedResult } from "@/lib/offline/types";
import { runOperation } from "@/lib/operations/server";
import type { ActionResult } from "@/lib/operations/result";
import { requireUser } from "@/server/auth";
import { bracketSnapshot } from "@/server/bracket-snapshot";
import { getDb } from "@/server/db";
import { ForbiddenError } from "@/server/errors";
import { toLiveMatch } from "@/server/live-updates";
import { dqInMatch, reportResult } from "@/server/matches";
import type { LiveMatch } from "@tournamentarc/shared";

// Server Actions for offline reporting (ui-core spec §6.7–§6.9, ADR-0003). The browser loads a
// Bracket snapshot on entering `manage`, sends each Queued report through the same operations as an
// online report, and reads one Match back to tell whether a lost response had in fact been saved.

export async function loadBracketSnapshotAction(input: {
  tournamentId: string;
}): Promise<ActionResult<BracketSnapshot | null>> {
  return runOperation(async () => bracketSnapshot(getDb(), (await requireUser()).id, input));
}

/**
 * Sends one Queued report. Returns every Match the report wrote with its new version, so the next
 * Queued report in a chain can be sent with the version this one produced (spec §6.9 replay).
 */
export async function sendQueuedReportAction({
  tournamentId,
  slug,
  matchId,
  version,
  result,
}: {
  tournamentId: string;
  slug: string;
  matchId: string;
  version: number;
  result: QueuedResult;
}): Promise<ActionResult<QueuedReportResponse>> {
  return runOperation(async () => {
    const userId = (await requireUser()).id;
    const input = { tournamentId, matchId, version };
    const written =
      result.outcome === "PLAYED"
        ? await reportResult(getDb(), userId, { ...input, scoreA: result.scoreA, scoreB: result.scoreB })
        : await dqInMatch(getDb(), userId, { ...input, dqParticipantId: result.dqParticipantId });
    revalidatePath(`/t/${slug}/manage`, "layout");
    return { matches: written.matches.map(toLiveMatch) };
  });
}

/**
 * Organizer (or Admin), read-only. One Match's current server copy, or `null` if it doesn't exist in
 * this Tournament. Replay uses it to detect a report whose response was lost.
 */
export async function loadMatchAction(input: {
  tournamentId: string;
  matchId: string;
}): Promise<ActionResult<LiveMatch | null>> {
  return runOperation(async () => {
    const userId = (await requireUser()).id;
    const db = getDb();
    const staff = await db.tournamentRole.findUnique({
      where: { tournamentId_userId: { tournamentId: input.tournamentId, userId } },
    });
    if (!staff) throw new ForbiddenError("ORGANIZER");
    const match = await db.match.findFirst({
      where: { id: input.matchId, tournamentId: input.tournamentId },
    });
    return match && toLiveMatch(match);
  });
}
