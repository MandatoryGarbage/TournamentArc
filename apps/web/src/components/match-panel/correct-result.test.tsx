import type { MatchPanelMatch } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CorrectionPreviewMatch } from "@/server/correction-view";
import { renderWithTheme } from "@/test/render";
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

describe("Correct result in the Match panel", () => {
  it("offers Correct result for a Completed Match by default, pre-filled with the Score", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    expect(await screen.findByLabelText("Games won by Alice")).toHaveValue("3");
    expect(screen.getByLabelText("Games won by Bob")).toHaveValue("1");
  });

  it("saves a Score-only correction straight away, with no preview", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    const bob = await screen.findByLabelText("Games won by Bob");
    await user.clear(bob);
    await user.type(bob, "2");
    await user.click(screen.getByRole("button", { name: "Save correction" }));

    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 3, scoreB: 2 },
    });
    expect(screen.queryByRole("alertdialog", { name: "Correction preview" })).toBeNull();
    // The panel reloads to show the new result.
    expect(actions.load).toHaveBeenCalledTimes(2);
  });

  it("lists the cleared Matches for a winner change and only saves on Confirm", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await user.click(await screen.findByRole("button", { name: "Bob" }));
    await user.clear(screen.getByLabelText("Games won by Alice"));
    await user.type(screen.getByLabelText("Games won by Alice"), "1");
    await user.click(screen.getByRole("button", { name: "Save correction" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Correction preview" });
    expect(dialog).toHaveTextContent("Alice vs Cara");
    expect(dialog).toHaveTextContent("Bracket · Round 2");
    expect(dialog).toHaveTextContent("Alice 2–0 Cara, Alice wins");
    expect(actions.correct).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm correction" }));
    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 1, scoreB: 3 },
      confirmedClears: [{ matchId: "m9", version: 1 }],
    });
  });

  it("cancels a winner change without saving", async () => {
    const { user } = renderPanel(completed());
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await user.click(await screen.findByRole("button", { name: "Bob" }));
    await user.clear(screen.getByLabelText("Games won by Alice"));
    await user.type(screen.getByLabelText("Games won by Alice"), "1");
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    await screen.findByRole("alertdialog", { name: "Correction preview" });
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
    await user.click(await screen.findByRole("button", { name: "Bob" }));
    await user.clear(screen.getByLabelText("Games won by Alice"));
    await user.type(screen.getByLabelText("Games won by Alice"), "1");
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    await screen.findByRole("alertdialog", { name: "Correction preview" });

    actions.preview.mockResolvedValue(preview([cleared("m9"), { ...cleared("m10"), title: "Dan vs Eve" }]));
    await user.click(screen.getByRole("button", { name: "Confirm correction" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Correction preview" });
    expect(await screen.findByText(/The list changed/)).toBeVisible();
    expect(dialog).toHaveTextContent("Dan vs Eve");
    expect(actions.correct).toHaveBeenCalledOnce();

    // Confirming again sends the new list.
    actions.correct.mockResolvedValue({ ok: true, value: { winnerChanged: true } });
    await user.click(screen.getByRole("button", { name: "Confirm correction" }));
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
    await user.click(screen.getByRole("button", { name: "Bob" }));
    await user.clear(screen.getByLabelText("Games won by Alice"));
    await user.type(screen.getByLabelText("Games won by Alice"), "1");
    await user.click(screen.getByRole("button", { name: "Save correction" }));
    expect(actions.correct).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog", { name: "Correction preview" })).toBeNull();

    // A Score-only correction is.
    await user.click(screen.getByRole("button", { name: "Alice" }));
    await user.clear(screen.getByLabelText("Games won by Bob"));
    await user.type(screen.getByLabelText("Games won by Bob"), "0");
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
      await user.click(screen.getByRole("button", { name: "Bob" }));
      await user.type(screen.getByLabelText("Games won by Alice"), "2");
      await user.click(screen.getByRole("button", { name: "Save as played result" }));
      await user.click(await screen.findByRole("button", { name: "Confirm correction" }));
      expect(actions.correct).toHaveBeenCalledWith(
        expect.objectContaining({ result: { outcome: "PLAYED", scoreA: 2, scoreB: 3 } }),
      );
    });

    it("saves a played result for the same winner straight away", async () => {
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Correct result" }));
      await user.click(await screen.findByRole("button", { name: "Alice" }));
      await user.type(screen.getByLabelText("Games won by Bob"), "1");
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
      await user.click(await screen.findByRole("button", { name: "Confirm correction" }));
      expect(actions.correct).toHaveBeenCalledWith(
        expect.objectContaining({ result: { outcome: "DQ", dqParticipantId: "a" } }),
      );
    });
  });
});
