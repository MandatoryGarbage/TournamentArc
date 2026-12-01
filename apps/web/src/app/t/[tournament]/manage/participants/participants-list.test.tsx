import type { ParticipantRow } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { ParticipantsList } from "./participants-list";

const actions = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/components/participant-panel/actions", () => ({
  loadParticipantPanelAction: actions.load,
  dqFromTournamentPanelAction: vi.fn(),
  undoDqPreviewPanelAction: vi.fn(),
  undoDqPanelAction: vi.fn(),
}));

const rows: ParticipantRow[] = [
  { participantId: "a", entryName: "Alice", seed: 1, dqFromTournament: false },
  { participantId: "b", entryName: "Bob", seed: 2, dqFromTournament: true },
  { participantId: "c", entryName: "Cy", seed: null, dqFromTournament: false },
];

describe("the Participants list", () => {
  it("lists Entry Name, Seed and whether they're DQ'd from the Tournament", () => {
    renderWithTheme(<ParticipantsList rows={rows} tournamentId="t1" slug="weekly" />);
    expect(screen.getByRole("button", { name: "Open Alice" })).toHaveTextContent("Seed 1");
    expect(screen.getByRole("button", { name: "Open Bob" })).toHaveTextContent("DQ'd");
    expect(screen.getByRole("button", { name: "Open Alice" })).not.toHaveTextContent("DQ'd");
    expect(screen.getByRole("button", { name: "Open Cy" })).toHaveTextContent("No Seed");
  });

  it("opens the Participant panel for the tapped Participant", async () => {
    actions.load.mockResolvedValue({
      ok: true,
      value: { ...rows[0], tournamentStatus: "STARTED", dqAt: null },
    });
    const { user } = renderWithTheme(<ParticipantsList rows={rows} tournamentId="t1" slug="weekly" />);
    await user.click(screen.getByRole("button", { name: "Open Alice" }));
    expect(await screen.findByRole("button", { name: "DQ Alice from the Tournament" })).toBeVisible();
    expect(actions.load).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "a" });
  });

  it("says so when there are no Participants", () => {
    renderWithTheme(<ParticipantsList rows={[]} tournamentId="t1" slug="weekly" />);
    expect(screen.getByText("No Participants yet.")).toBeVisible();
  });
});
