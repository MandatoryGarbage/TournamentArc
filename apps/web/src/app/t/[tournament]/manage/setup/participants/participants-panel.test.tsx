import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SetupPage } from "@/server/setup-page";
import { renderWithTheme } from "@/test/render";
import { ParticipantsPanel, type ParticipantsActions } from "./participants-panel";

const setup: SetupPage = {
  tournamentId: "t1",
  name: "Weekly 12",
  slug: "weekly-12",
  description: null,
  eventSlug: null,
  schedule: null,
  title: { titleId: "title1", name: "Tekken 8", defaultFirstTo: 3 },
  titles: [{ titleId: "title1", name: "Tekken 8" }],
  formatChain: ["SINGLE_ELIMINATION"],
  preset: "SINGLE_ELIMINATION",
  bracketFormat: "SINGLE_ELIMINATION",
  grandFinalsReset: false,
  nameRoundsFrom: "TOP_8",
  roundNames: {},
  rounds: [],
  brackets: [],
  status: "DRAFT",
  published: false,
  resultCount: 0,
  checkIn: { enabled: false, open: false, checkedInCount: 0, notCheckedInCount: 0 },
  registrationOpen: false,
  participants: [{ participantId: "pa1", playerId: "p1", entryName: "Alice", seed: null }],
  stages: [],
  staff: [],
  event: null,
  eventStaff: [],
  checklist: {
    participantCount: 1,
    seededCount: 0,
    stageCount: 0,
    blocked: [],
    warnings: [],
    hasEnoughParticipants: false,
    stagesValid: false,
    seedsComplete: false,
    ready: false,
  },
};

const ok = <T,>(value: T) => ({ ok: true as const, value });

function fakeActions(overrides: Partial<ParticipantsActions> = {}): ParticipantsActions {
  return {
    search: vi.fn(async () =>
      ok([
        { playerId: "p2", name: "Bobby", isParticipant: false, eventEntryCount: null, eventLimit: null },
        { playerId: "p1", name: "Alice", isParticipant: true, eventEntryCount: null, eventLimit: null },
      ]),
    ),
    add: vi.fn(async () => ok({})),
    edit: vi.fn(async () => ok({})),
    remove: vi.fn(async () => ok({})),
    ...overrides,
  };
}

describe("ParticipantsPanel adding over an Event's limit", () => {
  it("warns how many Tournaments the Player is already in, and still adds them", async () => {
    const actions = fakeActions({
      search: vi.fn(async () =>
        ok([
          { playerId: "p2", name: "Bobby", isParticipant: false, eventEntryCount: 3, eventLimit: 3 },
          { playerId: "p3", name: "Bobo", isParticipant: false, eventEntryCount: 1, eventLimit: 3 },
        ]),
      ),
    });
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByRole("combobox", { name: "Player" }), "Bob");

    const warned = await screen.findByRole("option", { name: /^Bobby/ });
    expect(warned).toHaveTextContent(
      "Already in 3 of this Event's Tournaments (limit 3). Adding goes over the limit.",
    );
    expect(screen.getByRole("option", { name: /^Bobo/ })).not.toHaveTextContent("limit");

    await user.click(warned);
    expect(actions.add).toHaveBeenCalledWith(expect.objectContaining({ player: { playerId: "p2" } }));
  });
});

