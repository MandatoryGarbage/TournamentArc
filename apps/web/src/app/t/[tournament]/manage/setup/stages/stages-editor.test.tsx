import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { SetupPage } from "@/server/setup-page";
import { StagesEditor } from "./stages-editor";

const participantsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    participantId: `p${i}`,
    playerId: `pl${i}`,
    entryName: `Player ${i + 1}`,
    seed: i + 1,
  }));
const participants = participantsOf(24);

const stage = (number: number, over: Partial<SetupPage["stages"][number]>): SetupPage["stages"][number] => ({
  stageId: `s${number}`,
  number,
  name: `Stage ${number}`,
  slug: `stage-${number}`,
  cut: null,
  poolCount: 1,
  defaultFirstTo: 2,
  firstToOverrides: [],
  format: "DOUBLE_ELIMINATION",
  qualifiersPerPool: null,
  tieBreakers: [],
  ...over,
});

const setupWith = (stages: SetupPage["stages"], over: Partial<SetupPage> = {}): SetupPage => ({
  tournamentId: "t1",
  name: "Weekly",
  slug: "weekly",
  description: null,
  eventSlug: null,
  schedule: null,
  title: { titleId: "title1", name: "Tekken 8", defaultFirstTo: 3 },
  titles: [],
  format: "DOUBLE_ELIMINATION",
  bracketFormat: "DOUBLE_ELIMINATION",
  grandFinalsReset: true,
  nameRoundsFrom: "TOP_8",
  roundNames: {},
  rounds: [],
  status: "DRAFT",
  published: false,
  checkIn: { enabled: false, open: false, checkedInCount: 0, notCheckedInCount: 0 },
  registrationOpen: false,
  participants,
  stages,
  staff: [],
  event: null,
  eventStaff: [],
  checklist: {
    participantCount: 24,
    seededCount: 24,
    stageCount: stages.length,
    blocked: [],
    warnings: [],
    hasEnoughParticipants: true,
    stagesValid: true,
    seedsComplete: true,
    startBlock: null,
    ready: true,
  },
  ...over,
});

const two = [stage(1, { name: "Pools", cut: 16 }), stage(2, { name: "Finals" })];
const saved = () => vi.fn(async () => ({ ok: true as const, value: { count: 2 } }));

