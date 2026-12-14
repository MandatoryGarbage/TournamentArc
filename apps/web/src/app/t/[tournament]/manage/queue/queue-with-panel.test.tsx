import type { MatchPanelMatch, MatchQueueRow } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { QueueWithPanel } from "./queue-with-panel";

const actions = vi.hoisted(() => ({ loadMatch: vi.fn(), loadParticipant: vi.fn() }));
vi.mock("./actions", () => ({
  callMatchAction: vi.fn(),
  uncallMatchAction: vi.fn(),
  reportResultAction: vi.fn(),
}));
vi.mock("@/components/match-panel/actions", () => ({
  loadMatchPanelAction: actions.loadMatch,
  callMatchPanelAction: vi.fn(),
  uncallMatchPanelAction: vi.fn(),
  reportResultPanelAction: vi.fn(),
  dqInMatchPanelAction: vi.fn(),
}));
vi.mock("@/components/participant-panel/actions", () => ({
  loadParticipantPanelAction: actions.loadParticipant,
  dqFromTournamentPanelAction: vi.fn(),
  undoDqPreviewPanelAction: vi.fn(),
  undoDqPanelAction: vi.fn(),
}));

const row: MatchQueueRow = {
  matchId: "m1",
  version: 1,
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
  participantA: { participantId: "a", entryName: "Alice", seed: 1 },
  participantB: { participantId: "b", entryName: "Bob", seed: 2 },
  busyParticipantIds: [],
};

const match: MatchPanelMatch = {
  matchId: "m1",
  version: 1,
  status: "READY",
  stageName: "Pools",
  poolNumber: 1,
  poolLabel: null,
  side: "WINNERS",
  round: 1,
  roundName: "Round 1",
  position: 1,
  firstTo: 3,
  participantA: { participantId: "a", entryName: "Alice", seed: 1 },
  participantB: { participantId: "b", entryName: "Bob", seed: 2 },
  result: null,
};

describe("the queue's panels", () => {
  it("opens the Participant panel from a name in the Match panel", async () => {
    actions.loadMatch.mockResolvedValue({ ok: true, value: match });
    actions.loadParticipant.mockResolvedValue({
      ok: true,
      value: {
        participantId: "b",
        entryName: "Bob",
        seed: 2,
        dqFromTournament: false,
        tournamentStatus: "STARTED",
        dqAt: null,
      },
    });
    const { user } = renderWithTheme(
      <QueueWithPanel rows={[row]} tournamentId="t1" slug="weekly" renderedAt={Date.now()} />,
    );

    await user.click(screen.getByRole("button", { name: /Open Match panel/ }));
    await user.click(await screen.findByRole("button", { name: "Open Bob" }));

    expect(await screen.findByRole("button", { name: "DQ Bob from the Tournament" })).toBeVisible();
    expect(actions.loadParticipant).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "b" });
    // The Match panel's DQ-in-a-Match buttons aren't beside it.
    expect(screen.queryByRole("button", { name: "DQ Bob" })).not.toBeInTheDocument();
  });
});
