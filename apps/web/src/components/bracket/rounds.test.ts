import { describe, expect, it } from "vitest";
import { bracketData, layoutFor, oneStage, Played, W } from "./fixtures";
import { roundPages, startingPage } from "./rounds";
import { bracketView } from "./view";

const se8 = () => layoutFor("singleElimination", 8, oneStage());

describe("roundPages", () => {
  it("makes one page per tree column, in the tree's order", () => {
    const [winners, losers] = bracketView(bracketData(layoutFor("doubleElimination", 4, oneStage()))).sides;
    expect(roundPages(winners!).map((p) => p.heading)).toEqual([
      "Round 1",
      "Round 2",
      "Grand Finals",
      "Grand Finals Reset",
    ]);
    expect(roundPages(losers!).map((p) => p.heading)).toEqual(["Round 1", "Round 2"]);
    expect(roundPages(winners!)[0]!.nodes.map((n) => n.key)).toEqual(["winners:1:1", "winners:1:2"]);
  });

  it("puts each column's boxes top to bottom", () => {
    const [side] = bracketView(bracketData(se8())).sides;
    const pages = roundPages(side!);
    for (const page of pages) {
      const rows = page.nodes.map((n) => n.row);
      expect(rows).toEqual([...rows].sort((a, b) => a - b));
    }
  });
});

describe("startingPage", () => {
  const pagesOf = (played: Played) => roundPages(bracketView(played.data()).sides[0]!);

  it("is the first page before anything is decided", () => {
    expect(startingPage(roundPages(bracketView(bracketData(se8())).sides[0]!))).toBe(0);
  });

  it("is the earliest page with a Match still to finish", () => {
    const played = new Played(se8()).start().win(W(1, 1), "A").win(W(1, 2), "A").win(W(1, 3), "A");
    expect(startingPage(pagesOf(played))).toBe(0);
    expect(startingPage(pagesOf(played.win(W(1, 4), "A")))).toBe(1);
  });

  it("is the last page once every Match is Completed", () => {
    const played = new Played(se8())
      .start()
      .win(W(1, 1), "A")
      .win(W(1, 2), "A")
      .win(W(1, 3), "A")
      .win(W(1, 4), "A")
      .win(W(2, 1), "A")
      .win(W(2, 2), "A")
      .win(W(3, 1), "A");
    expect(startingPage(pagesOf(played))).toBe(2);
  });

  it("is 0 for no pages", () => {
    expect(startingPage([])).toBe(0);
  });
});
