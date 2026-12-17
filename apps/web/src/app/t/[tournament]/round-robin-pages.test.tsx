import { legacyPage, type LegacyStage } from "@/test/legacy-page";
import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { played, roundRobinData } from "@/components/round-robin/fixtures";
import type { RoundRobinData } from "@/components/round-robin/model";
import type { StagePage } from "@/server/stage-page";
import type { PageStage, TournamentPage } from "@/server/tournament-page";
import { renderWithTheme } from "@/test/render";
import { PoolView, StageView } from "./[stage]/stage-view";
import { TournamentView } from "./tournament-view";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/t/friday-weekly",
}));
vi.mock("../../registration-actions", () => ({
  myEntriesAction: vi.fn(() => new Promise(() => undefined)),
  enterAction: vi.fn(),
  editEntryNameAction: vi.fn(),
  dropEntryAction: vi.fn(),
  setAllEntryNamesAction: vi.fn(),
  checkInAction: vi.fn(),
}));

// The round robin Stage, Pool and Tournament pages (round-robin spec §7.1), from page reads built
// without a database.

function rrPage(
  roundRobin: RoundRobinData | null,
  extra: Partial<TournamentPage> = {},
  pools = roundRobin?.stage.pools.length ?? 1,
): { page: TournamentPage; stage: PageStage } {
  const stage: LegacyStage = {
    stageId: "s1",
    name: "Pools",
    slug: "pools",
    number: 1,
    status: "STARTED",
    cut: null,
    pools: Array.from({ length: pools }, (_, i) => ({
      poolId: `pool-${i + 1}`,
      number: i + 1,
      label: null,
      complete: false,
      qualifierCount: null,
      qualifiers: [],
      section: { kind: "pool", stage: 1, pool: i + 1 },
    })),
  };
  const page = legacyPage({
    tournamentId: "t1",
    name: "Friday Weekly",
    slug: "friday-weekly",
    description: null,
    descriptionImages: {},
    eventSlug: null,
    eventName: null,
    eventLogoImageId: null,
    eventBannerImageId: null,
    eventTournaments: [],
    schedule: null,
    title: { titleId: "title-1", name: "Street Fighter 6" },
    format: "ROUND_ROBIN",
    formatChain: ["ROUND_ROBIN"],
    status: "STARTED",
    published: true,
    registrationOpen: false,
    grandFinalsReset: true,
    nameRoundsFrom: "TOP_8",
    viewerRole: null,
    stages: [stage],
    participants: [],
    matches: [],
    placements: [],
    roundRobin,
    projected: false,
    blocked: [],
    ...extra,
  });
  return { page, stage: page.stages[0]! };
}

const read = (page: TournamentPage, stage: PageStage, pool?: number): StagePage => ({
  page,
  stage,
  pool: pool === undefined ? null : stage.pools[pool]!,
});

beforeEach(() => localStorage.clear());

describe("a round robin Stage with one Pool", () => {
  it("shows the Standings and the Match grid directly on the Stage page", () => {
    const { page, stage } = rrPage(roundRobinData(4, [played(1, 2, 1), played(1, 3)]));
    renderWithTheme(<StageView view={read(page, stage)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Pools" })).toBeInTheDocument();
    expect(screen.getByText("Standings so far")).toBeInTheDocument();
    expect(screen.getByTestId("match-grid")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Match \d+:/ })).not.toBeInTheDocument();
  });

  it("explains a Stage that can't be laid out yet", () => {
    const { page, stage } = rrPage(null, {
      blocked: [{ code: "poolTooSmall", message: "A Pool needs at least 3 Participants." } as never],
    });
    renderWithTheme(<StageView view={read(page, stage)} />);
    expect(screen.getByText("The Pools can't be laid out yet.")).toBeInTheDocument();
    expect(screen.getByText("A Pool needs at least 3 Participants.")).toBeInTheDocument();
  });
});

describe("a round robin Stage with several Pools", () => {
  const data = roundRobinData(
    [4, 4],
    [played(1, 2), played(1, 3), played(2, 3), played(1, 4), played(2, 4), played(3, 4)],
    {
      stage: { qualifiersPerPool: 2 },
      cut: 4,
    },
  );

  it("shows a grid of Pools with progress, top Standings and Qualifiers once known", () => {
    const { page, stage } = rrPage(data, {
      format: "ROUND_ROBIN_SINGLE_ELIMINATION",
      formatChain: ["ROUND_ROBIN", "SINGLE_ELIMINATION"],
    });
    renderWithTheme(<StageView view={read(page, stage)} />);
    const grid = screen.getByRole("list", { name: "Pools Pools" });
    const links = within(grid).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/t/friday-weekly/pools/1",
      "/t/friday-weekly/pools/2",
    ]);
    const one = within(screen.getByRole("article", { name: "Pool 1" }));
    expect(one.getByText("Complete")).toBeInTheDocument();
    expect(one.getAllByText("→ Top 4")).toHaveLength(2);
    const two = within(screen.getByRole("article", { name: "Pool 2" }));
    expect(two.getByText("0 of 6 played")).toBeInTheDocument();
    expect(two.getByText(/known once the Pool completes/)).toBeInTheDocument();
    expect(screen.queryByTestId("match-grid")).not.toBeInTheDocument();
  });

  it("a Pool page shows that Pool's Standings with Qualifier markers, and links to the others", () => {
    const { page, stage } = rrPage(data, {
      format: "ROUND_ROBIN_SINGLE_ELIMINATION",
      formatChain: ["ROUND_ROBIN", "SINGLE_ELIMINATION"],
    });
    renderWithTheme(<PoolView view={read(page, stage, 0)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Pool 1" })).toBeInTheDocument();
    expect(screen.getAllByText("→ Top 4")).toHaveLength(2);
    expect(screen.getByText("Top 2 go on to the Top 4")).toBeInTheDocument();
    expect(
      within(screen.getByRole("navigation", { name: "Other Pools" })).getByRole("link", { name: "Pool 2" }),
    ).toBeInTheDocument();
  });
});

describe("the Tournament page", () => {
  it("shows the Pool and Placements for a Completed round robin-only Tournament", () => {
    const all = [played(1, 2), played(1, 3), played(2, 3)];
    const { page } = rrPage(roundRobinData(3, all), {
      status: "COMPLETED",
      placements: [1, 2, 3].map((n) => ({
        participantId: `p${n}`,
        entryName: ["Alder", "Birch", "Cedar"][n - 1]!,
        seed: n,
        number: n,
        byDq: false,
      })),
    });
    renderWithTheme(<TournamentView page={page} />);
    expect(screen.getByText("Round robin", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("Standings")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Placements" })).toBeInTheDocument();
  });

  it("says Placements wait for the Pool while it runs", () => {
    const { page } = rrPage(roundRobinData(3, [played(1, 2)]));
    renderWithTheme(<TournamentView page={page} />);
    expect(screen.getByText(/Placements are set once the Pool completes/)).toBeInTheDocument();
  });

  it("a Published Draft shows the Pool and its schedule as the projected view", () => {
    const data = { ...roundRobinData(4), matches: [] };
    const { page, stage } = rrPage(data, { status: "DRAFT", projected: true });
    stage.status = "DRAFT";
    renderWithTheme(<TournamentView page={page} />);
    expect(screen.getByRole("heading", { name: "Projected Pool" })).toBeInTheDocument();
    expect(screen.getByText("Projected, may change")).toBeInTheDocument();
    expect(screen.getByText("In Seed order until the Stage starts")).toBeInTheDocument();
    expect(screen.getByTestId("match-grid")).toBeInTheDocument();
  });
});
