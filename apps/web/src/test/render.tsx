import { render, type RenderOptions } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { setColorScheme, type ColorScheme } from "./color-scheme";

/**
 * Renders `ui` with the system set to `colorScheme` (light unless given), so anything that reads
 * prefers-color-scheme through matchMedia sees it. Returns Testing Library's queries plus a userEvent `user`.
 */
export function renderWithTheme(
  ui: ReactElement,
  { colorScheme = "light", ...options }: { colorScheme?: ColorScheme } & Omit<RenderOptions, "wrapper"> = {},
) {
  setColorScheme(colorScheme);
  return {
    user: userEvent.setup(),
    ...render(ui, options),
  };
}
