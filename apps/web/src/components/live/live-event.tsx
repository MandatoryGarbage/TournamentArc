"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useTransition, type ReactNode } from "react";
import type { LiveSocket } from "@/lib/live/connection";
import { useLiveTournament } from "@/lib/live/use-live-tournament";
import { LiveContext } from "./live-context";

/** No Match flashes on the Event page: its cards only say where each Tournament is. */
const noFlashing: ReadonlySet<string> = new Set();

/**
 * Makes the Event page live (events spec §6.2): joins the room of each of the Event's Tournaments on
 * one socket, and when any of them says something changed, reads the page again with
 * `router.refresh()`. Like a Tournament page (see LiveTournament) it never patches itself from an
 * event: cards, top 8s and the Players list are all derived on the server, so an event only says the
 * page is stale. Refreshes run one at a time, with one more queued when events arrive meanwhile, so a
 * burst (a Stage starting, a correction) costs two reads at most. The refetch needs no sign-in: the
 * rooms and the Event page are public.
 *
 * `tournamentIds` are the Tournaments the page shows (Published ones, or, for staff of an Unpublished
 * Event, their own). With none there's nothing to watch and nothing connects.
 */
export function LiveEvent({
  tournamentIds,
  children,
  createSocket,
}: {
  tournamentIds: readonly string[];
  children: ReactNode;
  /** Tests pass a fake socket. */
  createSocket?: () => LiveSocket;
}) {
  const router = useRouter();
  const enabled = tournamentIds.length > 0;

  const [refreshing, startRefresh] = useTransition();
  const running = useRef(false);
  const queued = useRef(false);
  const refresh = useCallback(() => {
    if (running.current) {
      queued.current = true;
      return;
    }
    running.current = true;
    startRefresh(() => router.refresh());
  }, [router]);
  // After every commit that isn't mid-refresh: that refresh is done, so run the queued one.
  useEffect(() => {
    if (refreshing) return;
    running.current = false;
    if (queued.current) {
      queued.current = false;
      refresh();
    }
  });

  const state = useLiveTournament({
    tournamentId: tournamentIds,
    enabled,
    // Every event type means something the page shows may have changed: a Match called or reported,
    // a Stage started, a Tournament completed or reopened, a Participant DQ'd.
    onEvent: refresh,
    onResync: refresh,
    createSocket,
  });

  const value = useMemo(() => (enabled ? { state, flashing: noFlashing } : null), [enabled, state]);
  return <LiveContext value={value}>{children}</LiveContext>;
}
