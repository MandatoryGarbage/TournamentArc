import type { MatchPanelMatch, ParticipantPanelData } from "@tournamentarc/shared";
import { screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Width } from "@/test/color-scheme";
import { renderWithTheme } from "@/test/render";
import { selectedGames, tapGames } from "@/test/score-input";
import { MatchAndParticipantPanels } from "./match-and-participant-panels";

const actions = vi.hoisted(() => ({
  loadMatch: vi.fn(),
  loadParticipant: vi.fn(),
  any: vi.fn(),
}));
vi.mock("@/components/match-panel/actions", () => ({
  loadMatchPanelAction: actions.loadMatch,
  callMatchPanelAction: actions.any,
  uncallMatchPanelAction: actions.any,
  reportResultPanelAction: actions.any,
  dqInMatchPanelAction: actions.any,
}));
vi.mock("@/components/participant-panel/actions", () => ({
  loadParticipantPanelAction: actions.loadParticipant,
  dqFromTournamentPanelAction: actions.any,
  undoDqPreviewPanelAction: actions.any,
  undoDqPanelAction: actions.any,
}));

const match: MatchPanelMatch = {
  matchId: "m1",
  version: 4,
  status: "READY",
  stageName: "Bracket",
  poolNumber: 1,
  poolLabel: null,
  side: "WINNERS",
  round: 1,
  roundName: "Round 1",
  position: 1,
  firstTo: 3,
  participantA: { participantId: "a", entryName: "Alice", seed: 1 },
  participantB: { participantId: "b", entryName: "Bob", seed: 8 },
  result: null,
};

const bob: ParticipantPanelData = {
  participantId: "b",
  entryName: "Bob",
  seed: 8,
  dqFromTournament: false,
  tournamentStatus: "STARTED",
  dqAt: null,
};

/** A screen with a button that opens the Match, as the queue and the Bracket do. */
function Screen() {
  const [matchId, setMatchId] = useState<string | null>(null);
  return (
    <>
      <button type="button" onClick={() => setMatchId("m1")}>
        Open Match
      </button>
      <MatchAndParticipantPanels
        tournamentId="t1"
        slug="weekly"
        matchId={matchId}
        onClose={() => setMatchId(null)}
      />
    </>
  );
}

async function openMatch(width: Width) {
  const view = renderWithTheme(<Screen />, { width });
  await view.user.click(screen.getByRole("button", { name: "Open Match" }));
  await screen.findByRole("dialog", { name: /Alice vs Bob/ });
  return view;
}

beforeEach(() => {
  actions.loadMatch.mockReset().mockResolvedValue({ ok: true, value: match });
  actions.loadParticipant.mockReset().mockResolvedValue({ ok: true, value: bob });
  actions.any.mockReset();
});

describe("the Match and Participant panels", () => {
  it("open as a bottom sheet under 768px", async () => {
    await openMatch("mobile");
    expect(screen.getByRole("dialog")).toHaveAttribute("data-layout", "sheet");
  });

  it("open as a centered dialog from 768px", async () => {
    await openMatch("desktop");
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("data-layout", "dialog");
    expect(dialog.className).toContain("max-h-[85dvh]");
    expect(dialog.className).toContain("overflow-y-auto");
  });

  it("on desktop, show a Participant in the same dialog, and Back returns to the Match as it was left", async () => {
    const { user } = await openMatch("desktop");
    await tapGames(user, "Alice", 3);
    await tapGames(user, "Bob", 1);

    await user.click(screen.getByRole("button", { name: "Open Bob" }));
    const dialog = await screen.findByRole("dialog", { name: "Bob" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(dialog).toHaveAttribute("data-layout", "dialog");
    expect(await screen.findByRole("button", { name: "DQ Bob from the Tournament" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Submit Score" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("dialog", { name: /Alice vs Bob/ })).toBeVisible();
    expect(selectedGames("Alice")).toBe(3);
    expect(selectedGames("Bob")).toBe(1);
    await waitFor(() => expect(screen.getByRole("button", { name: "Open Bob" })).toHaveFocus());
    expect(actions.loadMatch).toHaveBeenCalledOnce();
  });

  it("on a phone, close the Match sheet and open the Participant's", async () => {
    const { user } = await openMatch("mobile");
    await user.click(screen.getByRole("button", { name: "Open Bob" }));
    const dialog = await screen.findByRole("dialog", { name: "Bob" });
    expect(dialog).toHaveAttribute("data-layout", "sheet");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Alice vs Bob/ })).toBeNull());
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
  });

  it("close on Esc and give focus back to what opened them", async () => {
    const { user } = await openMatch("desktop");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "Open Match" })).toHaveFocus();
  });

  it("close with ✕ from a Participant shown in the Match dialog", async () => {
    const { user } = await openMatch("desktop");
    await user.click(screen.getByRole("button", { name: "Open Bob" }));
    await screen.findByRole("dialog", { name: "Bob" });
    await user.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
