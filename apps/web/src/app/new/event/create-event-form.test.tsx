import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { CreateEventForm } from "./create-event-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/lib/schedule/browser-time-zone", () => ({ useBrowserTimeZone: () => "America/Chicago" }));

const ok = () => vi.fn(async () => ({ ok: true as const, value: { slug: "fgc-monthly-12" } }));

describe("CreateEventForm", () => {
  it("suggests the slug from the name until the slug is edited", async () => {
    const { user } = renderWithTheme(<CreateEventForm action={ok()} />);
    const name = screen.getByLabelText("Name");
    const slug = screen.getByLabelText("Slug");

    await user.type(name, "FGC Monthly #12");
    expect(slug).toHaveValue("fgc-monthly-12");
    expect(
      screen.getByText("Its address will be /e/fgc-monthly-12. You can change it until you publish."),
    ).toBeVisible();

    await user.clear(slug);
    await user.type(slug, "my-own");
    await user.type(name, " Finals");
    expect(slug).toHaveValue("my-own");
  });

  it("needs a name, a start date and a location before it can be created", async () => {
    const { user } = renderWithTheme(<CreateEventForm action={ok()} />);
    const create = screen.getByRole("button", { name: "Create Event" });
    expect(create).toBeDisabled();

    await user.type(screen.getByLabelText("Name"), "FGC Monthly");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    expect(create).toBeDisabled();

    await user.type(screen.getByLabelText("Location"), "Community Hall");
    expect(create).toBeEnabled();
  });

  it("marks the required fields, says why Create Event is disabled, and lets the end date be optional", async () => {
    const { user, container } = renderWithTheme(<CreateEventForm action={ok()} />);

    expect(screen.getByText("Required")).toBeVisible();
    for (const label of ["Name", "Slug", "Start date", "Location"]) {
      expect(screen.getByLabelText(label)).toBeRequired();
    }
    expect(screen.getByLabelText("End date")).not.toBeRequired();
    expect(container.textContent).not.toContain("(optional)");
    expect(screen.getByText("Add a name, a start date and a location to continue")).toBeVisible();

    await user.type(screen.getByLabelText("Name"), "FGC Monthly");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    expect(screen.getByText("Add a location to continue")).toBeVisible();
    expect(screen.getByRole("button", { name: "Create Event" })).toHaveAccessibleDescription(
      "Add a location to continue",
    );

    await user.type(screen.getByLabelText("Location"), "Community Hall");
    expect(screen.queryByText(/to continue/)).toBeNull();
  });

  it("stays disabled, with the reason, for an end date before the start date", async () => {
    const { user } = renderWithTheme(<CreateEventForm action={ok()} />);

    await user.type(screen.getByLabelText("Name"), "FGC Monthly");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Community Hall");
    await user.type(screen.getByLabelText("End date"), "2027-03-01");

    expect(screen.getByRole("button", { name: "Create Event" })).toBeDisabled();
    expect(screen.getByText("The end date can't be before the start date")).toBeVisible();
  });

  it("creates the Event and opens its dashboard", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateEventForm action={action} />);

    await user.type(screen.getByLabelText("Name"), "FGC Monthly 12");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText(/End date/), "2027-03-14");
    await user.type(screen.getByLabelText("Location"), "Community Hall");
    await user.type(screen.getByLabelText(/Description/), "Bring a setup.");
    await user.click(screen.getByRole("button", { name: "Create Event" }));

    expect(action).toHaveBeenCalledWith({
      name: "FGC Monthly 12",
      slug: "fgc-monthly-12",
      startDate: "2027-03-13",
      endDate: "2027-03-14",
      location: "Community Hall",
      // Defaults to the browser's.
      timeZone: "America/Chicago",
      description: "Bring a setup.",
    });
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/e/fgc-monthly-12/manage"));
  });

  it("sends the check-in default only when it's ticked", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateEventForm action={action} />);

    await user.type(screen.getByLabelText("Name"), "One Day");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Hall");
    expect(screen.getByLabelText("Require check-in for new Tournaments")).not.toBeChecked();
    await user.click(screen.getByLabelText("Require check-in for new Tournaments"));
    await user.click(screen.getByRole("button", { name: "Create Event" }));

    expect(action).toHaveBeenCalledWith(expect.objectContaining({ checkInEnabledDefault: true }));
  });

  it("leaves the end date and description out when they're empty", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateEventForm action={action} />);

    await user.type(screen.getByLabelText("Name"), "One Day");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Hall");
    await user.click(screen.getByRole("button", { name: "Create Event" }));

    expect(action).toHaveBeenCalledWith({
      name: "One Day",
      slug: "one-day",
      startDate: "2027-03-13",
      location: "Hall",
      timeZone: "America/Chicago",
    });
  });

  it("lets the time zone be chosen instead of the browser's", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateEventForm action={action} />);

    await user.type(screen.getByLabelText("Name"), "Tokyo Cup");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Hall");
    await user.selectOptions(screen.getByLabelText("Time zone"), "Asia/Tokyo");
    await user.click(screen.getByRole("button", { name: "Create Event" }));

    expect(action).toHaveBeenCalledWith(expect.objectContaining({ timeZone: "Asia/Tokyo" }));
  });

  it("offers a free slug when the one given is taken, and keeps what was typed", async () => {
    const action = vi.fn(async () => ({
      ok: false as const,
      error: {
        kind: "SlugTakenError" as const,
        rule: "SLUG_TAKEN" as const,
        slug: "one-day",
        suggestion: "one-day-2",
        entity: "Event" as const,
      },
    }));
    const { user } = renderWithTheme(<CreateEventForm action={action} />);
    await user.type(screen.getByLabelText("Name"), "One Day");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Hall");
    await user.click(screen.getByRole("button", { name: "Create Event" }));

    expect(await screen.findByRole("alert")).toHaveTextContent('Another Event already uses "one-day"');
    expect(screen.getByLabelText("Location")).toHaveValue("Hall");
    await user.click(screen.getByRole("button", { name: 'Use "one-day-2"' }));
    expect(screen.getByLabelText("Slug")).toHaveValue("one-day-2");
    expect(push).not.toHaveBeenCalledWith(expect.stringContaining("one-day"));
  });

  it("sends the maximum Tournaments per Player when one is typed, and leaves it out when empty", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateEventForm action={action} />);
    await user.type(screen.getByLabelText("Name"), "FGC Monthly 12");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Community Hall");
    await user.click(screen.getByRole("button", { name: "Create Event" }));
    expect(action).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ maxTournamentsPerPlayer: expect.anything() }),
    );
  });

  it("creates an Event with a limit", async () => {
    const action = ok();
    const { user } = renderWithTheme(<CreateEventForm action={action} />);
    await user.type(screen.getByLabelText("Name"), "FGC Monthly 12");
    await user.type(screen.getByLabelText("Start date"), "2027-03-13");
    await user.type(screen.getByLabelText("Location"), "Community Hall");
    await user.type(screen.getByLabelText("Maximum Tournaments per Player"), "3");
    await user.click(screen.getByRole("button", { name: "Create Event" }));
    expect(action).toHaveBeenLastCalledWith(expect.objectContaining({ maxTournamentsPerPlayer: 3 }));
  });
});
