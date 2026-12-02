import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithTheme } from "@/test/render";
import { gamesFor, selectedGames, tapGames } from "@/test/score-input";
import { ScoreInput, type ScoreInputProps } from "./score-input";

function renderInput(props: Partial<ScoreInputProps> = {}) {
  const onSubmit = vi.fn();
  const view = renderWithTheme(
    <ScoreInput names={["Alice", "Bob"]} firstTo={2} onSubmit={onSubmit} {...props} />,
  );
  const submit = () => screen.getByRole("button", { name: "Submit Score" });
  return { ...view, onSubmit, submit };
}

describe("ScoreInput", () => {
  it("shows Game buttons from 0 to First To under each Entry Name, and no typed field or winner button", () => {
    renderInput({ firstTo: 3 });
    for (const name of ["Alice", "Bob"]) {
      const buttons = within(gamesFor(name)).getAllByRole("button");
      expect(buttons.map((b) => b.textContent)).toEqual(["0", "1", "2", "3"]);
    }
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByRole("button", { name: "Alice" })).toBeNull();
    expect(screen.getByText("Alice")).toBeVisible();
    expect(screen.getByText("First To 3")).toBeVisible();
  });

  it.each([
    [2, "Alice", { scoreA: 2, scoreB: 0 }],
    [2, "Bob", { scoreA: 0, scoreB: 2 }],
    [3, "Alice", { scoreA: 3, scoreB: 0 }],
    [3, "Bob", { scoreA: 0, scoreB: 3 }],
  ])(
    "in a First To %i, one tap on First To under %s enables Submit with a sweep",
    async (firstTo, name, score) => {
      const { user, onSubmit, submit } = renderInput({ firstTo });
      await tapGames(user, name, firstTo);

      expect(submit()).toBeEnabled();
      // Nothing submits until Submit is tapped.
      expect(onSubmit).not.toHaveBeenCalled();
      await user.click(submit());
      expect(onSubmit).toHaveBeenCalledWith(score);
    },
  );

  it.each([
    [2, 2, 1],
    [3, 3, 1],
    [3, 3, 2],
  ])("in a First To %i, %i–%i takes two taps", async (firstTo, won, lost) => {
    const { user, onSubmit, submit } = renderInput({ firstTo });
    await tapGames(user, "Alice", won);
    await tapGames(user, "Bob", lost);
    await user.click(submit());
    expect(onSubmit).toHaveBeenCalledWith({ scoreA: won, scoreB: lost });
  });

  it("works in either order: the loser's Games first, then First To", async () => {
    const { user, onSubmit, submit } = renderInput({ firstTo: 3 });
    await tapGames(user, "Bob", 1);
    expect(submit()).toBeDisabled();
    await tapGames(user, "Alice", 3);
    expect(selectedGames("Bob")).toBe(1);
    await user.click(submit());
    expect(onSubmit).toHaveBeenCalledWith({ scoreA: 3, scoreB: 1 });
  });

  it("keeps a loser's count on the other side, and drops a First To there to 0", async () => {
    const { user } = renderInput({ firstTo: 3 });
    await tapGames(user, "Bob", 1);
    await tapGames(user, "Alice", 3);
    expect(selectedGames("Bob")).toBe(1);

    await tapGames(user, "Bob", 3);
    expect(selectedGames("Alice")).toBe(0);
    expect(selectedGames("Bob")).toBe(3);
  });

  it("marks the selected button as pressed", async () => {
    const { user } = renderInput();
    await tapGames(user, "Alice", 2);
    const pressed = within(gamesFor("Alice")).getByRole("button", { name: "2" });
    expect(pressed).toHaveAttribute("aria-pressed", "true");
    expect(within(gamesFor("Alice")).getByRole("button", { name: "1" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("refuses a Score with no winner and says why", async () => {
    const { user, submit } = renderInput({ firstTo: 3 });
    await tapGames(user, "Alice", 2);
    await tapGames(user, "Bob", 1);
    expect(submit()).toBeDisabled();
    expect(screen.getByText("The winner needs exactly 3 Games")).toBeVisible();
  });

  it("pre-selects both sides from initial", () => {
    renderInput({ firstTo: 3, initial: { scoreA: 1, scoreB: 3 } });
    expect(selectedGames("Alice")).toBe(1);
    expect(selectedGames("Bob")).toBe(3);
  });

  it("disables the buttons while saving, keeping the Score", () => {
    renderInput({ saving: true, initial: { scoreA: 2, scoreB: 1 } });
    for (const button of within(gamesFor("Alice")).getAllByRole("button")) expect(button).toBeDisabled();
    expect(selectedGames("Alice")).toBe(2);
  });

  it("wraps the row and keeps phone-sized tap targets for a large First To", () => {
    renderInput({ firstTo: 7 });
    expect(gamesFor("Alice").className).toContain("flex-wrap");
    for (const button of within(gamesFor("Alice")).getAllByRole("button")) {
      expect(button.className).toMatch(/\bh-12\b/);
      expect(button.className).toMatch(/\bmin-w-12\b/);
    }
  });
});
