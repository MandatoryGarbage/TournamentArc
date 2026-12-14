"use client";

import { useSyncExternalStore } from "react";

/** Which way a round robin Pool's Matches are drawn: the Match grid (the default on every device) or By Round. */
export type RoundRobinViewChoice = "grid" | "rounds";

/** Where the device remembers the choice (round-robin spec §7.1), like the Bracket's views (ui-core §7.3). */
export const ROUND_ROBIN_VIEW_KEY = "tournamentarc:round-robin-view";

const listeners = new Set<() => void>();
// Used only when storage is blocked (some private windows): the choice then lasts until a reload.
let unstored: RoundRobinViewChoice = "grid";

function read(): RoundRobinViewChoice {
  try {
    return localStorage.getItem(ROUND_ROBIN_VIEW_KEY) === "rounds" ? "rounds" : "grid";
  } catch {
    return unstored;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener); // another tab changed it
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

/** Remembers `choice` on this device and switches every round robin Pool on the page to it. */
export function setRoundRobinViewChoice(choice: RoundRobinViewChoice): void {
  unstored = choice;
  try {
    localStorage.setItem(ROUND_ROBIN_VIEW_KEY, choice);
  } catch {
    // Blocked: `unstored` keeps it for now.
  }
  for (const listener of listeners) listener();
}

/**
 * The view choice remembered on this device. The server and the hydrating render both use the grid,
 * and the remembered choice follows straight after hydration, so it never causes a hydration mismatch.
 */
export function useRoundRobinViewChoice(): RoundRobinViewChoice {
  return useSyncExternalStore(subscribe, read, () => "grid");
}
