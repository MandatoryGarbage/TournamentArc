import type { EntryRowData } from "@tournamentarc/shared";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { EntryRow, rowAvailability, type EntryRowActions } from "./entry-row";

const entry = { participantId: "p1", entryName: "AK", checkedIn: false, placement: null };

function row(overrides: Partial<EntryRowData> = {}): EntryRowData {
  return {
    tournamentId: "t1",
    name: "SF6",
    slug: "sf6",
    eventSlug: "fgc-12",
    status: "DRAFT",
    registrationOpen: true,
    checkInOpen: false,
    unavailableReason: null,
    entry: null,
    ...overrides,
  };
}

function actions() {
  const ok = <T,>(value: T) => vi.fn(async (..._args: unknown[]) => ({ ok: true as const, value }));
  return {
    enter: ok({ participantId: "p9" }),
    rename: ok({ entryName: "x" }),
    drop: ok({ dropped: true }),
    checkIn: ok({ checkedIn: true }),
  } satisfies EntryRowActions;
}

function renderRow(data: EntryRowData, a: EntryRowActions = actions(), onChanged = vi.fn()) {
  return {
    a,
    onChanged,
    ...renderWithTheme(
      <EntryRow
        row={data}
        defaultEntryName="Alex Kim"
        actions={a}
        onChanged={onChanged}
        href="/e/fgc-12/sf6"
      />,
    ),
  };
}

const buttons = () => screen.queryAllByRole("button").map((b) => b.textContent);

// The state table of the registration spec §5.2.
describe("the state of a row", () => {
  it("registration open, not entered: Enter", () => {
    expect(rowAvailability(row())).toMatchObject({ canEnter: true, canManage: false, why: null });
  });

  it("registration open, entered: Rename and Drop, no Check in (check-in isn't open)", () => {
    expect(rowAvailability(row({ entry }))).toMatchObject({
      canEnter: false,
      canManage: true,
      canCheckIn: false,
      cannotReenter: null,
    });
  });

  it("registration closed, not entered: no actions, says so", () => {
    expect(rowAvailability(row({ registrationOpen: false }))).toMatchObject({
      canEnter: false,
      canManage: false,
      why: "Registration closed",
    });
  });

  it("registration closed, entered: Rename and Drop, and a drop can't be undone by entering again", () => {
    expect(rowAvailability(row({ registrationOpen: false, entry }))).toMatchObject({
      canManage: true,
      cannotReenter: "registration is closed",
    });
  });

  it("check-in open, not entered: no actions, says registration is closed because check-in is open", () => {
    expect(rowAvailability(row({ registrationOpen: false, checkInOpen: true }))).toMatchObject({
      canEnter: false,
      why: "Check-in is open, registration is closed",
    });
  });

  it("check-in open, entered: Check in, Rename and Drop (until they've checked in, Check in goes)", () => {
    const open = row({ registrationOpen: false, checkInOpen: true, entry });
    expect(rowAvailability(open)).toMatchObject({
      canCheckIn: true,
      canManage: true,
      cannotReenter: "check-in is open, which closes registration",
    });
    expect(rowAvailability({ ...open, entry: { ...entry, checkedIn: true } })).toMatchObject({
      canCheckIn: false,
      canManage: true,
    });
  });

  it("started, not entered: no actions, says Started", () => {
    expect(rowAvailability(row({ status: "STARTED", registrationOpen: false }))).toMatchObject({
      canEnter: false,
      canManage: false,
      readOnly: false,
      why: "Started",
    });
  });

  it("started, entered: read-only, with no actions and no reason", () => {
    expect(rowAvailability(row({ status: "STARTED", registrationOpen: false, entry }))).toMatchObject({
      canManage: false,
      canCheckIn: false,
      readOnly: true,
      why: null,
    });
  });

  it("a reason the server gives for not entering shows while registration is open", () => {
    expect(
      rowAvailability(row({ unavailableReason: "You've reached the limit of 3 Tournaments" })),
    ).toMatchObject({ canEnter: false, why: "You've reached the limit of 3 Tournaments" });
  });

  it("registration closed wins over any other reason", () => {
    expect(rowAvailability(row({ registrationOpen: false, unavailableReason: "limit" })).why).toBe(
      "Registration closed",
    );
  });
});

