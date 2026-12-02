import type { ParticipantPanelData, UndoDqPreview, UndoPreviewMatch } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/operations/result";
import { forEachWidth, renderWithTheme } from "@/test/render";
import { ParticipantPanel } from "./participant-panel";

const actions = vi.hoisted(() => ({ load: vi.fn(), dq: vi.fn(), preview: vi.fn(), undo: vi.fn() }));
vi.mock("./actions", () => ({
  loadParticipantPanelAction: actions.load,
  dqFromTournamentPanelAction: actions.dq,
  undoDqPreviewPanelAction: actions.preview,
  undoDqPanelAction: actions.undo,
}));

const ok: ActionResult<void> = { ok: true, value: undefined };

const data = (overrides: Partial<ParticipantPanelData> = {}): ParticipantPanelData => ({
  participantId: "p1",
  entryName: "Alice",
  seed: 3,
  dqFromTournament: false,
  tournamentStatus: "STARTED",
  dqAt: null,
  ...overrides,
});

const matchRow = (overrides: Partial<UndoPreviewMatch> = {}): UndoPreviewMatch => ({
  matchId: "m1",
  version: 2,
  stageName: "Bracket",
  poolLabel: null,
  poolNumber: 1,
  side: "WINNERS",
  round: 1,
  roundName: "Round 1",
  participantA: "Alice",
  participantB: "Bob",
  result: "Alice DQ'd, Bob wins",
  ...overrides,
});

function renderPanel(participant: ParticipantPanelData) {
  actions.load.mockResolvedValue({ ok: true, value: participant });
  return renderWithTheme(
    <ParticipantPanel tournamentId="t1" slug="weekly" participantId="p1" onClose={() => {}} />,
  );
}

beforeEach(() => {
  for (const fn of Object.values(actions)) fn.mockReset().mockResolvedValue(ok);
});

