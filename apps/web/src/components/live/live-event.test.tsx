import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeSocket } from "@/lib/live/fake-socket";
import { LiveEvent } from "./live-event";
import { LiveIndicator } from "./live-indicator";

const refresh = vi.fn();
const router = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const matchUpdated = (tournamentId: string): LiveUpdateEvent => ({
  type: "match.updated",
  tournamentId,
  removed: false,
  match: {
    id: "m1",
    poolId: "pool1",
    side: "WINNERS",
    round: 1,
    position: 1,
    participantAId: "a",
    participantBId: "b",
    status: "IN_PROGRESS",
    firstTo: 2,
    winnerId: null,
    outcome: null,
    scoreA: null,
    scoreB: null,
    dqParticipantId: null,
    reportedAt: null,
    version: 1,
  },
});

function setup(tournamentIds: string[]) {
  const socket = new FakeSocket();
  const view = render(
    <LiveEvent tournamentIds={tournamentIds} createSocket={() => socket}>
      <LiveIndicator />
    </LiveEvent>,
  );
  return { socket, view };
}

const send = (socket: FakeSocket, event: LiveUpdateEvent) => act(() => socket.receive(event.type, event));

/** Past the longest wait, so whatever read was due has happened. */
const wait = (ms = 5_000) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  refresh.mockClear();
  vi.useFakeTimers();
  // Halfway between the shortest and longest wait: 3 seconds.
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Connected, with the read that joining brings already made. */
function connected(tournamentIds: string[]) {
  const made = setup(tournamentIds);
  act(() => made.socket.connect());
  wait();
  refresh.mockClear();
  return made;
}

describe("the live Event page", () => {
  it("joins the room of each of the Event's Tournaments, then shows Live and refetches once", () => {
    const { socket } = setup(["t1", "t2"]);
    expect(screen.getByRole("status")).toHaveTextContent("Connecting…");

    act(() => socket.connect());

    expect(socket.emitted.filter((e) => e.event === "tournament:join").map((e) => e.args[0])).toEqual([
      { tournamentId: "t1" },
      { tournamentId: "t2" },
    ]);
    expect(screen.getByRole("status")).toHaveTextContent("Live");
    wait();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refetches when any of its Tournaments has an update", () => {
    const { socket } = connected(["t1", "t2"]);

    send(socket, matchUpdated("t2"));
    wait();

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("waits a few seconds, then reads once for everything that arrived meanwhile", () => {
    const { socket } = connected(["t1", "t2"]);

    send(socket, matchUpdated("t1"));
    wait(2_000);
    send(socket, matchUpdated("t2"));
    wait(999);
    expect(refresh).not.toHaveBeenCalled();
    wait(1);
    expect(refresh).toHaveBeenCalledTimes(1);

    wait();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("holds the read while the device is offline", () => {
    const { socket } = connected(["t1"]);
    send(socket, matchUpdated("t1"));

    const onLine = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    wait(10_000);
    expect(refresh).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    wait();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("drops the waiting read when the page is left", () => {
    const { socket, view } = connected(["t1"]);
    send(socket, matchUpdated("t1"));

    view.unmount();
    wait();

    expect(refresh).not.toHaveBeenCalled();
  });

  it("ignores updates for a Tournament that isn't in the Event", () => {
    const { socket } = connected(["t1"]);

    send(socket, matchUpdated("elsewhere"));
    wait();

    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows Reconnecting… when the link drops, and refetches once it's back", () => {
    const { socket } = connected(["t1"]);

    act(() => socket.drop());
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting…");
    act(() => socket.connect());

    expect(screen.getByRole("status")).toHaveTextContent("Live");
    wait();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("connects nothing, and shows no indicator, for an Event with no Tournaments", () => {
    const { socket } = setup([]);

    act(() => socket.connect());

    expect(socket.emitted).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
