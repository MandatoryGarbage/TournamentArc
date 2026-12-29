import { liveUpdateEvent, type LiveUpdateEvent, type LiveUpdateEventType } from "@tournamentarc/shared";
import { io } from "socket.io-client";

// The browser's connection to apps/realtime (ADR-0001 "Live-update flow"): join a Tournament's
// room (or, for the Event page, each of its Tournaments' rooms on one socket) and hand over each event, validated with the shared Zod schema. Framework-free, so it's
// tested with a fake socket; `useLiveTournament` wraps it for components.

/** What the connection needs from a Socket.IO client socket, so tests can supply a fake. */
export interface LiveSocket {
  on(event: string, listener: (...args: any[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
  disconnect(): unknown;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Where the realtime service is when `REALTIME_URL` isn't set. */
export const DEFAULT_REALTIME_URL = "http://localhost:4000";

/**
 * Where the browser reaches the realtime service. `configured` is the server's `REALTIME_URL`
 * (see .env.example), read at run time and handed down to the page. When that's on localhost but
 * the page isn't, as on a phone opening the dev server at the PC's LAN address, it's the same port
 * on the page's host instead: localhost on the phone is the phone.
 */
export function realtimeUrl(
  configured: string = DEFAULT_REALTIME_URL,
  pageHostname = typeof window === "undefined" ? undefined : window.location.hostname,
): string {
  const url = new URL(configured);
  if (!pageHostname || !LOOPBACK.has(url.hostname) || LOOPBACK.has(pageHostname)) return configured;
  url.hostname = pageHostname;
  return url.origin;
}

/** A real Socket.IO socket to the realtime service. It reconnects by itself, backing off. */
export function createRealtimeSocket(configuredUrl?: string): LiveSocket {
  return io(realtimeUrl(configuredUrl || undefined));
}

/** Every event name the service emits, one per `type`. Listed in full so a new type is a type error. */
const eventTypes: Record<LiveUpdateEventType, true> = {
  "match.updated": true,
  "pool.completed": true,
  "stage.started": true,
  "stage.completed": true,
  "tournament.completed": true,
  "pool.reopened": true,
  "stage.reopened": true,
  "tournament.reopened": true,
  "participant.updated": true,
  "tournament.updated": true,
  "participants.changed": true,
  "tournament.reset": true,
};

/** `connecting` until the room is joined; `live` while joined; `reconnecting` once the link drops. */
export type SocketState = "connecting" | "live" | "reconnecting";

export interface LiveConnectionOptions {
  /** The room to join, or several: the Event page watches each of its Tournaments on one socket. */
  tournamentId: string | readonly string[];
  socket: LiveSocket;
  onEvent: (event: LiveUpdateEvent) => void;
  onState: (state: SocketState) => void;
  /**
   * Called every time the room (every room, when there are several) has been joined, the first time included. Events sent before the
   * join, or while offline, are lost, so the page refetches its full state here.
   */
  onResync: () => void;
}

/** Joins the Tournament's room(s) on `socket` (and again after every reconnect). Returns a stop function. */
export function openLiveConnection(options: LiveConnectionOptions): () => void {
  const { socket, onEvent, onState, onResync } = options;
  const rooms = new Set(
    typeof options.tournamentId === "string" ? [options.tournamentId] : options.tournamentId,
  );
  let stopped = false;

  const join = () => {
    let waiting = rooms.size;
    for (const tournamentId of rooms) {
      socket.emit("tournament:join", { tournamentId }, (answer: { joined?: boolean } | undefined) => {
        if (stopped || !answer?.joined || --waiting > 0) return;
        onState("live");
        onResync();
      });
    }
  };

  socket.on("connect", join);
  socket.on("disconnect", () => !stopped && onState("reconnecting"));
  socket.on("connect_error", () => !stopped && onState("reconnecting"));

  for (const type of Object.keys(eventTypes)) {
    socket.on(type, (payload: unknown) => {
      if (stopped) return;
      const parsed = liveUpdateEvent.safeParse(payload);
      if (!parsed.success) {
        console.warn(`Ignoring an invalid ${type} live update`, parsed.error.issues);
        return;
      }
      // An event for a room we haven't joined never arrives, but never trust the wire.
      if (rooms.has(parsed.data.tournamentId)) onEvent(parsed.data);
    });
  }

  onState("connecting");
  return () => {
    stopped = true;
    socket.disconnect();
  };
}
