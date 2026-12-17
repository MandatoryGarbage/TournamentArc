import type { EnteredItem } from "@tournamentarc/shared";
import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { EnteredSection } from "./entered-section";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("./registration-actions", () => ({
  myEntriesAction: vi.fn(() => new Promise(() => undefined)),
  enterAction: vi.fn(),
  editEntryNameAction: vi.fn(),
  dropEntryAction: vi.fn(),
  setAllEntryNamesAction: vi.fn(),
  checkInAction: vi.fn(),
}));

function entry(overrides: Partial<EnteredItem>): EnteredItem {
  return {
    tournamentId: "t1",
    name: "Weekly 12",
    slug: "weekly-12",
    eventSlug: null,
    eventName: null,
    title: { titleId: "title1", name: "Tekken 8" },
    format: "DOUBLE_ELIMINATION",
    formatChain: ["DOUBLE_ELIMINATION"],
    status: "DRAFT",
    participantCount: 9,
    progress: null,
    schedule: null,
    participantId: "p1",
    entryName: "AK",
    published: true,
    checkInOpen: false,
    checkedIn: false,
    registrationOpen: true,
    eventId: null,
    ...overrides,
  };
}

const inEvent = { eventSlug: "fgc-12", eventName: "FGC Monthly #12", eventId: "e1" };

it("lists standalone Tournaments first, then a group per Event with the Event as its heading", () => {
  const actions = { rename: vi.fn(), drop: vi.fn(), checkIn: vi.fn(), renameAll: vi.fn() };
  renderWithTheme(
    <EnteredSection
      entries={[
        entry({ tournamentId: "t2", participantId: "p2", name: "SF6", slug: "sf6", ...inEvent }),
        entry({}),
        entry({ tournamentId: "t3", participantId: "p3", name: "Tekken", slug: "tekken", ...inEvent }),
      ]}
      actions={actions}
    />,
  );

  expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Entered", "FGC Monthly #12"]);
  expect(screen.getByRole("link", { name: "FGC Monthly #12" })).toHaveAttribute("href", "/e/fgc-12");
  expect(screen.getByRole("link", { name: "SF6" })).toHaveAttribute("href", "/e/fgc-12/sf6");
  const lists = screen.getAllByRole("list");
  expect(lists).toHaveLength(2);
  expect(lists[0]).toHaveTextContent("Weekly 12");
  expect(lists[1]).toHaveTextContent("SF6");
  expect(lists[1]).toHaveTextContent("Tekken");
});
