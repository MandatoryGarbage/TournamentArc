import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { entryName, layoutFor } from "@/components/bracket/fixtures";
import { sectionMatches } from "@/components/bracket/section";
import type { BracketPreview } from "@/server/preview";
import type { ReadinessChecklist, SetupPage } from "@/server/setup-page";
import { renderWithTheme } from "@/test/render";
import { ProjectedBracketView } from "./projected-bracket";
import { StartStage1 } from "./start-stage-1";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));
vi.mock("./projected-actions", () => ({ startFirstStageAction: vi.fn() }));

/** The Preview Bracket for a Double Elimination Tournament with 2 Pools and a Top 4 (4 Byes in Pools). */
function preview(): Extract<BracketPreview, { status: "ok" }> {
  const count = 12;
  const layout = layoutFor("doubleElimination", count, [
    { cut: 4, pools: 2, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);
  const participants = Array.from({ length: count }, (_, i) => ({
    participantId: `p${i + 1}`,
    entryName: entryName(i + 1),
    seed: i + 1,
    seeded: true,
  }));
  return {
    status: "ok",
    layout,
    participants,
    warnings: [],
    stages: layout.stages.map((stage, i) => ({
      ...stage,
      stageId: `s${i + 1}`,
      name: i === 0 ? "Pools" : "Top 4",
      pools: stage.pools.map((pool, p) => ({
        ...pool,
        poolId: `s${i + 1}-p${p + 1}`,
        participantsInPool: null,
        byes: i === 0 ? 2 : null,
      })),
    })),
  };
}

describe("ProjectedBracketView", () => {
  it("draws every Pool's Matches from the Preview Bracket", () => {
    const p = preview();
    renderWithTheme(<ProjectedBracketView preview={p} reset nameRoundsFrom={8} roundNames={{}} />);
    expect(screen.getByText("Projected, may change.")).toBeVisible();

    p.layout.stages.forEach((stage, i) =>
      stage.pools.forEach((_, n) => {
        const label = p.stages[i]!.pools.length > 1 ? `Pools, Pool ${n + 1}` : p.stages[i]!.name;
        const region = screen.getByRole("heading", { name: new RegExp(`^${label}`) }).closest("section")!;
        const drawn = within(region).getAllByRole("group", { name: /(Match \d+|Grand Finals): / });
        expect(drawn).toHaveLength(
          sectionMatches(p.layout, { kind: "pool", stage: i + 1, pool: n + 1 }).length,
        );
      }),
    );
    expect(screen.getAllByText("2 Byes")).toHaveLength(2);
  });

  it("says why when the Stages can't be laid out", () => {
    renderWithTheme(
      <ProjectedBracketView
        preview={{
          status: "blocked",
          blocked: [{ code: "cutTooLarge", stage: 1, message: "Stage 1's Cut is too large" }],
          warnings: [],
          participants: [],
        }}
        reset
        nameRoundsFrom={8}
        roundNames={{}}
      />,
    );
    expect(screen.getByText("Stage 1's Cut is too large")).toBeVisible();
  });
});

const ready: ReadinessChecklist = {
  participantCount: 8,
  seededCount: 8,
  stageCount: 1,
  blocked: [],
  warnings: [],
  hasEnoughParticipants: true,
  stagesValid: true,
  seedsComplete: true,
  notRunnable: null,
  ready: true,
};
const noCheckIn = { enabled: false, open: false, checkedInCount: 0, notCheckedInCount: 0 };
const setupFor = (
  checklist: Partial<ReadinessChecklist>,
  status: SetupPage["status"] = "DRAFT",
  checkIn: SetupPage["checkIn"] = noCheckIn,
) => ({
  tournamentId: "t1",
  slug: "weekly",
  eventSlug: null,
  status,
  stages: [{ stageId: "s1", name: "Pools" }] as SetupPage["stages"],
  checkIn,
  checklist: { ...ready, ...checklist },
});
const started = () => vi.fn(async () => ({ ok: true as const, value: undefined }));

describe("StartStage1", () => {
  it("is disabled while anything blocks", () => {
    renderWithTheme(
      <StartStage1 setup={setupFor({ ready: false, seedsComplete: false })} action={started()} />,
    );
    expect(screen.getByRole("button", { name: "Start Pools" })).toBeDisabled();
  });

  it("isn't shown once the Tournament has started", () => {
    renderWithTheme(<StartStage1 setup={setupFor({}, "STARTED")} action={started()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("warns about open check-in and Participants not checked in, and never blocks the start", async () => {
    const action = started();
    const checkIn = { enabled: true, open: true, checkedInCount: 5, notCheckedInCount: 3 };
    const { user } = renderWithTheme(<StartStage1 setup={setupFor({}, "DRAFT", checkIn)} action={action} />);
    await user.click(screen.getByRole("button", { name: "Start Pools" }));
    expect(screen.getByRole("list", { name: "Check-in" })).toHaveTextContent("Check-in is still open");
    expect(screen.getByRole("list", { name: "Check-in" })).toHaveTextContent(
      "3 Participants haven't checked in",
    );
    await user.click(screen.getByRole("button", { name: "Confirm start of Pools" }));
    expect(action).toHaveBeenCalled();
  });

  it("has no check-in warning with check-in off, or when everyone has checked in", async () => {
    const { user, unmount } = renderWithTheme(
      <StartStage1
        setup={setupFor({}, "DRAFT", {
          enabled: false,
          open: false,
          checkedInCount: 0,
          notCheckedInCount: 0,
        })}
        action={started()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Start Pools" }));
    expect(screen.queryByRole("list", { name: "Check-in" })).toBeNull();
    unmount();
    const again = renderWithTheme(
      <StartStage1
        setup={setupFor({}, "DRAFT", { enabled: true, open: false, checkedInCount: 8, notCheckedInCount: 0 })}
        action={started()}
      />,
    );
    await again.user.click(screen.getByRole("button", { name: "Start Pools" }));
    expect(screen.queryByRole("list", { name: "Check-in" })).toBeNull();
  });

  it("confirms, says what gets locked, and opens Queue after starting", async () => {
    const action = started();
    const { user } = renderWithTheme(<StartStage1 setup={setupFor({})} action={action} />);
    await user.click(screen.getByRole("button", { name: "Start Pools" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent(/locks the Participants, Seeds and\s+Stages/);
    await user.click(screen.getByRole("button", { name: "Confirm start of Pools" }));
    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      stageId: "s1",
      acceptWarnings: false,
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/t/weekly/manage/queue"));
  });

  it("lists warnings, needs them accepted, and doesn't start when declined", async () => {
    const action = started();
    const warnings = [
      { code: "poolUnderTwiceQualifiers" as const, stage: 1, pool: 2, message: "Pool 2 is small" },
    ];
    const { user } = renderWithTheme(<StartStage1 setup={setupFor({ warnings })} action={action} />);
    await user.click(screen.getByRole("button", { name: "Start Pools" }));
    expect(within(screen.getByRole("list", { name: "Warnings" })).getByText("Pool 2 is small")).toBeVisible();

    const confirm = screen.getByRole("button", { name: "Confirm start of Pools" });
    expect(confirm).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(action).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Start Pools" }));
    await user.click(screen.getByRole("checkbox", { name: "I accept this warning" }));
    await user.click(screen.getByRole("button", { name: "Confirm start of Pools" }));
    expect(action).toHaveBeenCalledWith(expect.objectContaining({ acceptWarnings: true }));
  });
});

describe("ProjectedBracketView for a round robin Stage", () => {
  const person = (seed: number) => ({
    participantId: `p${seed}`,
    entryName: `Player ${seed}`,
    seed,
    seeded: true,
  });
  const roundRobin = (count: number): Extract<BracketPreview, { status: "roundRobin" }> => ({
    status: "roundRobin",
    stageId: "s1",
    stageName: "Pools",
    pools:
      count < 3
        ? []
        : [
            {
              poolId: "pool1",
              number: 1,
              participants: Array.from({ length: count }, (_, i) => person(i + 1)),
              rounds: [
                { round: 1, matches: [{ position: 1, a: person(1), b: person(4) }], sitsOut: person(2) },
                { round: 2, matches: [{ position: 1, a: person(2), b: person(3) }], sitsOut: null },
              ],
            },
          ],
    participants: Array.from({ length: count }, (_, i) => person(i + 1)),
    blocked:
      count < 3
        ? [{ code: "roundRobinPoolTooSmall", stage: 1, pool: 1, message: "Pool 1 is too small" }]
        : [],
    warnings: [],
  });

  it("lists the Pool's Participants and its Rounds", () => {
    renderWithTheme(
      <ProjectedBracketView preview={roundRobin(4)} reset nameRoundsFrom={8} roundNames={{}} />,
    );

    const pool = screen.getByRole("region", { name: "Pools" });
    expect(within(pool).getByText("1. Player 1, 2. Player 2, 3. Player 3, 4. Player 4")).toBeVisible();
    expect(within(pool).getByText(/Round 1:/).parentElement).toHaveTextContent(
      "Round 1: Player 1 vs Player 4 (Player 2 sits out)",
    );
    expect(within(pool).getByText(/Round 2:/).parentElement).toHaveTextContent(
      "Round 2: Player 2 vs Player 3",
    );
  });

  it("says why there are no Pools yet when the checks block them", () => {
    renderWithTheme(
      <ProjectedBracketView preview={roundRobin(2)} reset nameRoundsFrom={8} roundNames={{}} />,
    );

    expect(screen.getByText("The Pools can't be projected yet:")).toBeVisible();
    expect(screen.getByText("Pool 1 is too small")).toBeVisible();
  });

  it("asks for Participants first", () => {
    renderWithTheme(
      <ProjectedBracketView preview={roundRobin(0)} reset nameRoundsFrom={8} roundNames={{}} />,
    );

    expect(screen.getByText("Add Participants to see the Pools.")).toBeVisible();
  });
});
