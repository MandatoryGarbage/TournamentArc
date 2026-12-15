import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { ReadinessChecklist, SetupPage } from "@/server/setup-page";
import { PublishControl } from "./publish-control";
import { ReadinessChecklistView } from "./readiness-checklist";
import { RegistrationControl } from "./registration-control";
import { SettingsSection } from "./settings-section";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

const checklist: ReadinessChecklist = {
  participantCount: 24,
  seededCount: 24,
  stageCount: 2,
  blocked: [],
  warnings: [],
  hasEnoughParticipants: true,
  stagesValid: true,
  seedsComplete: true,
  ready: true,
};

const setup: SetupPage = {
  tournamentId: "t1",
  name: "Weekly 12",
  slug: "weekly-12",
  description: null,
  eventSlug: null,
  schedule: null,
  title: { titleId: "title2", name: "Tekken 8", defaultFirstTo: 3 },
  titles: [
    { titleId: "title1", name: "Street Fighter 6" },
    { titleId: "title2", name: "Tekken 8" },
  ],
  formatChain: ["DOUBLE_ELIMINATION"],
  preset: "DOUBLE_ELIMINATION",
  bracketFormat: "DOUBLE_ELIMINATION",
  grandFinalsReset: true,
  nameRoundsFrom: "TOP_8",
  roundNames: {},
  rounds: [],
  brackets: [],
  status: "DRAFT",
  published: false,
  checkIn: { enabled: false, open: false, checkedInCount: 0, notCheckedInCount: 0 },
  registrationOpen: false,
  participants: [],
  stages: [],
  staff: [],
  event: null,
  eventStaff: [],
  checklist,
};

const saved = () => vi.fn(async () => ({ ok: true as const, value: { slug: "weekly-12" } }));

