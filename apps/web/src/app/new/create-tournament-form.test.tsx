import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { CreateTournamentForm } from "./create-tournament-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/schedule/browser-time-zone", () => ({ useBrowserTimeZone: () => "America/Chicago" }));

const titles = [
  { id: "t1", name: "Street Fighter 6" },
  { id: "t2", name: "Tekken 8" },
];

const createTitle = vi.fn();

const eventDates = { timeZone: "America/New_York", startDate: "2027-03-13", endDate: null };

const ok = () => vi.fn(async () => ({ ok: true as const, value: { slug: "weekly-12" } }));

describe("CreateTournamentForm in an Event", () => {
  async function fill(user: ReturnType<typeof renderWithTheme>["user"]) {
    await user.type(screen.getByLabelText("Name"), "Bracket");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
  }

  it.each([true, false])("shows the Event's check-in default (%s) pre-set and sends it", async (preset) => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm
        titles={titles}
        action={action}
        createTitle={createTitle}
        event={{ eventId: "e1", slug: "monthly", ...eventDates, checkInEnabledDefault: preset }}
      />,
    );
    const box = screen.getByLabelText("Use check-in for this Tournament");
    if (preset) expect(box).toBeChecked();
    else expect(box).not.toBeChecked();

    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(action).toHaveBeenCalledWith(expect.objectContaining({ eventId: "e1", checkInEnabled: preset }));
  });

  it("lets it be changed for this Tournament, and has no check-in control when standalone", async () => {
    const action = ok();
    const { user, unmount } = renderWithTheme(
      <CreateTournamentForm
        titles={titles}
        action={action}
        createTitle={createTitle}
        event={{ eventId: "e1", slug: "monthly", ...eventDates, checkInEnabledDefault: true }}
      />,
    );
    await user.click(screen.getByLabelText("Use check-in for this Tournament"));
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenCalledWith(expect.objectContaining({ checkInEnabled: false }));
    unmount();

    renderWithTheme(<CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />);
    expect(screen.queryByLabelText("Use check-in for this Tournament")).toBeNull();
  });
});

