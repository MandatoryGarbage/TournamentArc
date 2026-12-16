import { screen, within } from "@testing-library/react";
import type {
  EventListItem,
  HomeEntry,
  MyEntry,
  MyEventItem,
  MyTournamentItem,
  TournamentListItem,
} from "@tournamentarc/shared";
import { describe, expect, it } from "vitest";
import { renderWithTheme } from "@/test/render";
import { HomeView } from "./home-view";

const item = (n: number, extra: Partial<TournamentListItem> = {}): TournamentListItem => ({
  tournamentId: `t${n}`,
  name: `Weekly ${n}`,
  eventSlug: null,
  slug: `weekly-${n}`,
  title: { titleId: "title-1", name: "Street Fighter 6" },
  format: "DOUBLE_ELIMINATION",
  formatChain: ["DOUBLE_ELIMINATION"],
  status: "STARTED",
  participantCount: 12,
  progress: null,
  schedule: null,
  ...extra,
});
const entry = (n: number, extra: Partial<TournamentListItem> = {}): HomeEntry => ({
  kind: "tournament",
  ...item(n, extra),
});
const mineItem = (n: number, extra: Partial<MyTournamentItem> = {}): MyEntry => ({
  kind: "tournament",
  ...item(n),
  published: true,
  role: "ADMIN",
  eventName: null,
  ...extra,
});
const eventEntry = (extra: Partial<EventListItem> = {}): HomeEntry => ({
  kind: "event",
  eventId: "e1",
  name: "FGC Monthly",
  slug: "fgc-monthly",
  startDate: "2027-03-13",
  endDate: null,
  location: "Community Hall",
  status: "IN_PROGRESS",
  tournaments: [
    item(1, { name: "SF6", slug: "sf6", eventSlug: "fgc-monthly", progress: "Winners Top 8 · 3 on now" }),
    item(2, { name: "Tekken", slug: "tekken", eventSlug: "fgc-monthly", status: "DRAFT" }),
  ],
  ...extra,
});
const myEvent = (extra: Partial<MyEventItem> = {}): MyEntry => ({
  kind: "event",
  eventId: "e1",
  name: "FGC Monthly",
  slug: "fgc-monthly",
  startDate: "2027-03-13",
  endDate: null,
  status: "UPCOMING",
  published: false,
  role: "EVENT_ORGANIZER",
  tournaments: [
    {
      ...item(1, { name: "SF6", slug: "sf6", eventSlug: "fgc-monthly", status: "DRAFT" }),
      published: false,
    },
  ],
  ...extra,
});

