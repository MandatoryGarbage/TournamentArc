import { describe, expect, it } from "vitest";
import { bracketData, layoutFor, oneStage, Played, W } from "./fixtures";
import { bracketView, type NodeView } from "./view";

const matchNodes = (nodes: NodeView[]) => nodes.filter((n) => n.kind === "match");

describe("bracketView", () => {
  it("collapses Byes: no Match against one, no empty row, and the Participant enters their next Match", () => {
    const view = bracketView(bracketData(layoutFor("singleElimination", 6, oneStage())));
    expect(view.sides).toHaveLength(1);
    const [side] = view.sides;
    expect(side!.title).toBeNull();
    expect(side!.columns).toEqual(["Round 1", "Round 2", "Round 3"]);
    const nodes = matchNodes(side!.nodes);
    expect(nodes).toHaveLength(5);
    // Round 1 takes rows 0 and 1, with nothing drawn for the Byes.
    expect(nodes.map((n) => [n.key, n.row])).toEqual([
      ["winners:1:2", 0],
      ["winners:1:4", 1],
      ["winners:2:1", 0],
      ["winners:2:2", 1],
      ["winners:3:1", 0.5],
    ]);
    expect(side!.rowCount).toBe(2);
    // Seed 1 is in Winners Bracket Round 2 Match 1 from the start.
    const r2 = nodes.find((n) => n.key === "winners:2:1")!;
    expect(r2.kind === "match" && r2.entries[0].participant?.seed).toBe(1);
  });

  it("draws a line from each Match to the Match its winner moves to", () => {
    const view = bracketView(bracketData(layoutFor("singleElimination", 4, oneStage())));
    expect(view.sides[0]!.edges).toEqual([
      { from: "winners:1:1", to: "winners:2:1" },
      { from: "winners:1:2", to: "winners:2:1" },
    ]);
  });

  it("puts Grand Finals and the Reset slot at the end of the Winners Bracket, then the Losers Bracket", () => {
    const view = bracketView(bracketData(layoutFor("doubleElimination", 4, oneStage())));
    expect(view.sides.map((s) => [s.side, s.title])).toEqual([
      ["winners", "Winners Bracket"],
      ["losers", "Losers Bracket"],
    ]);
    expect(view.sides[0]!.columns).toEqual(["Round 1", "Round 2", "Grand Finals", "Grand Finals Reset"]);
    expect(view.sides[0]!.nodes.at(-1)!.kind).toBe("resetIfNeeded");
  });

  it("fills a Match in a later Stage from the results so far, before that Stage starts", () => {
    const layout = layoutFor("singleElimination", 4, [
      { cut: 2, pools: 1, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    const played = new Played(layout).start().win(W(1, 1), "B");
    const final = bracketView(played.data())
      .sides[0]!.nodes.filter((n) => n.kind === "match")
      .find((n) => n.key === "winners:2:1")!;
    expect(final.kind === "match" && final.status).toBeNull();
    expect(final.kind === "match" && final.entries.map((e) => e.participant?.seed ?? null)).toEqual([
      4,
      null,
    ]);
  });
});
