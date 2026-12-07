"use client";

import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRealtimeSocket, openLiveConnection, type LiveSocket, type SocketState } from "./connection";
import { useRealtimeUrl } from "./realtime-url";

/** What the Live indicator shows. `offline` (the device has no network) wins over the socket's state. */
export type ConnectionState = SocketState | "offline";

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Whether the device has a network. Assumed yes while rendering on the server. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

export interface UseLiveTournamentOptions {
  /** The room to join, or several (the Event page joins each of its Tournaments'). */
  tournamentId: string | readonly string[];
  /** False connects nothing (a Draft Tournament publishes no events). */
  enabled?: boolean;
  onEvent: (event: LiveUpdateEvent) => void;
  /** The room was (re)joined: refetch the page's full state. */
  onResync: () => void;
  /** Tests pass a fake socket. */
  createSocket?: () => LiveSocket;
}

/**
 * Connects to apps/realtime, joins the Tournament's room and calls `onEvent` with each validated
 * event, signed in or not. Returns the connection's state for the Live indicator. Staff screens use
 * it the same way with their own handlers.
 */
export function useLiveTournament({
  tournamentId,
  enabled = true,
  onEvent,
  onResync,
  createSocket,
}: UseLiveTournamentOptions): ConnectionState {
  const configuredUrl = useRealtimeUrl();
  const [state, setState] = useState<SocketState>("connecting");
  const online = useOnline();

  // The latest handlers, without reconnecting when they change.
  const makeSocket = createSocket ?? (() => createRealtimeSocket(configuredUrl));
  const handlers = useRef({ onEvent, onResync, createSocket: makeSocket });
  useEffect(() => {
    handlers.current = { onEvent, onResync, createSocket: makeSocket };
  });

  // Reconnect only when the set of rooms changes, not for a new array with the same ids.
  const roomsKey = JSON.stringify(
    typeof tournamentId === "string" ? [tournamentId] : [...tournamentId].sort(),
  );
  useEffect(() => {
    if (!enabled) return;
    return openLiveConnection({
      tournamentId: JSON.parse(roomsKey) as string[],
      socket: handlers.current.createSocket(),
      onEvent: (event) => handlers.current.onEvent(event),
      onState: setState,
      onResync: () => handlers.current.onResync(),
    });
  }, [roomsKey, enabled]);

  return online ? state : "offline";
}
