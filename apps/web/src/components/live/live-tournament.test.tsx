import type { LiveUpdateEvent } from "@tournamentarc/shared";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { positionKey } from "@/components/bracket/section";
import { FakeSocket } from "@/lib/live/fake-socket";
import type { LivePageData } from "@/lib/live/page-data";
import { useFlashing } from "./live-context";
import { LiveIndicator } from "./live-indicator";
import { LiveTournament } from "./live-tournament";

const refresh = vi.fn();
const router = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const toast = vi.fn();
vi.mock("sonner", () => ({ toast: (...args: unknown[]) => toast(...args) }));

const position = { side: "winners", round: 1, position: 1 } as const;

function pageData(version: number, extra: Partial<LivePageData> = {}): LivePageData {
  return {
    tournamentId: "t1",
    status: "STARTED",
    matches: [{ matchId: "m1", version, position } as unknown as LivePageData["matches"][number]],
    ...extra,
  };
}

function matchUpdated(version: number, removed = false): LiveUpdateEvent {
  return {
    type: "match.updated",
    tournamentId: "t1",
    removed,
    match: {
      id: "m1",
      poolId: "pool1",
      side: "WINNERS",
      round: 1,
      position: 1,
      participantAId: "a",
      participantBId: "b",
      status: "COMPLETED",
      firstTo: 2,
      winnerId: "a",
      outcome: "PLAYED",
      scoreA: 2,
      scoreB: 0,
      dqParticipantId: null,
      reportedAt: "2026-01-01T00:00:00.000Z",
      version,
    },
  };
}

function Flashing() {
  const flashing = useFlashing();
  return <p data-testid="flashing">{[...flashing].join(",")}</p>;
}

function setup(page: LivePageData = pageData(1), liveInDraft = false) {
  const socket = new FakeSocket();
  const tree = (data: LivePageData) => (
    <LiveTournament page={data} createSocket={() => socket} liveInDraft={liveInDraft}>
      <LiveIndicator />
      <Flashing />
    </LiveTournament>
  );
  const view = render(tree(page));
  return { socket, update: (data: LivePageData) => view.rerender(tree(data)) };
}

const send = (socket: FakeSocket, event: LiveUpdateEvent) => act(() => socket.receive(event.type, event));

beforeEach(() => {
  refresh.mockClear();
  toast.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a live page", () => {
  it("shows Live and refetches its state once the room is joined", () => {
    const { socket } = setup();
    expect(screen.getByRole("status")).toHaveTextContent("Connecting…");
    act(() => socket.connect());
    expect(screen.getByRole("status")).toHaveTextContent("Live");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows Reconnecting… when the connection drops, and refetches its state once it's back", () => {
    const { socket } = setup();
    act(() => socket.connect());
    refresh.mockClear();

    act(() => socket.drop());
    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting…");
    expect(refresh).not.toHaveBeenCalled();

    act(() => socket.connect());
    expect(screen.getByRole("status")).toHaveTextContent("Live");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows Offline when the device is offline", () => {
    const { socket } = setup();
    act(() => socket.connect());
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event("offline")));
    expect(screen.getByRole("status")).toHaveTextContent("Offline");

    vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(screen.getByRole("status")).toHaveTextContent("Live");
  });

  it("refetches on a newer Match, and ignores one that's the same or older", () => {
    const { socket, update } = setup(pageData(3));
    act(() => socket.connect());
    refresh.mockClear();

    send(socket, matchUpdated(2));
    send(socket, matchUpdated(3));
    expect(refresh).not.toHaveBeenCalled();

    send(socket, matchUpdated(4));
    expect(refresh).toHaveBeenCalledTimes(1);

    // Delivered twice, or after a newer copy: still nothing more to do.
    update(pageData(4));
    send(socket, matchUpdated(4));
    send(socket, matchUpdated(3));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("reads again when a refetch comes back older than an event it has seen", () => {
    const { socket, update } = setup(pageData(1));
    act(() => socket.connect());
    send(socket, matchUpdated(5));
    refresh.mockClear();

    update(pageData(4));
    expect(refresh).toHaveBeenCalledTimes(1);
    update(pageData(5));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("refetches when a Match is removed, whatever its version", () => {
    const { socket } = setup(pageData(3));
    act(() => socket.connect());
    refresh.mockClear();
    send(socket, matchUpdated(3, true));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("announces a started Stage with a toast and refetches", () => {
    const { socket } = setup();
    act(() => socket.connect());
    refresh.mockClear();
    send(socket, {
      type: "stage.started",
      tournamentId: "t1",
      stage: { id: "s2", position: 2, name: "Top 8", status: "STARTED" },
    });
    expect(toast).toHaveBeenCalledWith("Top 8 started");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    { type: "pool.completed", tournamentId: "t1", poolId: "pool1" },
    {
      type: "stage.completed",
      tournamentId: "t1",
      stage: { id: "s1", position: 1, name: "Pools", status: "COMPLETED" },
    },
    { type: "tournament.completed", tournamentId: "t1" },
    { type: "pool.reopened", tournamentId: "t1", poolId: "pool1" },
    {
      type: "stage.reopened",
      tournamentId: "t1",
      stage: { id: "s1", position: 1, name: "Pools", status: "STARTED" },
    },
    { type: "tournament.reopened", tournamentId: "t1" },
  ] as LiveUpdateEvent[])("refetches on $type", (event) => {
    const { socket } = setup();
    act(() => socket.connect());
    refresh.mockClear();
    send(socket, event);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("flashes a Match whose version went up, briefly, and not the first read", () => {
    vi.useFakeTimers();
    const { socket, update } = setup(pageData(1));
    act(() => socket.connect());
    expect(screen.getByTestId("flashing")).toHaveTextContent("");

    update(pageData(2));
    expect(screen.getByTestId("flashing")).toHaveTextContent(positionKey(position));

    act(() => void vi.advanceTimersByTime(2_000));
    expect(screen.getByTestId("flashing")).toHaveTextContent("");
  });

  it("flashes a round robin Match by its own key", () => {
    const rr = (version: number): LivePageData => ({
      tournamentId: "t1",
      status: "STARTED",
      matches: [{ matchId: "m1", version, flashKey: "rr:1:2:1" }],
    });
    const { socket, update } = setup(rr(1));
    act(() => socket.connect());
    update(rr(2));
    expect(screen.getByTestId("flashing")).toHaveTextContent("rr:1:2:1");
  });

  it("flashes a Match a correction cleared", () => {
    const cleared: LivePageData = {
      ...pageData(2),
      matches: [{ matchId: "m1", version: 2, position, status: "PENDING", result: null }] as never,
    };
    const { update } = setup(pageData(1));
    update(cleared);
    expect(screen.getByTestId("flashing")).toHaveTextContent(positionKey(position));
  });

  it("isn't live in Draft unless asked: no connection and no indicator", () => {
    const { socket } = setup(pageData(1, { status: "DRAFT", matches: [] }));
    expect(socket.emitted).toEqual([]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("is live in Draft when asked, where Participants registering and dropping refresh the page", () => {
    const { socket } = setup(pageData(1, { status: "DRAFT", matches: [] }), true);
    act(() => socket.connect());
    expect(screen.getByRole("status")).toHaveTextContent("Live");
    refresh.mockClear();

    send(socket, { type: "participants.changed", tournamentId: "t1" });

    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("when the Tournament is reset", () => {
  it("refetches the page and says so", () => {
    const { socket } = setup();
    act(() => socket.connect());
    refresh.mockClear();

    send(socket, { type: "tournament.reset", tournamentId: "t1" });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("This Tournament was reset");
  });
});