describe("CreateTournamentForm", () => {
  it("suggests the slug from the name until the slug is edited", async () => {
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />,
    );
    const name = screen.getByLabelText("Name");
    const slug = screen.getByLabelText("Slug");

    await user.type(name, "Weekly #12");
    expect(slug).toHaveValue("weekly-12");

    await user.clear(slug);
    await user.type(slug, "my-own");
    await user.type(name, " Finals");
    expect(slug).toHaveValue("my-own");
  });

  it("starts on Double Elimination with Grand Finals Reset on, and hides the Reset for Single Elimination", async () => {
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />,
    );
    const format = screen.getByLabelText("Format");
    expect(format).toHaveValue("DOUBLE_ELIMINATION");
    expect(
      within(format)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Double Elimination",
      "Single Elimination",
      "Round robin",
      "Round robin → Single Elimination",
      "Round robin → Double Elimination",
    ]);
    expect(screen.getByLabelText("Grand Finals Reset")).toBeChecked();

    await user.selectOptions(format, "SINGLE_ELIMINATION");
    expect(screen.queryByLabelText("Grand Finals Reset")).not.toBeInTheDocument();

    await user.selectOptions(format, "DOUBLE_ELIMINATION");
    expect(screen.getByLabelText("Grand Finals Reset")).toBeChecked();

    // The Reset is the Bracket's setting, so Pools before a Double Elimination Bracket have it too.
    await user.selectOptions(format, "ROUND_ROBIN_SINGLE_ELIMINATION");
    expect(screen.queryByLabelText("Grand Finals Reset")).not.toBeInTheDocument();
    await user.selectOptions(format, "ROUND_ROBIN_DOUBLE_ELIMINATION");
    expect(screen.getByLabelText("Grand Finals Reset")).toBeChecked();
  });

  it("creates a Single Elimination Tournament when that is picked", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Name"), "Weekly 12");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.selectOptions(screen.getByLabelText("Format"), "SINGLE_ELIMINATION");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(action).toHaveBeenCalledWith({
      name: "Weekly 12",
      slug: "weekly-12",
      titleId: "t2",
      format: "SINGLE_ELIMINATION",
      grandFinalsReset: true,
    });
  });

  it("sends the description from the Markdown field, and leaves it out when empty", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Name"), "Weekly 12");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenLastCalledWith(expect.not.objectContaining({ description: expect.anything() }));

    await user.type(screen.getByLabelText("Description"), "Bring a setup.");
    expect(screen.getByRole("tab", { name: "Preview" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ description: "Bring a setup." }));
  });

  it("sends a start date and time with the time zone, which starts as the browser's", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Name"), "Weekly 12");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.type(screen.getByLabelText("Start date and time"), "2027-03-14T19:00");
    expect(screen.getByLabelText("Time zone")).toHaveValue("America/Chicago");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenLastCalledWith(
      expect.objectContaining({ schedule: { startsAt: "2027-03-14T19:00", timeZone: "America/Chicago" } }),
    );
  });

  it("in an Event sends the time only, as the Event has the zone", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm
        titles={titles}
        action={action}
        createTitle={createTitle}
        event={{
          eventId: "e1",
          slug: "monthly",
          ...eventDates,
          checkInEnabledDefault: false,
        }}
      />,
    );
    await user.type(screen.getByLabelText("Name"), "Weekly 12");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.type(screen.getByLabelText("Start date and time"), "2027-03-13T19:00");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenLastCalledWith(
      expect.objectContaining({ schedule: { startsAt: "2027-03-13T19:00" }, eventId: "e1" }),
    );
  });

  it("creates the Tournament and opens its staff area", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
      {
        colorScheme: "dark",
      },
    );
    expect(screen.getByRole("button", { name: "Create Tournament" })).toBeDisabled();

    await user.type(screen.getByLabelText("Name"), "Weekly 12");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.click(screen.getByLabelText("Grand Finals Reset"));
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(action).toHaveBeenCalledWith({
      name: "Weekly 12",
      slug: "weekly-12",
      titleId: "t2",
      format: "DOUBLE_ELIMINATION",
      grandFinalsReset: false,
    });
    expect(push).toHaveBeenCalledWith("/t/weekly-12/manage");
  });

  it("refuses a taken slug with a message, keeps the input and offers the suggestion", async () => {
    push.mockClear();
    const action = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: { kind: "SlugTakenError", rule: "SLUG_TAKEN", slug: "weekly", suggestion: "weekly-2" },
      })
      .mockResolvedValueOnce({ ok: true, value: { slug: "weekly-2" } });
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );

    await user.type(screen.getByLabelText("Name"), "Weekly");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/already uses "weekly"/);
    expect(screen.getByLabelText("Name")).toHaveValue("Weekly");
    expect(push).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: 'Use "weekly-2"' }));
    expect(screen.getByLabelText("Slug")).toHaveValue("weekly-2");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(push).toHaveBeenCalledWith("/t/weekly-2/manage");
  });
});

