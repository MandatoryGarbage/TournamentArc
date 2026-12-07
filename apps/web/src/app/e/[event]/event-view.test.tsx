import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { EventPage } from "@/server/event-page";
import { renderWithTheme } from "@/test/render";
import { EventView } from "./event-view";

const page: EventPage = {
  eventId: "e1",
  name: "FGC Monthly #12",
  slug: "fgc-monthly-12",
  startDate: "2027-03-13",
  endDate: "2027-03-14",
  location: "Community Hall",
  description: "Bring a setup.",
  published: true,
  mainColor: null,
  accentColor: null,
  status: "UPCOMING",
  viewerRole: null,
  tournaments: [],
};

describe("EventView", () => {
  it("shows the header and an empty Tournaments list", () => {
    renderWithTheme(<EventView page={page} />);

    expect(screen.getByRole("heading", { level: 1, name: "FGC Monthly #12" })).toBeVisible();
    expect(screen.getByText("Mar 13 – 14, 2027")).toBeVisible();
    expect(screen.getByText(/Community Hall/)).toBeVisible();
    expect(screen.getByText("Bring a setup.")).toBeVisible();
    expect(screen.getByText("Upcoming")).toBeVisible();
    expect(screen.getByRole("heading", { name: "Tournaments" })).toBeVisible();
    expect(screen.getByText("No Tournaments have been announced yet.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Manage Event" })).toBeNull();
    expect(screen.queryByText("Unpublished")).toBeNull();
  });

  it("shows an Event Admin that it's Unpublished, and a way to manage it", () => {
    renderWithTheme(<EventView page={{ ...page, published: false, viewerRole: "EVENT_ADMIN" }} />);

    expect(screen.getByText("Unpublished")).toBeVisible();
    expect(screen.getByRole("link", { name: "Manage Event" })).toHaveAttribute(
      "href",
      "/e/fgc-monthly-12/manage",
    );
  });

  it("lists the Published Tournaments, and shows the status badge", () => {
    renderWithTheme(
      <EventView
        page={{
          ...page,
          status: "IN_PROGRESS",
          endDate: null,
          description: null,
          tournaments: [
            {
              tournamentId: "t1",
              name: "SF6",
              slug: "sf6",
              title: "Street Fighter 6",
              format: "SINGLE_ELIMINATION",
              status: "DRAFT",
              participantCount: 12,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("In Progress")).toBeVisible();
    expect(screen.getByText("Mar 13, 2027")).toBeVisible();
    expect(screen.getByRole("link", { name: /^SF6/ })).toHaveAttribute("href", "/e/fgc-monthly-12/sf6");
    expect(screen.getByText("12 Participants")).toBeVisible();
    expect(screen.queryByText(/No Tournaments/)).toBeNull();
  });
});
