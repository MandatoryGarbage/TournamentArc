import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { ManageTournamentSwitcher } from "./manage-tournament-switcher";

const nav = vi.hoisted(() => ({ pathname: "/e/fgc/sf6/manage/queue" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

const tournaments = [
  { slug: "sf6", name: "SF6", role: "ADMIN" as const },
  { slug: "tekken", name: "Tekken", role: "ORGANIZER" as const },
];

const hrefs = () => screen.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")]);

beforeEach(() => {
  nav.pathname = "/e/fgc/sf6/manage/queue";
});

describe("ManageTournamentSwitcher", () => {
  it("opens the same screen in the other Tournament", () => {
    for (const section of ["queue", "bracket", "participants"]) {
      nav.pathname = `/e/fgc/sf6/manage/${section}`;
      const { unmount } = renderWithTheme(
        <ManageTournamentSwitcher eventSlug="fgc" currentSlug="sf6" tournaments={tournaments} />,
      );
      expect(hrefs()).toEqual([
        ["SF6", `/e/fgc/sf6/manage/${section}`],
        ["Tekken", `/e/fgc/tekken/manage/${section}`],
      ]);
      unmount();
    }
  });

  it("marks the current Tournament", () => {
    renderWithTheme(<ManageTournamentSwitcher eventSlug="fgc" currentSlug="sf6" tournaments={tournaments} />);

    expect(screen.getByRole("link", { name: "SF6" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Tekken" })).not.toHaveAttribute("aria-current");
  });

  it("keeps Setup only where the User is an Admin, and opens Queue where they're an Organizer", () => {
    nav.pathname = "/e/fgc/sf6/manage";
    renderWithTheme(
      <ManageTournamentSwitcher
        eventSlug="fgc"
        currentSlug="sf6"
        tournaments={[...tournaments, { slug: "smash", name: "Smash", role: "ADMIN" }]}
      />,
    );

    expect(hrefs()).toEqual([
      ["SF6", "/e/fgc/sf6/manage?setup"],
      ["Tekken", "/e/fgc/tekken/manage/queue"],
      ["Smash", "/e/fgc/smash/manage?setup"],
    ]);
  });

  it("is hidden for staff of only one of the Event's Tournaments", () => {
    renderWithTheme(
      <ManageTournamentSwitcher eventSlug="fgc" currentSlug="sf6" tournaments={[tournaments[0]!]} />,
    );

    expect(screen.queryByRole("navigation")).toBeNull();
  });
});
