import type { MatchPanelMatch } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CorrectionPreviewMatch } from "@/server/correction-view";
import { forEachWidth, renderWithTheme } from "@/test/render";
import { selectedGames, tapGames } from "@/test/score-input";
import { MatchPanel } from "./match-panel";

const actions = vi.hoisted(() => ({ load: vi.fn(), preview: vi.fn(), correct: vi.fn() }));
vi.mock("./actions", () => ({
  loadMatchPanelAction: actions.load,
  callMatchPanelAction: vi.fn(),
  uncallMatchPanelAction: vi.fn(),
  reportResultPanelAction: vi.fn(),
  dqInMatchPanelAction: vi.fn(),
}));
vi.mock("./correction-actions", () => ({
  correctionPreviewAction: actions.preview,
  correctResultPanelAction: actions.correct,
}));

const cleared = (id: string, version = 1): CorrectionPreviewMatch => ({
  matchId: id,
  version,
  title: "Alice vs Cara",
  where: "Bracket · Round 2",
  result: "Alice 2–0 Cara, Alice wins",
});

const preview = (clears: CorrectionPreviewMatch[], blockedBy: CorrectionPreviewMatch[] = []) => ({
  ok: true,
  value: { clears, blockedBy },
});

function completed(overrides: Partial<MatchPanelMatch> = {}): MatchPanelMatch {
  return {
    matchId: "m1",
    version: 4,
    status: "COMPLETED",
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
    result: { winnerId: "a", outcome: "PLAYED", scoreA: 3, scoreB: 1, dqParticipantId: null },
    ...overrides,
  };
}

function renderPanel(m: MatchPanelMatch) {
  actions.load.mockResolvedValue({ ok: true, value: m });
  return renderWithTheme(<MatchPanel tournamentId="t1" slug="weekly" matchId="m1" onClose={() => {}} />);
}

const base = { tournamentId: "t1", slug: "weekly", matchId: "m1", version: 4 };

beforeEach(() => {
  actions.load.mockReset();
  actions.preview.mockReset().mockResolvedValue(preview([cleared("m9")]));
  actions.correct.mockReset().mockResolvedValue({ ok: true, value: { winnerChanged: false } });
});

