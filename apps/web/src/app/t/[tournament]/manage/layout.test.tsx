import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { StaffAreaContext } from "@/server/staff-area";
import ManageLayout from "./layout";

const mocks = vi.hoisted(() => ({ area: null as unknown as StaffAreaContext }));
vi.mock("@/server/staff-area", () => ({ requireStaffArea: async () => mocks.area }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/e/fgc/sf6/manage",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/components/offline/offline-reporting", () => ({
  OfflineReporting: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/offline/queue-chip", () => ({ QueueChip: () => null }));

const area = (over: Partial<StaffAreaContext> = {}): StaffAreaContext => ({
  tournamentId: "t1",
  name: "SF6",
  slug: "sf6",
  eventSlug: "fgc",
  eventName: "December Monthly",
  eventStaff: false,
  status: "DRAFT",
  resetCount: 0,
  published: false,
  role: "ADMIN",
  eventTournaments: [{ slug: "sf6", name: "SF6", status: "DRAFT", published: false, role: "ADMIN" }],
  user: { id: "u1", name: "U" } as StaffAreaContext["user"],
  ...over,
});

async function renderLayout() {
  const ui = await ManageLayout({
    children: <p>page</p>,
    params: Promise.resolve({ event: "fgc", tournament: "sf6" }),
  });
  renderWithTheme(ui);
}

beforeEach(() => {
  mocks.area = area();
});

const eventNavs = () => screen.getAllByRole("navigation", { name: "Event" });
const barOf = () => eventNavs().find((n) => n.hasAttribute("data-sticky-event-bar"))!;
const sidebarOf = () => eventNavs().find((n) => !n.hasAttribute("data-sticky-event-bar"))!;

describe("ManageLayout's Event links", () => {
  it("keeps the Event link and switcher in a sticky phone bar and at the top of the sticky sidebar, not in the page header", async () => {
    mocks.area = area({
      eventTournaments: [
        { slug: "sf6", name: "SF6", status: "DRAFT", published: false, role: "ADMIN" },
        { slug: "tekken", name: "Tekken", status: "STARTED", published: true, role: "ADMIN" },
      ],
    });
    await renderLayout();

    expect(eventNavs()).toHaveLength(2);
    // The phone bar: sticky under the site header, hidden from md up.
    expect(barOf()).toHaveClass("sticky", "top-14", "md:hidden");
    // The sidebar block: inside the sticky sidebar, above the Staff sections.
    const sticky = screen.getByRole("navigation", { name: "Staff sections" }).parentElement!;
    expect(sticky).toHaveClass("sticky");
    expect(sticky.firstElementChild).toBe(sidebarOf());
    for (const region of [barOf(), sidebarOf()]) {
      expect(within(region).getByRole("link", { name: "December Monthly" })).toHaveAttribute(
        "href",
        "/e/fgc",
      );
      expect(within(region).getByRole("button", { name: /Switch Tournament/ })).toBeInTheDocument();
    }
    // Nothing else links to the Event, so nothing is duplicated in the page header.
    expect(screen.getAllByRole("link", { name: "December Monthly" })).toHaveLength(2);
  });

  it("sends Event staff to the Event's dashboard, with an Event setup link in the sidebar", async () => {
    mocks.area = area({ eventStaff: true });
    await renderLayout();

    for (const region of [barOf(), sidebarOf()]) {
      expect(within(region).getByRole("link", { name: "December Monthly" })).toHaveAttribute(
        "href",
        "/e/fgc/manage",
      );
    }
    expect(within(sidebarOf()).getByRole("link", { name: /Event setup/ })).toHaveAttribute(
      "href",
      "/e/fgc/manage",
    );
  });

  it("keeps the public Event link and no Event setup link for Tournament-only staff", async () => {
    await renderLayout();

    for (const link of screen.getAllByRole("link", { name: "December Monthly" })) {
      expect(link).toHaveAttribute("href", "/e/fgc");
    }
    expect(screen.queryByRole("link", { name: /Event setup/ })).toBeNull();
  });

  it("shows no Event links, bar or block for a standalone Tournament", async () => {
    mocks.area = area({ eventSlug: null, eventName: null, eventTournaments: [] });
    await renderLayout();

    expect(screen.queryByRole("link", { name: /Event setup|December/ })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Event" })).toBeNull();
    expect(document.querySelector("[data-sticky-event-bar]")).toBeNull();
  });
});
