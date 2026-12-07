import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

beforeEach(() => refresh.mockClear());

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
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refetches when any of its Tournaments has an update", () => {
    const { socket } = setup(["t1", "t2"]);
    act(() => socket.connect());
    refresh.mockClear();

    send(socket, matchUpdated("t2"));

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("ignores updates for a Tournament that isn't in the Event", () => {
    const { socket } = setup(["t1"]);
    act(() => socket.connect());
    refresh.mockClear();

    send(socket, matchUpdated("elsewhere"));

    expect(refresh).not.toHaveBeenCalled();
  });

  it("shows Reconnecting… when the link drops, and refetches once it's back", () => {
    const { socket } = setup(["t1"]);
    act(() => socket.connect());
    refresh.mockClear();

    act(() => socket.drop());
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting…");
    act(() => socket.connect());

    expect(screen.getByRole("status")).toHaveTextContent("Live");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("connects nothing, and shows no indicator, for an Event with no Tournaments", () => {
    const { socket } = setup([]);

    act(() => socket.connect());

    expect(socket.emitted).toEqual([]);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
