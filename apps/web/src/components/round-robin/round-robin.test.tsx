import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { roundRobinData, played } from "./fixtures";
import { MatchGrid } from "./match-grid";
import { matchBetween, poolModels, poolRounds, type RoundRobinData, type RoundRobinMatch } from "./model";
import { RoundRobinPool } from "./round-robin-pool";
import { Standings } from "./standings";
import { ROUND_ROBIN_VIEW_KEY } from "./view-choice";

const data = roundRobinData;

const participantsOf = (d: RoundRobinData) => new Map(d.participants.map((p) => [p.seed, p]));

beforeEach(() => localStorage.clear());

describe("Standings", () => {
  // A beat B, B beat C, C beat A: all level on one Match won each.
  const cycle = data(3, [played(1, 2, 1), played(2, 3, 1), played(3, 1, 0)]);

  it("says which Tie-breaker placed Participants who are level, and none for the rest", () => {
    const pool = poolModels(cycle)[0]!;
    renderWithTheme(
      <Standings
        rows={pool.standings}
        participants={participantsOf(cycle)}
        label="Pool 1"
        complete
        started
        anyPlayed
      />,
    );
    const rows = screen.getAllByRole("row").slice(1);
    // Everyone won one and lost one: head-to-head is a three-way cycle, Game difference separates them.
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(within(row).getByText(/^by /)).toBeInTheDocument();
    expect(screen.getByText("Standings")).toBeInTheDocument();
    expect(screen.queryByText("Standings so far")).not.toBeInTheDocument();
  });

  it("gives no note to a Participant nobody is level with", () => {
    const d = data(3, [played(1, 2), played(1, 3), played(2, 3)]);
    renderWithTheme(
      <Standings
        rows={poolModels(d)[0]!.standings}
        participants={participantsOf(d)}
        label="Pool 1"
        complete
        started
        anyPlayed
      />,
    );
    expect(screen.queryByText(/^by /)).not.toBeInTheDocument();
  });

  it("names the Tie-breaker in words", () => {
    // A and B both beat C, and split their Match with a Seed 1 win: level on 2 → head-to-head.
    const d = data(3, [played(1, 2), played(1, 3), played(2, 3)]);
    const rows = poolModels(d)[0]!.standings;
    renderWithTheme(
      <Standings
        rows={rows.map((r) => ({ ...r, tied: true, decidedBy: "headToHead" as const }))}
        participants={participantsOf(d)}
        label="Pool 1"
        complete
        started
        anyPlayed
      />,
    );
    expect(screen.getAllByText("by head-to-head")).toHaveLength(3);
  });

  it("says so far until the Pool completes, and tags a Participant DQ'd from the Tournament", () => {
    const d = data(3, [played(1, 2)], { stage: { dqFromTournament: [3] } });
    renderWithTheme(
      <Standings
        rows={poolModels(d)[0]!.standings}
        participants={participantsOf(d)}
        label="Pool 1"
        complete={false}
        started
        anyPlayed
      />,
    );
    expect(screen.getByText("Standings so far")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Cedar/ })).getByText("DQ'd")).toBeInTheDocument();
    // DQ'd goes below everyone.
    expect(screen.getAllByRole("row").at(-1)).toHaveTextContent("Cedar");
  });

  it("shows no notes before any Match is played", () => {
    const d = data(3, []);
    renderWithTheme(
      <Standings
        rows={poolModels(d)[0]!.standings}
        participants={participantsOf(d)}
        label="Pool 1"
        complete={false}
        started
        anyPlayed={false}
      />,
    );
    expect(screen.queryByText(/^by /)).not.toBeInTheDocument();
  });

  it("marks Qualifiers with where they go once the Pool completes, but not a DQ'd one", () => {
    // Seed 3 is DQ'd from the Tournament: their Matches complete as DQ losses.
    const d = data(3, [played(1, 2)], { stage: { qualifiersPerPool: 2, dqFromTournament: [3] }, cut: 4 });
    const rows = poolModels(d)[0]!.standings;
    renderWithTheme(
      <Standings
        rows={rows}
        participants={participantsOf(d)}
        label="Pool 1"
        complete
        started
        anyPlayed
        qualifiers={{ perPool: 2, cut: 4 }}
      />,
    );
    expect(within(screen.getByRole("row", { name: /Alder/ })).getByText("→ Top 4")).toBeInTheDocument();
    expect(within(screen.getByRole("row", { name: /Birch/ })).getByText("→ Top 4")).toBeInTheDocument();
    // Cedar is DQ'd from the Tournament: last, and never a Qualifier.
    expect(within(screen.getByRole("row", { name: /Cedar/ })).queryByText("→ Top 4")).toBeNull();
  });

  it("draws projected Standings in the projected style, labelled", () => {
    const d = data(3, []);
    const { container } = renderWithTheme(
      <Standings
        rows={poolModels(d)[0]!.projectedStandings}
        participants={participantsOf(d)}
        label="Pool 1"
        complete={false}
        started
        anyPlayed={false}
        projected
      />,
    );
    expect(screen.getByText("Projected standings")).toBeInTheDocument();
    expect(container.querySelector("[data-projected]")).not.toBeNull();
  });
});

