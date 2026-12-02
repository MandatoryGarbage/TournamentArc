import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import {
  joinTournamentPayload,
  liveUpdateEvent,
  liveUpdatesChannel,
  tournamentRoom,
} from "@tournamentarc/shared";
import { createClient } from "redis";
import { Server } from "socket.io";

export interface RealtimeOptions {
  /** 0 picks a free port. */
  port: number;
  redisUrl: string;
  /** Origins whose pages may connect (CORS). */
  webOrigins: string[];
}

export interface RealtimeServer {
  /** The port it's listening on. */
  port: number;
  close(): Promise<void>;
}

/**
 * Starts the realtime service (ADR-0001 "Live-update flow"): clients join a Tournament's room with
 * `tournament:join`, and every live-update event the web app publishes to Redis is validated and
 * emitted to that Tournament's room under its `type`.
 */
export async function startRealtimeServer(options: RealtimeOptions): Promise<RealtimeServer> {
  const httpServer = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404).end();
  });

  const io = new Server(httpServer, { cors: { origin: options.webOrigins } });

  io.on("connection", (socket) => {
    // Acknowledged once the client is in the room, if it asked for an acknowledgement.
    socket.on("tournament:join", async (payload: unknown, ack?: unknown) => {
      const parsed = joinTournamentPayload.safeParse(payload);
      if (!parsed.success) {
        socket.emit("error", { message: "Invalid tournament:join payload" });
        if (typeof ack === "function") ack({ joined: false });
        return;
      }
      await socket.join(tournamentRoom(parsed.data.tournamentId));
      if (typeof ack === "function") ack({ joined: true });
    });
  });

  // Listening first keeps /health up while Redis is still unreachable.
  await new Promise<void>((resolve) => httpServer.listen(options.port, resolve));

  // A subscribed connection can't run other commands, so it's one of its own. It reconnects and
  // resubscribes by itself if Redis goes away.
  const subscriber = createClient({ url: options.redisUrl });
  subscriber.on("error", (error: unknown) => console.error("Redis live-update subscriber:", error));
  await subscriber.connect();
  await subscriber.subscribe(liveUpdatesChannel, (message) => relay(message));

  function relay(message: string): void {
    let json: unknown;
    try {
      json = JSON.parse(message);
    } catch {
      console.error(`Ignoring a live-update message that isn't JSON: ${message.slice(0, 200)}`);
      return;
    }
    const parsed = liveUpdateEvent.safeParse(json);
    if (!parsed.success) {
      console.error("Ignoring an invalid live-update event:", parsed.error.issues);
      return;
    }
    const event = parsed.data;
    io.to(tournamentRoom(event.tournamentId)).emit(event.type, event);
  }

  return {
    port: (httpServer.address() as AddressInfo).port,
    async close() {
      await subscriber.close();
      // Closes the HTTP server too, and disconnects every client.
      await io.close();
    },
  };
}
