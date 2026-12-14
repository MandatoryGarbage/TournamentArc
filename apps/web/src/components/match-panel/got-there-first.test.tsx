import type { MatchPanelMatch } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forEachWidth, renderWithTheme } from "@/test/render";
import { selectedGames, tapGames } from "@/test/score-input";
import { MatchPanel } from "./match-panel";

const actions = vi.hoisted(() => ({
  load: vi.fn(),
  call: vi.fn(),
  report: vi.fn(),
  dq: vi.fn(),
  preview: vi.fn(),
  correct: vi.fn(),
}));
vi.mock("./actions", () => ({
  loadMatchPanelAction: actions.load,
  callMatchPanelAction: actions.call,
  uncallMatchPanelAction: vi.fn(),
  reportResultPanelAction: actions.report,
  dqInMatchPanelAction: actions.dq,
}));
vi.mock("./correction-actions", () => ({
  correctionPreviewAction: actions.preview,
  correctResultPanelAction: actions.correct,
}));

function match(overrides: Partial<MatchPanelMatch> = {}): MatchPanelMatch {
  return {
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
    ...overrides,
  };
}

/** Someone else reported it: Bob won 3–0. */
const reportedByOther = match({
  version: 5,
  status: "COMPLETED",
  result: { winnerId: "b", outcome: "PLAYED", scoreA: 0, scoreB: 3, dqParticipantId: null },
});

const stale = { ok: false, error: { kind: "StaleMatchVersionError", matchId: "m1", currentVersion: 5 } };

type Props = Partial<Parameters<typeof MatchPanel>[0]>;
const panel = (props: Props) => (
  <MatchPanel tournamentId="t1" slug="weekly" matchId="m1" onClose={() => {}} {...props} />
);

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset();
  actions.load.mockResolvedValue({ ok: true, value: match() });
  actions.preview.mockResolvedValue({ ok: true, value: { clears: [], blockedBy: [] } });
  actions.correct.mockResolvedValue({ ok: true, value: { winnerChanged: true } });
});

async function enterAliceWins(user: ReturnType<typeof renderWithTheme>["user"]) {
  await screen.findByRole("group", { name: "Games won by Alice" });
  await tapGames(user, "Alice", 3);
  await tapGames(user, "Bob", 1);
}

