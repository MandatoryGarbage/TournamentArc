import { projectRemaining } from "@tournamentarc/bracket-engine";
import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderWithTheme } from "@/test/render";
import { Bracket } from "./bracket";
import { bracketData, GF, layoutFor, oneStage, Played, RESET, W } from "./fixtures";
import type { BracketData } from "./types";
import { bracketView, type NodeView } from "./view";
import { VIEW_CHOICE_KEY } from "./view-choice";

const match = (name: string) => screen.getByRole("group", { name: new RegExp(`^${name}:`) });
const checkbox = () => screen.getByRole("checkbox", { name: "Show projected results" });

const pools = () =>
  layoutFor("doubleElimination", 16, [
    { cut: 8, pools: 2, firstTo: 2 },
    { cut: null, pools: 1, firstTo: 3 },
  ]);

const project = (data: BracketData) =>
  projectRemaining(
    {
      layout: data.layout,
      reset: data.reset,
      dqFromTournament: data.participants.filter((p) => p.dqFromTournament).map((p) => p.seed),
    },
    data.matches,
  );

const nodes = (data: BracketData, section?: Parameters<typeof bracketView>[1]) =>
  bracketView(data, section, project(data)).sides.flatMap((s) => s.nodes);
const matchNode = (all: NodeView[], key: string) =>
  all.find((n): n is Extract<NodeView, { kind: "match" }> => n.kind === "match" && n.key === key)!;

describe("bracketView with a projection", () => {
  it("fills every slot of Double Elimination with Pools through Grand Finals, with Seed 1 the winner", () => {
    const data = bracketData(pools());
    const all = nodes(data);
    for (const n of all) {
      if (n.kind === "match")
        expect(
          n.entries.every((e) => e.participant !== null),
          n.key,
        ).toBe(true);
    }
    const gf = matchNode(all, "grandFinals:1:1");
    expect(gf.entries.map((e) => e.participant?.seed)).toEqual([1, 2]);
    expect(gf.projected).toBe(true);
    // Seed 1 comes from the Winners Bracket and wins, so no Reset.
    expect(all.some((n) => n.key === "grandFinals:2:1")).toBe(false);
    const winner = all.find((n) => n.kind === "winner");
    expect(winner?.kind === "winner" && winner.entry).toMatchObject({
      participant: { seed: 1 },
      projected: true,
    });
  });

  it("keeps real results and marks only what's projected", () => {
    const played = new Played(layoutFor("singleElimination", 8, oneStage())).start().win(W(1, 2), "B");
    const all = nodes(played.data());
    const upset = matchNode(all, "winners:1:2");
    expect(upset.projected).toBe(false);
    expect(upset.entries.map((e) => [e.participant?.seed, e.score, e.winner, e.projected ?? false])).toEqual([
      [4, "0", false, false],
      [5, "2", true, false],
    ]);
    // Seed 5 is carried forward for real; Seed 1 is projected to win Round 1.
    const next = matchNode(all, "winners:2:1");
    expect(next.entries.map((e) => [e.participant?.seed, e.projected ?? false])).toEqual([
      [1, true],
      [5, false],
    ]);
    expect(next.entries[0].projectedWinner).toBe(true);
    // A Ready Match keeps its real Participants and projects the higher Seed to win.
    const ready = matchNode(all, "winners:1:1");
    expect(ready.projected).toBe(false);
    expect(ready.entries.map((e) => e.projectedWinner ?? false)).toEqual([true, false]);
  });

  it("draws Grand Finals Reset as a projected Match only when the Losers Bracket Participant is the higher Seed", () => {
    const layout = layoutFor("doubleElimination", 4, oneStage());
    // Seed 1 loses Winners Bracket Round 1, then wins the Losers Bracket.
    const played = new Played(layout).start().win(W(1, 1), "B").win(W(1, 2), "A").win(W(2, 1), "B");
    const toGrandFinals = played.data();
    const all = nodes(toGrandFinals);
    const reset = matchNode(all, "grandFinals:2:1");
    expect(reset.projected).toBe(true);
    expect(reset.entries.map((e) => e.participant?.seed)).toEqual([2, 1]);
    expect(all.some((n) => n.kind === "resetIfNeeded")).toBe(false);

    // With Reset off, there's nothing after Grand Finals but the winner.
    const off = nodes({ ...toGrandFinals, reset: false });
    expect(off.some((n) => n.key === "grandFinals:2:1" || n.kind === "resetIfNeeded")).toBe(false);
  });

  it("fills a Pool section's Qualifier slots, and draws no winner where the section doesn't end the Bracket", () => {
    const data = bracketData(pools());
    const all = nodes(data, { kind: "pool", stage: 1, pool: 1 });
    const qualifiers = all.filter((n) => n.kind === "qualifier");
    expect(qualifiers.length).toBeGreaterThan(0);
    for (const q of qualifiers) {
      expect(q.kind === "qualifier" && q.entry.participant).not.toBeNull();
      expect(q.kind === "qualifier" && q.entry.projected).toBe(true);
    }
    expect(all.some((n) => n.kind === "winner")).toBe(false);
    // The last Stage's Pool ends in the winner.
    expect(nodes(data, { kind: "pool", stage: 2, pool: 1 }).some((n) => n.kind === "winner")).toBe(true);
  });

  it("shows the real winner, unprojected, once the Tournament is complete", () => {
    const played = new Played(layoutFor("singleElimination", 2, oneStage())).start().win(W(1, 1), "B");
    const winner = nodes(played.data()).find((n) => n.kind === "winner");
    expect(winner?.kind === "winner" && winner.entry).toMatchObject({
      participant: { seed: 2 },
      winner: true,
    });
    expect(winner?.kind === "winner" && winner.entry.projected).toBeFalsy();
  });
});

