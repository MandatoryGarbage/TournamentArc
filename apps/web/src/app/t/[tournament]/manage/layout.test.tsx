import { screen } from "@testing-library/react";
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
vi.mock("./manage-nav", () => ({ ManageNav: () => null }));

const area = (over: Partial<StaffAreaContext> = {}): StaffAreaContext => ({
  tournamentId: "t1",
  name: "SF6",
  slug: "sf6",
  eventSlug: "fgc",
  eventName: "December Monthly",
  eventStaff: false,
  status: "DRAFT",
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

describe("ManageLayout's Event links", () => {
  it("sends Event staff to the Event's dashboard from the breadcrumb and an Event setup link", async () => {
    mocks.area = area({ eventStaff: true });
    await renderLayout();

    expect(screen.getByRole("link", { name: "December Monthly" })).toHaveAttribute("href", "/e/fgc/manage");
    expect(screen.getByRole("link", { name: /Event setup/ })).toHaveAttribute("href", "/e/fgc/manage");
  });

  it("keeps the public Event link and no Event setup link for Tournament-only staff", async () => {
    await renderLayout();

    expect(screen.getByRole("link", { name: "December Monthly" })).toHaveAttribute("href", "/e/fgc");
    expect(screen.queryByRole("link", { name: /Event setup/ })).toBeNull();
  });

  it("shows no Event links for a standalone Tournament", async () => {
    mocks.area = area({ eventSlug: null, eventName: null, eventTournaments: [] });
    await renderLayout();

    expect(screen.queryByRole("link", { name: /Event setup|December/ })).toBeNull();
  });
});
