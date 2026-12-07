import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithTheme } from "@/test/render";
import { EventTournamentSwitcher } from "./event-tournament-switcher";

const tournaments = [
  { slug: "sf6", name: "SF6" },
  { slug: "tekken", name: "Tekken" },
  { slug: "smash", name: "Smash" },
];

describe("EventTournamentSwitcher", () => {
  it("links to each of the Event's Tournaments and marks the current one", () => {
    renderWithTheme(
      <EventTournamentSwitcher eventSlug="fgc" tournaments={tournaments} currentSlug="tekken" />,
    );

    const links = within(screen.getByRole("navigation", { name: "Tournaments in this Event" })).getAllByRole(
      "link",
    );
    expect(links.map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["SF6", "/e/fgc/sf6"],
      ["Tekken", "/e/fgc/tekken"],
      ["Smash", "/e/fgc/smash"],
    ]);
    expect(screen.getByRole("link", { name: "Tekken" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "SF6" })).not.toHaveAttribute("aria-current");
  });

  it("is hidden when there's no other Tournament to switch to", () => {
    renderWithTheme(
      <EventTournamentSwitcher eventSlug="fgc" tournaments={[tournaments[0]!]} currentSlug="sf6" />,
    );

    expect(screen.queryByRole("navigation")).toBeNull();
  });
});
