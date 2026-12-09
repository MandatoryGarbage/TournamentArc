import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EventPlayer } from "@/server/event-players";
import type { EventTournamentsSection } from "@/server/event-tournaments-section";
import { renderWithTheme } from "@/test/render";
import { PlayersSection } from "./players-section";
import { TournamentsSection } from "./tournaments-section";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const players: EventPlayer[] = [
  {
    playerId: "p1",
    label: "Alex",
    hasAccount: false,
    entries: [
      {
        tournamentId: "t1",
        tournamentName: "SF6",
        slug: "sf6",
        published: true,
        entryName: "Alex",
        placement: 3,
      },
      {
        tournamentId: "t2",
        tournamentName: "Tekken",
        slug: "tekken",
        published: false,
        entryName: "Alx",
        placement: null,
      },
    ],
  },
];

describe("PlayersSection", () => {
  it("lists each Registration with its Tournaments, Placements and Unpublished ones marked", () => {
    renderWithTheme(<PlayersSection players={players.slice(0, 1)} />);

    const row = within(screen.getByRole("region", { name: "Players" })).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent("Alex");
    expect(row).toHaveTextContent("3rd in SF6");
    expect(row).toHaveTextContent("Tekken (as Alx)");
    expect(within(row).getByText("Unpublished")).toBeVisible();
    expect(within(row).getByText("No account")).toBeVisible();
  });

  it("says so when nobody has entered, and has no controls to change anything", () => {
    renderWithTheme(<PlayersSection players={[]} />);

    expect(screen.getByText("No Players have entered this Event yet.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("TournamentsSection", () => {
  it("lists each Tournament with a link to its staff area and Delete, and nothing to move it out", () => {
    const section: EventTournamentsSection = {
      eventId: "e1",
      tournaments: [
        {
          tournamentId: "t1",
          name: "SF6",
          slug: "sf6",
          title: "Street Fighter 6",
          format: "SINGLE_ELIMINATION",
          status: "DRAFT",
          published: false,
          participantCount: 0,
        },
      ],
    };
    renderWithTheme(<TournamentsSection section={section} eventSlug="fgc" actions={{ remove: vi.fn() }} />);

    expect(screen.getByRole("link", { name: "SF6" })).toHaveAttribute("href", "/e/fgc/sf6/manage");
    expect(screen.getByRole("button", { name: "Delete SF6" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /move/i })).toBeNull();
  });
});