describe("EntryRow", () => {
  it("shows the Tournament as a link with its status, and Enter when it can be entered", () => {
    renderRow(row());

    expect(screen.getByRole("link", { name: "SF6" })).toHaveAttribute("href", "/e/fgc-12/sf6");
    expect(screen.getByText("Draft")).toBeVisible();
    expect(buttons()).toEqual(["Enter"]);
  });

  it("enters with an Entry Name that starts as the default and is required", async () => {
    const { a, onChanged, user } = renderRow(row());

    await user.click(screen.getByRole("button", { name: "Enter SF6" }));
    const field = screen.getByLabelText("Entry Name for SF6");
    expect(field).toHaveValue("Alex Kim");
    expect(field).toBeRequired();

    await user.clear(field);
    expect(screen.getByRole("button", { name: "Enter" })).toBeDisabled();
    expect(screen.getByText("Add an Entry Name to continue")).toBeVisible();

    await user.type(field, "AK | Marth");
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(a.enter).toHaveBeenCalledWith({ tournamentId: "t1", entryName: "AK | Marth" });
    // It shows nothing as entered itself: the page reads the row again.
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(await screen.findByText("Entered")).toBeVisible();
  });

  it("renames one entry, and only when the name has changed", async () => {
    const { a, user } = renderRow(row({ entry }));

    await user.click(screen.getByRole("button", { name: "Rename entry for SF6" }));
    const field = screen.getByLabelText("Entry Name for SF6");
    expect(field).toHaveValue("AK");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(screen.getByText("Change the Entry Name to save")).toBeVisible();

    await user.clear(field);
    await user.type(field, "AK 2");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(a.rename).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1", entryName: "AK 2" });
  });

  it("asks before dropping, and drops only when confirmed", async () => {
    const { a, onChanged, user } = renderRow(row({ entry }));

    await user.click(screen.getByRole("button", { name: "Drop out of SF6" }));
    await user.click(screen.getByRole("button", { name: "Keep my entry" }));
    expect(a.drop).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Drop out of SF6" }));
    await user.click(screen.getByRole("button", { name: "Confirm drop" }));

    expect(a.drop).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("says nothing about re-entering when the Player could enter again", async () => {
    const { user } = renderRow(row({ entry }));

    await user.click(screen.getByRole("button", { name: "Drop out of SF6" }));

    expect(screen.getByText(/Drop out of SF6\?/)).toBeVisible();
    expect(screen.queryByText(/able to enter again/)).toBeNull();
  });

  it("says plainly that they can't enter again while registration is closed", async () => {
    const { user } = renderRow(row({ entry, registrationOpen: false }));

    await user.click(screen.getByRole("button", { name: "Drop out of SF6" }));

    expect(screen.getByText(/You won.t be able to enter again: registration is closed\./)).toBeVisible();
  });

  it("says so too while check-in is open, and that dropping removes the check-in", async () => {
    const { user } = renderRow(
      row({ entry: { ...entry, checkedIn: true }, registrationOpen: false, checkInOpen: true }),
    );

    await user.click(screen.getByRole("button", { name: "Drop out of SF6" }));

    expect(screen.getByText(/This removes your check-in too\./)).toBeVisible();
    expect(screen.getByText(/check-in is open, which closes registration/)).toBeVisible();
  });

  it("checks in while check-in is open, and keeps Rename and Drop after", () => {
    const open = row({ entry, registrationOpen: false, checkInOpen: true });
    const { unmount } = renderRow(open);
    expect(buttons()).toEqual(["Check in", "Rename", "Drop"]);
    unmount();

    renderRow({ ...open, entry: { ...entry, checkedIn: true } });
    expect(screen.getByText("Checked in")).toBeVisible();
    expect(buttons()).toEqual(["Rename", "Drop"]);
  });

  it("sends the check-in", async () => {
    const { a, user } = renderRow(row({ entry, registrationOpen: false, checkInOpen: true }));

    await user.click(screen.getByRole("button", { name: "Check in to SF6" }));

    expect(a.checkIn).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
  });

  it("says why a row can't be entered, in text, with no Enter button", () => {
    renderRow(row({ registrationOpen: false }));

    expect(screen.getByText("Registration closed")).toBeVisible();
    expect(buttons()).toEqual([]);
  });

  it("is read-only once the Tournament has started: the entry and its result, with no actions", () => {
    renderRow(row({ status: "STARTED", registrationOpen: false, entry: { ...entry, placement: 3 } }));

    expect(screen.getByText("Started")).toBeVisible();
    expect(screen.getByText("AK")).toBeVisible();
    expect(screen.getByText("3rd")).toBeVisible();
    expect(buttons()).toEqual([]);
  });

  it("an entered row never disappears, whatever the state", () => {
    for (const state of [
      { registrationOpen: true },
      { registrationOpen: false },
      { registrationOpen: false, checkInOpen: true },
      { status: "STARTED" as const, registrationOpen: false },
      { status: "COMPLETED" as const, registrationOpen: false },
    ]) {
      const { unmount } = renderRow(row({ ...state, entry }));
      expect(screen.getByText("AK")).toBeVisible();
      unmount();
    }
  });

  it("shows a refusal beside the row, closes the form and reads the row again", async () => {
    const a = actions();
    a.enter.mockResolvedValueOnce({
      ok: false,
      error: { kind: "RuleViolationError", rule: "REGISTRATION_CLOSED", message: "Registration is closed" },
    } as never);
    const { onChanged, user } = renderRow(row(), a);

    await user.click(screen.getByRole("button", { name: "Enter SF6" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Registration is closed");
    // The server has answered: sending it again can't help.
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.queryByLabelText("Entry Name for SF6")).toBeNull();
    expect(onChanged).toHaveBeenCalled();
  });

  it("keeps the form when the request itself fails, so it can be sent again", async () => {
    const a = actions();
    a.enter.mockResolvedValueOnce({ ok: false, error: { kind: "NetworkError" } } as never);
    const { onChanged, user } = renderRow(row(), a);

    await user.click(screen.getByRole("button", { name: "Enter SF6" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(await screen.findByRole("alert")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.getByLabelText("Entry Name for SF6")).toHaveValue("Alex Kim");
    expect(onChanged).not.toHaveBeenCalled();
  });
});
