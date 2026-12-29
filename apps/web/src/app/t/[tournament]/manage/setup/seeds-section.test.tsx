import { fireEvent, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import type { SetupPage } from "@/server/setup-page";
import { SeedsSection } from "./seeds-section";

// The actions file is "use server" and reaches for the database; the tests pass their own.
vi.mock("./seeds-actions", () => ({ saveSeedsAction: vi.fn(), shuffleSeedsAction: vi.fn() }));

const names = ["Ann", "Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Hal"];

const setup: SetupPage = {
  tournamentId: "t1",
  name: "Weekly",
  slug: "weekly",
  description: null,
  eventSlug: null,
  schedule: null,
  title: { titleId: "x", name: "Tekken 8", defaultFirstTo: 3 },
  titles: [],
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
  participants: names.map((n, i) => ({
    participantId: `p${i + 1}`,
    playerId: `pl${i + 1}`,
    entryName: n,
    seed: i + 1,
  })),
  stages: [
    {
      stageId: "s1",
      number: 1,
      name: "Pools",
      slug: "pools",
      cut: 2,
      poolCount: 2,
      defaultFirstTo: 2,
      firstToOverrides: [],
      format: "SINGLE_ELIMINATION",
      qualifiersPerPool: null,
      tieBreakers: [],
    },
    {
      stageId: "s2",
      number: 2,
      name: "Finals",
      slug: "finals",
      cut: null,
      poolCount: 1,
      defaultFirstTo: 3,
      firstToOverrides: [],
      format: "SINGLE_ELIMINATION",
      qualifiersPerPool: null,
      tieBreakers: [],
    },
  ],
  staff: [],
  event: null,
  eventStaff: [],
  checklist: {
    participantCount: 8,
    seededCount: 8,
    stageCount: 2,
    blocked: [],
    warnings: [],
    hasEnoughParticipants: true,
    stagesValid: true,
    seedsComplete: true,
    ready: true,
  },
};

const ok = () => ({ ok: true as const, value: { participantIds: [] as string[] } });
const rows = () =>
  screen.getAllByRole("listitem").map((li) => within(li).getByText(/^[A-Z][a-z]+$/).textContent);
const poolOf = (name: string) =>
  within(screen.getByLabelText(`Seed for ${name}`).closest("li")!).getByText(/^Pool \d|No Pool/).textContent;

describe("SeedsSection", () => {
  it("lists Participants in Seed order with their Stage 1 Pool", () => {
    renderWithTheme(<SeedsSection setup={setup} />);
    expect(rows()).toEqual(names);
    // Seeds 1, 8, 4, 5 share Pool 1; 2, 7, 3, 6 share Pool 2.
    expect(["Ann", "Hal", "Di", "Ed"].map(poolOf)).toEqual(Array(4).fill("Pool 1"));
    expect(["Bo", "Gus", "Cy", "Flo"].map(poolOf)).toEqual(Array(4).fill("Pool 2"));
  });

  it("typing a Seed number moves the Participant, shifts the others and updates the Pool", async () => {
    const { user } = renderWithTheme(<SeedsSection setup={setup} />);
    const input = screen.getByLabelText("Seed for Hal");
    await user.clear(input);
    await user.type(input, "2{Enter}");
    expect(rows()).toEqual(["Ann", "Hal", "Bo", "Cy", "Di", "Ed", "Flo", "Gus"]);
    expect(poolOf("Hal")).toBe("Pool 2");
    expect(screen.getByLabelText("Seed for Hal")).toHaveValue(2);
  });

  it("reorders with the keyboard using the move buttons", async () => {
    const { user } = renderWithTheme(<SeedsSection setup={setup} />);
    screen.getByRole("button", { name: "Move Cy up" }).focus();
    await user.keyboard("{Enter}");
    expect(rows().slice(0, 3)).toEqual(["Ann", "Cy", "Bo"]);
    await user.click(screen.getByRole("button", { name: "Move Ann down" }));
    expect(rows().slice(0, 3)).toEqual(["Cy", "Ann", "Bo"]);
    expect(screen.getByRole("button", { name: "Move Cy up" })).toBeDisabled();
  });

  it("reorders by dragging", () => {
    renderWithTheme(<SeedsSection setup={setup} />);
    const [first, , third] = screen.getAllByRole("listitem");
    fireEvent.dragStart(first!);
    fireEvent.dragOver(third!);
    fireEvent.drop(third!);
    expect(rows().slice(0, 3)).toEqual(["Bo", "Cy", "Ann"]);
  });

  it("saves the full order, and only shows it as saved once the server confirms", async () => {
    const save = vi.fn(async () => ok());
    const { user } = renderWithTheme(<SeedsSection setup={setup} save={save} />);
    expect(screen.getByRole("button", { name: "Save Seeds" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Move Bo up" }));
    await user.click(screen.getByRole("button", { name: "Save Seeds" }));
    expect(save).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      participantIds: ["p2", "p1", "p3", "p4", "p5", "p6", "p7", "p8"],
    });
    expect(screen.getByRole("status")).toHaveTextContent("Seeds saved");
  });

  it("lets a gap in the saved Seeds be closed by saving the same order", async () => {
    const save = vi.fn(async () => ok());
    const gapped = setup.participants.map((p, i) => ({ ...p, seed: i === 0 ? 1 : i + 2 }));
    const { user } = renderWithTheme(<SeedsSection setup={{ ...setup, participants: gapped }} save={save} />);
    expect(screen.getByText(/The Seeds have a gap/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Save Seeds" }));

    expect(save).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      participantIds: setup.participants.map((p) => p.participantId),
    });
  });

  it("keeps the order and offers Retry when saving fails", async () => {
    const save = vi.fn(async () => ({
      ok: false as const,
      error: { kind: "TimeoutError" as const },
    }));
    const { user } = renderWithTheme(<SeedsSection setup={setup} save={save} />);
    await user.click(screen.getByRole("button", { name: "Move Bo up" }));
    await user.click(screen.getByRole("button", { name: "Save Seeds" }));
    expect(rows().slice(0, 2)).toEqual(["Bo", "Ann"]);
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
  });

  it("shuffles through the server", async () => {
    const shuffle = vi.fn(async () => ok());
    const { user } = renderWithTheme(<SeedsSection setup={setup} shuffle={shuffle} />);
    await user.click(screen.getByRole("button", { name: "Shuffle" }));
    expect(shuffle).toHaveBeenCalledWith({ tournamentId: "t1", slug: "weekly" });
  });

  it("has no Pools to show while the Stages are blocked", () => {
    renderWithTheme(<SeedsSection setup={{ ...setup, stages: [] }} />);
    expect(screen.getByText(/Pools show once the Stages are valid/)).toBeVisible();
    expect(poolOf("Ann")).toBe("No Pool yet");
  });

  it("can't be changed once Started", () => {
    renderWithTheme(<SeedsSection setup={{ ...setup, status: "STARTED" }} />);
    expect(screen.getByLabelText("Seed for Ann")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Bo up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Shuffle" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save Seeds" })).toBeDisabled();
    expect(screen.getAllByRole("listitem")[0]).toHaveAttribute("draggable", "false");
  });
});

