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
    name: "Alex",
    hasAccount: true,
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
  { playerId: "p2", name: "Bo", hasAccount: false, entries: [] },
];

describe("PlayersSection", () => {
  it("lists each Registration with its Tournaments, Placements and Unpublished ones marked", () => {
    renderWithTheme(<PlayersSection players={players.slice(0, 1)} />);

    const row = within(screen.getByRole("region", { name: "Players" })).getAllByRole("listitem")[0]!;
    expect(row).toHaveTextContent("Alex");
    expect(row).toHaveTextContent("3rd in SF6");
    expect(row).toHaveTextContent("Tekken (as Alx)");
    expect(within(row).getByText("Unpublished")).toBeVisible();
  });

  it("says so when nobody has entered, and has no controls to change anything", () => {
    renderWithTheme(<PlayersSection players={[]} />);

    expect(screen.getByText("No Players have entered this Event yet.")).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("TournamentsSection's Admin who stays on", () => {
  it("lists each Event Admin once, the acting User as the default", () => {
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
          hasOwnAdmin: false,
        },
      ],
      movableIn: [],
      eventAdmins: [
        { userId: "u1", name: "Casey", you: true },
        { userId: "u2", name: "Dana", you: false },
      ],
    };
    const noop = vi.fn();
    renderWithTheme(
      <TournamentsSection
        section={section}
        eventSlug="fgc"
        actions={{ moveIn: noop, moveOut: noop, remove: noop }}
      />,
    );

    const options = within(screen.getByLabelText("Admin who stays on")).getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Casey (you)", "Dana"]);
    expect(options.map((o) => (o as HTMLOptionElement).value)).toEqual(["", "u2"]);
  });
});
