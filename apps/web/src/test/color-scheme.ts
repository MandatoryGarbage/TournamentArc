export type ColorScheme = "light" | "dark";
export type Width = "mobile" | "desktop";

/**
 * Makes `prefers-color-scheme` match `scheme`, and `(min-width: 768px)` (where panels become dialogs)
 * match when `width` is "desktop". jsdom has no matchMedia, so this installs one that answers only
 * those queries (every other query is false).
 */
export function setColorScheme(scheme: ColorScheme, width: Width = "mobile"): void {
  window.matchMedia = (query: string): MediaQueryList => {
    const q = query.replace(/\s/g, "");
    return {
      matches: q === `(prefers-color-scheme:${scheme})` || (width === "desktop" && q === "(min-width:768px)"),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    };
  };
}