describe("SeedsSection in a round robin Tournament", () => {
  const roundRobin = (poolCount: number, count = 7): SetupPage => ({
    ...setup,
    formatChain: poolCount === 1 ? ["ROUND_ROBIN"] : ["ROUND_ROBIN", "SINGLE_ELIMINATION"],
    preset: poolCount === 1 ? "ROUND_ROBIN" : "ROUND_ROBIN_SINGLE_ELIMINATION",
    bracketFormat: poolCount === 1 ? null : "SINGLE_ELIMINATION",
    participants: setup.participants.slice(0, count),
    stages: [
      {
        ...setup.stages[0]!,
        format: "ROUND_ROBIN",
        cut: poolCount === 1 ? null : poolCount * 2,
        poolCount,
        qualifiersPerPool: poolCount === 1 ? null : 2,
        tieBreakers: ["HEAD_TO_HEAD", "GAME_DIFFERENCE", "GAMES_WON"],
      },
    ],
  });

  it("shows the Pool the snake puts each Participant in, Pool 1 for everyone in a round robin-only one", () => {
    renderWithTheme(<SeedsSection setup={roundRobin(1)} />);

    expect(names.slice(0, 7).map(poolOf)).toEqual(Array(7).fill("Pool 1"));
  });

  it("snakes into several Pools, the larger ones first: 7 in 2 Pools is Seeds 1, 4, 5, 7 and 2, 3, 6", () => {
    renderWithTheme(<SeedsSection setup={roundRobin(2)} />);

    expect(["Ann", "Di", "Ed", "Gus"].map(poolOf)).toEqual(Array(4).fill("Pool 1"));
    expect(["Bo", "Cy", "Flo"].map(poolOf)).toEqual(Array(3).fill("Pool 2"));
  });

  it("updates the Pool as Seeds change", async () => {
    const { user } = renderWithTheme(<SeedsSection setup={roundRobin(2)} />);
    expect(poolOf("Gus")).toBe("Pool 1");

    // Seed 7 moves to Seed 2: Pool 2, as the Seed 2 slot is.
    const input = screen.getByLabelText("Seed for Gus");
    await user.clear(input);
    await user.type(input, "2{Enter}");

    expect(rows()).toEqual(["Ann", "Gus", "Bo", "Cy", "Di", "Ed", "Flo"]);
    expect(poolOf("Gus")).toBe("Pool 2");
    // Everyone below moved down a Seed, so the Pools of the others moved too.
    expect(poolOf("Bo")).toBe("Pool 2");
    expect(poolOf("Cy")).toBe("Pool 1");
    expect(poolOf("Flo")).toBe("Pool 1");
  });
});
