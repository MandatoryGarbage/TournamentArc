import type { EntryRowData, MyEntries } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { OperationFailure } from "@/lib/operations/result";
import { LiveTickContext } from "@/components/live/live-context";
import { renderWithTheme } from "@/test/render";
import { EventRegisterSection, type EventRegisterActions } from "./register-section";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => "/e/fgc-12",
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
    enter: ok({ participantId: "p9" }),
    rename: ok({ entryName: "x" }),
    drop: ok({ dropped: true }),
    checkIn: ok({ checkedIn: true }),
    renameAll: ok({ changed: 2, skipped: 1 }),
  } satisfies EventRegisterActions;
}

function row(id: string, name: string, overrides: Partial<EntryRowData> = {}): EntryRowData {
  return {
    tournamentId: id,
    name,
    slug: name.toLowerCase().replace(/\W+/g, "-"),
    eventSlug: "fgc-12",
    status: "DRAFT",
    registrationOpen: true,
    checkInOpen: false,
    unavailableReason: null,
    entry: null,
    ...overrides,
  };
}
const entered = (id: string, entryName = "AK") => ({
  participantId: `p-${id}`,
  entryName,
  checkedIn: false,
  placement: null,
});
const viewerWith = (rows: EntryRowData[]): MyEntries => ({
  playerName: "Alex Kim",
  defaultEntryName: "Alex Kim",
  limit: null,
  rows,
});

describe("EventRegisterSection", () => {
  it("sends a signed-out visitor through sign-in and back to this page", async () => {
    renderWithTheme(
      <EventRegisterSection eventId="e1" registrationOpen actions={actions({ kind: "SignedOutError" })} />,
    );

    const link = await screen.findByRole("link", { name: "Sign in to register" });
    expect(link).toHaveAttribute("href", "/sign-in?returnTo=%2Fe%2Ffgc-12");
    expect(screen.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
  });

  it("shows nothing to a signed-out visitor once registration is closed", async () => {
    const a = actions({ kind: "SignedOutError" });
    renderWithTheme(<EventRegisterSection eventId="e1" registrationOpen={false} actions={a} />);

    await vi.waitFor(() => expect(a.load).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Register" })).toBeNull();
  });

  it("has one row per Tournament, each with its own Enter, and no batch", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen
        actions={actions(viewerWith([row("t1", "SF6"), row("t2", "Tekken 8"), row("t3", "Guilty Gear")]))}
      />,
    );

    expect(await screen.findAllByRole("button", { name: /^Enter / })).toHaveLength(3);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("link", { name: /Manage your entries/ })).toBeNull();
    expect(screen.getByRole("link", { name: "SF6" })).toHaveAttribute("href", "/e/fgc-12/sf6");
  });

  it("enters one Tournament, then reads the rows again", async () => {
    const a = actions(viewerWith([row("t1", "SF6"), row("t2", "Tekken 8")]));
    const { user } = renderWithTheme(<EventRegisterSection eventId="e1" registrationOpen actions={a} />);

    await user.click(await screen.findByRole("button", { name: "Enter Tekken 8" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(a.enter).toHaveBeenCalledWith({ tournamentId: "t2", entryName: "Alex Kim" });
    // Shown as entered only once the server has said so: the read after the action.
    await vi.waitFor(() => expect(a.load).toHaveBeenCalledTimes(2));
  });

  it("keeps entered rows when registration has closed, each saying why the others can't be entered", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen={false}
        actions={actions(
          viewerWith([
            row("t1", "SF6", { registrationOpen: false, entry: entered("t1", "AK | Marth") }),
            row("t2", "Tekken 8", { registrationOpen: false }),
            row("t3", "Guilty Gear", { status: "STARTED", registrationOpen: false }),
          ]),
        )}
      />,
    );

    expect(await screen.findByText("AK | Marth")).toBeVisible();
    expect(screen.getByRole("button", { name: "Drop out of SF6" })).toBeVisible();
    expect(screen.getByText("Registration closed")).toBeVisible();
    expect(screen.getAllByText("Started").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /^Enter / })).toBeNull();
  });

  it("shows nothing to a signed-in Player with no entries once registration is closed and nothing remains", async () => {
    const a = actions(viewerWith([]));
    renderWithTheme(<EventRegisterSection eventId="e1" registrationOpen={false} actions={a} />);

    await vi.waitFor(() => expect(a.load).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Register" })).toBeNull();
  });

  it("offers Check in on the Event page while a Tournament's check-in is open", async () => {
    const a = actions(
      viewerWith([row("t1", "SF6", { registrationOpen: false, checkInOpen: true, entry: entered("t1") })]),
    );
    const { user } = renderWithTheme(<EventRegisterSection eventId="e1" registrationOpen actions={a} />);

    await user.click(await screen.findByRole("button", { name: "Check in to SF6" }));

    expect(a.checkIn).toHaveBeenCalledWith({ tournamentId: "t1", participantId: "p-t1" });
  });

  it("uses one name for all entries, and reports what changed and what it skipped", async () => {
    const a = actions(
      viewerWith([
        row("t1", "SF6", { entry: entered("t1", "AK | Marth") }),
        row("t2", "Tekken 8", { entry: entered("t2", "AK") }),
        row("t3", "Guilty Gear", { status: "STARTED", registrationOpen: false, entry: entered("t3") }),
      ]),
    );
    const { user } = renderWithTheme(<EventRegisterSection eventId="e1" registrationOpen actions={a} />);

    await user.click(await screen.findByRole("button", { name: "Use this name for all my entries" }));
    const field = screen.getByLabelText("Entry Name for all my entries");
    expect(field).toBeRequired();
    await user.clear(field);
    expect(screen.getByRole("button", { name: "Use this name" })).toBeDisabled();
    await user.type(field, "AK");
    await user.click(screen.getByRole("button", { name: "Use this name" }));

    expect(a.renameAll).toHaveBeenCalledWith({ eventId: "e1", entryName: "AK" });
    expect(await screen.findByText("Changed 2, skipped 1 that has started")).toBeVisible();
  });

  it("offers no rename-all with a single entry", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen
        actions={actions(viewerWith([row("t1", "SF6", { entry: entered("t1") }), row("t2", "Tekken 8")]))}
      />,
    );

    await screen.findByText("Tekken 8");
    expect(screen.queryByRole("button", { name: "Use this name for all my entries" })).toBeNull();
  });

  it("reads the rows again when the live page says something changed", async () => {
    const a = actions(viewerWith([row("t1", "SF6")]));
    const { rerender } = renderWithTheme(
      <LiveTickContext value={0}>
        <EventRegisterSection eventId="e1" registrationOpen actions={a} />
      </LiveTickContext>,
    );
    await screen.findByText("SF6");
    expect(a.load).toHaveBeenCalledTimes(1);

    rerender(
      <LiveTickContext value={1}>
        <EventRegisterSection eventId="e1" registrationOpen actions={a} />
      </LiveTickContext>,
    );

    await vi.waitFor(() => expect(a.load).toHaveBeenCalledTimes(2));
  });
});