forEachWidth("the Participant panel", () => {
  it("shows the Entry Name and Seed, and reads by Participant id", async () => {
    renderPanel(data());
    expect(await screen.findByText("Alice")).toBeVisible();
    expect(screen.getByText("Seed 3")).toBeVisible();
    expect(actions.load).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
  });

  it("needs the stronger confirmation, spelling out the effect, before DQ from the Tournament", async () => {
    const { user } = renderPanel(data());
    await user.click(await screen.findByRole("button", { name: "DQ Alice from the Tournament" }));

    expect(actions.dq).not.toHaveBeenCalled();
    const confirm = screen.getByRole("alertdialog");
    expect(confirm).toHaveTextContent("Ends their current Match and every later Match as a DQ");

    await user.click(screen.getByRole("button", { name: "Confirm: DQ Alice from the Tournament" }));
    expect(actions.dq).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1", slug: "weekly" });
    expect(await screen.findByText("DQ'd from the Tournament")).toBeVisible();
  });

  it("cancels the confirmation without saving", async () => {
    const { user } = renderPanel(data());
    await user.click(await screen.findByRole("button", { name: "DQ Alice from the Tournament" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(actions.dq).not.toHaveBeenCalled();
  });

  it("keeps the confirmation and offers Retry when the save fails", async () => {
    actions.dq.mockResolvedValue({ ok: false, error: { kind: "NetworkError" } });
    const { user } = renderPanel(data());
    await user.click(await screen.findByRole("button", { name: "DQ Alice from the Tournament" }));
    await user.click(screen.getByRole("button", { name: "Confirm: DQ Alice from the Tournament" }));
    expect(await screen.findByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.getByRole("alertdialog")).toBeVisible();
  });

  it("doesn't offer DQ from the Tournament until the Tournament has started", async () => {
    renderPanel(data({ tournamentStatus: "DRAFT" }));
    expect(await screen.findByText(/Available once the Tournament has started/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /DQ Alice/ })).not.toBeInTheDocument();
  });

  it("shows a DQ'd Participant with Undo and no DQ button", async () => {
    renderPanel(data({ dqFromTournament: true, dqAt: "2026-01-01T10:00:00.000Z" }));
    expect(
      await screen.findByText("DQ'd from the Tournament", { selector: "[data-slot=badge]" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Undo DQ from the Tournament" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "DQ Alice from the Tournament" })).not.toBeInTheDocument();
  });

  describe("Undo", () => {
    const dqd = () => data({ dqFromTournament: true, dqAt: "2026-01-01T10:00:00.000Z" });
    const preview = (overrides: Partial<UndoDqPreview> = {}): UndoDqPreview => ({
      matches: [matchRow()],
      clears: [
        matchRow({
          matchId: "m2",
          version: 5,
          round: 2,
          roundName: "Round 2",
          participantB: null,
          result: null,
        }),
      ],
      blockedBy: [],
      ...overrides,
    });

    it("shows what will be cleared before applying anything", async () => {
      actions.preview.mockResolvedValue({ ok: true, value: preview() });
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Undo DQ from the Tournament" }));

      const dialog = await screen.findByRole("alertdialog");
      expect(actions.preview).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
      expect(dialog).toHaveTextContent("Their DQ-decided Matches");
      expect(dialog).toHaveTextContent("Alice vs Bob");
      expect(dialog).toHaveTextContent("Alice DQ'd, Bob wins");
      expect(dialog).toHaveTextContent("Later Matches cleared too");
      expect(dialog).toHaveTextContent("Alice vs TBD");
      expect(actions.undo).not.toHaveBeenCalled();
    });

    it("confirms with the listed later Matches at the versions it showed", async () => {
      actions.preview.mockResolvedValue({ ok: true, value: preview() });
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Undo DQ from the Tournament" }));
      await user.click(await screen.findByRole("button", { name: "Undo DQ and clear 2 Matches" }));
      expect(actions.undo).toHaveBeenCalledWith({
        tournamentId: "t1",
        participantId: "p1",
        slug: "weekly",
        confirmedClears: [{ matchId: "m2", version: 5 }],
      });
    });

    it("refuses across a started later Stage, with the reason and the Matches", async () => {
      const blocked = matchRow({ matchId: "m9", stageName: "Top 4", participantA: "Cy", participantB: "Di" });
      actions.preview.mockResolvedValue({ ok: true, value: preview({ blockedBy: [blocked] }) });
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Undo DQ from the Tournament" }));

      const dialog = await screen.findByRole("alertdialog");
      expect(dialog).toHaveTextContent("Can't undo: a later Stage has already started");
      expect(dialog).toHaveTextContent("Cy vs Di");
      expect(screen.getByRole("button", { name: /Undo DQ and clear/ })).toBeDisabled();
    });

    it("shows the new list when the Matches changed since the preview", async () => {
      actions.preview
        .mockResolvedValueOnce({ ok: true, value: preview() })
        .mockResolvedValueOnce({ ok: true, value: preview({ clears: [] }) });
      actions.undo.mockResolvedValue({
        ok: false,
        error: { kind: "WinnerChangeNotConfirmedError", rule: "WINNER_CHANGE_NOT_CONFIRMED", clears: [] },
      });
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Undo DQ from the Tournament" }));
      await user.click(await screen.findByRole("button", { name: "Undo DQ and clear 2 Matches" }));

      expect(await screen.findByText(/Matches changed while you were looking/)).toBeVisible();
      expect(await screen.findByRole("button", { name: "Undo DQ and clear 1 Match" })).toBeVisible();
      expect(actions.preview).toHaveBeenCalledTimes(2);
    });

    it("cancels back to the Undo button", async () => {
      actions.preview.mockResolvedValue({ ok: true, value: preview() });
      const { user } = renderPanel(dqd());
      await user.click(await screen.findByRole("button", { name: "Undo DQ from the Tournament" }));
      await user.click(await screen.findByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("button", { name: "Undo DQ from the Tournament" })).toBeVisible();
    });
  });
});
