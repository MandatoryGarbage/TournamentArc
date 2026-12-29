"use client";

import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { positionKey } from "@/components/bracket/section";
import type { LiveSocket } from "@/lib/live/connection";
import type { LivePageData } from "@/lib/live/page-data";
import { useLiveTournament } from "@/lib/live/use-live-tournament";
import { changedMatches, noteMatch, noteRead, readIsBehind, type MatchVersions } from "@/lib/live/versions";
import { useLiveBridge } from "@/components/offline/live-bridge";
import { LiveContext, LiveTickContext } from "./live-context";

/** How long a changed Match flashes. */
const flashMs = 1_500;
/** How many times in a row a read that's behind an event is retried before giving up. */
const maxCatchUps = 3;

/**
 * Makes a page live (ui-core spec §8): connects to the realtime service, joins the Tournament's
 * room and keeps the page current, signed in or not. Wrap the page's view in it; the view's
 * `LiveIndicator` and Brackets pick up the connection state and flashing Matches from context.
 *
 * How it stays current: the page's data is derived on the server (Placements, Qualifier slots, Stage
 * and Pool status all come from the bracket engine), so an event doesn't patch the page, it says
 * the page is stale. The provider then refetches the page's full state with `router.refresh()`,
 * which re-renders the Server Component and keeps client state (open tab, zoom) in place. Events
 * that arrive while a refresh is running are coalesced into one more refresh.
 *
 * Matches are kept by `version`: the highest `version` seen for each Match is remembered (from page
 * reads and events). An event at or below it is ignored, and a page read that turns out older than
 * an event already received is read again. A Match whose `version` went up between two reads
 * flashes, so a Match a correction cleared flashes too.
 *
 * A Tournament in Draft is live too: Participants registering, dropping, being added or removed and
 * renamed publish `participants.changed` (registration spec §8), so the Participants screen and the
 * Projected Bracket follow without a reload. Setup itself still publishes nothing and isn't live.
 */
export function LiveTournament({
  page,
  children,
  createSocket,
  liveInDraft = false,
}: {
  page: LivePageData;
  children: ReactNode;
  /** Tests pass a fake socket. */
  createSocket?: () => LiveSocket;
  /**
   * Connects while the Tournament is in Draft too. For the staff Participants screen: Participants and
   * check-in change in Draft (`participants.changed`), and staff on several devices watch them.
   */
  liveInDraft?: boolean;
}) {
  const router = useRouter();
  const enabled = liveInDraft || page.status !== "DRAFT";

  const seen = useRef<MatchVersions>(new Map());
  // Inside `manage` the offline-reporting provider hears the connection, each event and each resync.
  const bridge = useLiveBridge();

  // Refreshing: one at a time, with one more queued if something arrives meanwhile.
  const [refreshing, startRefresh] = useTransition();
  const running = useRef(false);
  const queued = useRef(false);
  const catchUps = useRef(0);
  // A refresh wanted while the bridge said not to start one (below); it runs once that's safe.
  const owed = useRef(false);
  // Tells the entry rows, which read their own data, to read it again (registration spec §8).
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => {
    setTick((n) => n + 1);
    // Inside `manage` no refresh starts while offline, Reconnecting or replaying the queue. Next treats
    // a failed RSC fetch (fetchServerResponse's catch) as an MPA navigation: the browser lands on its
    // error page and the Queued reports, which live in page memory only, are gone.
    if (bridge && !bridge.canRefresh()) {
      owed.current = true;
      return;
    }
    owed.current = false;
    if (running.current) {
      queued.current = true;
      return;
    }
    running.current = true;
    startRefresh(() => router.refresh());
  }, [router, bridge]);
  // After every commit that isn't mid-refresh: that refresh is done, so run the queued one.
  useEffect(() => {
    if (refreshing) return;
    running.current = false;
    if (queued.current) {
      queued.current = false;
      refresh();
    }
  });

  // Each read: if it's older than an event we've already seen, read again (a few times at most).
  // Then remember its versions, so older events about these Matches are ignored.
  const refreshRef = useRef(refresh);
  useEffect(() => {
    refreshRef.current = refresh;
  });
  // The owed refresh runs as soon as the bridge says it's safe (back Live, replay finished).
  useEffect(
    () =>
      bridge?.onRefreshable(() => {
        if (owed.current) refreshRef.current();
      }),
    [bridge],
  );
  useEffect(() => {
    if (!readIsBehind(seen.current, page.matches)) catchUps.current = 0;
    else if (catchUps.current++ < maxCatchUps) refreshRef.current();
    noteRead(seen.current, page.matches);
  }, [page.matches]);

  // Flash the Matches whose version went up since the last read. Adjusting state while rendering,
  // as React recommends for state derived from a changed prop.
  const [previous, setPrevious] = useState(page.matches);
  const [flashing, setFlashing] = useState<ReadonlySet<string>>(new Set());
  if (page.matches !== previous) {
    setPrevious(page.matches);
    const changed = changedMatches(previous, page.matches);
    const positions = changed.flatMap((m) =>
      m.flashKey ? [m.flashKey] : m.position ? [positionKey(m.position)] : [],
    );
    if (positions.length > 0) setFlashing(new Set(positions));
  }
  useEffect(() => {
    if (flashing.size === 0) return;
    const timer = setTimeout(() => setFlashing(new Set()), flashMs);
    return () => clearTimeout(timer);
  }, [flashing]);

  const onEvent = useCallback(
    (event: LiveUpdateEvent) => {
      bridge?.reportEvent(event);
      if (event.type === "match.updated" && !event.removed) {
        // An older copy than we have: nothing to catch up on.
        if (!noteMatch(seen.current, event.match)) return;
      }
      if (event.type === "stage.started") toast(`${event.stage.name} started`);
      if (event.type === "tournament.reset") toast("This Tournament was reset");
      refresh();
    },
    [refresh, bridge],
  );
  const onResync = useCallback(() => {
    // This refresh covers whatever was owed.
    owed.current = false;
    // Joining the room is what makes the state "live"; say so now rather than at the next render.
    bridge?.reportConnection("live");
    bridge?.reportResync();
    refresh();
  }, [refresh, bridge]);

  const state = useLiveTournament({
    tournamentId: page.tournamentId,
    enabled,
    onEvent,
    onResync,
    createSocket,
  });
  useEffect(() => {
    if (enabled) bridge?.reportConnection(state);
  }, [bridge, enabled, state]);

  const value = useMemo(() => (enabled ? { state, flashing } : null), [enabled, state, flashing]);
  return (
    <LiveContext value={value}>
      <LiveTickContext value={tick}>{children}</LiveTickContext>
    </LiveContext>
  );
}
