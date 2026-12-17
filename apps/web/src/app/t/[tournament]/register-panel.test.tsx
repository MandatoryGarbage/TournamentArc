import type { EntryRowData, MyEntries } from "@tournamentarc/shared";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OperationFailure } from "@/lib/operations/result";
import { renderWithTheme } from "@/test/render";
import { RegisterPanel, type RegisterActions } from "./register-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/t/weekly-12",
}));
vi.mock("../../registration-actions", () => ({
  myEntriesAction: vi.fn(),
  enterAction: vi.fn(),
  editEntryNameAction: vi.fn(),
  dropEntryAction: vi.fn(),
  setAllEntryNamesAction: vi.fn(),
  checkInAction: vi.fn(),
}));

const ok = <T,>(value: T) => vi.fn(async (..._args: unknown[]) => ({ ok: true as const, value }));

function actions(viewer: MyEntries | OperationFailure) {
  const load = vi.fn(async (..._args: unknown[]) =>
    "kind" in viewer ? { ok: false as const, error: viewer } : { ok: true as const, value: viewer },
  );
  return {
    load,
    enter: ok({ participantId: "p1" }),
    rename: ok({ entryName: "x" }),
    drop: ok({ dropped: true }),
    checkIn: ok({ checkedIn: true }),
  } satisfies RegisterActions;
}

const signedOut: OperationFailure = { kind: "SignedOutError" };
function viewer(overrides: Partial<EntryRowData> = {}): MyEntries {
  return {
    playerName: "Alex Kim",
    defaultEntryName: "Alex Kim",
    limit: null,
    rows: [
      {
        tournamentId: "t1",
        name: "Weekly 12",
        slug: "weekly-12",
        eventSlug: null,
        status: "DRAFT",
        registrationOpen: true,
        checkInOpen: false,
        unavailableReason: null,
        entry: null,
        ...overrides,
      },
    ],
  };
}
const mine = { participantId: "p1", entryName: "AK", checkedIn: false, placement: null };
const panel = (a: RegisterActions, props: { started?: boolean; registrationOpen?: boolean } = {}) => (
  <RegisterPanel
    tournamentId="t1"
    started={props.started ?? false}
    registrationOpen={props.registrationOpen ?? true}
    actions={a}
  />
);

describe("RegisterPanel", () => {
  it("sends a signed-out visitor through sign-in and back to this page", async () => {
    renderWithTheme(panel(actions(signedOut)));

    const link = await screen.findByRole("link", { name: "Register" });
    expect(link).toHaveAttribute("href", "/sign-in?returnTo=%2Ft%2Fweekly-12");
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: "Privacy policy" })).toHaveAttribute("href", "/privacy");
  });

  it("tells a signed-out visitor registration is closed, and nothing once the Tournament has started", async () => {
    const closed = actions(signedOut);
    const { unmount } = renderWithTheme(panel(closed, { registrationOpen: false }));
    expect(await screen.findByText("Registration closed")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Register" })).toBeNull();
    unmount();

    const started = actions(signedOut);
    renderWithTheme(panel(started, { registrationOpen: false, started: true }));
    await waitFor(() => expect(started.load).toHaveBeenCalled());
    expect(screen.queryByText("Registration closed")).toBeNull();
  });

  it("asks a signed-in User for an Entry Name that defaults to their Player's name, then enters", async () => {
    const a = actions(viewer());
    const { user } = renderWithTheme(panel(a));

    await user.click(await screen.findByRole("button", { name: "Enter Weekly 12" }));
    const field = screen.getByLabelText("Entry Name for Weekly 12");
    expect(field).toHaveValue("Alex Kim");
    await user.clear(field);
    await user.type(field, "AK | Marth");
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(a.enter).toHaveBeenCalledWith({ tournamentId: "t1", entryName: "AK | Marth" });
    // The row is read again, not changed by the page.
    await waitFor(() => expect(a.load).toHaveBeenCalledTimes(2));
  });

  it("manages the entry on the page, with no link to the Entered section, even once registration has closed", async () => {
    renderWithTheme(
      panel(actions(viewer({ registrationOpen: false, entry: mine })), { registrationOpen: false }),
    );

    expect(await screen.findByText("AK")).toBeVisible();
    expect(screen.getByRole("button", { name: "Rename entry for Weekly 12" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Drop out of Weekly 12" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /Manage your entr/ })).toBeNull();
    expect(document.querySelector('a[href="/#entered"]')).toBeNull();
  });

  it("checks in from the Tournament page while check-in is open, with registration closed", async () => {
    const a = actions(viewer({ registrationOpen: false, checkInOpen: true, entry: mine }));
    const { user } = renderWithTheme(panel(a, { registrationOpen: false }));

    await user.click(await screen.findByRole("button", { name: "Check in to Weekly 12" }));

    expect(a.checkIn).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
  });

  it("says registration is closed in the row, with no Enter button", async () => {
    renderWithTheme(panel(actions(viewer({ registrationOpen: false })), { registrationOpen: false }));

    await waitFor(() => expect(screen.getByText("Registration closed")).toBeVisible());
    expect(screen.getAllByText("Registration closed")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Enter/ })).toBeNull();
  });

  it("is read-only for an entry in a started Tournament, and absent for a Player who never entered", async () => {
    const { unmount } = renderWithTheme(
      panel(actions(viewer({ status: "STARTED", registrationOpen: false, entry: mine })), { started: true }),
    );
    expect(await screen.findByText("AK")).toBeVisible();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    unmount();

    const a = actions(viewer({ status: "STARTED", registrationOpen: false }));
    const { container } = renderWithTheme(panel(a, { started: true }));
    await waitFor(() => expect(a.load).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a refusal beside the row without Retry", async () => {
    const a = actions(viewer());
    a.enter.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: "RuleViolationError",
        rule: "TOURNAMENT_LIMIT_REACHED",
        message: "You've reached the limit",
      },
    } as never);
    const { user } = renderWithTheme(panel(a));

    await user.click(await screen.findByRole("button", { name: "Enter Weekly 12" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You've reached the limit");
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });
});
