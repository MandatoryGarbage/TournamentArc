import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it, vi } from "vitest";
import { openLiveConnection, realtimeUrl, type SocketState } from "./connection";
import { FakeSocket } from "./fake-socket";

const stageStarted = {
  type: "stage.started",
  tournamentId: "t1",
  stage: { id: "s1", position: 1, name: "Pools", status: "STARTED" },
} as const;

function open(tournamentId = "t1") {
  const socket = new FakeSocket();
  const events: LiveUpdateEvent[] = [];
  const states: SocketState[] = [];
  const onResync = vi.fn();
  const stop = openLiveConnection({
    tournamentId,
    socket,
    onEvent: (e) => events.push(e),
    onState: (s) => states.push(s),
    onResync,
  });
  return { socket, events, states, onResync, stop };
}

describe("the live connection", () => {
  it("joins the Tournament's room when connected, then refetches", () => {
    const { socket, states, onResync } = open();
    expect(states).toEqual(["connecting"]);
    socket.connect();
    expect(socket.emitted[0]).toMatchObject({
      event: "tournament:join",
      args: [{ tournamentId: "t1" }, expect.any(Function)],
    });
    expect(states.at(-1)).toBe("live");
    expect(onResync).toHaveBeenCalledTimes(1);
  });

  it("after a dropped connection, shows Reconnecting and refetches once it's back and rejoined", () => {
    const { socket, states, onResync } = open();
    socket.connect();
    socket.drop();
    expect(states.at(-1)).toBe("reconnecting");
    expect(onResync).toHaveBeenCalledTimes(1);

    socket.connect();
    expect(socket.joins).toBe(2);
    expect(states.at(-1)).toBe("live");
    expect(onResync).toHaveBeenCalledTimes(2);
  });

  it("shows Reconnecting when connecting fails", () => {
    const { socket, states } = open();
    socket.receive("connect_error", new Error("refused"));
    expect(states.at(-1)).toBe("reconnecting");
  });

  it("passes on valid events and ignores invalid ones", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { socket, events } = open();
    socket.receive("stage.started", stageStarted);
    socket.receive("stage.started", { type: "stage.started", tournamentId: "t1" });
    socket.receive("match.updated", "nonsense");
    expect(events).toEqual([stageStarted]);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it("ignores an event for another Tournament", () => {
    const { socket, events } = open();
    socket.receive("stage.started", { ...stageStarted, tournamentId: "other" });
    expect(events).toEqual([]);
  });

  it("joins several rooms on one socket and refetches once they've all been joined", () => {
    const socket = new FakeSocket();
    const events: LiveUpdateEvent[] = [];
    const onResync = vi.fn();
    openLiveConnection({
      tournamentId: ["t1", "t2"],
      socket,
      onEvent: (e) => events.push(e),
      onState: () => {},
      onResync,
    });
    socket.connect();

    expect(socket.joins).toBe(2);
    expect(onResync).toHaveBeenCalledTimes(1);

    socket.receive("stage.started", stageStarted);
    socket.receive("stage.started", { ...stageStarted, tournamentId: "t2" });
    socket.receive("stage.started", { ...stageStarted, tournamentId: "other" });
    expect(events.map((e) => e.tournamentId)).toEqual(["t1", "t2"]);
  });

  it("stops listening and disconnects when stopped", () => {
    const { socket, events, states, stop } = open();
    stop();
    expect(socket.disconnected).toBe(true);
    socket.receive("stage.started", stageStarted);
    socket.drop();
    expect(events).toEqual([]);
    expect(states).toEqual(["connecting"]);
  });
});

describe("realtimeUrl", () => {
  it("is the configured address, or localhost:4000 when unset", () => {
    expect(realtimeUrl(undefined, "localhost")).toBe("http://localhost:4000");
    expect(realtimeUrl("https://live.example.com", "192.168.1.67")).toBe("https://live.example.com");
  });

  it("points at the page's host when it's on localhost but the page isn't, as on a phone over the LAN", () => {
    expect(realtimeUrl("http://localhost:4000", "192.168.1.67")).toBe("http://192.168.1.67:4000");
    expect(realtimeUrl("http://localhost:4000", "127.0.0.1")).toBe("http://localhost:4000");
    expect(realtimeUrl("http://localhost:4000", undefined)).toBe("http://localhost:4000");
  });
});
