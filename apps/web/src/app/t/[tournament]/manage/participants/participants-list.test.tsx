import type { ParticipantRow } from "@tournamentarc/shared";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { ParticipantsList } from "./participants-list";

const actions = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/components/participant-panel/actions", () => ({
  loadParticipantPanelAction: actions.load,
  dqFromTournamentPanelAction: vi.fn(),
  undoDqPreviewPanelAction: vi.fn(),
  undoDqPanelAction: vi.fn(),
}));

const ok = async () => ({ ok: true as const, value: undefined });
const checkInActions = {
  open: vi.fn(ok),
  close: vi.fn(ok),
  checkIn: vi.fn(ok),
  undo: vi.fn(ok),
  removeNotCheckedIn: vi.fn(ok),
};
beforeEach(() => Object.values(checkInActions).forEach((a) => a.mockClear()));

const off = { enabled: false, open: false, checkedInCount: 0, participantCount: 3 };
const base = { checkIn: off, admin: true, draft: false, actions: checkInActions };

const rows: ParticipantRow[] = [
  { participantId: "a", entryName: "Alice", seed: 1, dqFromTournament: false, checkedIn: false },
  { participantId: "b", entryName: "Bob", seed: 2, dqFromTournament: true, checkedIn: false },
  { participantId: "c", entryName: "Cy", seed: null, dqFromTournament: false, checkedIn: false },
];

describe("the Participants list", () => {
  it("lists Entry Name, Seed and whether they're DQ'd from the Tournament", () => {
    renderWithTheme(<ParticipantsList rows={rows} tournamentId="t1" slug="weekly" {...base} />);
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
    const { user } = renderWithTheme(
      <ParticipantsList rows={rows} tournamentId="t1" slug="weekly" {...base} />,
    );
    await user.click(screen.getByRole("button", { name: "Open Alice" }));
    expect(await screen.findByRole("button", { name: "DQ Alice from the Tournament" })).toBeVisible();
    expect(actions.load).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "a" });
  });

  it("says so when there are no Participants", () => {
    renderWithTheme(<ParticipantsList rows={[]} tournamentId="t1" slug="weekly" {...base} />);
    expect(screen.getByText("No Participants yet.")).toBeVisible();
  });

  it("shows nothing about check-in while it's off", () => {
    renderWithTheme(<ParticipantsList rows={rows} tournamentId="t1" slug="weekly" {...base} draft />);
    expect(screen.queryByText(/checked in/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Check in/ })).toBeNull();
  });
});

describe("check-in on the Participants list", () => {
  const checkedRows = rows.map((r) => (r.participantId === "a" ? { ...r, checkedIn: true } : r));
  const on = { enabled: true, open: true, checkedInCount: 1, participantCount: 3 };
  const render = (props: Partial<Parameters<typeof ParticipantsList>[0]> = {}) =>
    renderWithTheme(
      <ParticipantsList
        rows={checkedRows}
        tournamentId="t1"
        slug="weekly"
        {...base}
        draft
        checkIn={on}
        {...props}
      />,
    );

  it("shows each Participant's state and the count", () => {
    render();
    expect(screen.getByText("1 of 3 checked in")).toBeVisible();
    expect(screen.getByRole("button", { name: "Open Alice" })).toHaveTextContent("Checked in");
    expect(screen.getByRole("button", { name: "Open Cy" })).toHaveTextContent("Not checked in");
  });

  it("lets an Organizer check someone in and undo it", async () => {
    const { user } = render({ admin: false });
    await user.click(screen.getByRole("button", { name: "Check in Cy" }));
    expect(checkInActions.checkIn).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "c" });
    await user.click(screen.getByRole("button", { name: "Undo check-in of Alice" }));
    expect(checkInActions.undo).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "a" });
  });

  it("offers an Organizer no way to open, close or remove", () => {
    render({ admin: false, checkIn: { ...on, open: false } });
    expect(screen.queryByRole("button", { name: /check-in$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /not checked in$/ })).toBeNull();
  });

  it("lets an Admin close check-in", async () => {
    const { user } = render();
    await user.click(screen.getByRole("button", { name: "Close check-in" }));
    expect(checkInActions.close).toHaveBeenCalledWith({ tournamentId: "t1" });
  });

  it("offers Remove N not checked in only once check-in is closed, and asks first", async () => {
    const { rerender, user } = render();
    expect(screen.queryByRole("button", { name: /Remove 2 not checked in/ })).toBeNull();
    rerender(
      <ParticipantsList
        rows={checkedRows}
        tournamentId="t1"
        slug="weekly"
        {...base}
        draft
        checkIn={{ ...on, open: false }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Remove 2 not checked in" }));
    expect(checkInActions.removeNotCheckedIn).not.toHaveBeenCalled();
    const dialog = screen.getByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Confirm removing 2 not checked in" }));
    expect(checkInActions.removeNotCheckedIn).toHaveBeenCalledWith({ tournamentId: "t1" });
  });

  it("changes nothing once the Tournament has started", () => {
    render({ draft: false });
    expect(screen.getByText("1 of 3 checked in")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Check in|Undo|check-in$/ })).toBeNull();
  });
});
