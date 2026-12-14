import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { SetupPage } from "@/server/setup-page";
import { RoundRobinStagesEditor } from "./round-robin-editor";

const participantsOf = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    participantId: `p${i}`,
    playerId: `pl${i}`,
    entryName: `Player ${i + 1}`,
    seed: i + 1,
  }));

const poolsStage = (over: Partial<SetupPage["stages"][number]> = {}): SetupPage["stages"][number] => ({
  stageId: "s1",
  number: 1,
  name: "Pools",
  slug: "pools",
  format: "ROUND_ROBIN",
  cut: null,
  poolCount: 1,
  defaultFirstTo: 3,
  firstToOverrides: [],
  qualifiersPerPool: null,
  tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
  ...over,
});

const setupWith = (participants: number, over: Partial<SetupPage> = {}): SetupPage => ({
  tournamentId: "t1",
  name: "Weekly",
  slug: "weekly",
  description: null,
  eventSlug: null,
  schedule: null,
  title: { titleId: "title1", name: "Tekken 8", defaultFirstTo: 3 },
  titles: [],
  format: "ROUND_ROBIN",
  bracketFormat: null,
  grandFinalsReset: true,
  nameRoundsFrom: "TOP_8",
  roundNames: {},
  rounds: [],
  status: "DRAFT",
  published: false,
  checkIn: { enabled: false, open: false, checkedInCount: 0, notCheckedInCount: 0 },
  registrationOpen: false,
  participants: participantsOf(participants),
  stages: [poolsStage()],
  staff: [],
  event: null,
  eventStaff: [],
  checklist: {
    participantCount: participants,
    seededCount: participants,
    stageCount: 1,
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

const saved = () => vi.fn(async () => ({ ok: true as const, value: { count: 1 } }));
const tieBreakerNames = () =>
  within(screen.getByRole("list", { name: "Tie-breakers" }))
    .getAllByRole("listitem")
    .map((li) =>
      li.textContent
        ?.replace(/^\d+\./, "")
        .replace(/always last$/, "")
        .trim(),
    );

describe("RoundRobinStagesEditor", () => {
  it("shows the name, Pools, First To, and no Cut or First To overrides", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={saved()} />);

    expect(screen.getByLabelText("Stage 1 name")).toHaveValue("Pools");
    expect(screen.getByLabelText("Pools")).toHaveValue(1);
    expect(screen.getByLabelText("Pools")).toBeDisabled();
    expect(screen.getByLabelText("First To")).toHaveValue(3);
    expect(screen.queryByLabelText("Qualifiers per Pool")).toBeNull();
    expect(screen.queryByLabelText("Cut")).toBeNull();
    expect(screen.queryByText("First To overrides")).toBeNull();
  });

  it("shows the Pool sizes and the Matches and Rounds of the largest Pool", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={saved()} />);

    expect(screen.getByTestId("rr-figures")).toHaveTextContent(
      "Pool sizes: 5. Largest Pool: 10 Matches in 5 Rounds.",
    );
  });

  it("counts an even Pool's Rounds as N − 1", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(6)} action={saved()} />);

    expect(screen.getByTestId("rr-figures")).toHaveTextContent("15 Matches in 5 Rounds");
  });

  it("warns that a Pool of 7 will be long", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(7)} action={saved()} />);

    const problems = screen.getByRole("list", { name: "Stage problems" });
    expect(
      within(problems).getByText(/Pool 1 has 7 Participants, so it will take a long time/),
    ).toHaveAttribute("data-level", "warning");
  });

  it("blocks a Pool of 9 and one of 2, saying why", () => {
    const { unmount } = renderWithTheme(<RoundRobinStagesEditor setup={setupWith(9)} action={saved()} />);
    expect(screen.getByText(/Pool 1 has 9 Participants; a Pool has at most 8/)).toHaveAttribute(
      "data-level",
      "blocked",
    );
    unmount();

    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(2)} action={saved()} />);
    expect(screen.getByText(/Pool 1 has 2 Participants; a Pool needs at least 3/)).toHaveAttribute(
      "data-level",
      "blocked",
    );
  });

  it("lists the Tie-breakers in order with Seed always last", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={saved()} />);

    expect(tieBreakerNames()).toEqual(["Head-to-head", "Game difference", "Games won", "Seed"]);
    expect(screen.getByTestId("rr-seed")).toHaveTextContent("always last");
    expect(screen.queryByRole("button", { name: /Seed/ })).toBeNull();
  });

  it("reorders Tie-breakers, and saves the order", async () => {
    const action = saved();
    const { user } = renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={action} />);
    expect(screen.getByRole("button", { name: "Save Stages" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Move Games won up" }));
    await user.click(screen.getByRole("button", { name: "Move Games won up" }));
    expect(tieBreakerNames()).toEqual(["Games won", "Head-to-head", "Game difference", "Seed"]);
    await user.click(screen.getByRole("button", { name: "Save Stages" }));

    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      stages: [
        {
          name: "Pools",
          cut: null,
          poolCount: 1,
          defaultFirstTo: 3,
          firstToOverrides: [],
          qualifiersPerPool: null,
          tieBreakers: ["GAMES_WON", "HEAD_TO_HEAD", "GAME_DIFFERENCE"],
        },
      ],
    });
  });

  it("can't move the first Tie-breaker up or the last one down", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={saved()} />);

    expect(screen.getByRole("button", { name: "Move Head-to-head up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Games won down" })).toBeDisabled();
  });

  it("removes a Tie-breaker, and adds it back at the end", async () => {
    const { user } = renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={saved()} />);

    await user.click(screen.getByRole("button", { name: "Remove Game difference" }));
    expect(tieBreakerNames()).toEqual(["Head-to-head", "Games won", "Seed"]);

    await user.click(screen.getByRole("button", { name: "Add Game difference" }));
    expect(tieBreakerNames()).toEqual(["Head-to-head", "Games won", "Game difference", "Seed"]);
    expect(screen.queryByRole("button", { name: /^Add / })).toBeNull();
  });

  it("can remove every Tie-breaker, leaving Seed", async () => {
    const { user } = renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={saved()} />);

    for (const name of ["Head-to-head", "Game difference", "Games won"]) {
      await user.click(screen.getByRole("button", { name: `Remove ${name}` }));
    }

    expect(tieBreakerNames()).toEqual(["Seed"]);
  });

  it("saves a changed name and First To", async () => {
    const action = saved();
    const { user } = renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5)} action={action} />);

    await user.clear(screen.getByLabelText("Stage 1 name"));
    await user.type(screen.getByLabelText("Stage 1 name"), "Round robin");
    await user.clear(screen.getByLabelText("First To"));
    await user.type(screen.getByLabelText("First To"), "2");
    await user.click(screen.getByRole("button", { name: "Save Stages" }));

    expect(action).toHaveBeenCalledWith(
      expect.objectContaining({
        stages: [expect.objectContaining({ name: "Round robin", defaultFirstTo: 2 })],
      }),
    );
  });

  it("is read-only once the Tournament has started", () => {
    renderWithTheme(<RoundRobinStagesEditor setup={setupWith(5, { status: "STARTED" })} action={saved()} />);

    expect(screen.getByLabelText("Stage 1 name")).toBeDisabled();
    expect(screen.getByLabelText("First To")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Move|Remove|Add|Save/ })).toBeNull();
    expect(screen.getByText(/locked once the Tournament has started/)).toBeVisible();
  });

  describe("with a Bracket after it", () => {
    const withBracket = (participants: number) =>
      setupWith(participants, {
        format: "ROUND_ROBIN_SINGLE_ELIMINATION",
        bracketFormat: "SINGLE_ELIMINATION",
        stages: [
          poolsStage({ poolCount: 2, qualifiersPerPool: 2, cut: 4 }),
          {
            stageId: "s2",
            number: 2,
            name: "Bracket",
            slug: "bracket",
            format: "SINGLE_ELIMINATION",
            cut: null,
            poolCount: 1,
            defaultFirstTo: 3,
            firstToOverrides: [],
            qualifiersPerPool: null,
            tieBreakers: [],
          },
        ],
      });

    it("has Qualifiers per Pool and shows the Cut worked out from it", async () => {
      const { user } = renderWithTheme(<RoundRobinStagesEditor setup={withBracket(8)} action={saved()} />);

      expect(screen.getByLabelText("Qualifiers per Pool")).toHaveValue(2);
      expect(screen.getByTestId("rr-cut")).toHaveTextContent("Cut: Top 4");
      expect(screen.getByTestId("rr-figures")).toHaveTextContent("Pool sizes: 4, 4.");

      await user.clear(screen.getByLabelText("Qualifiers per Pool"));
      await user.type(screen.getByLabelText("Qualifiers per Pool"), "3");
      expect(screen.getByTestId("rr-cut")).toHaveTextContent("Cut: Top 6");
    });

    it("blocks a Pool with no more Participants than Qualifiers", async () => {
      const { user } = renderWithTheme(<RoundRobinStagesEditor setup={withBracket(8)} action={saved()} />);

      await user.clear(screen.getByLabelText("Qualifiers per Pool"));
      await user.type(screen.getByLabelText("Qualifiers per Pool"), "4");

      expect(
        screen.getByText(/Pool 1 has 4 Participants, which isn't more than the 4 Qualifiers/),
      ).toBeVisible();
    });

    it("sends the Bracket Stage along unchanged", async () => {
      const action = saved();
      const { user } = renderWithTheme(<RoundRobinStagesEditor setup={withBracket(8)} action={action} />);

      await user.clear(screen.getByLabelText("Qualifiers per Pool"));
      await user.type(screen.getByLabelText("Qualifiers per Pool"), "1");
      await user.click(screen.getByRole("button", { name: "Save Stages" }));

      expect(action).toHaveBeenCalledWith(
        expect.objectContaining({
          stages: [
            expect.objectContaining({ poolCount: 2, qualifiersPerPool: 1, cut: 2 }),
            expect.objectContaining({ name: "Bracket", cut: null, poolCount: 1, defaultFirstTo: 3 }),
          ],
        }),
      );
    });
  });
});
