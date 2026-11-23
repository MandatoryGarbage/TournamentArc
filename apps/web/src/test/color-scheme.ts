export type ColorScheme = "light" | "dark";

/**
 * Makes `prefers-color-scheme` match `scheme`. jsdom has no matchMedia, so this installs one that
 * answers only that query (every other query is false).
 */
export function setColorScheme(scheme: ColorScheme): void {
  window.matchMedia = (query: string): MediaQueryList => ({
    matches: query.replace(/\s/g, "") === `(prefers-color-scheme:${scheme})`,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
}