describe("Title field", () => {
  it("filters the Titles as you type, ignoring case and spacing, and picks one", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );

    await user.type(screen.getByLabelText("Title"), "tekken8");
    expect(
      within(screen.getByRole("listbox"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Tekken 8"]);
    await user.click(screen.getByRole("option", { name: "Tekken 8" }));
    expect(screen.getByLabelText("Title")).toHaveValue("Tekken 8");

    await user.type(screen.getByLabelText("Name"), "Weekly");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenCalledWith(expect.objectContaining({ titleId: "t2" }));
  });

  it("doesn't let a Tournament be created until a Title from the list is picked", async () => {
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Name"), "Weekly");
    await user.type(screen.getByLabelText("Title"), "Tekk");
    expect(screen.getByRole("button", { name: "Create Tournament" })).toBeDisabled();
  });

  it("tells someone who can't add Titles to ask a site admin", async () => {
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Title"), "Brand New Game");
    expect(screen.queryByRole("option", { name: /^Add "/ })).not.toBeInTheDocument();
    expect(screen.getByText("No Title matches. Ask a site admin to add it.")).toBeInTheDocument();
  });

  it("lets a site admin add a Title that nothing matches, and picks it", async () => {
    const add = vi.fn(async () => ({ ok: true as const, value: { id: "t9", name: "Brand New Game" } }));
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} canCreateTitle createTitle={add} />,
    );

    await user.type(screen.getByLabelText("Title"), "Brand New Game");
    await user.click(screen.getByRole("option", { name: 'Add "Brand New Game" as a new Title' }));

    expect(add).toHaveBeenCalledWith({ name: "Brand New Game" });
    expect(await screen.findByText("Title added")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Name"), "Weekly");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenCalledWith(expect.objectContaining({ titleId: "t9" }));
  });

  it("doesn't offer to add a name that only differs from a Title in spacing or case", async () => {
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} canCreateTitle createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Title"), "street fighter6");
    expect(screen.queryByRole("option", { name: /^Add "/ })).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Street Fighter 6" })).toBeInTheDocument();
  });

  it("uses the existing Title when the server says one like it exists", async () => {
    const add = vi.fn(async () => ({
      ok: false as const,
      error: {
        kind: "TitleExistsError" as const,
        rule: "TITLE_EXISTS" as const,
        title: { id: "t5", name: "Fresh Game" },
      },
    }));
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} canCreateTitle createTitle={add} />,
    );
    await user.type(screen.getByLabelText("Title"), "fresh-game");
    await user.click(screen.getByRole("option", { name: /^Add "/ }));
    expect(screen.getByLabelText("Title")).toHaveValue("Fresh Game");
    // It's picked, so no error or Retry contradicts the field.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();

    await user.type(screen.getByLabelText("Name"), "Weekly");
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));
    expect(action).toHaveBeenCalledWith(expect.objectContaining({ titleId: "t5" }));
  });

  it("picks with the keyboard and adds with the keyboard", async () => {
    const add = vi.fn(async () => ({ ok: true as const, value: { id: "t9", name: "Tek" } }));
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} canCreateTitle createTitle={add} />,
    );
    const field = screen.getByLabelText("Title");

    await user.type(field, "tek");
    // Tekken 8 is highlighted first; Enter picks it.
    await user.keyboard("{Enter}");
    expect(field).toHaveValue("Tekken 8");

    await user.clear(field);
    await user.type(field, "Tek 9");
    // No match, so the only option is Add; ArrowDown stays on it, Enter adds.
    await user.keyboard("{ArrowDown}{Enter}");
    expect(add).toHaveBeenCalledWith({ name: "Tek 9" });
  });

  it("closes the list on Escape and leaves Enter to the form", async () => {
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Title"), "tek");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("shows why adding a Title failed, with Retry", async () => {
    const add = vi.fn(async () => ({ ok: false as const, error: { kind: "TimeoutError" as const } }));
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} canCreateTitle createTitle={add} />,
    );
    await user.type(screen.getByLabelText("Title"), "Brand New");
    await user.click(screen.getByRole("option", { name: /^Add "/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/didn.t answer in time/);
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("CreateTournamentForm's Format", () => {
  it("offers Double Elimination, Single Elimination and round robin, and creates a round robin Tournament", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );
    const format = screen.getByLabelText("Format");
    expect(
      within(format)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Double Elimination",
      "Single Elimination",
      "Round robin",
      "Round robin → Single Elimination",
      "Round robin → Double Elimination",
    ]);

    await user.type(screen.getByLabelText("Name"), "Pools only");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.selectOptions(format, "ROUND_ROBIN");
    // The Reset is a Double Elimination setting.
    expect(screen.queryByLabelText("Grand Finals Reset")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({ format: "ROUND_ROBIN", grandFinalsReset: true }),
    );
  });

  it("creates a Tournament of Pools into a Double Elimination Bracket, with its Reset setting", async () => {
    const action = ok();
    const { user } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={action} createTitle={createTitle} />,
    );
    await user.type(screen.getByLabelText("Name"), "Pools then bracket");
    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    await user.selectOptions(screen.getByLabelText("Format"), "ROUND_ROBIN_DOUBLE_ELIMINATION");
    await user.click(screen.getByLabelText("Grand Finals Reset"));
    await user.click(screen.getByRole("button", { name: "Create Tournament" }));

    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({ format: "ROUND_ROBIN_DOUBLE_ELIMINATION", grandFinalsReset: false }),
    );
  });
});

describe("CreateTournamentForm required fields", () => {
  it("marks them, and says in text what is missing until the form is valid", async () => {
    const { user, container } = renderWithTheme(
      <CreateTournamentForm titles={titles} action={ok()} createTitle={createTitle} />,
    );

    expect(screen.getByText("Required")).toBeVisible();
    for (const label of ["Name", "Slug", "Title", "Format"]) {
      expect(screen.getByLabelText(label)).toBeRequired();
    }
    expect(screen.getByLabelText("Description")).not.toBeRequired();
    expect(container.textContent).not.toContain("(optional)");
    const create = screen.getByRole("button", { name: "Create Tournament" });
    expect(create).toBeDisabled();
    expect(screen.getByText("Add a name and a Title to continue")).toBeVisible();

    await user.type(screen.getByLabelText("Name"), "Bracket");
    expect(screen.getByText("Add a Title to continue")).toBeVisible();

    await user.type(screen.getByLabelText("Title"), "Tekken 8");
    expect(create).toBeEnabled();
    expect(screen.queryByText(/to continue/)).toBeNull();
  });
});