describe("StagesEditor", () => {
  it("offers the Cuts the engine accepts for 24 Participants in Double Elimination", () => {
    renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />);
    const cut = screen.getByLabelText("Cut", { selector: "select" });
    const labels = within(cut)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(labels).toEqual([
      "Top 16 (8 + 8)",
      "Top 12 (4 + 8)",
      "Top 8 (4 + 4)",
      "Top 6 (2 + 4)",
      "Top 4 (2 + 2)",
      "Top 3 (1 + 2)",
      "Top 2 (1 + 1)",
    ]);
    expect(cut).toHaveValue("16");
  });

  it("shows Qualifiers per Pool on each side", async () => {
    const { user } = renderWithTheme(
      <StagesEditor setup={setupWith([stage(1, { cut: 12 }), stage(2, {})])} action={saved()} />,
    );
    expect(
      screen.getByText(/4 from the Winners Bracket and 8 from the Losers Bracket per Pool/),
    ).toBeVisible();
    await user.selectOptions(screen.getByLabelText("Cut", { selector: "select" }), "8");
    expect(
      screen.getByText(/4 from the Winners Bracket and 4 from the Losers Bracket per Pool/),
    ).toBeVisible();
  });

  it("describes which Rounds Top 3 and Top 8 overrides cover", async () => {
    const { user } = renderWithTheme(
      <StagesEditor
        setup={setupWith([
          stage(1, { name: "Pools", cut: 16 }),
          stage(2, { name: "Finals", firstToOverrides: [{ top: 3, firstTo: 5 }] }),
        ])}
        action={saved()}
      />,
    );
    expect(screen.getByText("Top 3: Winners Finals, Losers Finals, Grand Finals")).toBeVisible();
    await user.click(screen.getAllByRole("button", { name: "Add override" })[1]!);
    const tops = screen.getAllByLabelText("Override Top, Finals");
    await user.type(tops[1]!, "8");
    expect(
      screen.getByText(
        "Top 8: Winners Semis, Winners Finals, Losers Top 8, Losers Quarters, Losers Semis, Losers Finals, Grand Finals",
      ),
    ).toBeVisible();
  });

  it("describes a Top 3 override for a full Bracket before Participants register", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith([stage(1, { name: "Bracket", firstToOverrides: [{ top: 3, firstTo: 3 }] })], {
          participants: [],
        })}
        action={saved()}
      />,
    );
    expect(screen.getByText("Top 3: Winners Finals, Losers Finals, Grand Finals")).toBeVisible();
  });

  it("numbers the covered Rounds when Name Rounds from is Off", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith([stage(1, { name: "Bracket", firstToOverrides: [{ top: 3, firstTo: 3 }] })], {
          nameRoundsFrom: "OFF",
        })}
        action={saved()}
      />,
    );
    expect(screen.getByText("Top 3: Round 5, Losers Round 8, Grand Finals")).toBeVisible();
  });

  it("shows a blocked Pool's reason next to the Stage that causes it", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith([stage(1, { name: "Pools", cut: 4, poolCount: 2 }), stage(2, { name: "Finals" })], {
          participants: participantsOf(5),
        })}
        action={saved()}
      />,
    );
    const card = screen.getByRole("listitem", { name: "Stage 1: Pools" });
    const reason = within(card).getByText(/Pool 2 has 2 Participants for 2 Qualifiers/);
    expect(reason.closest("li")).toHaveAttribute("data-level", "blocked");
    expect(reason.closest("li")).toHaveClass("text-destructive");
    expect(
      within(screen.getByRole("listitem", { name: "Stage 2: Finals" })).queryByText(/Pool 2 has/),
    ).toBeNull();
    expect(within(card).getByLabelText("Pools")).toBeInvalid();
  });

  it("shows warnings in amber", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith([stage(1, { name: "Pools", cut: 16, poolCount: 2 }), stage(2, { name: "Finals" })])}
        action={saved()}
      />,
    );
    const warning = screen.getAllByText(/fewer than twice as many/)[0]!.closest("li")!;
    expect(warning).toHaveAttribute("data-level", "warning");
    expect(warning).toHaveClass("text-amber-700");
  });

  it("saves the Stages in order and confirms only when the server does", async () => {
    const action = saved();
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={action} />);
    expect(screen.getByRole("button", { name: "Save Stages" })).toBeDisabled();
    await user.clear(screen.getAllByLabelText("Default First To")[0]!);
    await user.type(screen.getAllByLabelText("Default First To")[0]!, "3");
    await user.click(screen.getByRole("button", { name: "Move Pools down" }));
    await user.click(screen.getByRole("button", { name: "Save Stages" }));
    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      stages: [
        { name: "Finals", cut: 12, poolCount: 1, defaultFirstTo: 2, firstToOverrides: [] },
        { name: "Pools", cut: null, poolCount: 1, defaultFirstTo: 3, firstToOverrides: [] },
      ],
    });
    expect(await screen.findByText("Stages saved")).toBeVisible();
  });

  it("adds and removes Stages", async () => {
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />);
    await user.click(screen.getByRole("button", { name: "Add Stage" }));
    expect(screen.getAllByRole("listitem", { name: /^Stage \d/ })).toHaveLength(3);
    await user.click(screen.getByRole("button", { name: "Remove Stage 3" }));
    expect(screen.getAllByRole("listitem", { name: /^Stage \d/ })).toHaveLength(2);
  });

  it("shows the server's reasons when a save is blocked", async () => {
    const action = vi.fn(async () => ({
      ok: false as const,
      error: {
        kind: "StagesBlockedError" as const,
        rule: "STAGES_BLOCKED" as const,
        problems: [{ code: "cutNotInBracket" as const, stage: 1, message: "Server says no to this Cut." }],
        warnings: [],
      },
    }));
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={action} />);
    await user.clear(screen.getAllByLabelText("Default First To")[0]!);
    await user.type(screen.getAllByLabelText("Default First To")[0]!, "4");
    await user.click(screen.getByRole("button", { name: "Save Stages" }));
    const card = screen.getByRole("listitem", { name: "Stage 1: Pools" });
    expect((await within(card).findByText("Server says no to this Cut.")).closest("li")).toHaveClass(
      "text-destructive",
    );
  });

  it("is read-only once the Tournament has started", () => {
    renderWithTheme(<StagesEditor setup={setupWith(two, { status: "STARTED" })} action={saved()} />);
    expect(screen.queryByRole("button", { name: "Save Stages" })).toBeNull();
    expect(screen.getAllByLabelText("Default First To")[0]).toBeDisabled();
    expect(screen.getByText(/locked once the Tournament has started/)).toBeVisible();
  });

  it("works in dark mode", () => {
    renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />, { colorScheme: "dark" });
    expect(screen.getByRole("button", { name: "Add Stage" })).toBeVisible();
  });
});
