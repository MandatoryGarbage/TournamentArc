import type { ParticipantRow } from "@tournamentarc/shared";
import { act, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveIndicator } from "@/components/live/live-indicator";
import { LiveTournament } from "@/components/live/live-tournament";
import { FakeSocket } from "@/lib/live/fake-socket";
import { LiveReads, matchUpdatedEvent } from "@/test/live-reads";
import { renderWithTheme } from "@/test/render";
import { ParticipantsList } from "./participants-list";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/participant-panel/actions", () => ({
  loadParticipantPanelAction: vi.fn(),
  dqFromTournamentPanelAction: vi.fn(),
  undoDqPreviewPanelAction: vi.fn(),
  undoDqPanelAction: vi.fn(),
}));

const before: ParticipantRow[] = [
  { participantId: "a", entryName: "Alice", seed: 1, dqFromTournament: false },
  { participantId: "b", entryName: "Bob", seed: 2, dqFromTournament: false },
];
const after: ParticipantRow[] = [before[0]!, { ...before[1]!, dqFromTournament: true }];

beforeEach(() => router.refresh.mockReset());

describe("the Participants page on a live page", () => {
  it("shows a DQ from the Tournament as it happens, with the Live indicator", () => {
    const socket = new FakeSocket();
    renderWithTheme(
      <LiveReads reads={[before, before, after]} router={router}>
        {(rows) => (
          <LiveTournament
            page={{ tournamentId: "t1", status: "STARTED", matches: [] }}
            createSocket={() => socket}
          >
            <LiveIndicator />
            <ParticipantsList rows={rows} tournamentId="t1" slug="weekly" />
          </LiveTournament>
        )}
      </LiveReads>,
    );
    act(() => socket.connect());
    expect(screen.getByRole("status")).toHaveTextContent("Live");
    expect(screen.getByRole("button", { name: "Open Bob" })).not.toHaveTextContent("DQ'd");

    act(() => socket.receive("match.updated", matchUpdatedEvent("m1", 2)));

    expect(screen.getByRole("button", { name: "Open Bob" })).toHaveTextContent("DQ'd");
  });
});