describe("ReadinessChecklistView", () => {
  it("shows a ready Tournament as all clear", () => {
    renderWithTheme(<ReadinessChecklistView checklist={checklist} />);
    const items = within(screen.getByRole("list", { name: "Readiness checklist" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "24 Participants",
      "Stages valid",
      "No warnings",
      "Seeds complete",
    ]);
    expect(items.every((i) => i.dataset.level === "ok")).toBe(true);
  });

  it("shows blocking problems red and warnings amber, with their messages", () => {
    renderWithTheme(
      <ReadinessChecklistView
        checklist={{
          ...checklist,
          seededCount: 20,
          seedsComplete: false,
          stagesValid: false,
          ready: false,
          blocked: [{ code: "cutTooLarge", stage: 1, message: "Stage 1's Cut is too large" }],
          warnings: [{ code: "poolUnderTwiceQualifiers", stage: 1, pool: 2, message: "Pool 2 is small" }],
        }}
      />,
      { colorScheme: "dark" },
    );
    const items = within(screen.getByRole("list", { name: "Readiness checklist" })).getAllByRole("listitem");
    expect(items.map((i) => [i.textContent, i.dataset.level])).toEqual([
      ["24 Participants", "ok"],
      ["1 Stage problem", "blocked"],
      ["1 warning", "warning"],
      ["4 Participants without a Seed", "blocked"],
    ]);
    expect(screen.getByText("Stage 1's Cut is too large")).toHaveClass("text-destructive");
    expect(screen.getByText("Pool 2 is small")).toHaveClass("text-amber-700");
  });

  it("says when there are no Stages", () => {
    renderWithTheme(
      <ReadinessChecklistView
        checklist={{
          ...checklist,
          stageCount: 0,
          stagesValid: false,
          blocked: [{ code: "noStages", message: "Define at least one Stage" }],
        }}
      />,
    );
    expect(screen.getByText("No Stages")).toBeVisible();
  });
});

describe("PublishControl", () => {
  const props = { tournamentId: "t1", slug: "weekly-12" };
  const action = () => vi.fn(async (input: { published: boolean }) => ({ ok: true as const, value: input }));

  it("publishes an Unpublished Tournament", async () => {
    const act = action();
    const { user } = renderWithTheme(
      <PublishControl {...props} published={false} status="DRAFT" action={act} />,
    );
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(act).toHaveBeenCalledWith({ ...props, published: true });
  });

  it("publishes an Unpublished Tournament in progress without a dialog", async () => {
    const act = action();
    const { user } = renderWithTheme(
      <PublishControl {...props} published={false} status="STARTED" action={act} />,
    );
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(act).toHaveBeenCalledWith({ ...props, published: true });
  });

  it("unpublishes a Draft Tournament at once", async () => {
    const act = action();
    const { user } = renderWithTheme(<PublishControl {...props} published status="DRAFT" action={act} />);
    await user.click(screen.getByRole("button", { name: "Unpublish" }));
    expect(act).toHaveBeenCalledWith({ ...props, published: false });
  });

  it("warns before unpublishing a Tournament in progress, and only then does it", async () => {
    const act = action();
    const { user } = renderWithTheme(<PublishControl {...props} published status="STARTED" action={act} />);

    await user.click(screen.getByRole("button", { name: "Unpublish" }));

    const dialog = await screen.findByRole("dialog", { name: "Unpublish a Tournament in progress?" });
    expect(dialog).toHaveTextContent(/hide|disappears from the public/i);
    expect(dialog).not.toHaveTextContent(/paused/i);
    expect(act).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Unpublish" }));
    expect(act).toHaveBeenCalledWith({ ...props, published: false });
  });

  it("warns before unpublishing a Completed Tournament, and can be cancelled", async () => {
    const act = action();
    const { user } = renderWithTheme(<PublishControl {...props} published status="COMPLETED" action={act} />);

    await user.click(screen.getByRole("button", { name: "Unpublish" }));
    const dialog = await screen.findByRole("dialog", { name: "Unpublish this Tournament?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    expect(act).not.toHaveBeenCalled();
  });

  it("has no Publish button while its Event is Unpublished, and says it's Published with the Event", () => {
    renderWithTheme(
      <PublishControl
        {...props}
        published={false}
        status="DRAFT"
        event={{ published: false }}
        action={action()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Publish" })).not.toBeInTheDocument();
    expect(screen.getByText(/Published when an Event Admin Publishes the Event/)).toBeInTheDocument();
  });

  it("can be Published on its own in a Published Event", async () => {
    const act = action();
    const { user } = renderWithTheme(
      <PublishControl {...props} published={false} status="DRAFT" event={{ published: true }} action={act} />,
    );
    await user.click(screen.getByRole("button", { name: "Publish" }));
    expect(act).toHaveBeenCalledWith({ ...props, published: true });
  });

  it("can still be Unpublished in an Unpublished Event", () => {
    renderWithTheme(
      <PublishControl {...props} published status="DRAFT" event={{ published: false }} action={action()} />,
    );
    expect(screen.getByRole("button", { name: "Unpublish" })).toBeInTheDocument();
  });
});

describe("RegistrationControl", () => {
  const action = () =>
    vi.fn(async (input: { open: boolean }) => ({
      ok: true as const,
      value: { registrationOpen: input.open },
    }));
  const props = { tournamentId: "t1" };

  it("is closed by default, and opens once Published in Draft", async () => {
    const act = action();
    const { user } = renderWithTheme(
      <RegistrationControl {...props} open={false} published draft action={act} />,
    );
    expect(screen.getByText("Registration closed")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open registration" }));
    expect(act).toHaveBeenCalledWith({ tournamentId: "t1", open: true });
  });

  it("closes again while open", async () => {
    const act = action();
    const { user } = renderWithTheme(<RegistrationControl {...props} open published draft action={act} />);
    expect(screen.getByText("Registration open")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close registration" }));
    expect(act).toHaveBeenCalledWith({ tournamentId: "t1", open: false });
  });

  it("can't be opened while Unpublished, and says to publish first", () => {
    renderWithTheme(
      <RegistrationControl {...props} open={false} published={false} draft action={action()} />,
    );
    expect(screen.queryByRole("button", { name: "Open registration" })).not.toBeInTheDocument();
    expect(screen.getByText("Publish the Tournament to open it.")).toBeVisible();
  });

  it("is closed for good once the Tournament has started", () => {
    renderWithTheme(
      <RegistrationControl {...props} open={false} published draft={false} action={action()} />,
    );
    expect(screen.queryByRole("button", { name: /registration/ })).not.toBeInTheDocument();
    expect(screen.getByText("Closed for good: the Tournament has started.")).toBeVisible();
  });

  it("can't be opened while check-in is open, and says why", () => {
    renderWithTheme(
      <RegistrationControl {...props} open={false} published draft checkInOpen action={action()} />,
    );
    expect(screen.queryByRole("button", { name: "Open registration" })).not.toBeInTheDocument();
    expect(screen.getByText("Closed while check-in is open.")).toBeVisible();
  });

  it("drops a saved status that something else has since overtaken", async () => {
    const act = action();
    const { user, rerender } = renderWithTheme(
      <RegistrationControl {...props} open={false} published draft action={act} />,
    );
    await user.click(screen.getByRole("button", { name: "Open registration" }));
    rerender(<RegistrationControl {...props} open published draft action={act} />);
    expect(await screen.findByText("Registration is open")).toBeVisible();

    // Opening check-in closed it.
    rerender(<RegistrationControl {...props} open={false} published draft checkInOpen action={act} />);
    expect(screen.queryByText("Registration is open")).not.toBeInTheDocument();
  });
});

/** The Stage a new Double Elimination Tournament starts with, under the Title's First To of 3. */
const defaultStage: SetupPage["stages"][number] = {
  stageId: "s1",
  number: 1,
  name: "Bracket",
  slug: "bracket",
  format: "DOUBLE_ELIMINATION",
  cut: null,
  poolCount: 1,
  defaultFirstTo: 3,
  firstToOverrides: [],
  qualifiersPerPool: null,
  tieBreakers: [],
};

describe("SettingsSection", () => {
  const round = (key: string, side: string, generated: string) => ({ key, side, generated });
  const two = (): SetupPage => ({
    ...setup,
    formatChain: ["SINGLE_ELIMINATION", "DOUBLE_ELIMINATION"],
    preset: null,
    roundNames: { "winners:1": "Opener" },
    rounds: [round("winners:1", "Winners Bracket", "Round 1")],
    brackets: [
      {
        bracketId: "s1",
        name: "Qualifying",
        format: "SINGLE_ELIMINATION",
        roundNames: { "winners:1": "Opener" },
        rounds: [round("winners:1", "Winners Bracket", "Round 1")],
      },
      {
        bracketId: "s2",
        name: "Finals",
        format: "DOUBLE_ELIMINATION",
        roundNames: {},
        rounds: [
          round("winners:1", "Winners Bracket", "Round 1"),
          round("grandFinals:1", "Grand Finals", "Grand Finals"),
        ],
      },
    ],
  });

  it("names the Rounds of every Bracket in its own group, saving the other Brackets to their first Stage", async () => {
    const action = saved();
    const { user } = renderWithTheme(<SettingsSection setup={two()} action={action} />);
    const finals = within(screen.getByRole("group", { name: "Round names: Finals" }));
    expect(screen.getByRole("group", { name: "Round names: Qualifying" })).toBeInTheDocument();
    expect(finals.getByLabelText("Grand Finals Grand Finals")).toBeInTheDocument();
    await user.type(finals.getByLabelText("Winners Bracket Round 1"), "Finals Opener");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      bracketRoundNames: [{ bracketId: "s2", names: { "winners:1": "Finals Opener" } }],
    });
  });

  it("looks as it does today with a single Bracket: one list, no groups", () => {
    const one = { ...two(), brackets: [two().brackets[0]!] };
    renderWithTheme(<SettingsSection setup={one} action={saved()} />);
    expect(screen.queryByRole("group", { name: /Round names:/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Winners Bracket Round 1")).toHaveValue("Opener");
  });

  it("saves only what changed", async () => {
    const action = saved();
    const { user } = renderWithTheme(<SettingsSection setup={setup} action={action} />);
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Weekly 13");
    await user.selectOptions(screen.getByLabelText("Format"), "SINGLE_ELIMINATION");
    expect(screen.queryByLabelText("Grand Finals Reset")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      name: "Weekly 13",
      format: "SINGLE_ELIMINATION",
    });
    expect(screen.getByRole("status")).toHaveTextContent("Settings saved");
  });

  it("offers round robin, and shows it as a Format that replaces the Stages", async () => {
    const action = saved();
    const { user } = renderWithTheme(
      <SettingsSection setup={{ ...setup, stages: [defaultStage] }} action={action} />,
    );

    expect(
      within(screen.getByLabelText("Format"))
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "Single Elimination",
      "Double Elimination",
      "Round robin",
      "Round robin → Single Elimination",
      "Round robin → Double Elimination",
    ]);
    await user.selectOptions(screen.getByLabelText("Format"), "ROUND_ROBIN");

    expect(screen.getByRole("note")).toHaveTextContent(
      "replaces the Stages with the ones Round robin starts with",
    );
    // The Stages still have the defaults, so there's nothing to confirm.
    expect(screen.queryByLabelText("You have changed the Stages. Replace them.")).toBeNull();
    // Round robin has no Rounds to name, and no Grand Finals Reset.
    expect(screen.queryByLabelText("Name Rounds from")).toBeNull();
    expect(screen.queryByLabelText("Grand Finals Reset")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1", format: "ROUND_ROBIN" });
  });

  it("asks before replacing Stages that were edited, and doesn't save until it's confirmed", async () => {
    const action = saved();
    const edited = { ...setup, stages: [{ ...defaultStage, poolCount: 2 }] };
    const { user } = renderWithTheme(<SettingsSection setup={edited} action={action} />);

    await user.selectOptions(screen.getByLabelText("Format"), "ROUND_ROBIN");
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    await user.click(screen.getByLabelText("You have changed the Stages. Replace them."));
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(action).toHaveBeenCalledWith({ tournamentId: "t1", format: "ROUND_ROBIN" });
  });

  describe("when the Stages match no preset", () => {
    const roundRobinStage = {
      ...defaultStage,
      stageId: "s1",
      name: "Pools",
      format: "ROUND_ROBIN" as const,
      cut: 6,
      poolCount: 3,
      qualifiersPerPool: 2,
      tieBreakers: ["HEAD_TO_HEAD" as const],
    };
    const custom = {
      ...setup,
      formatChain: ["ROUND_ROBIN", "ROUND_ROBIN", "DOUBLE_ELIMINATION"] as SetupPage["formatChain"],
      preset: null,
      stages: [
        roundRobinStage,
        { ...roundRobinStage, stageId: "s2", name: "Semis", cut: 4, poolCount: 2 },
        { ...defaultStage, stageId: "s3", number: 3 },
      ],
    };

    it("shows Custom with the Format chain, which isn't a choice of its own", () => {
      renderWithTheme(<SettingsSection setup={custom} action={saved()} />);
      const select = screen.getByLabelText("Format");
      expect(select).toHaveDisplayValue("Custom: Round robin → Round robin → Double Elimination");
      const custom_ = within(select).getByRole("option", { name: /^Custom:/ });
      expect(custom_).toBeDisabled();
      // The five presets are still offered, and nothing is saved until one is chosen.
      expect(within(select).getAllByRole("option")).toHaveLength(6);
      expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    });

    it("replaces the Stages with a preset's, after a confirmation", async () => {
      const action = saved();
      const { user } = renderWithTheme(<SettingsSection setup={custom} action={action} />);

      await user.selectOptions(screen.getByLabelText("Format"), "ROUND_ROBIN_DOUBLE_ELIMINATION");
      expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
      await user.click(screen.getByLabelText("You have changed the Stages. Replace them."));
      await user.click(screen.getByRole("button", { name: "Save settings" }));

      expect(action).toHaveBeenCalledWith({
        tournamentId: "t1",
        format: "ROUND_ROBIN_DOUBLE_ELIMINATION",
      });
    });

    it("shows Grand Finals Reset only when the last Stage is Double Elimination", () => {
      const { unmount } = renderWithTheme(<SettingsSection setup={custom} action={saved()} />);
      expect(screen.getByLabelText("Grand Finals Reset")).toBeVisible();
      unmount();

      const endsInRoundRobin = {
        ...custom,
        formatChain: ["DOUBLE_ELIMINATION", "ROUND_ROBIN"] as SetupPage["formatChain"],
        stages: [
          { ...defaultStage, cut: 8 },
          { ...roundRobinStage, stageId: "s2", cut: null, poolCount: 1, qualifiersPerPool: null },
        ],
      };
      renderWithTheme(<SettingsSection setup={endsInRoundRobin} action={saved()} />);
      expect(screen.queryByLabelText("Grand Finals Reset")).toBeNull();
    });
  });

  it("changes between Single and Double Elimination without asking, as before", async () => {
    const edited = { ...setup, stages: [{ ...defaultStage, poolCount: 2 }] };
    const { user } = renderWithTheme(<SettingsSection setup={edited} action={saved()} />);

    await user.selectOptions(screen.getByLabelText("Format"), "SINGLE_ELIMINATION");

    expect(screen.queryByRole("note")).toBeNull();
    expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled();
  });

  it("saves a description alone", async () => {
    const action = saved();
    const { user } = renderWithTheme(<SettingsSection setup={setup} action={action} />);
    await user.type(screen.getByLabelText("Description (optional)"), "Rules: **first to 2**");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1", description: "Rules: **first to 2**" });
  });

  it("clears the description by emptying the field", async () => {
    const action = saved();
    const { user } = renderWithTheme(
      <SettingsSection setup={{ ...setup, description: "Old text" }} action={action} />,
    );
    expect(screen.getByLabelText("Description (optional)")).toHaveValue("Old text");
    await user.clear(screen.getByLabelText("Description (optional)"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1", description: "" });
  });

  it("keeps the description editable once the Tournament has started and is Published", async () => {
    const action = saved();
    const { user } = renderWithTheme(
      <SettingsSection setup={{ ...setup, status: "STARTED", published: true }} action={action} />,
    );
    const field = screen.getByLabelText("Description (optional)");
    expect(field).toBeEnabled();
    await user.type(field, "Stream info");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(action).toHaveBeenCalledWith({ tournamentId: "t1", description: "Stream info" });
  });

  it("moves to the new address after the slug changes", async () => {
    const action = vi.fn(async () => ({ ok: true as const, value: { slug: "weekly-13" } }));
    const { user } = renderWithTheme(<SettingsSection setup={setup} action={action} />);
    await user.clear(screen.getByLabelText("Slug"));
    await user.type(screen.getByLabelText("Slug"), "weekly-13");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(replace).toHaveBeenCalledWith("/t/weekly-13/manage?setup");
  });

  it("can't edit the slug once Published", () => {
    renderWithTheme(<SettingsSection setup={{ ...setup, published: true }} action={saved()} />);
    expect(screen.getByLabelText("Slug")).toBeDisabled();
    expect(screen.getByLabelText("Name")).toBeEnabled();
  });

  it("says why the slug is locked once an Unpublished Tournament has started", () => {
    renderWithTheme(
      <SettingsSection setup={{ ...setup, status: "STARTED", published: false }} action={saved()} />,
    );
    expect(screen.getByLabelText("Slug")).toBeDisabled();
    expect(screen.getByText(/It's locked now the Tournament has started\./)).toBeInTheDocument();
    expect(screen.queryByText(/until you publish/)).not.toBeInTheDocument();
  });

  it("is locked once the Tournament has started", () => {
    renderWithTheme(
      <SettingsSection setup={{ ...setup, status: "STARTED", published: true }} action={saved()} />,
    );
    expect(screen.getByLabelText("Name")).toBeDisabled();
    expect(screen.getByLabelText("Format")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    expect(screen.getByLabelText("Name Rounds from")).toBeEnabled();
  });

  it("saves Name Rounds from on its own once the Tournament has started", async () => {
    const action = saved();
    const { user } = renderWithTheme(
      <SettingsSection setup={{ ...setup, status: "STARTED", published: true }} action={action} />,
    );
    expect(screen.getByLabelText("Name Rounds from")).toHaveValue("TOP_8");
    await user.selectOptions(screen.getByLabelText("Name Rounds from"), "TOP_16");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(action).toHaveBeenCalledWith({
      tournamentId: "t1",
      nameRoundsFrom: "TOP_16",
    });
  });

  it("keeps the input and offers the suggestion when the slug is taken", async () => {
    const action = vi.fn(async () => ({
      ok: false as const,
      error: {
        kind: "SlugTakenError" as const,
        rule: "SLUG_TAKEN" as const,
        slug: "weekly",
        suggestion: "weekly-2",
        entity: "Tournament" as const,
      },
    }));
    const { user } = renderWithTheme(<SettingsSection setup={setup} action={action} />, {
      colorScheme: "dark",
    });
    await user.clear(screen.getByLabelText("Slug"));
    await user.type(screen.getByLabelText("Slug"), "weekly");
    await user.click(screen.getByRole("button", { name: "Save settings" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/already uses "weekly"/);
    expect(screen.getByLabelText("Slug")).toHaveValue("weekly");
    await user.click(screen.getByRole("button", { name: 'Use "weekly-2"' }));
    expect(screen.getByLabelText("Slug")).toHaveValue("weekly-2");
  });
});
