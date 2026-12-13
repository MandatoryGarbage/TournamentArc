import { useSyncExternalStore } from "react";
import { isTimeZone } from "@tournamentarc/shared";

const never = () => () => {};

/**
 * The browser's own IANA time zone, or `null` while rendering on the server and during hydration, so
 * the server's HTML and the first client render agree. It's `"UTC"` when the browser's zone isn't one
 * we accept.
 */
export function useBrowserTimeZone(): string | null {
  return useSyncExternalStore(never, browserTimeZone, () => null);
}

function browserTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return zone && isTimeZone(zone) ? zone : "UTC";
}
