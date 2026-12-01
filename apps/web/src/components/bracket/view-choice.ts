"use client";

import { useSyncExternalStore } from "react";

/** Which way the Bracket is drawn: the tree (the default on every device) or Round-by-Round. */
export type BracketViewChoice = "tree" | "rounds";

/** Where the device remembers the choice. */
export const VIEW_CHOICE_KEY = "tournamentarc:bracket-view";

const listeners = new Set<() => void>();
// Used only when storage is blocked (some private windows): the choice then lasts until a reload.
let unstored: BracketViewChoice = "tree";

function read(): BracketViewChoice {
  try {
    return localStorage.getItem(VIEW_CHOICE_KEY) === "rounds" ? "rounds" : "tree";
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

/** Remembers `choice` on this device and switches every Bracket on the page to it. */
export function setBracketViewChoice(choice: BracketViewChoice): void {
  unstored = choice;
  try {
    localStorage.setItem(VIEW_CHOICE_KEY, choice);
  } catch {
    // Blocked: `unstored` keeps it for now.
  }
  for (const listener of listeners) listener();
}

/**
 * The view choice remembered on this device. The server and the hydrating render both use the tree,
 * and the remembered choice follows straight after hydration, so it never causes a hydration mismatch.
 */
export function useBracketViewChoice(): BracketViewChoice {
  return useSyncExternalStore(subscribe, read, () => "tree");
}