describe("Show projected results", () => {
  it("is off on every load, and the Bracket is drawn exactly as without it", () => {
    renderWithTheme(<Bracket {...bracketData(layoutFor("singleElimination", 4, oneStage()))} />);
    expect(checkbox()).not.toBeChecked();
    expect(match("Winners Bracket Round 2 Match 1")).toHaveAccessibleName(
      "Winners Bracket Round 2 Match 1: to be decided vs to be decided",
    );
    expect(screen.queryByText(/higher Seed wins/)).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: /winner:/i })).not.toBeInTheDocument();
  });

  it("fills undecided slots with projected Participants, styled apart from results, with a legend", async () => {
    const played = new Played(layoutFor("singleElimination", 4, oneStage())).start().win(W(1, 1), "A");
    const { user } = renderWithTheme(<Bracket {...played.data()} />);
    await user.click(checkbox());

    const final = match("Winners Bracket Round 2 Match 1");
    expect(final).toHaveAccessibleName("Winners Bracket Round 2 Match 1: Alder vs Birch (projected)");
    expect(final.className).toMatch(/border-dashed/);
    const birch = within(final).getByText("Birch");
    expect(birch).toHaveAttribute("data-projected");
    expect(birch).toHaveClass("italic", "text-muted-foreground");
    // Alder is there for real, and nothing projected has a Score.
    expect(within(final).getByText("Alder")).not.toHaveAttribute("data-projected");
    expect(within(final).getAllByText("projected winner")).toHaveLength(1);
    expect(within(final).queryByText("winner")).not.toBeInTheDocument();

    expect(screen.getByRole("group", { name: "Projected winner: Alder (projected)" })).toBeInTheDocument();
    expect(screen.getByText(/assumes the higher Seed wins every remaining Match/)).toBeInTheDocument();

    // Turning it off draws the Bracket as before.
    await user.click(checkbox());
    expect(match("Winners Bracket Round 2 Match 1")).toHaveAccessibleName(
      "Winners Bracket Round 2 Match 1: Alder vs to be decided",
    );
  });

  it("works in Round by Round, with the winner as the last page", async () => {
    localStorage.setItem(VIEW_CHOICE_KEY, "rounds");
    const { user } = renderWithTheme(
      <Bracket {...bracketData(layoutFor("doubleElimination", 4, oneStage()))} />,
    );
    await user.click(checkbox());
    for (let i = 0; i < 3; i++) await user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(screen.getByRole("heading", { name: "Projected winner" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Projected winner: Alder (projected)" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous Round" }));
    expect(
      screen.getByRole("group", { name: /^Grand Finals: Alder \(projected\) vs Birch \(projected\)$/ }),
    ).toBeInTheDocument();
  });

  it("draws the projected Reset in place of the 'Reset (if needed)' slot", async () => {
    const played = new Played(layoutFor("doubleElimination", 4, oneStage()))
      .start()
      .win(W(1, 1), "B")
      .win(W(1, 2), "A")
      .win(W(2, 1), "B");
    // Seed 1 wins through the Losers Bracket to Grand Finals.
    for (let m = played.matches.find((s) => s.status === "ready" && s.position.side === "losers"); m;) {
      played.win(m.position, m.participantA === 1 ? "A" : "B");
      m = played.matches.find((s) => s.status === "ready" && s.position.side === "losers");
    }
    expect(played.matches.find((m) => m.position.side === GF.side)).toMatchObject({
      status: "ready",
      participantA: 2,
      participantB: 1,
    });
    const { user } = renderWithTheme(<Bracket {...played.data()} />);
    expect(screen.getByRole("note", { name: "Grand Finals Reset" })).toBeInTheDocument();
    await user.click(checkbox());
    expect(screen.queryByRole("note", { name: "Grand Finals Reset" })).not.toBeInTheDocument();
    const reset = match("Grand Finals Reset");
    expect(reset).toHaveAccessibleName("Grand Finals Reset: Birch (projected) vs Alder (projected)");
    expect(reset.className).toMatch(/border-dashed/);
    expect(RESET.round).toBe(2);
  });

  it("renders projected styling with theme tokens in dark mode", async () => {
    const { user } = renderWithTheme(
      <Bracket {...bracketData(layoutFor("singleElimination", 4, oneStage()))} />,
      { colorScheme: "dark" },
    );
    await user.click(checkbox());
    const final = match("Winners Bracket Round 2 Match 1");
    expect(final.className).not.toMatch(/zinc|white|black|gray/);
    expect(final.className).toMatch(/border-muted-foreground/);
  });
});
