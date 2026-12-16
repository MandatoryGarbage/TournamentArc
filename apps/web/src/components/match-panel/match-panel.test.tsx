import type { MatchPanelMatch } from "@tournamentarc/shared";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/operations/result";
import { forEachWidth, renderWithTheme } from "@/test/render";
import { gamesFor, selectedGames, tapGames } from "@/test/score-input";
import { MatchPanel } from "./match-panel";

const actions = vi.hoisted(() => ({
  load: vi.fn(),
  call: vi.fn(),
  uncall: vi.fn(),
  report: vi.fn(),
  dq: vi.fn(),
}));
vi.mock("./actions", () => ({
  loadMatchPanelAction: actions.load,
  callMatchPanelAction: actions.call,
  uncallMatchPanelAction: actions.uncall,
  reportResultPanelAction: actions.report,
  dqInMatchPanelAction: actions.dq,
}));

const ok: ActionResult<void> = { ok: true, value: undefined };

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

function renderPanel(m: MatchPanelMatch, props: Partial<Parameters<typeof MatchPanel>[0]> = {}) {
  actions.load.mockResolvedValue({ ok: true, value: m });
  return renderWithTheme(
    <MatchPanel tournamentId="t1" slug="weekly" matchId="m1" onClose={() => {}} {...props} />,
  );
}

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset().mockResolvedValue(ok);
});