describe("EventRegisterSection with a Tournament limit", () => {
  const atLimit = "You've reached the limit of 2 Tournaments in this Event. Drop one to enter another";
  const withLimit = (used: number, max: number, rows: EntryRowData[]): MyEntries => ({
    ...viewerWith(rows),
    limit: { max, used },
  });

  it("states the limit and how many are used", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen
        actions={actions(
          withLimit(1, 3, [row("t1", "SF6", { entry: entered("t1") }), row("t2", "Tekken 8")]),
        )}
      />,
    );

    expect(await screen.findByText(/Enter up to 3 Tournaments\./)).toBeVisible();
    expect(screen.getByText(/entered 1 of 3/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Enter Tekken 8" })).toBeEnabled();
  });

  it("disables Enter at the limit, with the reason in text, and keeps Rename and Drop", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen
        actions={actions(
          withLimit(2, 2, [
            row("t1", "SF6", { entry: entered("t1") }),
            row("t2", "Tekken 8", { entry: entered("t2") }),
            row("t3", "Guilty Gear", { unavailableReason: atLimit }),
          ]),
        )}
      />,
    );

    expect(await screen.findByText(atLimit)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Enter Guilty Gear" })).toBeNull();
    expect(screen.getByRole("button", { name: "Rename entry for SF6" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Drop out of SF6" })).toBeEnabled();
  });

  it("tells a Player over a lowered limit, and still lets them rename and drop", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen
        actions={actions(
          withLimit(3, 2, [
            row("t1", "SF6", { entry: entered("t1") }),
            row("t2", "Tekken 8", { entry: entered("t2") }),
            row("t3", "Guilty Gear", { entry: entered("t3") }),
          ]),
        )}
      />,
    );

    expect(await screen.findByText(/You hold 3, over the limit/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Rename entry for Guilty Gear" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Drop out of Guilty Gear" })).toBeEnabled();
  });

  it("shows the reason beside the row when an Enter is refused, without Retry", async () => {
    const a = actions(withLimit(1, 2, [row("t1", "SF6", { entry: entered("t1") }), row("t2", "Tekken 8")]));
    a.enter = vi.fn(async () => ({
      ok: false as const,
      error: { kind: "RuleViolationError", rule: "TOURNAMENT_LIMIT_REACHED", message: atLimit },
    })) as never;
    const { user } = renderWithTheme(<EventRegisterSection eventId="e1" registrationOpen actions={a} />);

    await user.click(await screen.findByRole("button", { name: "Enter Tekken 8" }));
    await user.click(screen.getByRole("button", { name: "Enter" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(atLimit);
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("is unchanged with no limit", async () => {
    renderWithTheme(
      <EventRegisterSection
        eventId="e1"
        registrationOpen
        actions={actions(viewerWith([row("t1", "SF6")]))}
      />,
    );

    await screen.findByRole("button", { name: "Enter SF6" });
    expect(screen.queryByText(/Enter up to/)).toBeNull();
  });
});
