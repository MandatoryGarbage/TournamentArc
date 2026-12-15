import { screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { queuedPosition, seedIndex, toRoundRobinState } from "@/lib/offline/engine-state";
import { overlayRoundRobinMatches } from "@/lib/offline/overlay";
import { projectQueue } from "@/lib/offline/project";
import { aWins, makeRoundRobinSnapshot, queueReport, roundRobinRowOf } from "@/lib/offline/testing";
import { renderWithTheme } from "@/test/render";
import { matchKey, type RoundRobinData, type RoundRobinMatch } from "./model";
import { RoundRobinPool } from "./round-robin-pool";
import { ROUND_ROBIN_VIEW_KEY } from "./view-choice";

// Queued reports in a round robin Pool are drawn Provisional in the grid and By Round, never count
// in the Standings, and go away once confirmed (round-robin spec §4.6, ui-core §6.9).

const snapshot = makeRoundRobinSnapshot({ players: 4 });
const index = seedIndex(snapshot.seeds);
const poolNumber = new Map(snapshot.pools.map((p) => [p.id, p.number]));

/** The page's round robin data for the snapshot's server state, as a page read gives it. */
function pageData(rows = snapshot.matches): RoundRobinData {
  return {
    stage: snapshot.roundRobin!.stage,
    participants: snapshot.participants.map((p) => ({ seed: p.seed, entryName: p.entryName })),
    matches: rows.map((r): RoundRobinMatch => ({
      ...toRoundRobinState(r, poolNumber.get(r.poolId)!, index),
      matchId: r.id,
      version: r.version,
    })),
    cut: null,
  };
}

const row = roundRobinRowOf(snapshot.matches, 1, 2);
const queue = queueReport(snapshot, [], queuedPosition(row), aWins, "r1");
const projection = projectQueue(snapshot, queue);

beforeEach(() => localStorage.clear());

describe("overlayRoundRobinMatches", () => {
  it("is the page's own Matches when nothing is queued", () => {
    const data = pageData();
    const empty = projectQueue(snapshot, []);
    const overlay = overlayRoundRobinMatches(data.matches, snapshot, empty);
    expect(overlay.matches).toBe(data.matches);
    expect(overlay.provisional.size).toBe(0);
  });

  it("completes the reported Match as Provisional and leaves the others", () => {
    const data = pageData();
    const overlay = overlayRoundRobinMatches(data.matches, snapshot, projection);
    const changed = overlay.matches.filter((m, i) => m !== data.matches[i]);
    expect(changed).toHaveLength(1);
    expect(changed[0]).toMatchObject({ matchId: row.id, status: "completed" });
    expect([...overlay.provisional]).toEqual([matchKey(changed[0]!.position)]);
  });
});

describe("drawing Queued reports", () => {
  const draw = (display: readonly RoundRobinMatch[], provisional: ReadonlySet<string>) =>
    renderWithTheme(
      <RoundRobinPool
        data={pageData()}
        pool={1}
        label="Pool 1"
        display={display}
        provisional={provisional}
      />,
    );
  const overlay = () => overlayRoundRobinMatches(pageData().matches, snapshot, projection);

  it("marks the grid cell Provisional, with the reported Score", () => {
    const o = overlay();
    draw(o.matches, o.provisional);
    const cell = screen.getByText(/^Player 1 vs Player 2, Round \d/).closest("td")!;
    expect(cell).toHaveAttribute("data-provisional", "true");
    expect(cell).toHaveTextContent("2–0");
    expect(within(cell).getByText("not sent")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-provisional]")).toHaveLength(2);
  });

  it("marks the By Round line Provisional", () => {
    localStorage.setItem(ROUND_ROBIN_VIEW_KEY, "rounds");
    const o = overlay();
    draw(o.matches, o.provisional);
    const line = screen.getByRole("group", { name: /Player 1 vs Player 2, decided, not sent/ });
    expect(line).toHaveAttribute("data-provisional", "true");
    expect(within(line).getByText("not sent")).toBeInTheDocument();
  });

  it("never changes the Standings", () => {
    const standings = () =>
      screen
        .getAllByRole("row")
        .filter((r) => r.hasAttribute("data-seed"))
        .map((r) => r.textContent);
    const plain = renderWithTheme(<RoundRobinPool data={pageData()} pool={1} label="Pool 1" />);
    const before = standings();
    plain.unmount();
    const o = overlay();
    draw(o.matches, o.provisional);
    expect(standings()).toEqual(before);
    expect(screen.getAllByRole("row").find((r) => r.getAttribute("data-seed") === "1")).toHaveTextContent(
      "0–0",
    );
  });

  it("clears once the server has confirmed it: no queue, no Provisional", () => {
    // The report was sent: the page now has the Match Completed and the queue is empty.
    const confirmed = snapshot.matches.map((m) =>
      m.id === row.id
        ? {
            ...m,
            status: "COMPLETED" as const,
            winnerId: m.participantAId,
            outcome: "PLAYED" as const,
            scoreA: 2,
            scoreB: 0,
            version: m.version + 1,
          }
        : m,
    );
    const data = pageData(confirmed);
    const after = overlayRoundRobinMatches(data.matches, snapshot, projectQueue(snapshot, []));
    expect(after.provisional.size).toBe(0);
    renderWithTheme(
      <RoundRobinPool
        data={data}
        pool={1}
        label="Pool 1"
        display={after.matches}
        provisional={after.provisional}
      />,
    );
    const cell = screen.getByText(/^Player 1 vs Player 2, Round \d/).closest("td")!;
    expect(cell).not.toHaveAttribute("data-provisional");
    expect(cell).toHaveTextContent("2–0");
    // Now it counts.
    expect(screen.getAllByRole("row").find((r) => r.getAttribute("data-seed") === "1")).toHaveTextContent(
      "1–0",
    );
  });
});
