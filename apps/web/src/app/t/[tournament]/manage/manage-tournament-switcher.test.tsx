import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { StaffAreaTournament } from "@/server/staff-area";
import { ManageTournamentSwitcher } from "./manage-tournament-switcher";

const nav = vi.hoisted(() => ({ pathname: "/e/fgc/sf6/manage/queue", push: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push }),
}));

const tournaments: StaffAreaTournament[] = [
  { slug: "sf6", name: "SF6", status: "STARTED" as const, published: true, role: "ADMIN" as const },
  { slug: "tekken", name: "Tekken", status: "DRAFT" as const, published: false, role: "ORGANIZER" as const },
];

const ui = (list: StaffAreaTournament[] = tournaments) => (
  <ManageTournamentSwitcher eventSlug="fgc" currentSlug="sf6" tournaments={list} />
);
const trigger = () => screen.getByRole("button", { name: /Switch Tournament/ });

beforeEach(() => {
  nav.pathname = "/e/fgc/sf6/manage/queue";
  nav.push.mockReset();
});

describe("ManageTournamentSwitcher", () => {
  it("shows the current Tournament and its status on the button, labelled for screen readers", () => {
    renderWithTheme(ui());

    expect(trigger()).toHaveAccessibleName(/^Switch Tournament, current:\s*SF6\s*Status:\s*In Progress$/);
    expect(trigger()).toHaveAttribute("title", "SF6");
  });

  it("lists every Tournament with its status, Unpublished ones marked, the current one selected", async () => {
    const { user } = renderWithTheme(ui());
    await user.click(trigger());

    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "SF6Status: In Progress",
      "TekkenStatus: DraftUnpublished",
    ]);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(options[1]).toHaveAttribute("aria-selected", "false");
  });

  it("opens the same screen in the picked Tournament", async () => {
    for (const section of ["queue", "bracket", "participants"]) {
      nav.pathname = `/e/fgc/sf6/manage/${section}`;
      nav.push.mockReset();
      const { user, unmount } = renderWithTheme(ui());
      await user.click(trigger());
      await user.click(screen.getByRole("option", { name: /Tekken/ }));
      expect(nav.push).toHaveBeenCalledWith(`/e/fgc/tekken/manage/${section}`);
      unmount();
    }
  });

  it("filters by what's typed, and says when nothing matches", async () => {
    const { user } = renderWithTheme(ui());
    await user.click(trigger());

    await user.keyboard("tek");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "TekkenStatus: DraftUnpublished",
    ]);

    await user.keyboard("zzz");
    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByText("No Tournament matches.")).toBeInTheDocument();
  });

  it("moves with the arrow keys, picks with Enter, and closes on Escape with focus back on the button", async () => {
    const { user } = renderWithTheme(ui());
    await user.click(trigger());
    const search = screen.getByRole("combobox", { name: "Search Tournaments" });
    expect(search).toHaveFocus();
    expect(search).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[0]!.id);

    await user.keyboard("{ArrowDown}");
    expect(search).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[1]!.id);
    await user.keyboard("{Enter}");
    expect(nav.push).toHaveBeenCalledWith("/e/fgc/tekken/manage/queue");
    expect(screen.queryByRole("listbox")).toBeNull();

    await user.click(trigger());
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger()).toHaveFocus();
  });

  it("closes on the first Escape after arrow navigation, with focus back on the button", async () => {
    const { user } = renderWithTheme(ui());
    await user.click(trigger());
    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(trigger()).toHaveFocus();
  });

  it("keeps Setup only where the User is an Admin, and opens Queue where they're an Organizer", async () => {
    nav.pathname = "/e/fgc/sf6/manage";
    const { user } = renderWithTheme(
      ui([
        ...tournaments,
        {
          slug: "smash",
          name: "Smash",
          status: "COMPLETED" as const,
          published: true,
          role: "ADMIN" as const,
        },
      ]),
    );

    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: /Tekken/ }));
    expect(nav.push).toHaveBeenLastCalledWith("/e/fgc/tekken/manage/queue");

    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: /Smash/ }));
    expect(nav.push).toHaveBeenLastCalledWith("/e/fgc/smash/manage?setup");
  });

  it("doesn't navigate when the current Tournament is picked", async () => {
    const { user } = renderWithTheme(ui());
    await user.click(trigger());
    await user.click(screen.getByRole("option", { name: /SF6/ }));

    expect(nav.push).not.toHaveBeenCalled();
  });

  it("is hidden for staff of only one of the Event's Tournaments", () => {
    renderWithTheme(ui([tournaments[0]!]));

    expect(screen.queryByRole("button")).toBeNull();
  });
});
