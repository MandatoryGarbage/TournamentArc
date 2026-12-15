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

const roundRobinStage = (
  number: number,
  over: Partial<SetupPage["stages"][number]>,
): SetupPage["stages"][number] =>
  stage(number, {
    name: "Pools",
    slug: "pools",
    format: "ROUND_ROBIN",
    defaultFirstTo: 3,
    tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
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
  formatChain: ["DOUBLE_ELIMINATION"],
  preset: "DOUBLE_ELIMINATION",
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
    notRunnable: null,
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
    const card = screen.getByRole("group", { name: "Stage 1: Pools" });
    const reason = within(card).getByText(/Pool 2 has 2 Participants for 2 Qualifiers/);
    expect(reason.closest("li")).toHaveAttribute("data-level", "blocked");
    expect(reason.closest("li")).toHaveClass("text-destructive");
    expect(
      within(screen.getByRole("group", { name: "Stage 2: Finals" })).queryByText(/Pool 2 has/),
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

  it("saves the Stages in order, with each Format, and confirms only when the server does", async () => {
    const action = saved();
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={action} />);
    expect(screen.getByRole("button", { name: "Save Stages" })).toBeDisabled();
    await user.clear(screen.getAllByLabelText("Default First To")[0]!);
    await user.type(screen.getAllByLabelText("Default First To")[0]!, "3");
    await user.click(screen.getByRole("button", { name: "Save Stages" }));
    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      stages: [
        {
          name: "Pools",
          format: "DOUBLE_ELIMINATION",
          cut: 16,
          poolCount: 1,
          defaultFirstTo: 3,
          firstToOverrides: [],
        },
        {
          name: "Finals",
          format: "DOUBLE_ELIMINATION",
          cut: null,
          poolCount: 1,
          defaultFirstTo: 2,
          firstToOverrides: [],
        },
      ],
    });
    expect(await screen.findByText("Stages saved")).toBeVisible();
  });

  it("shows each Stage's Format on its card", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith([roundRobinStage(1, { cut: 6, qualifiersPerPool: 2, poolCount: 3 }), stage(2, {})])}
        action={saved()}
      />,
    );
    const formats = screen.getAllByTestId("stage-format").map((el) => el.textContent);
    expect(formats).toEqual(["Round robin", "Double Elimination"]);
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
    const card = screen.getByRole("group", { name: "Stage 1: Pools" });
    expect((await within(card).findByText("Server says no to this Cut.")).closest("li")).toHaveClass(
      "text-destructive",
    );
  });

  it("is read-only once the Tournament has started", () => {
    renderWithTheme(<StagesEditor setup={setupWith(two, { status: "STARTED" })} action={saved()} />);
    expect(screen.queryByRole("button", { name: "Save Stages" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Add Stage/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
    expect(screen.getAllByLabelText("Default First To")[0]).toBeDisabled();
    expect(screen.getByText(/locked once the Tournament has started/)).toBeVisible();
  });

  it("works in dark mode", () => {
    renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />, { colorScheme: "dark" });
    expect(screen.getByRole("button", { name: "Add Stage after Finals" })).toBeVisible();
  });

  it("says when a sequence can be set up but not started yet", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith(two, {
          checklist: { ...setupWith(two).checklist, notRunnable: "This sequence can't be started yet." },
        })}
        action={saved()}
      />,
    );
    expect(screen.getByRole("note")).toHaveTextContent("This sequence can't be started yet.");
  });
});

