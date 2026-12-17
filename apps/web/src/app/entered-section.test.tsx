import type { EnteredItem } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { EnteredSection, type EnteredActions } from "./entered-section";

const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("./registration-actions", () => ({
  myEntriesAction: vi.fn(() => new Promise(() => undefined)),
  enterAction: vi.fn(),
  editEntryNameAction: vi.fn(),
  dropEntryAction: vi.fn(),
  setAllEntryNamesAction: vi.fn(),
  checkInAction: vi.fn(),
}));

beforeEach(() => router.refresh.mockReset());

function entry(overrides: Partial<EnteredItem> = {}): EnteredItem {
  return {
    tournamentId: "t1",
    name: "Weekly 12",
    slug: "weekly-12",
    eventSlug: null,
    eventName: null,
    title: { titleId: "title1", name: "Tekken 8" },
    format: "DOUBLE_ELIMINATION",
    formatChain: ["DOUBLE_ELIMINATION"],
    status: "DRAFT",
    participantCount: 9,
    progress: null,
    schedule: null,
    participantId: "p1",
    entryName: "AK",
    published: true,
    checkInOpen: false,
    checkedIn: false,
    registrationOpen: true,
    eventId: null,
    ...overrides,
  };
}

function actions() {
  return {
    rename: vi.fn(async (..._args: unknown[]) => ({ ok: true as const, value: { entryName: "x" } })),
    renameAll: vi.fn(async (..._args: unknown[]) => ({
      ok: true as const,
      value: { changed: 1, skipped: 0 },
    })),
    drop: vi.fn(async () => ({ ok: true as const, value: { dropped: true } })),
    checkIn: vi.fn(async () => ({ ok: true as const, value: { checkedIn: true } })),
  } satisfies EnteredActions;
}

describe("EnteredSection", () => {
  it("shows each Tournament with its status and the Entry Name, linking to its page", () => {
    renderWithTheme(<EnteredSection entries={[entry()]} actions={actions()} />);

    expect(screen.getByRole("heading", { name: "Entered" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Weekly 12" })).toHaveAttribute("href", "/t/weekly-12");
    expect(screen.getByText("Draft")).toBeVisible();
    expect(screen.getByText("AK")).toBeVisible();
  });

  it("changes the Entry Name", async () => {
    const a = actions();
    const { user } = renderWithTheme(<EnteredSection entries={[entry()]} actions={a} />);

    await user.click(screen.getByRole("button", { name: "Rename entry for Weekly 12" }));
    const field = screen.getByLabelText("Entry Name for Weekly 12");
    expect(field).toHaveValue("AK");
    await user.clear(field);
    await user.type(field, "AK | Marth");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(a.rename).toHaveBeenCalledWith({
      tournamentId: "t1",
      participantId: "p1",
      entryName: "AK | Marth",
    });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("asks before dropping out, and drops only when confirmed", async () => {
    const a = actions();
    const { user } = renderWithTheme(<EnteredSection entries={[entry()]} actions={a} />);

    await user.click(screen.getByRole("button", { name: "Drop out of Weekly 12" }));
    await user.click(screen.getByRole("button", { name: "Keep my entry" }));
    expect(a.drop).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Drop out of Weekly 12" }));
    await user.click(screen.getByRole("button", { name: "Confirm drop" }));

    expect(a.drop).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("checks the Player in with a Check in button while check-in is open", async () => {
    const a = actions();
    const { user } = renderWithTheme(<EnteredSection entries={[entry({ checkInOpen: true })]} actions={a} />);

    await user.click(screen.getByRole("button", { name: "Check in to Weekly 12" }));

    expect(a.checkIn).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p1" });
    expect(router.refresh).toHaveBeenCalled();
  });

  it("shows Checked in, with no Check in button, once the Player has checked in", () => {
    renderWithTheme(
      <EnteredSection entries={[entry({ checkInOpen: true, checkedIn: true })]} actions={actions()} />,
    );

    expect(screen.getByText("Checked in")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Check in/ })).toBeNull();
  });

  it("has no Check in button while check-in is closed or off", () => {
    renderWithTheme(<EnteredSection entries={[entry()]} actions={actions()} />);

    expect(screen.queryByRole("button", { name: /Check in/ })).toBeNull();
    expect(screen.queryByText("Checked in")).toBeNull();
  });

  it("offers neither edit nor drop once the Tournament has started", () => {
    renderWithTheme(<EnteredSection entries={[entry({ status: "STARTED" })]} actions={actions()} />);

    expect(screen.getByText("Started")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Rename entry/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Drop out/ })).toBeNull();
  });

  it("doesn't link a Tournament that's gone back to Unpublished", () => {
    renderWithTheme(<EnteredSection entries={[entry({ published: false })]} actions={actions()} />);

    expect(screen.queryByRole("link", { name: "Weekly 12" })).toBeNull();
    expect(screen.getByText("Weekly 12")).toBeVisible();
  });
});
