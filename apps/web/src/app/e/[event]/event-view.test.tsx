import { screen, within } from "@testing-library/react";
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
  timeZone: "America/New_York",
  description: "Bring a setup.",
  descriptionImages: {},
  published: true,
  registrationOpen: false,
  checkInEnabledDefault: false,
  maxTournamentsPerPlayer: null,
  mainColor: null,
  accentColor: null,
  bannerImageId: null,
  logoImageId: null,
  status: "UPCOMING",
  viewerRole: null,
  tournaments: [],
  unpublishedTournamentCount: 0,
  players: [],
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

  it("gives an Event Organizer the dashboard link", () => {
    renderWithTheme(<EventView page={{ ...page, viewerRole: "EVENT_ORGANIZER" }} />);

    expect(screen.getByRole("link", { name: "Event dashboard" })).toHaveAttribute(
      "href",
      "/e/fgc-monthly-12/manage",
    );
  });

  it("shows no link to the dashboard, or hint of it, to everyone else", () => {
    const { container } = renderWithTheme(<EventView page={page} />);

    expect(screen.queryByRole("link", { name: /Manage Event|Event dashboard/ })).toBeNull();
    expect(container.innerHTML).not.toContain("/manage");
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
              formatChain: ["SINGLE_ELIMINATION"],
              status: "DRAFT",
              participantCount: 12,
              schedule: null,
              takesRegistrations: true,
              progress: null,
              top8: [],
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

  it("says so when no Players have entered", () => {
    renderWithTheme(<EventView page={page} />);

    expect(screen.getByRole("heading", { name: "Players" })).toBeVisible();
    expect(screen.getByText("No Players have entered yet.")).toBeVisible();
  });

  it("lists a row per Player with each Tournament, and the Placement once it's known", () => {
    const entry = { slug: "x", published: true, entryName: "Alex" };
    renderWithTheme(
      <EventView
        page={{
          ...page,
          players: [
            {
              playerId: "p1",
              label: "Alex",
              entries: [
                { ...entry, tournamentId: "t1", tournamentName: "SF6", placement: 3 },
                { ...entry, tournamentId: "t2", tournamentName: "Tekken", placement: 9 },
                { ...entry, tournamentId: "t3", tournamentName: "Smash", placement: null },
              ],
            },
          ],
        }}
      />,
    );

    const row = screen.getByText("Alex").closest("li")!;
    expect(row).toHaveTextContent("Alex: 3rd in SF6, 9th in Tekken, Smash");
    // The public list never marks Unpublished Tournaments or accounts.
    expect(screen.queryByText("No account")).toBeNull();
  });

  describe("Tournament cards", () => {
    const base = {
      tournamentId: "t1",
      name: "SF6",
      slug: "sf6",
      title: "Street Fighter 6",
      format: "DOUBLE_ELIMINATION" as const,
      formatChain: ["DOUBLE_ELIMINATION" as const],
      participantCount: 12,
      schedule: null,
      takesRegistrations: false,
      progress: null,
      top8: [],
    };

    it("shows a Tournament's Format chain", () => {
      renderWithTheme(
        <EventView
          page={{
            ...page,
            tournaments: [
              { ...base, status: "DRAFT", formatChain: ["ROUND_ROBIN", "SINGLE_ELIMINATION", "ROUND_ROBIN"] },
            ],
          }}
        />,
      );
      expect(screen.getByText("Round robin → Single Elimination → Round robin")).toBeVisible();
    });

    it("says where a running Tournament is", () => {
      renderWithTheme(
        <EventView
          page={{
            ...page,
            tournaments: [{ ...base, status: "STARTED", progress: "Winners Top 8 · 3 on now" }],
          }}
        />,
      );

      expect(screen.getByTestId("tournament-progress")).toHaveTextContent("Winners Top 8 · 3 on now");
    });

    it("lists the top 8 Placements of a Completed Tournament, ties sharing a number", () => {
      const top8 = [
        ["a", "Alex", 1],
        ["b", "Blake", 2],
        ["c", "Casey", 3],
        ["d", "Drew", 4],
        ["e", "Eli", 5],
        ["f", "Finn", 5],
        ["g", "Gus", 7],
        ["h", "Hal", 7],
      ] as const;
      renderWithTheme(
        <EventView
          page={{
            ...page,
            tournaments: [
              {
                ...base,
                status: "COMPLETED",
                top8: top8.map(([participantId, entryName, number]) => ({
                  participantId,
                  entryName,
                  number,
                })),
              },
            ],
          }}
        />,
      );

      const list = within(screen.getByRole("list", { name: "SF6 top 8" }));
      expect(list.getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        "1stAlex",
        "2ndBlake",
        "3rdCasey",
        "4thDrew",
        "5thEli",
        "5thFinn",
        "7thGus",
        "7thHal",
      ]);
      expect(screen.queryByTestId("tournament-progress")).toBeNull();
    });

    it("shows no top 8 or progress before there's anything to show", () => {
      renderWithTheme(<EventView page={{ ...page, tournaments: [{ ...base, status: "DRAFT" }] }} />);

      expect(screen.queryByTestId("tournament-progress")).toBeNull();
      expect(screen.queryByRole("list", { name: /top 8/ })).toBeNull();
    });
  });

  describe("the status badge", () => {
    it("is grey without a main color while Upcoming", () => {
      renderWithTheme(<EventView page={page} />);

      expect(screen.getByText("Upcoming")).toHaveClass("bg-secondary");
    });

    it("follows the main color when the Event has one, whatever the status", () => {
      renderWithTheme(<EventView page={{ ...page, mainColor: "#ff0000" }} />);

      expect(screen.getByText("Upcoming")).toHaveClass("bg-primary");
      expect(screen.getByText("Upcoming")).not.toHaveClass("bg-secondary");
    });
  });
});

describe("EventView branding images", () => {
  it("shows the logo next to the name", () => {
    const { container } = renderWithTheme(<EventView page={{ ...page, logoImageId: "logo1" }} />);

    expect(container.querySelector("img[data-event-logo]")).toHaveAttribute("src", "/img/logo1/sm");
  });

  it("has no logo by default", () => {
    const { container } = renderWithTheme(<EventView page={page} />);

    expect(container.querySelector("img")).toBeNull();
  });
});

describe("EventView registration notice", () => {
  it("shows Event staff a notice where the Register section would be, and no one else", () => {
    const { unmount } = renderWithTheme(<EventView page={{ ...page, viewerRole: "EVENT_ADMIN" }} />);
    expect(screen.getByText("Registration is closed. Players can't register yet.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Open registration in Event management" })).toBeVisible();
    unmount();

    renderWithTheme(<EventView page={page} />);
    expect(screen.queryByText(/Registration is closed/)).toBeNull();
  });
});
