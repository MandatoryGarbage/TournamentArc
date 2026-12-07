import { screen, within } from "@testing-library/react";
import type { MyTournamentItem, TournamentListItem } from "@tournamentarc/shared";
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
  status: "STARTED",
  participantCount: 12,
  ...extra,
});
const mineItem = (n: number, extra: Partial<MyTournamentItem> = {}): MyTournamentItem => ({
  ...item(n),
  published: true,
  role: "ADMIN",
  ...extra,
});

describe("HomeView", () => {
  it("signed out shows only the public list, with no Create link", () => {
    renderWithTheme(<HomeView tournaments={[item(1)]} mine={null} />);

    expect(screen.getByRole("note")).toHaveTextContent(
      "TournamentArc runs brackets for local tournaments, live from your phone. Closed beta: invite only.",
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

  it("signed in shows My Tournaments above the public list, including Unpublished, with the role", () => {
    renderWithTheme(
      <HomeView
        tournaments={[item(1)]}
        mine={[mineItem(2, { published: false, role: "ORGANIZER", status: "DRAFT" })]}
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

  it("shows empty states", () => {
    renderWithTheme(<HomeView tournaments={[]} mine={[]} />);

    expect(screen.getByText(/aren't staff on any Tournament/)).toBeVisible();
    expect(screen.getByText(/No Tournaments right now/)).toBeVisible();
  });
});
