import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { ManageNav } from "./manage-nav";

const nav = vi.hoisted(() => ({ pathname: "/t/weekly/manage/queue" }));
vi.mock("next/navigation", () => ({ usePathname: () => nav.pathname }));

const tabBar = () => screen.getByRole("navigation", { name: "Staff tabs" });
const sidebar = () => screen.getByRole("navigation", { name: "Staff sections" });

beforeEach(() => {
  nav.pathname = "/t/weekly/manage/queue";
});

describe("ManageNav", () => {
  it("shows an Admin Queue · Bracket · Participants · Setup in the tab bar and the sidebar", () => {
    renderWithTheme(<ManageNav tournament={{ slug: "weekly", eventSlug: null }} role="ADMIN" />);

    for (const region of [tabBar(), sidebar()]) {
      const links = within(region).getAllByRole("link");
      expect(links.map((l) => l.textContent)).toEqual(["Queue", "Bracket", "Participants", "Setup"]);
      expect(links.map((l) => l.getAttribute("href"))).toEqual([
        "/t/weekly/manage/queue",
        "/t/weekly/manage/bracket",
        "/t/weekly/manage/participants",
        "/t/weekly/manage?setup",
      ]);
    }
  });

  it("doesn't show Setup to an Organizer", () => {
    renderWithTheme(<ManageNav tournament={{ slug: "weekly", eventSlug: null }} role="ORGANIZER" />);

    expect(screen.queryByRole("link", { name: "Setup" })).not.toBeInTheDocument();
    expect(within(tabBar()).getAllByRole("link")).toHaveLength(3);
  });

  it("marks the current section", () => {
    nav.pathname = "/t/weekly/manage";
    renderWithTheme(<ManageNav tournament={{ slug: "weekly", eventSlug: null }} role="ADMIN" />, {
      colorScheme: "dark",
    });

    expect(within(tabBar()).getByRole("link", { name: "Setup" })).toHaveAttribute("aria-current", "page");
    expect(within(tabBar()).getByRole("link", { name: "Queue" })).not.toHaveAttribute("aria-current");
  });

  it("has a tab bar usable at phone width: fixed to the bottom, equal-width tabs with big tap targets", () => {
    renderWithTheme(<ManageNav tournament={{ slug: "weekly", eventSlug: null }} role="ADMIN" />);

    // jsdom has no layout, so check the classes that make it so: hidden from md up, the sidebar below md.
    expect(tabBar()).toHaveClass("fixed", "bottom-0", "inset-x-0", "md:hidden");
    expect(sidebar().parentElement?.parentElement).toHaveClass("hidden", "md:block");
    for (const link of within(tabBar()).getAllByRole("link")) {
      expect(link.parentElement).toHaveClass("flex-1");
      expect(link).toHaveClass("min-h-14");
    }
  });

  it("puts the Event links at the top of the sticky sidebar, above the sections", () => {
    renderWithTheme(
      <ManageNav
        tournament={{ slug: "weekly", eventSlug: null }}
        role="ADMIN"
        eventLinks={<span>December Monthly</span>}
      />,
    );

    const sticky = sidebar().parentElement!;
    expect(sticky).toHaveClass("sticky", "top-20");
    expect(sticky.firstElementChild).toHaveTextContent("December Monthly");
    expect(within(tabBar()).queryByText("December Monthly")).toBeNull();
  });
});