describe("MatchGrid", () => {
  const d = data(4, [played(1, 2, 1), [3, 1, { outcome: "dq", dq: 1 }]], {
    inProgress: [[2, 4]],
  });
  const pool = poolModels(d)[0]!;

  it("shows each Match from the row's side: Score, DQ, on now, empty", () => {
    renderWithTheme(<MatchGrid pool={pool} participants={participantsOf(d)} label="Pool 1" />);
    const cell = (row: string, col: string) =>
      screen.getByText(new RegExp(`^${row} vs ${col}, Round \\d`)).closest("td")!;
    expect(cell("Alder", "Birch")).toHaveTextContent("2–1");
    expect(cell("Birch", "Alder")).toHaveTextContent("1–2");
    expect(cell("Alder", "Cedar")).toHaveTextContent("DQ");
    expect(cell("Cedar", "Alder")).toHaveTextContent("W by DQ");
    expect(cell("Birch", "Dogwood")).toHaveTextContent("on now");
    expect(cell("Cedar", "Dogwood")).toHaveTextContent(/^Cedar vs Dogwood, Round \d: not played/);
  });

  it("fills empty cells with the projection only when asked", () => {
    const { rerender } = renderWithTheme(
      <MatchGrid pool={pool} participants={participantsOf(d)} label="Pool 1" />,
    );
    const tone = (row: string, col: string) =>
      screen
        .getByText(new RegExp(`^${row} vs ${col}, Round \\d`))
        .closest("td")!
        .getAttribute("data-tone");
    expect(tone("Cedar", "Dogwood")).toBe("empty");
    rerender(<MatchGrid pool={pool} participants={participantsOf(d)} label="Pool 1" projected />);
    // The higher Seed (Cedar, 3) is projected to win; a decided Match never changes.
    expect(tone("Cedar", "Dogwood")).toBe("projectedWon");
    expect(tone("Dogwood", "Cedar")).toBe("projectedLost");
    expect(tone("Alder", "Birch")).toBe("won");
  });

  it("opens a Match from either of its cells, Completed ones included", async () => {
    const onMatchSelect = vi.fn();
    const { user } = renderWithTheme(
      <MatchGrid pool={pool} participants={participantsOf(d)} label="Pool 1" onMatchSelect={onMatchSelect} />,
    );
    await user.click(screen.getByRole("button", { name: /^Birch vs Alder, Round \d: lost 1–2/ }));
    expect(onMatchSelect).toHaveBeenCalledWith(expect.objectContaining({ participantA: 1, participantB: 2 }));
    // The diagonal and read-only grids have no buttons.
  });

  it("is read-only without onMatchSelect, and marks Provisional Matches", () => {
    const m = matchBetween(pool.matches, 3, 4)!;
    const key = `${m.position.pool}:${m.position.round}:${m.position.position}`;
    renderWithTheme(
      <MatchGrid pool={pool} participants={participantsOf(d)} label="Pool 1" provisional={new Set([key])} />,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getAllByText("not sent")).toHaveLength(2);
  });
});

describe("By Round", () => {
  it("lists every Round of an odd Pool with who sits out", () => {
    const d = data(5, []);
    const rounds = poolRounds(poolModels(d)[0]!);
    expect(rounds).toHaveLength(5);
    expect(rounds.every((r) => r.sitsOut !== null && r.matches.length === 2)).toBe(true);
  });

  it("draws Rounds with Scores, and is remembered on the device", async () => {
    const d = data(4, [played(1, 2, 1)], { inProgress: [[3, 4]] });
    const { user } = renderWithTheme(<RoundRobinPool data={d} pool={1} label="Pool 1" />);
    expect(screen.getByTestId("match-grid")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "By Round" }));
    expect(localStorage.getItem(ROUND_ROBIN_VIEW_KEY)).toBe("rounds");
    const list = screen.getByTestId("by-round");
    expect(within(list).getAllByRole("heading", { level: 4 })).toHaveLength(3);
    expect(within(list).getByRole("group", { name: /Alder vs Birch, completed/ })).toHaveTextContent("2");
    expect(within(list).getByText("on now")).toBeInTheDocument();
  });

  it("Show projected results marks projected winners and Standings", async () => {
    localStorage.setItem(ROUND_ROBIN_VIEW_KEY, "rounds");
    const d = data(3, []);
    const { user } = renderWithTheme(<RoundRobinPool data={d} pool={1} label="Pool 1" />);
    expect(screen.queryByText("Projected standings")).not.toBeInTheDocument();
    await user.click(screen.getByRole("checkbox", { name: "Show projected results" }));
    expect(screen.getByText("Projected standings")).toBeInTheDocument();
    expect(screen.getAllByText("projected winner").length).toBe(3);
  });

  it("opens a Match on tap for staff", async () => {
    localStorage.setItem(ROUND_ROBIN_VIEW_KEY, "rounds");
    const onMatchSelect = vi.fn();
    const d = data(3, [played(1, 2)]);
    const { user } = renderWithTheme(
      <RoundRobinPool data={d} pool={1} label="Pool 1" onMatchSelect={onMatchSelect} />,
    );
    await user.click(screen.getByRole("button", { name: /Alder vs Birch, completed/ }));
    expect(onMatchSelect).toHaveBeenCalledTimes(1);
  });

  it("before the Stage starts draws the schedule from the Seeds, with nothing selectable", () => {
    const d = { ...data(3, []), matches: [] as RoundRobinMatch[] };
    renderWithTheme(<RoundRobinPool data={d} pool={1} label="Pool 1" onMatchSelect={vi.fn()} />);
    expect(screen.getByText("In Seed order until the Stage starts")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /vs/ })).not.toBeInTheDocument();
  });
});
