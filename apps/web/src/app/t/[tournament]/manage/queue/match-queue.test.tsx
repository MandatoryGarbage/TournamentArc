import type { MatchQueueRow } from "@tournamentarc/shared";
import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/operations/result";
import { renderWithTheme } from "@/test/render";
import { selectedGames, tapGames } from "@/test/score-input";
import { MatchQueue, POOL_FILTER_KEY } from "./match-queue";

const actions = vi.hoisted(() => ({
  call: vi.fn(),
  uncall: vi.fn(),
  report: vi.fn(),
}));
vi.mock("./actions", () => ({
  callMatchAction: actions.call,
  uncallMatchAction: actions.uncall,
  reportResultAction: actions.report,
}));

const ok: ActionResult<void> = { ok: true, value: undefined };
const NOW = Date.parse("2026-12-01T12:00:00Z");

function row(overrides: Partial<MatchQueueRow> & { matchId: string }): MatchQueueRow {
  return {
    version: 1,
    status: "READY",
    calledAt: null,
    stageId: "s1",
    stageName: "Pools",
    poolId: "p1",
    poolNumber: 1,
    poolLabel: null,
    side: "WINNERS",
    round: 1,
    roundName: "Round 1",
    position: 1,
    firstTo: 3,
    participantA: { participantId: "a", entryName: "Alice", seed: 1 },
    participantB: { participantId: "b", entryName: "Bob", seed: 2 },
    busyParticipantIds: [],
    ...overrides,
  };
}

function renderQueue(rows: MatchQueueRow[], props: Partial<Parameters<typeof MatchQueue>[0]> = {}) {
  return renderWithTheme(
    <MatchQueue rows={rows} tournamentId="t1" slug="weekly" renderedAt={NOW} {...props} />,
  );
}

afterEach(() => vi.restoreAllMocks());

beforeEach(() => {
  actions.call.mockReset().mockResolvedValue(ok);
  actions.uncall.mockReset().mockResolvedValue(ok);
  actions.report.mockReset().mockResolvedValue(ok);
});

describe("the Match queue", () => {
  it("lists In Progress Matches first, with the time since called, then Ready ones", () => {
    renderQueue([
      row({ matchId: "m1", round: 1, participantA: { participantId: "c", entryName: "Cara", seed: 3 } }),
      row({
        matchId: "m2",
        status: "IN_PROGRESS",
        calledAt: new Date(NOW - 7 * 60_000),
        participantA: { participantId: "d", entryName: "Dan", seed: 4 },
      }),
    ]);

    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("Dan");
    expect(rows[0]).toHaveTextContent("Called 7 min ago");
    expect(rows[1]).toHaveTextContent("Cara");
  });

  it("marks a Participant who is playing another Match, and still lets the Match be called", async () => {
    const { user } = renderQueue([
      row({
        matchId: "m1",
        side: "ROUND_ROBIN",
        busyParticipantIds: ["b"],
        participantA: { participantId: "a", entryName: "Alice", seed: 1 },
        participantB: { participantId: "b", entryName: "Bob", seed: 2 },
      }),
      row({
        matchId: "m2",
        side: "ROUND_ROBIN",
        participantA: { participantId: "c", entryName: "Cara", seed: 3 },
      }),
    ]);

    const [marked, idle] = screen.getAllByRole("listitem");
    expect(marked).toHaveTextContent("Bob is playing");
    expect(marked).not.toHaveTextContent("Alice is playing");
    expect(idle).not.toHaveTextContent("is playing");
    await user.click(within(marked!).getByRole("button", { name: "Call" }));
    expect(actions.call).toHaveBeenCalled();
  });

  it("calls and uncalls a Match with one tap", async () => {
    const { user } = renderQueue([
      row({ matchId: "m1" }),
      row({ matchId: "m2", status: "IN_PROGRESS", calledAt: new Date(NOW) }),
    ]);

    await user.click(screen.getByRole("button", { name: "Call" }));
    expect(actions.call).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      matchId: "m1",
      version: 1,
    });
    await user.click(screen.getByRole("button", { name: "Uncall" }));
    expect(actions.uncall).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      matchId: "m2",
      version: 1,
    });
  });

  it("opens the Match panel through the hook", async () => {
    const onOpenMatchPanel = vi.fn();
    const { user } = renderQueue([row({ matchId: "m1" })], { onOpenMatchPanel });

    await user.click(screen.getByRole("button", { name: /Open Match panel/ }));

    expect(onOpenMatchPanel).toHaveBeenCalledWith("m1");
  });
});

