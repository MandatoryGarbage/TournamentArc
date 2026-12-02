import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SetupPage } from "@/server/setup-page";
import { renderWithTheme } from "@/test/render";
import { ParticipantsPanel, type ParticipantsActions } from "./participants-panel";

const setup: SetupPage = {
  tournamentId: "t1",
  name: "Weekly 12",
  slug: "weekly-12",
  title: { titleId: "title1", name: "Tekken 8" },
  titles: [{ titleId: "title1", name: "Tekken 8" }],
  format: "SINGLE_ELIMINATION",
  grandFinalsReset: false,
  nameRoundsFrom: "TOP_8",
  roundNames: {},
  rounds: [],
  status: "DRAFT",
  published: false,
  participants: [{ participantId: "pa1", playerId: "p1", entryName: "Alice", seed: null }],
  stages: [],
  staff: [],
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
        { playerId: "p2", name: "Bobby", isParticipant: false },
        { playerId: "p1", name: "Alice", isParticipant: true },
      ]),
    ),
    add: vi.fn(async () => ok({})),
    edit: vi.fn(async () => ok({})),
    remove: vi.fn(async () => ok({})),
    ...overrides,
  };
}

describe("ParticipantsPanel adding", () => {
  it("adds an existing Player picked from the type-ahead, Entry Name defaulting to their name", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByLabelText("Player"), "Bob");
    await user.click(await screen.findByRole("button", { name: "Bobby" }));
    expect(screen.getByLabelText("Entry Name")).toHaveValue("Bobby");
    await user.click(screen.getByRole("button", { name: "Add Participant" }));
    expect(actions.add).toHaveBeenCalledWith({
      slug: "weekly-12",
      tournamentId: "t1",
      player: { playerId: "p2" },
      entryName: "Bobby",
    });
    expect(await screen.findByText("Participant added")).toBeVisible();
    expect(screen.getByLabelText("Player")).toHaveValue("");
  });

  it("creates a new Player with the typed name and an edited Entry Name", async () => {
    const actions = fakeActions();
    const { user } = renderWithTheme(<ParticipantsPanel setup={setup} actions={actions} />);
    await user.type(screen.getByLabelText("Player"), "Zed");
    await user.click(await screen.findByRole("button", { name: /Create new Player "Zed"/ }));
    await user.clear(screen.getByLabelText("Entry Name"));
    await user.type(screen.getByLabelText("Entry Name"), "Zed | Team X");
    await user.click(screen.getByRole("button", { name: "Add Participant" }));
    expect(actions.add).toHaveBeenCalledWith({
      slug: "weekly-12",
      tournamentId: "t1",
      player: { name: "Zed" },
      entryName: "Zed | Team X",
    });
  });

  it("shows the reason when the Player is already a Participant and keeps the inputs", async () => {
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
    await user.type(screen.getByLabelText("Player"), "Ali");
    await user.click(await screen.findByRole("button", { name: /^Alices*Already a Participant/ }));
    await user.click(screen.getByRole("button", { name: "Add Participant" }));
    expect(await screen.findByText(/already a Participant in this Tournament/)).toBeVisible();
    expect(screen.getByLabelText("Entry Name")).toHaveValue("Alice");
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
    expect(screen.queryByLabelText("Player")).toBeNull();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Alice")).toBeVisible();
  });
});
