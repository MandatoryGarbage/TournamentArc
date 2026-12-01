"use client";

import { createContext, useContext } from "react";
import type { ConnectionState } from "@/lib/live/use-live-tournament";

/** What a live page shares with its Live indicator and Bracket. */
export interface LiveContextValue {
  state: ConnectionState;
  /** Bracket position keys (`positionKey`) of the Matches that just changed. */
  flashing: ReadonlySet<string>;
}

const noMatches: ReadonlySet<string> = new Set();

/** `null` outside a live page (Draft, or a screen that isn't live): nothing flashes, no indicator. */
export const LiveContext = createContext<LiveContextValue | null>(null);

export function useLive(): LiveContextValue | null {
  return useContext(LiveContext);
}

/** The positions of Matches to flash, empty when the page isn't live. */
export function useFlashing(): ReadonlySet<string> {
  return useContext(LiveContext)?.flashing ?? noMatches;
}