describe("the Score input", () => {
  async function open(rows = [row({ matchId: "m1" })]) {
    const view = renderQueue(rows);
    await view.user.click(screen.getByRole("button", { name: "Alice vs Bob" }));
    return view;
  }
  it("shows the First To and refuses 2–1 in a First To 3", async () => {
    const { user } = await open();
    expect(screen.getByText("First To 3")).toBeVisible();

    await tapGames(user, "Alice", 2);
    await tapGames(user, "Bob", 1);

    expect(screen.getByRole("button", { name: "Submit Score" })).toBeDisabled();
  });

  it("allows 3–1 in two taps and reports it", async () => {
    const { user } = await open();

    await tapGames(user, "Alice", 3);
    await tapGames(user, "Bob", 1);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));

    expect(actions.report).toHaveBeenCalledWith({
      tournamentId: "t1",
      slug: "weekly",
      matchId: "m1",
      version: 1,
      scoreA: 3,
      scoreB: 1,
    });
    // Saved: the row collapses.
    expect(await screen.findByRole("button", { name: "Alice vs Bob", expanded: false })).toBeVisible();
  });

  it("reports a sweep from one tap on First To, but only on Submit", async () => {
    const { user } = await open();

    await tapGames(user, "Bob", 3);
    expect(selectedGames("Alice")).toBe(0);
    expect(actions.report).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Submit Score" }));

    expect(actions.report).toHaveBeenCalledWith(expect.objectContaining({ scoreA: 0, scoreB: 3 }));
  });

  it("keeps the entered Score when a save fails, and Retry sends it again", async () => {
    actions.report.mockResolvedValueOnce({ ok: false, error: { kind: "NetworkError" } });
    const { user } = await open();
    await tapGames(user, "Alice", 3);
    await tapGames(user, "Bob", 2);
    await user.click(screen.getByRole("button", { name: "Submit Score" }));

    const alert = await screen.findByRole("alert");
    expect(selectedGames("Alice")).toBe(3);
    expect(selectedGames("Bob")).toBe(2);

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    expect(actions.report).toHaveBeenCalledTimes(2);
    expect(actions.report).toHaveBeenLastCalledWith(expect.objectContaining({ scoreA: 3, scoreB: 2 }));
    expect(await screen.findByRole("button", { name: "Alice vs Bob", expanded: false })).toBeVisible();
  });
});

describe("the Pool filter", () => {
  const rows = [
    row({ matchId: "m1", poolId: "p1", participantA: { participantId: "a", entryName: "Alice", seed: 1 } }),
    row({
      matchId: "m2",
      poolId: "p2",
      poolNumber: 2,
      participantA: { participantId: "c", entryName: "Cara", seed: 3 },
    }),
  ];

  it("narrows the queue and survives a reload on the same device", async () => {
    const first = renderQueue(rows);
    await first.user.selectOptions(screen.getByRole("combobox", { name: "Pool" }), "p2");
    expect(screen.queryByText("Alice")).toBeNull();
    expect(screen.getByText("Cara")).toBeVisible();
    first.unmount();

    // A reload: the same page again, with the same localStorage.
    renderQueue(rows);

    expect(await screen.findByRole("combobox", { name: "Pool" })).toHaveValue("p2");
    expect(screen.queryByText("Alice")).toBeNull();
  });

  it("still works when storage is unavailable", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { user } = renderQueue(rows);

    await user.selectOptions(screen.getByRole("combobox", { name: "Pool" }), "p1");

    expect(screen.queryByText("Cara")).toBeNull();
  });

  it("shows everything when the remembered Pool has no Matches", async () => {
    localStorage.setItem(`${POOL_FILTER_KEY}weekly`, "gone");
    renderQueue(rows);

    expect(await screen.findByText("Cara")).toBeVisible();
    expect(screen.getByText("Alice")).toBeVisible();
  });
});
