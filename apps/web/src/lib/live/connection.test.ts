import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { describe, expect, it, vi } from "vitest";
import { openLiveConnection, type SocketState } from "./connection";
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
