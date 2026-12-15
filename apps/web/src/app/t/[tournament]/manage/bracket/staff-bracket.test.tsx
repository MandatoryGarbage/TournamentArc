import { bracketAt } from "@/lib/page-segments";
import { legacyPage, type LegacyStage } from "@/test/legacy-page";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bracketData, layoutFor, W } from "@/components/bracket/fixtures";
import { MatchBracket } from "@/components/staff/match-bracket";
import type { PageMatch, PageStage, TournamentPage } from "@/server/tournament-page";
import { renderWithTheme } from "@/test/render";
import { StaffBracket } from "./staff-bracket";

const mocks = vi.hoisted(() => ({ role: vi.fn() }));
vi.mock("@/components/staff/actions", () => ({ staffRoleAction: mocks.role }));
vi.mock("./actions", () => ({ startStageAction: vi.fn() }));
vi.mock("@/components/match-panel", () => ({
  MatchPanel: ({ matchId }: { matchId: string | null }) =>
    matchId ? (
      <div role="dialog" aria-label="Match panel">
        {matchId}
      </div>
    ) : null,
}));

const stage = (number: number, name: string, status: PageStage["status"]): LegacyStage => ({
  stageId: `stage-${number}`,
  name,
  slug: name.toLowerCase(),
  number,
  status,
  cut: null,
  pools: [
    {
      poolId: `pool-${number}`,
      number: 1,
      label: null,
      complete: status === "COMPLETED",
      qualifierCount: null,
      qualifiers: [],
      section: { kind: "pool", stage: number, pool: 1 },
    },
  ],
});

const match = {
  matchId: "m1",
  version: 1,
  stageId: "stage-1",
  poolId: "pool-1",
  position: W(1, 1),
  status: "READY",
} as unknown as PageMatch;

function page(stages: LegacyStage[]): TournamentPage {
  const layout = layoutFor("singleElimination", 8, [
    { cut: 4, pools: 1, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);
  return legacyPage({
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
    title: { titleId: "title-1", name: "SF6" },
    format: "SINGLE_ELIMINATION",
    formatChain: ["SINGLE_ELIMINATION"],
    status: "STARTED",
    published: true,
    registrationOpen: false,
    grandFinalsReset: true,
    nameRoundsFrom: "TOP_8",
    viewerRole: null,
    stages,
    participants: [],
    matches: [match],
    placements: [],
    bracket: bracketData(layout, { stageNames: ["Pools", "Top 4"] }),
    projected: false,
    blocked: [],
  });
}

beforeEach(() => mocks.role.mockReset());

describe("StaffBracket", () => {
  it("shows Start for Stage 2 to an Admin once Stage 1 is Completed", () => {
    renderWithTheme(
      <StaffBracket role="ADMIN" page={page([stage(1, "Pools", "COMPLETED"), stage(2, "Top 4", "DRAFT")])} />,
    );
    expect(screen.getByRole("button", { name: "Start Top 4" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start Pools" })).not.toBeInTheDocument();
  });

  it("hides Start while Stage 1 isn't Completed", () => {
    renderWithTheme(
      <StaffBracket role="ADMIN" page={page([stage(1, "Pools", "STARTED"), stage(2, "Top 4", "DRAFT")])} />,
    );
    expect(screen.queryByRole("button", { name: /^Start/ })).not.toBeInTheDocument();
  });

  it("shows an Organizer the Stage's status but no Start button", () => {
    renderWithTheme(
      <StaffBracket
        role="ORGANIZER"
        page={page([stage(1, "Pools", "COMPLETED"), stage(2, "Top 4", "DRAFT")])}
      />,
    );
    expect(screen.queryByRole("button", { name: /^Start/ })).not.toBeInTheDocument();
    expect(screen.getAllByText("Draft").length).toBeGreaterThan(0);
  });

  it("opens the Match panel when a Match is tapped", async () => {
    const { user } = renderWithTheme(
      <StaffBracket
        role="ORGANIZER"
        page={page([stage(1, "Pools", "STARTED"), stage(2, "Top 4", "DRAFT")])}
      />,
    );
    await user.click(screen.getAllByRole("button", { name: /Round 1 Match 1:/ })[0]!);
    expect(screen.getByRole("dialog", { name: "Match panel" })).toHaveTextContent("m1");
  });
});

describe("MatchBracket on a public page", () => {
  const props = () => {
    const p = page([stage(1, "Pools", "STARTED"), stage(2, "Top 4", "DRAFT")]);
    return {
      ...bracketAt(p)!,
      tournamentId: "t1",
      slug: "friday-weekly",
      pageMatches: p.matches,
      section: p.stages[0]!.pools[0]!.section,
    };
  };

  it("opens the Match panel for signed-in staff", async () => {
    mocks.role.mockResolvedValue("ORGANIZER");
    const { user } = renderWithTheme(<MatchBracket {...props()} />);
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /Round 1 Match 1:/ }).length).toBeGreaterThan(0),
    );
    await user.click(screen.getAllByRole("button", { name: /Round 1 Match 1:/ })[0]!);
    expect(screen.getByRole("dialog", { name: "Match panel" })).toBeInTheDocument();
  });

  it("does nothing for everyone else", async () => {
    mocks.role.mockResolvedValue(null);
    renderWithTheme(<MatchBracket {...props()} />);
    await waitFor(() => expect(mocks.role).toHaveBeenCalledWith("t1"));
    expect(screen.queryByRole("button", { name: /Round 1 Match 1:/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("group", { name: /Round 1 Match 1:/ }).length).toBeGreaterThan(0);
  });
});
