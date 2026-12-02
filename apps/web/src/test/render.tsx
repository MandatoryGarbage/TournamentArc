import { render, type RenderOptions } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe } from "vitest";
import { setColorScheme, type ColorScheme, type Width } from "./color-scheme";

let defaultWidth: Width = "mobile";

/**
 * Renders `ui` with the system set to `colorScheme` (light unless given) and the window `width`
 * (mobile unless given, or the width `forEachWidth` is on), so anything that reads them through
 * matchMedia sees them. Returns Testing Library's queries plus a userEvent `user`.
 */
export function renderWithTheme(
  ui: ReactElement,
  {
    colorScheme = "light",
    width = defaultWidth,
    ...options
  }: { colorScheme?: ColorScheme; width?: Width } & Omit<RenderOptions, "wrapper"> = {},
) {
  setColorScheme(colorScheme, width);
  return {
    user: userEvent.setup(),
    ...render(ui, options),
  };
}

/**
 * Runs the suite once at phone width and once at desktop width, where panels are a bottom sheet and
 * a centered dialog: `renderWithTheme` renders at that width unless told otherwise.
 */
export function forEachWidth(name: string, suite: (width: Width) => void): void {
  describe.each(["mobile", "desktop"] as const)(`${name} (%s)`, (width) => {
    beforeEach(() => {
      defaultWidth = width;
    });
    afterEach(() => {
      defaultWidth = "mobile";
    });
    suite(width);
  });
}
