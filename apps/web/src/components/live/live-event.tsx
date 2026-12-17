"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import type { LiveSocket } from "@/lib/live/connection";
import { useLiveTournament } from "@/lib/live/use-live-tournament";
import { LiveContext, LiveTickContext } from "./live-context";

/** No Match flashes on the Event page: its cards only say where each Tournament is. */
const noFlashing: ReadonlySet<string> = new Set();

/** An update waits a random time between these two before the page is read again. */
const minRefreshDelayMs = 1_000;
const maxRefreshDelayMs = 5_000;
const refreshDelay = () => minRefreshDelayMs + Math.random() * (maxRefreshDelayMs - minRefreshDelayMs);

/**
 * Makes the Event page live (events spec §6.2): joins the room of each of the Event's Tournaments on
 * one socket, and when any of them says something changed, reads the page again with
 * `router.refresh()`. Like a Tournament page (see LiveTournament) it never patches itself from an
 * event: cards, top 8s and the Players list are all derived on the server, so an event only says the
 * page is stale. The refetch needs no sign-in: the rooms and the Event page are public.
 *
 * Every read is a full server render, and many phones watch this page while several brackets report,
 * so a read waits a random few seconds: viewers don't all ask at the same moment, and every event
 * that arrives during the wait is covered by the same read. Reads run one at a time. A rejoin after a
 * reconnect waits too, so a restarted realtime service doesn't bring every viewer back at once.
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
  // Tells the entry rows, which read their own data, to read it again with the page.
  const [tick, setTick] = useState(0);
  const running = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scheduleRefresh = useCallback(() => {
    // A read is already waiting, and it will cover this too.
    if (timer.current !== undefined) return;
    const fire = () => {
      // Wait again while the last read is still rendering, or while offline: Next treats a failed
      // refetch as a page load, which would leave the viewer on the browser's error page.
      if (running.current || !navigator.onLine) {
        timer.current = setTimeout(fire, refreshDelay());
        return;
      }
      timer.current = undefined;
      running.current = true;
      setTick((n) => n + 1);
      startRefresh(() => router.refresh());
    };
    timer.current = setTimeout(fire, refreshDelay());
  }, [router]);
  // After every commit that isn't mid-refresh: that refresh is done.
  useEffect(() => {
    if (!refreshing) running.current = false;
  });
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = undefined;
    },
    [],
  );

  const state = useLiveTournament({
    tournamentId: tournamentIds,
    enabled,
    // No event type is left out: each one either changes something the page shows or arrives in the
    // same burst as one that does, so the wait above already covers it.
    onEvent: scheduleRefresh,
    onResync: scheduleRefresh,
    createSocket,
  });

  const value = useMemo(() => (enabled ? { state, flashing: noFlashing } : null), [enabled, state]);
  return (
    <LiveContext value={value}>
      <LiveTickContext value={tick}>{children}</LiveTickContext>
    </LiveContext>
  );
}
