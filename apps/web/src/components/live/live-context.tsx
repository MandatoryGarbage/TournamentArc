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

/**
 * Goes up each time a live page hears that something changed (an event, or a rejoin of the room). A
 * piece of the page that reads its own data, like the entry rows (registration spec §8), reads it
 * again when this changes. 0 outside a live page, and before anything has happened.
 */
export const LiveTickContext = createContext(0);

export function useLiveTick(): number {
  return useContext(LiveTickContext);
}
