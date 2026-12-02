import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { Bracket } from "./bracket";
import { bracketData, GF, L, layoutFor, oneStage, Played, RESET, W } from "./fixtures";

/** Every drawn Match (a group named after its Match), or Match buttons when they're selectable. */
const matchBoxes = (role: "group" | "button" = "group") =>
  screen
    .queryAllByRole(role, { name: /^(Winners Bracket|Losers Bracket|Grand Finals)/ })
    .filter((el) => el.getAttribute("aria-label")!.includes(" vs "));

const match = (name: string, role: "group" | "button" = "group") =>
  screen.getByRole(role, { name: new RegExp(`^${name}:`) });

/** The row of a Match (or Qualifier slot) holding this Entry Name. */
const entry = (box: HTMLElement, entryName: string) =>
  within(box).getByText(entryName).closest<HTMLElement>('[data-slot="entry"]') ??
  within(box).getByText(entryName).parentElement!;

const pools = () =>
  layoutFor("doubleElimination", 16, [
    { cut: 8, pools: 2, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);

describe("Bracket", () => {
  describe("Single Elimination with Byes", () => {
    const layout = layoutFor("singleElimination", 6, oneStage());

    it("doesn't draw Byes as Matches: the Participant feeds straight into their next Match", () => {
      renderWithTheme(<Bracket {...bracketData(layout)} />);
      expect(matchBoxes()).toHaveLength(5);
      expect(screen.queryByText(/bye/i)).not.toBeInTheDocument();
      // Seeds 1 and 2 have Byes, so their first Match is in Round 2.
      expect(within(match("Winners Bracket Round 2 Match 1")).getByText("Alder")).toBeInTheDocument();
      expect(within(match("Winners Bracket Round 2 Match 2")).getByText("Birch")).toBeInTheDocument();
      expect(screen.queryByRole("group", { name: /Round 1 Match 1:/ })).not.toBeInTheDocument();
      // No Losers Bracket or Grand Finals in Single Elimination.
      expect(screen.queryByRole("heading", { name: "Losers Bracket" })).not.toBeInTheDocument();
      expect(screen.queryByText("Grand Finals")).not.toBeInTheDocument();
    });

    it("shows Entry Names, Seeds, Scores, the winner and 'on now'", () => {
      const played = new Played(layout).start().win(W(1, 2), "B", 1).call(W(1, 4));
      renderWithTheme(<Bracket {...played.data()} />);

      const decided = match("Winners Bracket Round 1 Match 2");
      // Seed 4 (Dogwood) vs Seed 5 (Elm); Elm won 2–1.
      expect(within(entry(decided, "Dogwood")).getByText("4")).toBeInTheDocument();
      expect(within(entry(decided, "Dogwood")).getByText("1")).toBeInTheDocument();
      expect(within(entry(decided, "Elm")).getByText("5")).toBeInTheDocument();
      expect(within(entry(decided, "Elm")).getByText("2")).toBeInTheDocument();
      expect(within(entry(decided, "Elm")).getByText("winner")).toBeInTheDocument();
      expect(within(entry(decided, "Dogwood")).queryByText("winner")).not.toBeInTheDocument();
      // The winner moves on to Round 2.
      expect(within(match("Winners Bracket Round 2 Match 1")).getByText("Elm")).toBeInTheDocument();

      expect(within(match("Winners Bracket Round 1 Match 4")).getByText("on now")).toBeInTheDocument();
      expect(screen.getAllByText("on now")).toHaveLength(1);
    });
  });

  describe("Double Elimination with Pools", () => {
    it("draws the whole Bracket: Winners Bracket, Losers Bracket and Grand Finals", () => {
      renderWithTheme(<Bracket {...bracketData(pools())} />);
      expect(screen.getByRole("heading", { name: "Winners Bracket" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name: "Losers Bracket" })).toBeInTheDocument();
      expect(match("Grand Finals")).toBeInTheDocument();
      // 15 Winners Bracket, 14 Losers Bracket and Grand Finals.
      expect(matchBoxes()).toHaveLength(30);
      expect(screen.queryByText(/^→/)).not.toBeInTheDocument();
    });

    it("draws a Pool's section ending in Qualifier slots, with no Matches from later Stages", () => {
      renderWithTheme(
        <Bracket
          {...bracketData(pools(), { stageNames: ["Pools", "Top 8"] })}
          section={{ kind: "pool", stage: 1, pool: 1 }}
          label="Pool 1"
        />,
      );
      const drawing = screen.getByRole("region", { name: "Pool 1" });
      expect(drawing).toBeInTheDocument();
      // Pool 1 holds Winners Bracket Round 1 Matches 1–4 and Round 2 Matches 1–2, and Losers
      // Bracket Rounds 1 and 2 Matches 1–2.
      expect(matchBoxes().map((el) => el.getAttribute("aria-label")!.split(":")[0])).toEqual([
        "Winners Bracket Round 1 Match 1",
        "Winners Bracket Round 1 Match 2",
        "Winners Bracket Round 1 Match 3",
        "Winners Bracket Round 1 Match 4",
        "Winners Bracket Round 2 Match 1",
        "Winners Bracket Round 2 Match 2",
        "Losers Bracket Round 1 Match 1",
        "Losers Bracket Round 1 Match 2",
        "Losers Bracket Round 2 Match 1",
        "Losers Bracket Round 2 Match 2",
      ]);
      expect(screen.queryByText("Grand Finals")).not.toBeInTheDocument();
      expect(screen.queryByText("Reset (if needed)")).not.toBeInTheDocument();
      expect(screen.queryByText("Round 3")).not.toBeInTheDocument();
      expect(screen.getAllByText("→ Top 8 (Winners Bracket)")).toHaveLength(2);
      expect(screen.getAllByText("→ Top 8 (Losers Bracket)")).toHaveLength(2);
      // Pool 2's Participants aren't in it.
      expect(screen.queryByText("Birch")).not.toBeInTheDocument();
    });

    it("fills in each Qualifier slot as the Qualifier becomes known", () => {
      const played = new Played(pools())
        .start()
        .win(W(1, 1), "A")
        .win(W(1, 2), "A")
        .win(W(2, 1), "A")
        .win(W(1, 3), "A")
        .win(W(1, 4), "A")
        .win(L(1, 1), "A");
      renderWithTheme(
        <Bracket {...played.data(["Pools", "Top 8"])} section={{ kind: "pool", stage: 1, pool: 1 }} />,
      );
      const slots = screen.getAllByRole("group", { name: "Qualifier → Top 8 (Winners Bracket)" });
      // Seed 1 (Alder) beat Seed 16 and Seed 8, so they're the first Qualifier from the Winners Bracket.
      expect(within(slots[0]!).getByText("Alder")).toBeInTheDocument();
      expect(within(slots[1]!).getByText("To be decided")).toBeInTheDocument();
      // The Losers Bracket Match the loser of Winners Bracket Round 2 drops into.
      expect(within(match("Losers Bracket Round 2 Match 2")).getByText("Hazel")).toBeInTheDocument();
    });

    it("names an unknown Qualifier slot's Stage 'Stage N' without Stage names", () => {
      renderWithTheme(<Bracket {...bracketData(pools())} section={{ kind: "pool", stage: 1, pool: 2 }} />);
      expect(screen.getAllByText("→ Stage 2 (Winners Bracket)")).toHaveLength(2);
    });

    it("draws the last Stage's Pool from its Qualifiers, ending in Grand Finals", () => {
      renderWithTheme(<Bracket {...bracketData(pools())} section={{ kind: "pool", stage: 2, pool: 1 }} />);
      expect(match("Grand Finals")).toBeInTheDocument();
      expect(screen.queryByText(/^→/)).not.toBeInTheDocument();
      expect(screen.queryByRole("group", { name: /Round 1 Match/ })).not.toBeInTheDocument();
      expect(screen.getAllByText("Qualifier").length).toBeGreaterThan(0);
    });
  });

  describe("Grand Finals Reset", () => {
    const layout = layoutFor("doubleElimination", 4, oneStage(3));
    const toGrandFinals = () =>
      new Played(layout)
        .start()
        .win(W(1, 1), "A")
        .win(W(1, 2), "A")
        .win(W(2, 1), "A")
        .win(L(1, 1), "A")
        .win(L(2, 1), "A");

    it("is a faded 'Reset (if needed)' slot while Grand Finals is undecided", () => {
      renderWithTheme(<Bracket {...toGrandFinals().data()} />);
      expect(screen.getByRole("note", { name: "Grand Finals Reset" })).toHaveTextContent("Reset (if needed)");
      expect(screen.queryByRole("group", { name: /^Grand Finals Reset:/ })).not.toBeInTheDocument();
    });

    it("is gone once the Winners Bracket Participant wins Grand Finals", () => {
      renderWithTheme(<Bracket {...toGrandFinals().win(GF, "A").data()} />);
      expect(screen.queryByText("Reset (if needed)")).not.toBeInTheDocument();
      expect(screen.queryByText("Grand Finals Reset")).not.toBeInTheDocument();
      expect(within(entry(match("Grand Finals"), "Alder")).getByText("winner")).toBeInTheDocument();
    });

    it("is drawn as a Match once the Losers Bracket Participant wins Grand Finals, and once played", () => {
      const played = toGrandFinals().win(GF, "B", 1);
      const { unmount } = renderWithTheme(<Bracket {...played.data()} />);
      expect(screen.queryByText("Reset (if needed)")).not.toBeInTheDocument();
      const reset = match("Grand Finals Reset");
      expect(within(reset).getByText("Alder")).toBeInTheDocument();
      expect(within(reset).getByText("Birch")).toBeInTheDocument();
      unmount();

      renderWithTheme(<Bracket {...played.win(RESET, "B", 1).data()} />);
      expect(within(entry(match("Grand Finals Reset"), "Birch")).getByText("winner")).toBeInTheDocument();
      expect(within(entry(match("Grand Finals Reset"), "Birch")).getByText("3")).toBeInTheDocument();
    });

    it("isn't drawn when Reset is off", () => {
      renderWithTheme(<Bracket {...bracketData(layout, { reset: false })} />);
      expect(screen.queryByText("Reset (if needed)")).not.toBeInTheDocument();
    });
  });

  describe("DQs", () => {
    it("shows 'DQ' in place of the DQ'd Participant's Score, with the winner marked", () => {
      const played = new Played(layoutFor("singleElimination", 4, oneStage())).start().dq(W(1, 1), "B");
      renderWithTheme(<Bracket {...played.data()} />);
      const box = match("Winners Bracket Round 1 Match 1");
      expect(within(entry(box, "Dogwood")).getByText("DQ")).toBeInTheDocument();
      expect(within(entry(box, "Alder")).queryByText("DQ")).not.toBeInTheDocument();
      expect(within(entry(box, "Alder")).getByText("winner")).toBeInTheDocument();
      // A DQ only decides that Match: no "DQ'd" tag.
      expect(screen.queryByText("DQ'd")).not.toBeInTheDocument();
    });

    it("tags a Participant DQ'd from the Tournament wherever their Entry Name appears", () => {
      const played = new Played(layoutFor("doubleElimination", 4, oneStage()))
        .start()
        .win(W(1, 1), "B")
        .win(W(1, 2), "A")
        .win(L(1, 1), "A")
        .dqFromTournament(4);
      renderWithTheme(<Bracket {...played.data()} />);
      // Dogwood beat Alder, then lost Winners Bracket Round 2 and Losers Bracket Round 2 by DQ.
      const appearances = screen.getAllByText("Dogwood");
      expect(appearances.length).toBeGreaterThanOrEqual(3);
      for (const name of appearances) {
        expect(within(name.parentElement!).getByText("DQ'd")).toBeInTheDocument();
      }
      expect(
        within(entry(match("Winners Bracket Round 1 Match 1"), "Dogwood")).getByText("winner"),
      ).toBeInTheDocument();
      expect(
        within(entry(match("Winners Bracket Round 1 Match 1"), "Dogwood")).getByText("DQ'd"),
      ).toBeInTheDocument();
      expect(match("Winners Bracket Round 1 Match 1")).toHaveAccessibleName(
        "Winners Bracket Round 1 Match 1: Alder vs Dogwood (DQ'd)",
      );
      // Nobody else is tagged.
      expect(screen.queryAllByText("DQ'd")).toHaveLength(appearances.length);
    });
  });

  it("calls onMatchSelect with the chosen Match's position", async () => {
    const onMatchSelect = vi.fn();
    const { user } = renderWithTheme(
      <Bracket
        {...bracketData(layoutFor("doubleElimination", 4, oneStage()))}
        onMatchSelect={onMatchSelect}
      />,
    );
    expect(matchBoxes("button")).toHaveLength(6);
    await user.click(match("Losers Bracket Round 1 Match 1", "button"));
    expect(onMatchSelect).toHaveBeenCalledWith(L(1, 1));
    // The Reset slot isn't a Match.
    expect(screen.getByRole("note", { name: "Grand Finals Reset" })).not.toHaveAttribute("type");
  });

  it("isn't interactive without onMatchSelect", () => {
    renderWithTheme(<Bracket {...bracketData(layoutFor("singleElimination", 4, oneStage()))} />);
    expect(matchBoxes("button")).toHaveLength(0);
  });

  it("zooms in and out within limits", async () => {
    const { user } = renderWithTheme(
      <Bracket {...bracketData(layoutFor("singleElimination", 4, oneStage()))} />,
    );
    const reset = screen.getByRole("button", { name: "Reset zoom" });
    expect(reset).toHaveTextContent("100%");
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    await user.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(reset).toHaveTextContent("150%");
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
    await user.click(reset);
    expect(reset).toHaveTextContent("100%");
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    await user.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(reset).toHaveTextContent("50%");
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
  });

  it("renders in dark mode with theme tokens", () => {
    renderWithTheme(<Bracket {...bracketData(layoutFor("singleElimination", 4, oneStage()))} />, {
      colorScheme: "dark",
    });
    expect(window.matchMedia("(prefers-color-scheme: dark)").matches).toBe(true);
    const box = match("Winners Bracket Round 1 Match 1");
    expect(box).toHaveClass("bg-card");
    expect(box.className).not.toMatch(/zinc|white|black/);
  });
});
