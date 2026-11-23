import { render, type RenderOptions } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { ThemeProvider } from "@/components/theme-provider";
import { setColorScheme, type ColorScheme } from "./color-scheme";

/**
 * Renders `ui` the way the app does, inside the ThemeProvider, with the system set to `colorScheme`
 * (light unless given). Returns Testing Library's queries plus a userEvent `user`.
 */
export function renderWithTheme(
  ui: ReactElement,
  { colorScheme = "light", ...options }: { colorScheme?: ColorScheme } & Omit<RenderOptions, "wrapper"> = {},
) {
  setColorScheme(colorScheme);
  return {
    user: userEvent.setup(),
    ...render(ui, { wrapper: ThemeProvider, ...options }),
  };
}
