import { useSyncExternalStore } from "react";

// How many Queued reports this device is holding, and for whom, readable from anywhere on the page.
// The `manage` provider writes it; the header's Sign out reads it, because the header sits outside
// the provider (ui-core §6.9, "Signing out").

export interface Unsent {
  count: number;
  /** The queue owner's name, for "kept on this device for [name]". */
  ownerName: string;
}

const none: Unsent = { count: 0, ownerName: "" };
let current: Unsent = none;
const listeners = new Set<() => void>();

export function setUnsent(next: Unsent | null) {
  const value = next && next.count > 0 ? next : none;
  if (value.count === current.count && value.ownerName === current.ownerName) return;
  current = value;
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useUnsent = (): Unsent =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => none,
  );