forEachWidth("when another Organizer gets there first (Match panel)", () => {
  it("a live update shows what was reported and keeps the Score that was entered", async () => {
    const { user, rerender } = renderWithTheme(panel({ liveVersion: 4 }));
    await enterAliceWins(user);

    actions.load.mockResolvedValue({ ok: true, value: reportedByOther });
    rerender(panel({ liveVersion: 5 }));

    const notice = (await screen.findByText(/This Match was just reported/)).closest('[role="status"]');
    expect(notice).toHaveTextContent("Bob wins");
    expect(notice).toHaveTextContent("3–0 over Alice");
    expect(selectedGames("Alice")).toBe(3);
    expect(selectedGames("Bob")).toBe(1);
    expect(screen.getByRole("button", { name: "Correct instead?" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Submit Score" })).not.toBeInTheDocument();
    expect(actions.report).not.toHaveBeenCalled();
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("a rejected save gives the same notice, with no live update", async () => {
    const { user } = renderWithTheme(panel({}));
    await enterAliceWins(user);
    actions.report.mockResolvedValue(stale);
    actions.load.mockResolvedValue({ ok: true, value: reportedByOther });

    await user.click(screen.getByRole("button", { name: "Submit Score" }));

    const notice = (await screen.findByText(/This Match was just reported/)).closest('[role="status"]');
    expect(notice).toHaveTextContent("Bob wins");
    expect(notice).toHaveTextContent("3–0 over Alice");
    expect(selectedGames("Bob")).toBe(1);
    expect(screen.getByRole("button", { name: "Correct instead?" })).toBeVisible();
    // The failure message and its Retry are replaced by the notice: a retry would only fail again.
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    expect(actions.report).toHaveBeenCalledOnce();
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("saves nothing until Correct instead? is chosen, then uses the correction path with the new version", async () => {
    const { user, rerender } = renderWithTheme(panel({ liveVersion: 4 }));
    await enterAliceWins(user);
    actions.load.mockResolvedValue({ ok: true, value: reportedByOther });
    rerender(panel({ liveVersion: 5 }));
    await user.click(await screen.findByRole("button", { name: "Correct instead?" }));

    // The winner changes (Bob to Alice), so the correction preview asks for a Confirm first.
    const confirm = await screen.findByRole("button", { name: "Confirm: Alice wins" });
    expect(screen.getByRole("alertdialog", { name: "Alice wins" })).toHaveTextContent("Was: Bob won 3–0");
    // The notice shrinks to a line, so the new winner is the only one in large type.
    expect(screen.queryByText("Bob wins")).not.toBeInTheDocument();
    expect(screen.getByText(/Current result: Bob won 3–0/)).toBeVisible();
    expect(actions.correct).not.toHaveBeenCalled();
    await user.click(confirm);
    expect(actions.correct).toHaveBeenCalledWith(
      expect.objectContaining({
        tournamentId: "t1",
        matchId: "m1",
        version: 5,
        result: { outcome: "PLAYED", scoreA: 3, scoreB: 1 },
      }),
    );
    expect(actions.report).not.toHaveBeenCalled();
  });

  it("Enter on a Match already reported previews the correction first, even when the winner stays", async () => {
    const { user } = renderWithTheme(panel({}));
    await screen.findByRole("group", { name: "Games won by Alice" });
    actions.report.mockResolvedValue(stale);
    // Alice also won, 3–0: the typed 3–1 keeps the winner.
    actions.load.mockResolvedValue({
      ok: true,
      value: match({
        version: 5,
        status: "COMPLETED",
        result: { outcome: "PLAYED", winnerId: "a", scoreA: 3, scoreB: 0, dqParticipantId: null },
      }),
    });
    await user.keyboard("31{Enter}");
    await screen.findByText(/This Match was just reported/);
    await user.keyboard("31{Enter}");

    const dialog = await screen.findByRole("alertdialog", { name: "Alice wins" });
    expect(dialog).toHaveTextContent("The winner stays the same");
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("Cancel discards what was entered and saves nothing", async () => {
    const { user, rerender } = renderWithTheme(panel({ liveVersion: 4 }));
    await enterAliceWins(user);
    actions.load.mockResolvedValue({ ok: true, value: reportedByOther });
    rerender(panel({ liveVersion: 5 }));
    await screen.findByText(/This Match was just reported/);

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByText(/This Match was just reported/)).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Games won by Bob" })).not.toBeInTheDocument();
    // It is now the plain Completed Match, with the usual Correct result.
    expect(await screen.findByRole("button", { name: "Correct result" })).toBeVisible();
    expect(actions.report).not.toHaveBeenCalled();
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("doesn't mistake the Organizer's own save for someone else's", async () => {
    const { user, rerender } = renderWithTheme(panel({ liveVersion: 4 }));
    await enterAliceWins(user);
    const mine = match({
      version: 5,
      status: "COMPLETED",
      result: { winnerId: "a", outcome: "PLAYED", scoreA: 3, scoreB: 1, dqParticipantId: null },
    });
    actions.report.mockResolvedValue({ ok: true, value: undefined });
    actions.load.mockResolvedValue({ ok: true, value: mine });
    await user.click(screen.getByRole("button", { name: "Submit Score" }));
    // The live refresh lands with the save.
    rerender(panel({ liveVersion: 5 }));

    expect(await screen.findByRole("button", { name: "Correct result" })).toBeVisible();
    expect(screen.queryByText(/just reported/)).not.toBeInTheDocument();
  });
});
