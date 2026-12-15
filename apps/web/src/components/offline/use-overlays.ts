"use client";

import type { MatchState } from "@tournamentarc/bracket-engine";
import type { MatchQueueRow } from "@tournamentarc/shared";
import { useEffect, useMemo } from "react";
import {
  overlayBracketMatches,
  overlayMatchRefs,
  overlayQueueRows,
  overlayRoundRobinMatches,
  poolCompletion,
  type BracketMatchRef,
  type BracketOverlay,
  type QueueRowData,
  type RoundRobinOverlay,
} from "@/lib/offline/overlay";
import type { RoundRobinMatch } from "@/components/round-robin/model";
import { useOfflineReporting } from "./offline-reporting";

// Thin hooks over lib/offline/overlay.ts. Each is the identity outside the `manage` layout, while
// the feature is inert and while the queue is empty.

/** The Match queue's rows with Queued reports applied (spec §6.9 "Provisional state"). */
export function useQueueRows(rows: MatchQueueRow[]): QueueRowData[] {
  const offline = useOfflineReporting();
  const snapshot = offline?.snapshot ?? null;
  const projection = offline?.projection ?? null;
  return useMemo(() => overlayQueueRows(rows, snapshot, projection), [rows, snapshot, projection]);
}

const none: ReadonlySet<string> = new Set();

/** The staff Bracket's Match states with Queued reports applied, and which of them are Provisional. */
export function useBracketOverlay(matches: readonly MatchState[], bracketId?: string): BracketOverlay {
  const offline = useOfflineReporting();
  const snapshot = offline?.snapshot ?? null;
  const projection = offline?.projection ?? null;
  return useMemo(
    () =>
      offline
        ? overlayBracketMatches(matches, snapshot, projection, bracketId)
        : { matches, provisional: none },
    [offline, matches, snapshot, projection, bracketId],
  );
}

/** The staff screen's round robin Matches with Queued reports applied, and which of them are Provisional. */
export function useRoundRobinOverlay(matches: readonly RoundRobinMatch[]): RoundRobinOverlay {
  const offline = useOfflineReporting();
  const snapshot = offline?.snapshot ?? null;
  const projection = offline?.projection ?? null;
  return useMemo(
    () =>
      offline ? overlayRoundRobinMatches(matches, snapshot, projection) : { matches, provisional: none },
    [offline, matches, snapshot, projection],
  );
}

/** The Bracket's Match refs (id, position, version) plus Matches only the projection has. */
export function useMatchRefs<T extends BracketMatchRef>(
  stored: readonly T[],
  bracketId?: string,
): readonly (T | BracketMatchRef)[] {
  const offline = useOfflineReporting();
  const projection = offline?.projection ?? null;
  const snapshot = offline?.snapshot ?? null;
  return useMemo(
    () => overlayMatchRefs(stored, projection, snapshot, bracketId),
    [stored, projection, snapshot, bracketId],
  );
}

/** A Pool's completion with Queued reports applied. */
export function usePoolCompletion(poolId: string, serverComplete: boolean) {
  const projection = useOfflineReporting()?.projection ?? null;
  return poolCompletion(poolId, serverComplete, projection);
}

/**
 * "Correct instead?" on a Conflict asks the screen to open the Match's panel, where the normal
 * online correction runs. The screen that owns the panel calls this with what opens it.
 */
export function useOpenMatchOnCorrection(open: (matchId: string) => void) {
  const offline = useOfflineReporting();
  const request = offline?.correctionRequest ?? null;
  const clear = offline?.clearCorrectionRequest;
  useEffect(() => {
    if (!request || !clear) return;
    open(request.matchId);
    clear();
  }, [request, clear, open]);
}