describe("Add Stage and Remove Stage", () => {
  const cardCount = () => screen.getAllByRole("group", { name: /^Stage \d/ }).length;

  it("has Remove Stage on every Stage while there's more than one, and none on the only Stage", async () => {
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />);
    expect(screen.getByRole("button", { name: "Remove Pools" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Remove Finals" })).toBeVisible();
    expect(screen.queryByText(/Change its Format to add a Bracket/)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Remove Pools" }));
    expect(cardCount()).toBe(1);
    expect(screen.queryByRole("button", { name: /^Remove / })).toBeNull();
    // The Stage left is the last: no Cut, one Pool.
    expect(screen.getByText("Plays to the end of the Bracket")).toBeVisible();
  });

  it("asks for the Format and adds the Stage under the last Stage, with its defaults", async () => {
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />);
    await user.selectOptions(screen.getByLabelText("Format of the Stage to add after Finals"), "Round robin");
    await user.click(screen.getByRole("button", { name: "Add Stage after Finals" }));

    expect(cardCount()).toBe(3);
    const added = screen.getByRole("group", { name: "Stage 3: Pools 2" });
    expect(within(added).getByTestId("stage-format")).toHaveTextContent("Round robin");
    // It's last: one Pool, no Qualifiers per Pool.
    expect(within(added).getByLabelText("Pools")).toHaveValue(1);
    expect(within(added).getByLabelText("Pools")).toBeDisabled();
    expect(within(added).queryByLabelText("Qualifiers per Pool")).toBeNull();
    expect(within(added).getByLabelText("First To")).toHaveValue(3);
    expect(within(added).getByRole("list", { name: "Tie-breakers, Pools 2" })).toHaveTextContent(
      /Head-to-head.*Game difference.*Games won.*Seed/,
    );
    // The Stage that stopped being last got a Cut: the first suggested one.
    const before = screen.getByRole("group", { name: "Stage 2: Finals" });
    expect(within(before).getByLabelText("Cut", { selector: "select" })).toHaveValue("12");
    expect(screen.getByText(/Round robin Pools at a hand-over/)).toBeVisible();
  });

  it("adds between Stages, and the editor says whether it joins a Bracket or starts a new one", async () => {
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />);
    await user.selectOptions(
      screen.getByLabelText("Format of the Stage to add after Pools"),
      "Single Elimination",
    );
    await user.click(screen.getByRole("button", { name: "Add Stage after Pools" }));

    expect(cardCount()).toBe(3);
    const names = screen
      .getAllByRole("group", { name: /^Stage \d/ })
      .map((g) => g.getAttribute("aria-label"));
    expect(names).toEqual(["Stage 1: Pools", "Stage 2: Bracket", "Stage 3: Finals"]);
    expect(screen.getByText(/starts a new Single Elimination Bracket at a hand-over/)).toBeVisible();
    expect(screen.getByText(/starts a new Double Elimination Bracket at a hand-over/)).toBeVisible();
    // The Format chain follows the Stages.
    expect(screen.getByText("Double Elimination → Single Elimination → Double Elimination")).toBeVisible();
  });

  it("joins an elimination Stage of the same Format to that Bracket", async () => {
    const { user } = renderWithTheme(<StagesEditor setup={setupWith(two)} action={saved()} />);
    await user.selectOptions(
      screen.getByLabelText("Format of the Stage to add after Finals"),
      "Double Elimination",
    );
    await user.click(screen.getByRole("button", { name: "Add Stage after Finals" }));
    expect(screen.getAllByText(/so it joins that Double Elimination Bracket/)).toHaveLength(2);
    expect(screen.getByTestId("format-chain")).toHaveTextContent("Double Elimination");
  });

  it("builds round robin → round robin → Double Elimination, and single Elimination → round robin", async () => {
    const { user, unmount } = renderWithTheme(
      <StagesEditor
        setup={setupWith([roundRobinStage(1, {})], { participants: participantsOf(13) })}
        action={saved()}
      />,
    );
    const add = async (after: string, format: string) => {
      await user.selectOptions(screen.getByLabelText(`Format of the Stage to add after ${after}`), format);
      await user.click(screen.getByRole("button", { name: `Add Stage after ${after}` }));
    };
    await add("Pools", "Round robin");
    await add("Pools 2", "Double Elimination");
    expect(screen.getByTestId("format-chain")).toHaveTextContent(
      "Round robin → Round robin → Double Elimination",
    );
    expect(cardCount()).toBe(3);
    unmount();

    renderWithTheme(
      <StagesEditor
        setup={setupWith([stage(1, { name: "Bracket", format: "SINGLE_ELIMINATION" })], {
          participants: participantsOf(13),
          bracketFormat: "SINGLE_ELIMINATION",
        })}
        action={saved()}
      />,
    );
    await user.selectOptions(
      screen.getByLabelText("Format of the Stage to add after Bracket"),
      "Round robin",
    );
    await user.click(screen.getByRole("button", { name: "Add Stage after Bracket" }));
    expect(screen.getByTestId("format-chain")).toHaveTextContent("Single Elimination → Round robin");
    // The Single Elimination Stage that stopped being last got its first suggested Cut.
    expect(
      within(screen.getByRole("group", { name: "Stage 1: Bracket" })).getByLabelText("Cut", {
        selector: "select",
      }),
    ).toHaveValue("8");
  });

  it.each([12, 13, 14, 15])(
    "a round robin Tournament with %i Participants gets a Double Elimination Stage without touching Settings, and its checks pass",
    async (count) => {
      const action = saved();
      const { user } = renderWithTheme(
        <StagesEditor
          setup={setupWith([roundRobinStage(1, {})], {
            participants: participantsOf(count),
            formatChain: ["ROUND_ROBIN"],
            preset: "ROUND_ROBIN",
            bracketFormat: null,
          })}
          action={action}
        />,
      );
      // One Pool of 12 to 15 is more than a Pool can hold.
      expect(
        screen.getByText(new RegExp(`Pool 1 has ${count} Participants; a Pool has at most 8`)),
      ).toBeVisible();

      await user.selectOptions(
        screen.getByLabelText("Format of the Stage to add after Pools"),
        "Double Elimination",
      );
      await user.click(screen.getByRole("button", { name: "Add Stage after Pools" }));
      expect(screen.getByTestId("format-chain")).toHaveTextContent("Round robin → Double Elimination");

      const pools = screen.getByRole("group", { name: "Stage 1: Pools" });
      // The Stage that stopped being last has 2 Qualifiers per Pool.
      expect(within(pools).getByLabelText("Qualifiers per Pool")).toHaveValue(2);
      await user.clear(within(pools).getByLabelText("Pools"));
      await user.type(within(pools).getByLabelText("Pools"), "3");

      expect(screen.queryByRole("list", { name: "Stage problems" })).toBeNull();
      expect(document.querySelector('[data-level="blocked"]')).toBeNull();
      await user.click(screen.getByRole("button", { name: "Save Stages" }));
      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({
          stages: [
            expect.objectContaining({ format: "ROUND_ROBIN", poolCount: 3, qualifiersPerPool: 2, cut: 6 }),
            expect.objectContaining({ format: "DOUBLE_ELIMINATION", poolCount: 1, cut: null }),
          ],
        }),
      );
    },
  );

  it("shows the 8-per-Pool block for 13 Participants in one Pool", () => {
    renderWithTheme(
      <StagesEditor
        setup={setupWith([roundRobinStage(1, {})], { participants: participantsOf(13) })}
        action={saved()}
      />,
    );
    const problems = screen.getByRole("list", { name: "Stage problems" });
    expect(problems).toHaveTextContent("Pool 1 has 13 Participants; a Pool has at most 8.");
    expect(
      within(problems)
        .getByText(/at most 8/)
        .closest("li"),
    ).toHaveAttribute("data-level", "blocked");
  });
});