describe("ParticipantsPanel adding", () => {
  it("adds an existing Player in one step when picked, Entry Name being their name", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByRole("combobox", { name: "Player" }), "Bob");
    await user.click(await screen.findByRole("option", { name: "Bobby" }));
    expect(actions.add).toHaveBeenCalledWith({
      slug: "weekly-12",
      tournamentId: "t1",
      player: { playerId: "p2" },
      entryName: "Bobby",
    });
    expect(await screen.findByText("Participant added")).toBeVisible();
    expect(screen.queryByLabelText("Entry Name")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add Participant" })).toBeNull();
  });

  it("creates a new Player and Participant in one step", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByRole("combobox", { name: "Player" }), "Zed");
    await user.click(await screen.findByRole("option", { name: /Create new Player "Zed"/ }));
    expect(actions.add).toHaveBeenCalledWith({
      slug: "weekly-12",
      tournamentId: "t1",
      player: { name: "Zed" },
      entryName: "Zed",
    });
  });

  it("adds the highlighted result on Enter, clears the input and keeps focus", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    const input = screen.getByRole("combobox", { name: "Player" });
    await user.type(input, "Zed");
    await waitFor(() =>
      expect(screen.getByRole("option", { name: /Create new Player "Zed"/ })).toHaveAttribute(
        "aria-selected",
        "true",
      ),
    );
    await user.keyboard("{Enter}");
    expect(actions.add).toHaveBeenCalledWith(
      expect.objectContaining({ player: { name: "Zed" }, entryName: "Zed" }),
    );
    await screen.findByText("Participant added");
    expect(input).toHaveValue("");
    expect(input).toHaveFocus();
  });

  it("starts on an exact match and moves with the arrow keys, skipping disabled results", async () => {
    const actions = fakeActions({
      search: vi.fn(async () =>
        ok([
          { playerId: "p1", name: "Bob", isParticipant: true, eventEntryCount: null, eventLimit: null },
          { playerId: "p2", name: "Bobby", isParticipant: false, eventEntryCount: null, eventLimit: null },
          { playerId: "p3", name: "Bobo", isParticipant: false, eventEntryCount: null, eventLimit: null },
        ]),
      ),
    });
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    const input = screen.getByRole("combobox", { name: "Player" });
    await user.type(input, "Bobby");
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "Bobby" })).toHaveAttribute("aria-selected", "true"),
    );
    expect(input).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { name: "Bobby" }).id);
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Bobo" })).toHaveAttribute("aria-selected", "true");
    // An exact match exists, so there is no Create option. Wraps past the disabled "Bob".
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Bobby" })).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowUp}");
    expect(screen.getByRole("option", { name: "Bobo" })).toHaveAttribute("aria-selected", "true");
  });

  it("does not add an Already a Participant result", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByRole("combobox", { name: "Player" }), "Alice");
    const option = await screen.findByRole("option", { name: /^Alice\s*Already a Participant/ });
    expect(option).toHaveAttribute("aria-disabled", "true");
    await user.click(option);
    await user.keyboard("{Enter}");
    expect(actions.add).not.toHaveBeenCalled();
  });

  it("shows the reason for a failed add and keeps the typed name", async () => {
    const actions = fakeActions({
      add: vi.fn(async () => ({
        ok: false as const,
        error: {
          kind: "RuleViolationError" as const,
          rule: "PLAYER_ALREADY_PARTICIPANT" as const,
          message: "This Player is already a Participant in this Tournament",
        },
      })),
    });
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    const input = screen.getByRole("combobox", { name: "Player" });
    await user.type(input, "Bob");
    await user.click(await screen.findByRole("option", { name: "Bobby" }));
    expect(await screen.findByText(/already a Participant in this Tournament/)).toBeVisible();
    expect(input).toHaveValue("Bob");
  });

  it("offers Retry after a failed add, which sends the same Participant again", async () => {
    const add = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, error: { kind: "NetworkError" as const } })
      .mockResolvedValue(ok({}));
    const actions = fakeActions({ add });
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByRole("combobox", { name: "Player" }), "Zed");
    await user.click(await screen.findByRole("option", { name: /Create new Player/ }));
    await user.click(await screen.findByRole("button", { name: /Retry/ }));
    expect(add).toHaveBeenCalledTimes(2);
    expect(add).toHaveBeenLastCalledWith(
      expect.objectContaining({ player: { name: "Zed" }, entryName: "Zed" }),
    );
    expect(await screen.findByText("Participant added")).toBeVisible();
  });
});

describe("ParticipantsPanel editing and removing", () => {
  it("edits an Entry Name", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    const field = screen.getByLabelText("Entry Name of Alice");
    await user.clear(field);
    await user.type(field, "Alice | TeamA");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(actions.edit).toHaveBeenCalledWith({
      slug: "weekly-12",
      tournamentId: "t1",
      participantId: "pa1",
      entryName: "Alice | TeamA",
    });
  });

  it("removes a Participant after a confirmation", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.click(screen.getByRole("button", { name: "Remove Alice" }));
    expect(actions.remove).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Confirm remove" }));
    expect(actions.remove).toHaveBeenCalledWith({
      slug: "weekly-12",
      tournamentId: "t1",
      participantId: "pa1",
    });
  });

  it("offers no adding, editing or removing once the Tournament has started", () => {
    renderWithTheme(<ParticipantsPanel setup={{ ...setup, status: "STARTED" }} actions={fakeActions()} />);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Alice")).toBeVisible();
  });
});