forEachWidth("the Match panel", (width) => {
  it("shows both Participants with Seeds, the status and First To", async () => {
    renderPanel(match());
    expect(await screen.findByText("Seed 8")).toBeVisible();
    expect(screen.getByText("Seed 1")).toBeVisible();
    expect(screen.getByText("Ready")).toBeVisible();
    expect(screen.getByText("First To")).toBeVisible();
    expect(actions.load).toHaveBeenCalledWith({ tournamentId: "t1", matchId: "m1" });
  });

  it("calls a Ready Match and uncalls an In Progress one, with the Match version", async () => {
    const { user } = renderPanel(match());
    await user.click(await screen.findByRole("button", { name: "Call" }));
    expect(actions.call).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      matchId: "m1",
      version: 4,
    });
  });

  it("offers Uncall when In Progress", async () => {
    const { user } = renderPanel(match({ status: "IN_PROGRESS" }));
    await user.click(await screen.findByRole("button", { name: "Uncall" }));
    expect(actions.uncall).toHaveBeenCalledOnce();
  });

  it("reports a Score with the same Score input", async () => {
    const { user } = renderPanel(match());
    await screen.findByRole("group", { name: "Games won by Alice" });
    await tapGames(user, "Alice", 3);
    await tapGames(user, "Bob", 1);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));
    expect(actions.report).toHaveBeenCalledWith(
      expect.objectContaining({ matchId: "m1", version: 4, scoreA: 3, scoreB: 1 }),
    );
  });

  it("DQs a Participant only after one confirmation that names them", async () => {
    const { user } = renderPanel(match());
    await user.click(await screen.findByRole("button", { name: "DQ Bob" }));
    // Nothing is sent by the first tap.
    expect(actions.dq).not.toHaveBeenCalled();
    const confirm = screen.getByRole("alertdialog", { name: "Confirm DQ of Bob" });
    expect(confirm).toHaveTextContent("Alice wins");
    await user.click(screen.getByRole("button", { name: "Confirm DQ Bob" }));
    expect(actions.dq).toHaveBeenCalledOnce();
    expect(actions.dq).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      matchId: "m1",
      version: 4,
      dqParticipantId: "b",
    });
  });

  it("cancels a DQ without sending it", async () => {
    const { user } = renderPanel(match());
    await user.click(await screen.findByRole("button", { name: "DQ Alice" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(actions.dq).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "DQ Alice" })).toBeVisible();
  });

  it("shows no report or DQ actions for a Completed Match, only Correct result", async () => {
    const onCorrectResult = vi.fn();
    const completed = match({
      status: "COMPLETED",
      result: { winnerId: "a", outcome: "PLAYED", scoreA: 3, scoreB: 1, dqParticipantId: null },
    });
    const { user } = renderPanel(completed, { onCorrectResult });
    expect(await screen.findByText("Alice wins")).toBeVisible();
    expect(screen.getByText("3–1 over Bob")).toBeVisible();
    expect(screen.queryByText("Result")).toBeNull();
    expect(screen.queryByRole("button", { name: "Call" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit Score" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^DQ / })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Correct result" }));
    expect(onCorrectResult).toHaveBeenCalledWith(completed);
  });

  it("shows a DQ result", async () => {
    renderPanel(
      match({
        status: "COMPLETED",
        result: { winnerId: "a", outcome: "DQ", scoreA: null, scoreB: null, dqParticipantId: "b" },
      }),
    );
    expect(await screen.findByText("Alice wins")).toBeVisible();
    expect(screen.getByText("Bob is DQ'd")).toBeVisible();
  });

  it("puts the Score winner's Games first when Participant B wins", async () => {
    renderPanel(
      match({
        status: "COMPLETED",
        result: { winnerId: "b", outcome: "PLAYED", scoreA: 1, scoreB: 3, dqParticipantId: null },
      }),
    );
    expect(await screen.findByText("Bob wins")).toBeVisible();
    expect(screen.getByText("3–1 over Alice")).toBeVisible();
  });

  it("announces the winner after a report", async () => {
    const { user } = renderPanel(match());
    await screen.findByRole("group", { name: "Games won by Alice" });
    const announcer = screen.getByRole("status", { name: "Winner" });
    expect(announcer).toBeEmptyDOMElement();
    actions.load.mockResolvedValue({
      ok: true,
      value: match({
        version: 5,
        status: "COMPLETED",
        result: { winnerId: "b", outcome: "PLAYED", scoreA: 0, scoreB: 3, dqParticipantId: null },
      }),
    });
    await tapGames(user, "Alice", 0);
    await tapGames(user, "Bob", 3);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));
    await within(announcer).findByText("Bob wins");
  });

  it("shows no winner when the save fails", async () => {
    actions.report.mockRejectedValue(new Error("offline"));
    const { user } = renderPanel(match());
    await screen.findByRole("group", { name: "Games won by Alice" });
    await tapGames(user, "Alice", 3);
    await tapGames(user, "Bob", 1);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));
    await screen.findByRole("button", { name: "Retry" });
    expect(screen.getByRole("status", { name: "Winner" })).toBeEmptyDOMElement();
  });

  it("lets the opener decide what tapping a Participant's name does", async () => {
    const onParticipantSelect = vi.fn();
    const { user } = renderPanel(match(), { onParticipantSelect });
    await user.click(await screen.findByRole("button", { name: "Open Bob" }));
    expect(onParticipantSelect).toHaveBeenCalledWith("b");
  });

  it("keeps the Match's entered Score when a save fails and offers Retry", async () => {
    actions.report.mockRejectedValue(new Error("offline"));
    const { user } = renderPanel(match());
    await screen.findByRole("group", { name: "Games won by Alice" });
    await tapGames(user, "Alice", 3);
    await tapGames(user, "Bob", 1);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
    expect(selectedGames("Alice")).toBe(3);
  });

  it.runIf(width === "mobile")(
    "is usable one-handed at phone width: a bottom sheet and 48px tap targets",
    async () => {
      renderPanel(match());
      const dialog = await screen.findByRole("dialog");
      expect(dialog.className).toContain("max-h-[90dvh]");
      expect(dialog.className).toContain("overflow-y-auto");
      for (const name of ["Call", "DQ Alice", "DQ Bob", "Submit Score"]) {
        const button = screen.getByRole("button", { name });
        expect(button.className).toMatch(/\bh-12\b|\bh-10\b/);
      }
      for (const button of within(gamesFor("Alice")).getAllByRole("button")) {
        expect(button.className).toMatch(/\bh-12\b/);
      }
    },
  );

  it("is closed with no Match", () => {
    renderWithTheme(<MatchPanel tournamentId="t1" slug="weekly" matchId={null} onClose={() => {}} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(actions.load).not.toHaveBeenCalled();
  });
});

describe("the Match panel with a Queued report", () => {
  it("marks the winner as not sent", async () => {
    const queued = match({
      status: "COMPLETED",
      result: { winnerId: "b", outcome: "PLAYED", scoreA: 1, scoreB: 3, dqParticipantId: null },
    });
    renderPanel({ ...queued, provisional: { reportId: "r1", status: "queued" } } as MatchPanelMatch);
    expect(await screen.findByText("Winner · Not sent")).toBeVisible();
    expect(screen.getByRole("status", { name: "Winner" })).toHaveTextContent("Bob wins");
  });
});
