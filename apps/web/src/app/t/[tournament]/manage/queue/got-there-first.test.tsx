import type { MatchPanelMatch, MatchQueueRow } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { selectedGames, tapGames } from "@/test/score-input";
import { MatchQueue } from "./match-queue";

const actions = vi.hoisted(() => ({
  report: vi.fn(),
  load: vi.fn(),
  preview: vi.fn(),
  correct: vi.fn(),
}));
vi.mock("./actions", () => ({
  callMatchAction: vi.fn(),
  uncallMatchAction: vi.fn(),
  reportResultAction: actions.report,
}));
vi.mock("@/components/match-panel/actions", () => ({ loadMatchPanelAction: actions.load }));
vi.mock("@/components/match-panel/correction-actions", () => ({
  correctionPreviewAction: actions.preview,
  correctResultPanelAction: actions.correct,
}));

const NOW = Date.parse("2026-12-01T12:00:00Z");

const row: MatchQueueRow = {
  matchId: "m1",
  version: 4,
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

const reportedByOther: MatchPanelMatch = {
  matchId: "m1",
  version: 5,
  status: "COMPLETED",
  stageName: "Pools",
  poolNumber: 1,
  poolLabel: null,
  side: "WINNERS",
  round: 1,
  roundName: "Round 1",
  position: 1,
  firstTo: 3,
  participantA: row.participantA,
  participantB: row.participantB,
  result: { winnerId: "b", outcome: "PLAYED", scoreA: 0, scoreB: 3, dqParticipantId: null },
};

const queue = (rows: MatchQueueRow[]) => (
  <MatchQueue rows={rows} tournamentId="t1" slug="weekly" renderedAt={NOW} />
);

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset();
  actions.load.mockResolvedValue({ ok: true, value: reportedByOther });
  actions.preview.mockResolvedValue({ ok: true, value: { clears: [], blockedBy: [] } });
  actions.correct.mockResolvedValue({ ok: true, value: { winnerChanged: true } });
});

async function openAndEnter(user: ReturnType<typeof renderWithTheme>["user"]) {
  await user.click(screen.getByRole("button", { name: "Alice vs Bob" }));
  await tapGames(user, "Alice", 3);
  await tapGames(user, "Bob", 1);
}

describe("when another Organizer gets there first (expanded queue row)", () => {
  it("keeps the row, with the notice and the entered Score, when its Match is reported", async () => {
    const { user, rerender } = renderWithTheme(queue([row]));
    await openAndEnter(user);

    // The live refresh: the Match is no longer Ready, so it's gone from the queue.
    rerender(queue([]));

    const notice = (await screen.findByText(/This Match was just reported/)).closest('[role="status"]');
    expect(notice).toHaveTextContent("Bob wins");
    expect(notice).toHaveTextContent("3–0 over Alice");
    expect(screen.getByRole("button", { name: "Alice vs Bob" })).toBeVisible();
    expect(selectedGames("Bob")).toBe(1);
    expect(screen.getByRole("button", { name: "Correct instead?" })).toBeVisible();
    expect(actions.report).not.toHaveBeenCalled();
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("a collapsed row just leaves, as before", () => {
    const { rerender } = renderWithTheme(queue([row]));
    rerender(queue([]));
    expect(screen.queryByRole("button", { name: "Alice vs Bob" })).not.toBeInTheDocument();
    expect(actions.load).not.toHaveBeenCalled();
  });

  it("a rejected save gives the same notice while the row is still listed", async () => {
    const { user } = renderWithTheme(queue([row]));
    await openAndEnter(user);
    actions.report.mockResolvedValue({
      ok: false,
      error: { kind: "StaleMatchVersionError", matchId: "m1", currentVersion: 5 },
    });

    await user.click(screen.getByRole("button", { name: "Submit Score" }));

    const notice = (await screen.findByText(/This Match was just reported/)).closest('[role="status"]');
    expect(notice).toHaveTextContent("Bob wins");
    expect(notice).toHaveTextContent("3–0 over Alice");
    expect(selectedGames("Bob")).toBe(1);
    expect(screen.getByRole("button", { name: "Correct instead?" })).toBeVisible();
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("Correct instead? goes through the correction path with the new version, and the row then goes", async () => {
    const { user, rerender } = renderWithTheme(queue([row]));
    await openAndEnter(user);
    rerender(queue([]));
    await user.click(await screen.findByRole("button", { name: "Correct instead?" }));

    const confirm = await screen.findByRole("button", { name: "Confirm: Alice wins" });
    expect(screen.getByRole("alertdialog", { name: "Alice wins" })).toHaveTextContent("Was: Bob won 3–0");
    // The notice shrinks to a line, so the new winner is the only one in large type.
    expect(screen.queryByText("Bob wins")).not.toBeInTheDocument();
    expect(screen.getByText(/Current result: Bob won 3–0/)).toBeVisible();
    expect(actions.correct).not.toHaveBeenCalled();
    await user.click(confirm);
    expect(actions.correct).toHaveBeenCalledWith(
      expect.objectContaining({
        matchId: "m1",
        version: 5,
        result: { outcome: "PLAYED", scoreA: 3, scoreB: 1 },
      }),
    );
    expect(actions.report).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Alice vs Bob" })).not.toBeInTheDocument();
  });

  it("Cancel discards the row and saves nothing", async () => {
    const { user, rerender } = renderWithTheme(queue([row]));
    await openAndEnter(user);
    rerender(queue([]));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("button", { name: "Alice vs Bob" })).not.toBeInTheDocument();
    expect(actions.report).not.toHaveBeenCalled();
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("the Organizer's own report isn't announced as someone else's", async () => {
    actions.report.mockResolvedValue({ ok: true, value: undefined });
    const { user, rerender } = renderWithTheme(queue([row]));
    await openAndEnter(user);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));
    rerender(queue([]));

    expect(screen.queryByText(/just reported/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Alice vs Bob" })).not.toBeInTheDocument();
  });
});
