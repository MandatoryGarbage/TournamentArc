"use client";

import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { createContext, useContext } from "react";
import type { ConnectionState } from "@/lib/live/use-live-tournament";

/**
 * What a live page tells the offline-reporting provider (ui-core §6.9, §8): the Live indicator's
 * state, each live event, and each resync. It's optional: `LiveTournament` outside the provider
 * (the public pages) finds `null` and behaves exactly as before.
 */
export interface LiveBridge {
  reportConnection(state: ConnectionState): void;
  reportEvent(event: LiveUpdateEvent): void;
  reportResync(): void;
  /**
   * Whether a `router.refresh()` may start now: the device is online, the Live indicator is Live and
   * no replay is running. A refresh that fails mid-flight makes Next hard-navigate (see
   * live-tournament.tsx), which would throw the Queued reports away, so none is started otherwise.
   */
  canRefresh(): boolean;
  /** Calls `callback` each time `canRefresh()` turns true. Returns what undoes it. */
  onRefreshable(callback: () => void): () => void;
}

export const LiveBridgeContext = createContext<LiveBridge | null>(null);

export const useLiveBridge = (): LiveBridge | null => useContext(LiveBridgeContext);
