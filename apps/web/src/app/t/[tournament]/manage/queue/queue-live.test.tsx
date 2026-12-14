import type { MatchQueueRow } from "@tournamentarc/shared";
import { act, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveIndicator } from "@/components/live/live-indicator";
import { LiveTournament } from "@/components/live/live-tournament";
import { FakeSocket } from "@/lib/live/fake-socket";
import { LiveReads, matchUpdatedEvent } from "@/test/live-reads";
import { renderWithTheme } from "@/test/render";
import { MatchQueue } from "./match-queue";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./actions", () => ({
  callMatchAction: vi.fn(),
  uncallMatchAction: vi.fn(),
  reportResultAction: vi.fn(),
}));

function row(matchId: string, a: string, b: string, version = 1): MatchQueueRow {
  return {
    matchId,
    version,
    status: "READY",
    calledAt: null,
    stageId: "s1",
    stageName: "Pools",
    poolId: "p1",
    poolNumber: 1,
    poolLabel: null,
    side: "WINNERS",
    round: 1,
    roundName: "Round 1",
    position: 1,
    firstTo: 3,
    participantA: { participantId: `${matchId}a`, entryName: a, seed: 1 },
    participantB: { participantId: `${matchId}b`, entryName: b, seed: 2 },
    busyParticipantIds: [],
  };
}

function setup(reads: MatchQueueRow[][]) {
  const socket = new FakeSocket();
  const view = renderWithTheme(
    <LiveReads reads={[reads[0]!, ...reads]} router={router}>
      {(rows) => (
        <LiveTournament
          page={{
            tournamentId: "t1",
            status: "STARTED",
            matches: rows.map(({ matchId, version }) => ({ matchId, version })),
          }}
          createSocket={() => socket}
        >
          <LiveIndicator />
          <MatchQueue rows={rows} tournamentId="t1" slug="weekly" renderedAt={0} />
        </LiveTournament>
      )}
    </LiveReads>,
  );
  act(() => socket.connect());
  return { socket, ...view };
}

/** The Live indicator, among any save statuses. */
const indicator = () => screen.getAllByRole("status").find((el) => el.hasAttribute("data-state"))!;

const alice = row("m1", "Alice", "Bob");
const cara = row("m2", "Cara", "Dan");
const eve = row("m3", "Eve", "Fay");

beforeEach(() => router.refresh.mockReset());

describe("the Match queue on a live page", () => {
  it("slides in a Match that becomes Ready, marked new, without a reload", () => {
    const { socket } = setup([[alice], [alice, cara]]);
    expect(indicator()).toHaveTextContent("Live");
    expect(screen.queryByText("New")).not.toBeInTheDocument();

    act(() => socket.receive("match.updated", matchUpdatedEvent("m2", 2)));

    const added = screen.getByRole("button", { name: "Cara vs Dan" }).closest("li")!;
    expect(within(added).getByText("New")).toBeInTheDocument();
    const existing = screen.getByRole("button", { name: "Alice vs Bob" }).closest("li")!;
    expect(within(existing).queryByText("New")).not.toBeInTheDocument();
  });

  it("drops a Match someone else reported", () => {
    const { socket } = setup([[alice, cara], [cara]]);
    act(() => socket.receive("match.updated", matchUpdatedEvent("m1", 2)));
    expect(screen.queryByRole("button", { name: "Alice vs Bob" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cara vs Dan" })).toBeInTheDocument();
    expect(screen.queryByText("New")).not.toBeInTheDocument();
  });

  it("keeps an expanded row open when another Match changes", async () => {
    const { socket, user } = setup([
      [alice, cara],
      [alice, eve],
    ]);
    await user.click(screen.getByRole("button", { name: "Alice vs Bob" }));
    expect(screen.getByRole("button", { name: "Alice vs Bob" })).toHaveAttribute("aria-expanded", "true");

    act(() => socket.receive("match.updated", matchUpdatedEvent("m2", 2)));

    expect(screen.queryByRole("button", { name: "Cara vs Dan" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Eve vs Fay" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alice vs Bob" })).toHaveAttribute("aria-expanded", "true");
  });

  it("clears the new mark once the Organizer taps the row", async () => {
    const { socket, user } = setup([[alice], [alice, cara]]);
    act(() => socket.receive("match.updated", matchUpdatedEvent("m2", 2)));
    expect(screen.getByText("New")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cara vs Dan" }));
    expect(screen.queryByText("New")).not.toBeInTheDocument();
  });

  it("shows Reconnecting… when the connection drops", () => {
    const { socket } = setup([[alice]]);
    act(() => socket.drop());
    expect(indicator()).toHaveTextContent("Reconnecting…");
  });
});
