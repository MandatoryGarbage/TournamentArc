import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { NO_SCHEDULE } from "@/lib/schedule/draft";
import { ScheduleField } from "./schedule-field";

vi.mock("@/lib/schedule/browser-time-zone", () => ({ useBrowserTimeZone: () => "America/Chicago" }));

const event = {
  slug: "monthly",
  timeZone: "America/New_York",
  startDate: "2027-03-13",
  endDate: "2027-03-14",
};

describe("ScheduleField", () => {
  it("for a standalone Tournament asks for a time and a time zone, starting at the browser's", () => {
    renderWithTheme(<ScheduleField idPrefix="t" draft={NO_SCHEDULE} onChange={() => {}} />);

    expect(screen.getByLabelText("Start date and time")).toBeVisible();
    expect(screen.getByLabelText("Time zone")).toHaveValue("America/Chicago");
  });

  it("in an Event limits the picker to the Event's dates and names its zone", () => {
    renderWithTheme(<ScheduleField idPrefix="t" draft={NO_SCHEDULE} onChange={() => {}} event={event} />);

    const input = screen.getByLabelText("Start date and time");
    expect(input).toHaveAttribute("min", "2027-03-13T00:00");
    expect(input).toHaveAttribute("max", "2027-03-14T23:59");
    expect(screen.queryByLabelText("Time zone")).toBeNull();
    expect(screen.getByText(/America\/New_York/)).toBeVisible();
  });

  it("in a one-day Event ends the picker on its only day", () => {
    renderWithTheme(
      <ScheduleField
        idPrefix="t"
        draft={NO_SCHEDULE}
        onChange={() => {}}
        event={{ ...event, endDate: null }}
      />,
    );

    expect(screen.getByLabelText("Start date and time")).toHaveAttribute("max", "2027-03-13T23:59");
  });

  it("in an Event with no time zone says to set one in its Settings first", () => {
    renderWithTheme(
      <ScheduleField
        idPrefix="t"
        draft={NO_SCHEDULE}
        onChange={() => {}}
        event={{ ...event, timeZone: null }}
      />,
    );

    expect(screen.queryByLabelText("Start date and time")).toBeNull();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "href",
      "/e/monthly/manage#settings",
    );
  });

  it("offers Clear once a time is set", async () => {
    const onChange = vi.fn();
    const draft = { startsAt: "2027-03-14T19:00", timeZone: "America/Chicago" };
    const { user } = renderWithTheme(<ScheduleField idPrefix="t" draft={draft} onChange={onChange} />);

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(onChange).toHaveBeenCalledWith({ startsAt: "", timeZone: "America/Chicago" });
  });
});
