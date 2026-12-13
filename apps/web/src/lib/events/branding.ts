import type { CSSProperties } from "react";

// An Event's Branding (docs/specs/events.md §2.2): its main and accent colors, as CSS variables for
// the public pages. Pure, so the server, the client and the tests share it.

/** The two colors, `#rrggbb` or `null` for the default look. */
export interface EventBrandingColors {
  mainColor: string | null;
  accentColor: string | null;
}

const HEX = /^#[0-9a-f]{6}$/i;

export function isHexColor(value: string | null | undefined): value is string {
  return value != null && HEX.test(value);
}

/** Black or white, whichever reads better on `hex`. Picks a text color only: colors are never rejected. */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * linear(r!) + 0.7152 * linear(g!) + 0.0722 * linear(b!);
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

/** The banner and logo (ADR-0006): Image ids, `null` for none. */
export interface EventBrandingImages {
  bannerImageId: string | null;
  logoImageId: string | null;
}

/** Everything an Event's Branding can hold. The images are optional so color-only callers still fit. */
export type EventBrandingData = EventBrandingColors & Partial<EventBrandingImages>;

/** Whether there's anything to apply: a color, or a banner. (A logo alone has no wrapper to apply, it sits in the headers.) */
export function hasBranding(branding: EventBrandingData | null | undefined): branding is EventBrandingData {
  return (
    !!branding &&
    (isHexColor(branding.mainColor) || isHexColor(branding.accentColor) || !!branding.bannerImageId)
  );
}

/**
 * The CSS variables for `branding`. `--event-main` and `--event-accent` (with their text colors) feed
 * the `event-main` and `event-accent` Tailwind colors, which fall back to the default theme when
 * unset. The main color also takes over `--primary` (default buttons and badges), and the accent
 * color `--ring` (focus rings), inside the branded subtree. Same in light and dark.
 */
export function brandingStyle(branding: EventBrandingData): CSSProperties {
  const vars: Record<string, string> = {};
  if (isHexColor(branding.mainColor)) {
    const text = readableOn(branding.mainColor);
    vars["--event-main"] = branding.mainColor;
    vars["--event-main-foreground"] = text;
    vars["--primary"] = branding.mainColor;
    vars["--primary-foreground"] = text;
  }
  if (isHexColor(branding.accentColor)) {
    vars["--event-accent"] = branding.accentColor;
    vars["--event-accent-foreground"] = readableOn(branding.accentColor);
    vars["--ring"] = branding.accentColor;
  }
  return vars as CSSProperties;
}
