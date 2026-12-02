// Driving the Score input (ui-core spec §6.3) in tests: a row of Game buttons per Participant,
// labelled "Games won by <Entry Name>".
import { screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";

/** The row of Game buttons under `name`. */
export function gamesFor(name: string): HTMLElement {
  return screen.getByRole("group", { name: `Games won by ${name}` });
}

/** Taps `games` under `name`. */
export async function tapGames(user: UserEvent, name: string, games: number): Promise<void> {
  await user.click(within(gamesFor(name)).getByRole("button", { name: String(games) }));
}

/** The Games selected under `name`, or `null` when none is. */
export function selectedGames(name: string): number | null {
  const pressed = within(gamesFor(name)).queryByRole("button", { pressed: true });
  return pressed === null ? null : Number(pressed.textContent);
}
