import { legacyPage, type LegacyStage } from "@/test/legacy-page";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { bracketData, layoutFor } from "@/components/bracket/fixtures";
import type { StagePage } from "@/server/stage-page";
import type { PagePool, PageStage, TournamentPage } from "@/server/tournament-page";
import { renderWithTheme } from "@/test/render";
import { PoolView, StageView } from "./stage-view";

const names = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel"];

function pool(stage: number, number: number, extra: Partial<PagePool> = {}): PagePool {
  return {
    poolId: `pool-${stage}-${number}`,
    number,
    label: null,
    complete: false,
    qualifierCount: null,
    qualifiers: [],
    section: { kind: "pool", stage, pool: number },
    ...extra,
  };
}

function stage(number: number, name: string, pools: PagePool[]): LegacyStage {
  return {
    stageId: `stage-${number}`,
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    number,
    status: "STARTED",
    cut: null,
    pools,
  };
}

function build(): { page: TournamentPage; stages: PageStage[] } {
  const layout = layoutFor("doubleElimination", 8, [
    { cut: 4, pools: 2, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);
  const known = { participantId: "p1", entryName: "Alder", seed: 1, side: "winners" as const, nextStage: 2 };
  const stages = [
    stage(1, "Pools", [
      pool(1, 1, { label: "A", qualifierCount: { winners: 1, losers: 1 }, qualifiers: [known] }),
      pool(1, 2, { qualifierCount: { winners: 1, losers: 1 } }),
    ]),
    stage(2, "Top 4", [pool(2, 1)]),
  ];
  const page: TournamentPage = legacyPage({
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
    format: "DOUBLE_ELIMINATION",
    formatChain: ["DOUBLE_ELIMINATION"],
    status: "STARTED",
    published: true,
    registrationOpen: false,
    grandFinalsReset: true,
    nameRoundsFrom: "TOP_8",
    viewerRole: null,
    stages,
    participants: names.map((entryName, i) => ({
      participantId: `p${i + 1}`,
      playerId: `player${i + 1}`,
      entryName,
      seed: i + 1,
      dqFromTournament: false,
    })),
    matches: [],
    placements: [],
    bracket: bracketData(layout, { stageNames: ["Pools", "Top 4"] }),
    projected: false,
    blocked: [],
  });
  return { page, stages: page.stages };
}

const read = (stageIndex: number, poolIndex?: number): StagePage => {
  const { page, stages } = build();
  const s = stages[stageIndex]!;
  return { page, stage: s, pool: poolIndex === undefined ? null : s.pools[poolIndex]! };
};

describe("StageView", () => {
  it("shows a multi-Pool Stage as a Pool grid linking to each Pool, with no Bracket", () => {
    renderWithTheme(<StageView view={read(0)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Pools" })).toBeInTheDocument();
    const grid = screen.getByRole("list", { name: "Pools Pools" });
    const links = within(grid).getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual([
      "/t/friday-weekly/pools/A",
      "/t/friday-weekly/pools/2",
    ]);
    expect(screen.queryByRole("group", { name: /Match \d+:/ })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Friday Weekly" })).toHaveAttribute("href", "/t/friday-weekly");
  });

  it("shows a one-Pool Stage as its Bracket", () => {
    renderWithTheme(<StageView view={read(1)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Top 4" })).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /Pools/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("group", { name: /Match \d+:/ }).length).toBeGreaterThan(0);
  });

  it("marks an Unpublished Tournament", () => {
    const view = read(1);
    renderWithTheme(<StageView view={{ ...view, page: { ...view.page, published: false } }} />);
    expect(screen.getByText("Unpublished")).toBeInTheDocument();
  });
});

describe("PoolView", () => {
  it("draws only the Pool's section, ending in Qualifier slots", () => {
    renderWithTheme(<PoolView view={read(0, 0)} />);
    expect(screen.getByRole("heading", { level: 1, name: "A" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Pools" })).toHaveAttribute("href", "/t/friday-weekly/pools");
    expect(screen.getAllByRole("group", { name: /Alder/ }).length).toBeGreaterThan(0);
    // Seed 2 is in the other Pool.
    expect(screen.queryByRole("group", { name: /Birch/ })).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Qualifier → Top 4 (Winners Bracket)" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Qualifier → Top 4 (Losers Bracket)" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /Grand Finals/ })).not.toBeInTheDocument();
  });

  it("names an unlabelled Pool by its number and links to the other Pools", () => {
    renderWithTheme(<PoolView view={read(0, 1)} />);
    expect(screen.getByRole("heading", { level: 1, name: "Pool 2" })).toBeInTheDocument();
    expect(
      within(screen.getByRole("navigation", { name: "Other Pools" })).getByRole("link", { name: "A" }),
    ).toHaveAttribute("href", "/t/friday-weekly/pools/A");
  });
});
