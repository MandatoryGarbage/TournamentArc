import type { NextStage, UnstartedMatch } from "@tournamentarc/shared";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/operations/result";
import { renderWithTheme } from "@/test/render";
import { selectedGames, tapGames } from "@/test/score-input";
import { UnstartedQueue } from "./unstarted-queue";

const report = vi.hoisted(() => vi.fn());
vi.mock("@/app/t/[tournament]/manage/unstarted-actions", () => ({ reportUnstartedResultAction: report }));
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const ok: ActionResult<void> = { ok: true, value: undefined };

const match: UnstartedMatch = {
  poolId: "p1",
  poolNumber: 1,
  poolLabel: null,
  side: "WINNERS",
  round: 1,
  roundName: "Winners Semis",
  position: 1,
  firstTo: 2,
  participantA: { participantId: "a", entryName: "Alice", seed: 1 },
  participantB: { participantId: "b", entryName: "Bob", seed: 4 },
};

const ready: Extract<NextStage, { status: "ready" }> = {
  stageId: "s1",
  stageName: "Bracket",
  stageNumber: 1,
  status: "ready",
  matches: [match],
  eventName: "Spring Clash",
  notCheckedIn: 2,
  fromPools: false,
};

beforeEach(() => report.mockReset().mockResolvedValue(ok));
afterEach(() => vi.restoreAllMocks());

async function openRow(stage: NextStage = ready) {
  const view = renderWithTheme(<UnstartedQueue tournamentId="t1" stage={stage} />);
  await view.user.click(screen.getByRole("button", { name: "Alice vs Bob" }));
  return view;
}

describe("UnstartedQueue", () => {
  it("asks first, naming the winner and what starting the Stage does", async () => {
    const { user } = await openRow();
    await tapGames(user, "Alice", 2);
    await user.click(screen.getByRole("button", { name: "Record result" }));

    const confirm = screen.getByRole("alertdialog", { name: "Confirm start of Bracket" });
    expect(within(confirm).getByText("Alice wins")).toBeVisible();
    expect(confirm).toHaveTextContent("locks the Participants and Seeds");
    expect(confirm).toHaveTextContent("publishes the Tournament and its Event, Spring Clash");
    expect(confirm).toHaveTextContent("closes registration and check-in");
    expect(confirm).toHaveTextContent("2 Participants haven't checked in.");
    expect(report).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Start Bracket and record" }));
    expect(report).toHaveBeenCalledWith({
      tournamentId: "t1",
      stageId: "s1",
      match: {
        poolId: "p1",
        side: "WINNERS",
        round: 1,
        position: 1,
        firstTo: 2,
        participantAId: "a",
        participantBId: "b",
      },
      result: { outcome: "PLAYED", scoreA: 2, scoreB: 0 },
    });
  });

  it("saves nothing on Cancel and keeps the entered Score", async () => {
    const { user } = await openRow();
    await tapGames(user, "Bob", 2);
    await user.click(screen.getByRole("button", { name: "Record result" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(selectedGames("Bob")).toBe(2);
    expect(report).not.toHaveBeenCalled();
  });

  it("asks before a DQ too", async () => {
    const { user } = await openRow();
    await user.click(screen.getByRole("button", { name: "DQ Alice" }));

    const confirm = screen.getByRole("alertdialog");
    expect(within(confirm).getByText("Bob wins")).toBeVisible();
    await user.click(within(confirm).getByRole("button", { name: "Start Bracket and record" }));
    expect(report).toHaveBeenCalledWith(
      expect.objectContaining({ result: { outcome: "DQ", dqParticipantId: "a" } }),
    );
  });

  it("reads again when the server refuses because the Stage changed", async () => {
    report.mockResolvedValue({
      ok: false,
      error: { kind: "RuleViolationError", rule: "STAGE_NOT_DRAFT", message: "Bracket has already started" },
    });
    const { user } = await openRow();
    await user.click(screen.getByRole("button", { name: "DQ Alice" }));
    await user.click(screen.getByRole("button", { name: "Start Bracket and record" }));

    expect(router.refresh).toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("needs a connection", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const { user } = await openRow();
    expect(screen.getByRole("note")).toHaveTextContent("A connection is needed to start Bracket");

    await user.click(screen.getByRole("button", { name: "DQ Alice" }));
    expect(screen.getByRole("button", { name: "Start Bracket and record" })).toBeDisabled();
  });

  it("says why a Stage can't be started, unless it's only waiting for the one before", () => {
    const about = { stageId: "s1", stageName: "Bracket", stageNumber: 1, status: "notReady" as const };
    const { rerender } = renderWithTheme(
      <UnstartedQueue tournamentId="t1" stage={{ ...about, reason: "Add Seeds.", waiting: false }} />,
    );
    expect(screen.getByRole("note")).toHaveTextContent("No result can be recorded yet. Add Seeds.");

    rerender(<UnstartedQueue tournamentId="t1" stage={{ ...about, reason: "Wait.", waiting: true }} />);
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