forEachWidth("Correct result in the Match panel", () => {
  it("offers Correct result for a Completed Match by default, pre-selecting the Score", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Alice" });
    expect(selectedGames("Alice")).toBe(3);
    expect(selectedGames("Bob")).toBe(1);
  });

  it("saves a Score-only correction straight away, with no preview", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 2);
    await user.click(screen.getByRole("button", { name: "Save correction" }));

    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 3, scoreB: 2 },
    });
    expect(screen.queryByRole("alertdialog", { name: "Bob wins" })).toBeNull();
    // The panel reloads to show the new result.
    expect(actions.load).toHaveBeenCalledTimes(2);
  });

  it("opens the preview on Enter even when the winner stays, and only saves on Confirm", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await user.keyboard("32{Enter}");

    const dialog = await screen.findByRole("alertdialog", { name: "Alice wins" });
    expect(dialog).toHaveTextContent("Winner stays");
    expect(dialog).toHaveTextContent("The winner stays the same, only the Score changes.");
    expect(dialog).toHaveTextContent("No later Match is cleared.");
    expect(actions.correct).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm: save the new Score" }));
    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 3, scoreB: 2 },
    });
  });

  it("opens the preview on Enter for a winner change too, listing what it clears", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await user.keyboard("13{Enter}");

    const dialog = await screen.findByRole("alertdialog", { name: "Bob wins" });
    expect(dialog).toHaveTextContent("Alice vs Cara");
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("lists the cleared Matches for a winner change and only saves on Confirm", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 3);
    await tapGames(user, "Alice", 1);
    await user.click(screen.getByRole("button", { name: "Save correction" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Bob wins" });
    expect(dialog).toHaveTextContent("Alice vs Cara");
    expect(dialog).toHaveTextContent("Bracket · Round 2");
    expect(dialog).toHaveTextContent("Alice 2–0 Cara, Alice wins");
    // The new winner leads: it names the preview, which takes focus so it's announced first.
    expect(dialog).toHaveFocus();
    expect(dialog).toHaveAccessibleDescription(
      /^3–1 over Alice Was: Alice won 3–1 This changes the winner\./,
    );
    expect(dialog.textContent).toMatch(/^New winnerBob wins3–1 over AliceWas: Alice won 3–1/);
    expect(actions.correct).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm: Bob wins" }));
    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 1, scoreB: 3 },
      confirmedClears: [{ matchId: "m9", version: 1 }],
    });
  });

  it("closes the preview once the winner change is saved", async () => {
    actions.correct.mockResolvedValue({ ok: true, value: { winnerChanged: true } });
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 3);
    await tapGames(user, "Alice", 1);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    await user.click(await screen.findByRole("button", { name: "Confirm: Bob wins" }));

    expect(await screen.findByText("Corrected")).toBeVisible();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("button", { name: "Correct result" })).toBeVisible();
  });

  it("says so when a winner change clears nothing", async () => {
    actions.preview.mockResolvedValue(preview([]));
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 3);
    await tapGames(user, "Alice", 1);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Bob wins" });
    expect(dialog).toHaveTextContent("No later Match is cleared.");
    expect(screen.getByRole("button", { name: "Confirm: Bob wins" })).toBeVisible();
  });

  it("cancels a winner change without saving", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 3);
    await tapGames(user, "Alice", 1);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    await screen.findByRole("alertdialog", { name: "Bob wins" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions.correct).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("shows the preview again with the new list when the list changed", async () => {
    actions.correct.mockResolvedValue({
      ok: false,
      error: { kind: "WinnerChangeNotConfirmedError", rule: "WINNER_CHANGE_NOT_CONFIRMED", clears: [] },
    });
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 3);
    await tapGames(user, "Alice", 1);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    await screen.findByRole("alertdialog", { name: "Bob wins" });

    actions.preview.mockResolvedValue(preview([cleared("m9"), { ...cleared("m10"), title: "Dan vs Eve" }]));
    await user.click(screen.getByRole("button", { name: "Confirm: Bob wins" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Bob wins" });
    expect(await screen.findByText(/The list changed/)).toBeVisible();
    expect(dialog).toHaveTextContent("Dan vs Eve");
    expect(actions.correct).toHaveBeenCalledOnce();

    // Confirming again sends the new list.
    actions.correct.mockResolvedValue({ ok: true, value: { winnerChanged: true } });
    await user.click(screen.getByRole("button", { name: "Confirm: Bob wins" }));
    expect(actions.correct).toHaveBeenLastCalledWith(
      expect.objectContaining({
        confirmedClears: [
          { matchId: "m9", version: 1 },
          { matchId: "m10", version: 1 },
        ],
      }),
    );
  });

  it("says why when a later Stage has started, and still allows a Score-only correction", async () => {
    actions.preview.mockResolvedValue(preview([cleared("m9")], [cleared("m9")]));
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    expect(await screen.findByRole("note")).toHaveTextContent(
      "A later Stage has already started, so the winner can't be changed",
    );

    // Changing the winner isn't sent.
    await tapGames(user, "Bob", 3);
    await tapGames(user, "Alice", 1);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    expect(actions.correct).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // A Score-only correction is.
    // One tap: Bob's First To falls back to 0, since only one side can win.
    await tapGames(user, "Alice", 3);
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 3, scoreB: 0 },
    });
  });

  describe("undoing a DQ", () => {
    const dqd = () =>
      completed({
        result: { winnerId: "a", outcome: "DQ", scoreA: null, scoreB: null, dqParticipantId: "b" },
      });

    it("turns it into a played result, confirming when the winner changes", async () => {
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Correct result" }));
      expect(await screen.findByText(/Bob was DQ'd in this Match/)).toBeVisible();
      await tapGames(user, "Bob", 3);
      await tapGames(user, "Alice", 2);
      await user.click(screen.getByRole("button", { name: "Save as played result" }));
      await user.click(await screen.findByRole("button", { name: "Confirm: Bob wins" }));
      expect(actions.correct).toHaveBeenCalledWith(
        expect.objectContaining({ result: { outcome: "PLAYED", scoreA: 2, scoreB: 3 } }),
      );
    });

    it("saves a played result for the same winner straight away", async () => {
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Correct result" }));
      await screen.findByRole("group", { name: "Games won by Alice" });
      await tapGames(user, "Alice", 3);
      await tapGames(user, "Bob", 1);
      await user.click(screen.getByRole("button", { name: "Save as played result" }));
      expect(actions.correct).toHaveBeenCalledWith({
        ...base,
        result: { outcome: "PLAYED", scoreA: 3, scoreB: 1 },
      });
    });

    it("DQs the other Participant after the preview", async () => {
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Correct result" }));
      await user.click(await screen.findByRole("button", { name: "DQ Alice instead" }));
      expect(actions.correct).not.toHaveBeenCalled();
      // The winner and who is DQ'd, then what it was before.
      const dialog = await screen.findByRole("alertdialog", { name: "Bob wins" });
      expect(dialog).toHaveTextContent("Alice is DQ'd");
      expect(dialog).toHaveTextContent("Was: Alice won (Bob DQ'd)");
      await user.click(await screen.findByRole("button", { name: "Confirm: Bob wins" }));
      expect(actions.correct).toHaveBeenCalledWith(
        expect.objectContaining({ result: { outcome: "DQ", dqParticipantId: "a" } }),
      );
    });
  });
});
