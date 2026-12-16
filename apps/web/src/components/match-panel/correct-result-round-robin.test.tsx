import type { MatchPanelMatch } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { forEachWidth, renderWithTheme } from "@/test/render";
import { tapGames } from "@/test/score-input";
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

// Correcting a round robin result (round-robin spec §4.5): nothing is cleared, and the confirmation
// shows the Pool's Standings before and after when a position changes.

const line = (id: string, name: string, position: number, other: number, record: string) => ({
  participantId: id,
  entryName: name,
  position,
  record,
  gameDifference: "+2",
  dq: false,
  otherPosition: other,
});

const standings = (overrides = {}) => ({
  where: "Pools · Pool 1",
  before: [line("a", "Alice", 1, 2, "3–0"), line("b", "Bob", 2, 1, "2–1")],
  after: [line("b", "Bob", 1, 2, "3–0"), line("a", "Alice", 2, 1, "2–1")],
  changesFinish: true,
  qualifiers: null,
  blocked: false,
  ...overrides,
});

const previewOf = (st: ReturnType<typeof standings>) => ({
  ok: true,
  value: { clears: [], blockedBy: [], standings: st },
});

const poolMatch = (): MatchPanelMatch => ({
  matchId: "m1",
  version: 4,
  status: "COMPLETED",
  stageName: "Pools",
  poolNumber: 1,
  poolLabel: null,
  side: "ROUND_ROBIN",
  round: 2,
  roundName: "Round 2",
  position: 1,
  firstTo: 3,
  participantA: { participantId: "a", entryName: "Alice", seed: 1 },
  participantB: { participantId: "b", entryName: "Bob", seed: 2 },
  result: { winnerId: "a", outcome: "PLAYED", scoreA: 3, scoreB: 1, dqParticipantId: null },
});

function renderPanel() {
  actions.load.mockResolvedValue({ ok: true, value: poolMatch() });
  return renderWithTheme(<MatchPanel tournamentId="t1" slug="weekly" matchId="m1" onClose={() => {}} />);
}

const base = { tournamentId: "t1", slug: "weekly", matchId: "m1", version: 4 };

beforeEach(() => {
  actions.load.mockReset();
  actions.preview.mockReset().mockResolvedValue(previewOf(standings()));
  actions.correct.mockReset().mockResolvedValue({ ok: true, value: { winnerChanged: false } });
});

forEachWidth("Correct result in a round robin Pool", () => {
  it("shows the Pool's Standings before and after, and who moved, with the new winner first", async () => {
    const { user } = renderPanel();
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await user.keyboard("13{Enter}");

    const dialog = await screen.findByRole("alertdialog", { name: "Bob wins" });
    expect(dialog).toHaveTextContent("New winner");
    expect(dialog).toHaveTextContent("Was: Alice won 3–1");
    expect(dialog).toHaveTextContent("Pools · Pool 1: the Standings change.");
    expect(dialog).toHaveTextContent("Standings before");
    expect(dialog).toHaveTextContent("Standings after");
    expect(dialog).toHaveTextContent("Alice 2–1, +2 Games, was 1");
    expect(dialog).toHaveTextContent("No later Match is cleared.");
    // The preview was asked about the corrected result.
    expect(actions.preview).toHaveBeenLastCalledWith({
      tournamentId: "t1",
      matchId: "m1",
      result: { outcome: "PLAYED", scoreA: 1, scoreB: 3 },
    });
    expect(actions.correct).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm: Bob wins" }));
    // Nothing later to confirm in a Pool: no confirmedClears.
    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 1, scoreB: 3 },
    });
  });

  it("saves a Score change that moves nobody straight away", async () => {
    actions.preview.mockResolvedValue(previewOf(standings({ changesFinish: false })));
    const { user } = renderPanel();
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 2);
    await user.click(screen.getByRole("button", { name: "Save correction" }));

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actions.correct).toHaveBeenCalledWith({
      ...base,
      result: { outcome: "PLAYED", scoreA: 3, scoreB: 2 },
    });
  });

  it("asks before a Score change that moves someone, even though the winner stays", async () => {
    const { user } = renderPanel();
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await tapGames(user, "Bob", 2);
    await user.click(screen.getByRole("button", { name: "Save correction" }));

    const dialog = await screen.findByRole("alertdialog", { name: "Alice wins" });
    expect(dialog).toHaveTextContent("Winner stays");
    expect(dialog).toHaveTextContent("Standings after");
    expect(actions.correct).not.toHaveBeenCalled();
  });

  it("names the Qualifiers who change when a Bracket follows", async () => {
    actions.preview.mockResolvedValue(
      previewOf(standings({ qualifiers: { before: ["Alice"], after: ["Bob"], changed: true } })),
    );
    const { user } = renderPanel();
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await user.keyboard("13{Enter}");

    expect(await screen.findByRole("alertdialog", { name: "Bob wins" })).toHaveTextContent(
      "Qualifiers change: Alice become Bob.",
    );
  });

  it("says why when the next Stage has started and a Finish would change, and saves nothing", async () => {
    actions.preview.mockResolvedValue(previewOf(standings({ blocked: true })));
    const { user } = renderPanel();
    await user.click(await screen.findByRole("button", { name: "Correct result" }));
    await screen.findByRole("group", { name: "Games won by Bob" });
    await user.keyboard("13{Enter}");

    expect(await screen.findByRole("note")).toHaveTextContent(
      "The next Stage has already started, and this correction would change who qualifies or an Entry Seed",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actions.correct).not.toHaveBeenCalled();
  });
});
