import { act, fireEvent, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/components/theme-provider";
import { renderWithTheme } from "@/test/render";
import { Bracket } from "./bracket";
import { bracketData, GF, L, layoutFor, oneStage, Played, W } from "./fixtures";
import { SWIPE_DISTANCE } from "./round-by-round";
import type { BracketProps } from "./types";
import { VIEW_CHOICE_KEY } from "./view-choice";

const match = (name: string, role: "group" | "button" = "group") =>
  screen.getByRole(role, { name: new RegExp(`^${name}:`) });

/** The Round list shown now, named after its side and Round, such as "Winners Bracket Round 2". */
const roundList = () => screen.getByRole("list");

/** The Matches in the Round shown now, by name. */
const shownMatches = () =>
  (["group", "button"] as const)
    .flatMap((role) => within(roundList()).queryAllByRole(role, { name: / vs / }))
    .map((el) => el.getAttribute("aria-label")!.split(":")[0]);

const toggle = (name: "Tree" | "Round by Round") => screen.getByRole("button", { name });

/** Renders a Bracket already switched to Round-by-Round, the way a device that chose it would. */
function renderRounds(props: BracketProps) {
  localStorage.setItem(VIEW_CHOICE_KEY, "rounds");
  return renderWithTheme(<Bracket {...props} />);
}

function swipe(el: HTMLElement, dx: number, dy = 0) {
  const start = { pointerId: 1, isPrimary: true, pointerType: "touch", clientX: 200, clientY: 100 };
  fireEvent.pointerDown(el, start);
  fireEvent.pointerUp(el, { ...start, clientX: 200 + dx, clientY: 100 + dy });
}

const se8 = () => layoutFor("singleElimination", 8, oneStage());
const de4 = () => layoutFor("doubleElimination", 4, oneStage());

describe("Bracket view toggle", () => {
  it("draws the tree by default", () => {
    renderWithTheme(<Bracket {...bracketData(se8())} />);
    expect(toggle("Tree")).toHaveAttribute("aria-pressed", "true");
    expect(toggle("Round by Round")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("switches to Round-by-Round and back", async () => {
    const { user } = renderWithTheme(<Bracket {...bracketData(se8())} />);
    await user.click(toggle("Round by Round"));
    expect(toggle("Round by Round")).toHaveAttribute("aria-pressed", "true");
    expect(roundList()).toHaveAccessibleName("Round 1");
    expect(screen.queryByRole("button", { name: "Zoom in" })).not.toBeInTheDocument();
    await user.click(toggle("Tree"));
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("remembers the choice on the device, so it survives a reload", async () => {
    const { user, unmount } = renderWithTheme(<Bracket {...bracketData(se8())} />);
    await user.click(toggle("Round by Round"));
    expect(localStorage.getItem(VIEW_CHOICE_KEY)).toBe("rounds");
    unmount();

    // A reload: a fresh mount reading only what the device remembered.
    const again = renderWithTheme(<Bracket {...bracketData(se8())} />);
    expect(toggle("Round by Round")).toHaveAttribute("aria-pressed", "true");
    expect(roundList()).toBeInTheDocument();
    await again.user.click(toggle("Tree"));
    again.unmount();

    renderWithTheme(<Bracket {...bracketData(se8())} />);
    expect(toggle("Tree")).toHaveAttribute("aria-pressed", "true");
  });

  it("switches every Bracket on the page together", async () => {
    const data = bracketData(se8());
    const { user } = renderWithTheme(
      <>
        <Bracket {...data} label="Pool 1" />
        <Bracket {...data} label="Pool 2" />
      </>,
    );
    const pool1 = screen.getByRole("region", { name: "Pool 1" });
    const pool2 = screen.getByRole("region", { name: "Pool 2" });
    await user.click(within(pool1).getByRole("button", { name: "Round by Round" }));
    expect(within(pool2).getByRole("list")).toBeInTheDocument();
  });

  it("renders the tree on the server and hydrates without a mismatch, then shows the remembered view", async () => {
    localStorage.setItem(VIEW_CHOICE_KEY, "rounds");
    const element = createElement(ThemeProvider, null, createElement(Bracket, bracketData(se8())));
    const html = renderToString(element);
    expect(html).toContain("Zoom in");
    expect(html).not.toContain("Next Round");

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.appendChild(container);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const recoverable = vi.fn();
    let root: ReturnType<typeof hydrateRoot> | undefined;
    await act(async () => {
      root = hydrateRoot(container, element, { onRecoverableError: recoverable });
    });
    expect(recoverable).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    expect(within(container).getByRole("button", { name: "Next Round" })).toBeInTheDocument();
    errors.mockRestore();
    act(() => root!.unmount());
    container.remove();
  });
});

describe("Round-by-Round", () => {
  it("shows one Round at a time, moved with the buttons", async () => {
    const { user } = renderRounds(bracketData(se8()));
    expect(screen.getByRole("heading", { name: "Round 1" })).toBeInTheDocument();
    expect(screen.getByText("1 of 3")).toBeInTheDocument();
    expect(shownMatches()).toEqual([
      "Winners Bracket Round 1 Match 1",
      "Winners Bracket Round 1 Match 2",
      "Winners Bracket Round 1 Match 3",
      "Winners Bracket Round 1 Match 4",
    ]);
    expect(screen.getByRole("button", { name: "Previous Round" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(roundList()).toHaveAccessibleName("Round 2");
    expect(shownMatches()).toEqual(["Winners Bracket Round 2 Match 1", "Winners Bracket Round 2 Match 2"]);
    await user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(shownMatches()).toEqual(["Winners Bracket Round 3 Match 1"]);
    expect(screen.getByRole("button", { name: "Next Round" })).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Previous Round" }));
    expect(roundList()).toHaveAccessibleName("Round 2");
  });

  it("moves between Rounds with a swipe left and right", () => {
    renderRounds(bracketData(se8()));
    swipe(roundList(), -SWIPE_DISTANCE - 10);
    expect(roundList()).toHaveAccessibleName("Round 2");
    swipe(roundList(), -SWIPE_DISTANCE - 10);
    expect(roundList()).toHaveAccessibleName("Round 3");
    // Past the last Round, nothing happens.
    swipe(roundList(), -SWIPE_DISTANCE - 10);
    expect(roundList()).toHaveAccessibleName("Round 3");
    swipe(roundList(), SWIPE_DISTANCE + 10);
    expect(roundList()).toHaveAccessibleName("Round 2");
  });

  it("ignores short drags and mostly vertical ones (scrolling)", () => {
    renderRounds(bracketData(se8()));
    swipe(roundList(), -SWIPE_DISTANCE + 10);
    expect(roundList()).toHaveAccessibleName("Round 1");
    swipe(roundList(), -SWIPE_DISTANCE - 10, 200);
    expect(roundList()).toHaveAccessibleName("Round 1");
  });

  it("has no Losers Bracket tab in Single Elimination", () => {
    renderRounds(bracketData(se8()));
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByText("Losers Bracket")).not.toBeInTheDocument();
  });

  it("has Winners Bracket and Losers Bracket tabs in Double Elimination, with Grand Finals and the Reset at the end of the Winners Bracket", async () => {
    const { user } = renderRounds(bracketData(de4()));
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Winners Bracket",
      "Losers Bracket",
    ]);
    expect(screen.getByRole("tab", { name: "Winners Bracket" })).toHaveAttribute("aria-selected", "true");
    expect(roundList()).toHaveAccessibleName("Winners Bracket Round 1");
    expect(screen.getByText("1 of 4")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Next Round" }));
    await user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(roundList()).toHaveAccessibleName("Winners Bracket Grand Finals");
    expect(shownMatches()).toEqual(["Grand Finals"]);
    await user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(roundList()).toHaveAccessibleName("Winners Bracket Grand Finals Reset");
    expect(within(roundList()).getByRole("note", { name: "Grand Finals Reset" })).toHaveTextContent(
      "Reset (if needed)",
    );

    await user.click(screen.getByRole("tab", { name: "Losers Bracket" }));
    expect(roundList()).toHaveAccessibleName("Losers Bracket Round 1");
    expect(shownMatches()).toEqual(["Losers Bracket Round 1 Match 1"]);
    await user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(shownMatches()).toEqual(["Losers Bracket Round 2 Match 1"]);

    // Each tab keeps its own Round.
    await user.click(screen.getByRole("tab", { name: "Winners Bracket" }));
    expect(roundList()).toHaveAccessibleName("Winners Bracket Grand Finals Reset");
  });

  it("opens on the Round being played", () => {
    const played = new Played(se8())
      .start()
      .win(W(1, 1), "A")
      .win(W(1, 2), "A")
      .win(W(1, 3), "A")
      .win(W(1, 4), "A")
      .call(W(2, 1));
    renderRounds(played.data());
    expect(roundList()).toHaveAccessibleName("Round 2");
    expect(within(match("Winners Bracket Round 2 Match 1")).getByText("on now")).toBeInTheDocument();
  });

  it("follows the tree's Bye, Reset, DQ and Qualifier rules", async () => {
    // Byes: Seeds 1 and 2 go straight to Round 2, and no Bye is drawn.
    const byes = renderRounds(bracketData(layoutFor("singleElimination", 6, oneStage())));
    // Round 1 Matches 1 and 3 would have been against a Bye, so they aren't Matches.
    expect(shownMatches()).toEqual(["Winners Bracket Round 1 Match 2", "Winners Bracket Round 1 Match 4"]);
    expect(screen.queryByText(/bye/i)).not.toBeInTheDocument();
    await byes.user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(within(match("Winners Bracket Round 2 Match 1")).getByText("Alder")).toBeInTheDocument();
    byes.unmount();

    // DQ: "DQ" in place of the Score, and the "DQ'd" tag for a DQ from the Tournament.
    const dq = new Played(de4()).start().dq(W(1, 1), "B").dqFromTournament(1);
    const dqs = renderRounds(dq.data());
    const box = match("Winners Bracket Round 1 Match 1");
    expect(within(box).getByText("DQ")).toBeInTheDocument();
    expect(within(box).getByText("DQ'd")).toBeInTheDocument();
    expect(within(box).getByText("winner")).toBeInTheDocument();
    dqs.unmount();

    // Reset: gone once the Winners Bracket Participant wins Grand Finals.
    const won = new Played(de4())
      .start()
      .win(W(1, 1), "A")
      .win(W(1, 2), "A")
      .win(W(2, 1), "A")
      .win(L(1, 1), "A")
      .win(L(2, 1), "A")
      .win(GF, "A");
    const done = renderRounds(won.data());
    // Every Match is Completed, so it opens on the last page: Grand Finals, with no Reset after it.
    expect(roundList()).toHaveAccessibleName("Winners Bracket Grand Finals");
    expect(screen.getByText("3 of 3")).toBeInTheDocument();
    expect(screen.queryByText("Reset (if needed)")).not.toBeInTheDocument();
    done.unmount();

    // Qualifier slots: the last page of a Pool's side.
    const pools = layoutFor("doubleElimination", 16, [
      { cut: 8, pools: 2, firstTo: 2 },
      { cut: null, pools: 1, firstTo: 3 },
    ]);
    const pool = renderWithTheme(
      <Bracket
        {...bracketData(pools, { stageNames: ["Pools", "Top 8"] })}
        section={{ kind: "pool", stage: 1, pool: 1 }}
      />,
    );
    await pool.user.click(screen.getByRole("button", { name: "Next Round" }));
    await pool.user.click(screen.getByRole("button", { name: "Next Round" }));
    expect(roundList()).toHaveAccessibleName("Winners Bracket Qualifiers");
    expect(
      within(roundList()).getAllByRole("group", { name: "Qualifier → Top 8 (Winners Bracket)" }),
    ).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Next Round" })).toBeDisabled();
  });

  it("calls onMatchSelect when a Match is chosen, but not at the end of a swipe across it", async () => {
    const onMatchSelect = vi.fn();
    const { user } = renderRounds({ ...bracketData(de4()), onMatchSelect });
    await user.click(match("Winners Bracket Round 1 Match 2", "button"));
    expect(onMatchSelect).toHaveBeenCalledWith(W(1, 2));

    onMatchSelect.mockClear();
    const box = match("Winners Bracket Round 1 Match 1", "button");
    swipe(box, -SWIPE_DISTANCE - 10);
    fireEvent.click(box);
    expect(onMatchSelect).not.toHaveBeenCalled();
    expect(roundList()).toHaveAccessibleName("Winners Bracket Round 2");
  });

  it("calls onMatchSelect in the tree too", async () => {
    const onMatchSelect = vi.fn();
    const { user } = renderWithTheme(<Bracket {...bracketData(de4())} onMatchSelect={onMatchSelect} />);
    await user.click(match("Losers Bracket Round 1 Match 1", "button"));
    expect(onMatchSelect).toHaveBeenCalledWith(L(1, 1));
  });

  it("renders in dark mode with theme tokens", () => {
    localStorage.setItem(VIEW_CHOICE_KEY, "rounds");
    renderWithTheme(<Bracket {...bracketData(se8())} />, { colorScheme: "dark" });
    expect(document.documentElement).toHaveClass("dark");
    expect(roundList()).toHaveClass("bg-muted/30");
    expect(match("Winners Bracket Round 1 Match 1")).toHaveClass("bg-card");
  });
});
