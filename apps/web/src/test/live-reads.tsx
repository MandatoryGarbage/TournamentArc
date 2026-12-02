import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { useEffect, useState, type ReactNode } from "react";
import type { Mock } from "vitest";

/**
 * Stands in for a Server Component re-render on a live page: each `router.refresh()` moves on to the
 * next of `reads`, the way each refresh reads the page fresh. Tests mock `next/navigation` with a
 * stable `router` whose `refresh` is a `vi.fn()` and pass it here.
 */
export function LiveReads<T>({
  reads,
  router,
  children,
}: {
  reads: readonly T[];
  router: { refresh: Mock };
  children: (read: T) => ReactNode;
}) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    router.refresh.mockImplementation(() => setIndex((i) => Math.min(i + 1, reads.length - 1)));
  }, [router, reads.length]);
  return <>{children(reads[index]!)}</>;
}

/** A `match.updated` event for a Match of Tournament `t1`. */
export function matchUpdatedEvent(id: string, version: number): LiveUpdateEvent {
  return {
    type: "match.updated",
    tournamentId: "t1",
    removed: false,
    match: {
      id,
      poolId: "p1",
      side: "WINNERS",
      round: 1,
      position: 1,
      participantAId: "a",
      participantBId: "b",
      status: "COMPLETED",
      firstTo: 3,
      winnerId: "a",
      outcome: "PLAYED",
      scoreA: 3,
      scoreB: 0,
      dqParticipantId: null,
      reportedAt: "2026-01-01T00:00:00.000Z",
      version,
    },
  };
}
