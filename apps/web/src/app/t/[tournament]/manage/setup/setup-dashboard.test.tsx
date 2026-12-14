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
  title: { titleId: "title2", name: "Tekken 8" },
  titles: [
    { titleId: "title1", name: "Street Fighter 6" },
    { titleId: "title2", name: "Tekken 8" },
  ],
  format: "DOUBLE_ELIMINATION",
  grandFinalsReset: true,
  nameRoundsFrom: "TOP_8",
  roundNames: {},
  rounds: [],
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
    expect(dialog).toHaveTextContent(/Results are paused until you Publish it again/);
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

describe("SettingsSection", () => {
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