describe("HomeView", () => {
  it("signed out shows only the public list, with no Create link", () => {
    renderWithTheme(<HomeView tournaments={[entry(1)]} mine={null} entered={null} />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "TournamentArc runs brackets for local tournaments, live from your phone. Open beta: sign in with Discord to run your own.",
    );
    expect(screen.queryByRole("link", { name: /request access/i })).toBeNull();
    expect(screen.queryByRole("heading", { name: "My Tournaments" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create Tournament" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Create Event" })).toBeNull();
    const link = screen.getByRole("link", { name: /Weekly 1/ });
    expect(link).toHaveAttribute("href", "/t/weekly-1");
    expect(link).toHaveTextContent("Street Fighter 6");
    expect(link).toHaveTextContent("Double Elimination");
    expect(link).toHaveTextContent("Started");
    expect(link).toHaveTextContent("12 Participants");
  });

  it("shows a Tournament's Format chain", () => {
    renderWithTheme(
      <HomeView
        tournaments={[
          entry(1, { formatChain: ["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"] }),
          entry(2, { formatChain: ["SINGLE_ELIMINATION", "ROUND_ROBIN"] }),
        ]}
        mine={null}
        entered={null}
      />,
    );
    expect(screen.getByRole("link", { name: /Weekly 1/ })).toHaveTextContent(
      "Round robin → Round robin → Double Elimination",
    );
    expect(screen.getByRole("link", { name: /Weekly 2/ })).toHaveTextContent(
      "Single Elimination → Round robin",
    );
  });

  it("says the beta is invite only while sign-up is closed", () => {
    renderWithTheme(<HomeView tournaments={[]} mine={null} entered={null} signUpClosed />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "TournamentArc runs brackets for local tournaments, live from your phone. Closed beta: invite only.",
    );
    expect(screen.getByRole("note")).not.toHaveTextContent("Open beta");
  });

  it("shows an upcoming Tournament's start in the venue's time zone, and none once it has no schedule", () => {
    const schedule = { startsAt: "2027-03-14T00:00:00.000Z", timeZone: "America/New_York" };
    renderWithTheme(
      <HomeView
        tournaments={[
          entry(1, { status: "DRAFT", schedule }),
          entry(2, { status: "DRAFT" }),
          eventEntry({
            tournaments: [item(3, { status: "DRAFT", schedule, eventSlug: "fgc-monthly" })],
          }),
        ]}
        mine={null}
        entered={null}
      />,
    );

    const starts = screen.getAllByTestId("tournament-start");
    expect(starts).toHaveLength(2);
    expect(starts[0]).toHaveTextContent("Sat, Mar 13 · 7:00 PM EST");
  });

  it("shows where a running Tournament is", () => {
    renderWithTheme(
      <HomeView
        tournaments={[entry(1, { progress: "Winners Semis · 2 on now" })]}
        mine={null}
        entered={null}
      />,
    );

    expect(screen.getByRole("link", { name: /Weekly 1/ })).toHaveTextContent("Winners Semis · 2 on now");
  });

  it("shows an Event as one card with its Tournaments nested, linking to the Event and to each", () => {
    renderWithTheme(<HomeView tournaments={[eventEntry(), entry(3)]} mine={null} entered={null} />);

    const publicSection = screen.getByRole("region", { name: "Tournaments" });
    const card = within(publicSection).getByRole("link", { name: /FGC Monthly/ });
    expect(card).toHaveAttribute("href", "/e/fgc-monthly");
    expect(card).toHaveTextContent("Mar 13, 2027");
    expect(card).toHaveTextContent("Community Hall");
    expect(card).toHaveTextContent("In Progress");

    const nested = within(screen.getByRole("list", { name: "FGC Monthly Tournaments" }));
    expect(nested.getByRole("link", { name: /SF6/ })).toHaveAttribute("href", "/e/fgc-monthly/sf6");
    expect(nested.getByRole("link", { name: /SF6/ })).toHaveTextContent("Winners Top 8 · 3 on now");
    expect(nested.getByRole("link", { name: /Tekken/ })).toHaveAttribute("href", "/e/fgc-monthly/tekken");
    // A standalone Tournament sits beside it, not inside.
    expect(nested.queryByRole("link", { name: /Weekly 3/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Weekly 3/ })).toHaveAttribute("href", "/t/weekly-3");
  });

  it("signed in shows My Tournaments above the public list, including Unpublished, with the role", () => {
    renderWithTheme(
      <HomeView
        tournaments={[entry(1)]}
        mine={[mineItem(2, { published: false, role: "ORGANIZER", status: "DRAFT" })]}
        entered={[]}
      />,
    );

    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.queryByText(/Closed beta/)).toBeNull();
    const headings = screen.getAllByRole("heading").map((h) => h.textContent);
    expect(headings).toEqual(["My Tournaments", "Tournaments"]);
    const mineSection = screen.getByRole("region", { name: "My Tournaments" });
    const link = within(mineSection).getByRole("link", { name: /Weekly 2/ });
    expect(link).toHaveAttribute("href", "/t/weekly-2/manage");
    expect(link).toHaveTextContent("Unpublished");
    expect(link).toHaveTextContent("Organizer");
    expect(screen.getByRole("link", { name: "Create Tournament" })).toHaveAttribute("href", "/new");
    expect(screen.getByRole("link", { name: "Create Event" })).toHaveAttribute("href", "/new/event");
  });

  it("shows an Event the User has a role in as one card to its dashboard, with its Tournaments' manage links", () => {
    renderWithTheme(<HomeView tournaments={[]} mine={[myEvent()]} entered={[]} />);

    const mine = within(screen.getByRole("region", { name: "My Tournaments" }));
    const card = mine.getByRole("link", { name: /FGC Monthly/ });
    expect(card).toHaveAttribute("href", "/e/fgc-monthly/manage");
    expect(card).toHaveTextContent("Event Organizer");
    expect(card).toHaveTextContent("Unpublished");
    expect(card).toHaveTextContent("Upcoming");
    expect(mine.getByRole("link", { name: /SF6/ })).toHaveAttribute("href", "/e/fgc-monthly/sf6/manage");
  });

  it("names the Event on a Tournament the User only has a Tournament role in", () => {
    renderWithTheme(
      <HomeView
        tournaments={[]}
        mine={[
          mineItem(5, { name: "Tekken", slug: "tekken", eventSlug: "fgc-monthly", eventName: "FGC Monthly" }),
        ]}
        entered={[]}
      />,
    );

    const link = screen.getByRole("link", { name: /Tekken/ });
    expect(link).toHaveAttribute("href", "/e/fgc-monthly/tekken/manage");
    expect(link).toHaveTextContent("FGC Monthly");
    expect(screen.queryByRole("link", { name: /^FGC Monthly/ })).toBeNull();
  });

  it("shows empty states", () => {
    renderWithTheme(<HomeView tournaments={[]} mine={[]} entered={[]} />);

    expect(screen.getByText(/aren't staff on any Tournament/)).toBeVisible();
    expect(screen.getByText(/No Tournaments right now/)).toBeVisible();
  });
});
