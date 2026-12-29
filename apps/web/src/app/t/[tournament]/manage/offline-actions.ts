"use server";

import { revalidateManage } from "@/server/revalidate-tournament";
import type { BracketSnapshot, QueuedReportResponse, QueuedResult, ResetMarker } from "@/lib/offline/types";
import { runOperation } from "@/lib/operations/server";
import type { ActionResult } from "@/lib/operations/result";
import { getCurrentUser, requireUser } from "@/server/auth";
import { bracketSnapshot } from "@/server/bracket-snapshot";
import { getDb } from "@/server/db";
import { toLiveMatch } from "@/server/live-updates";
import { dqInMatch, reportResult } from "@/server/matches";
import { readMatch } from "@/server/match-read";
import { requireNotResetSince, resetCountOf } from "@/server/reset-tournament";
import { parseInput } from "@/server/operation";
import { sendQueuedReportInput, type LiveMatch } from "@tournamentarc/shared";

// Server Actions for offline reporting (ui-core spec §6.7–§6.9, ADR-0003). The browser loads a
// Bracket snapshot on entering `manage`, sends each Queued report through the same operations as an
// online report, and reads one Match back to tell whether a lost response had in fact been saved.

export async function loadBracketSnapshotAction(input: {
  tournamentId: string;
}): Promise<ActionResult<BracketSnapshot | ResetMarker | null>> {
  return runOperation(async () => {
    const snapshot = await bracketSnapshot(getDb(), (await requireUser()).id, input);
    if (snapshot) return snapshot;
    const resetCount = await resetCountOf(getDb(), input.tournamentId);
    return resetCount > 0 ? { resetCount } : null;
  });
}

/**
 * Sends one Queued report. Returns every Match the report wrote with its new version, so the next
 * Queued report in a chain can be sent with the version this one produced (spec §6.9 replay).
 */
export async function sendQueuedReportAction(raw: {
  tournamentId: string;
  slug: string;
  matchId: string;
  version: number;
  result: QueuedResult;
  resetCount?: number;
}): Promise<ActionResult<QueuedReportResponse>> {
  return runOperation(async () => {
    const userId = (await requireUser()).id;
    // A Server Action's argument is whatever the browser sent, and the result picks the operation, so
    // it is checked before anything runs.
    const { tournamentId, matchId, version, result, resetCount } = parseInput(sendQueuedReportInput, raw);
    await requireNotResetSince(getDb(), userId, tournamentId, resetCount);
    const input = { tournamentId, matchId, version };
    const written =
      result.outcome === "PLAYED"
        ? await reportResult(getDb(), userId, { ...input, scoreA: result.scoreA, scoreB: result.scoreB })
        : await dqInMatch(getDb(), userId, { ...input, dqParticipantId: result.dqParticipantId });
    revalidateManage();
    return { matches: written.matches.map(toLiveMatch) };
  });
}

/**
 * Who is signed in right now, or `null`. Offline reporting checks it before a paused queue resumes,
 * so reports entered by one User are never sent as another (ui-core spec §6.9). Only the caller's own
 * id and name come back.
 */
export async function currentUserAction(): Promise<ActionResult<{ id: string; name: string } | null>> {
  return runOperation(async () => {
    const user = await getCurrentUser();
    return user ? { id: user.id, name: user.name } : null;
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
  return runOperation(async () => readMatch(getDb(), (await requireUser()).id, input));
}
