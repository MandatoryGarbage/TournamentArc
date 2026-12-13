import type { ReactNode } from "react";
import { brandingStyle, hasBranding, isHexColor, type EventBrandingData } from "@/lib/events/branding";
import { EventBanner } from "./event-images";

/**
 * Applies an Event's Branding (events spec §2.2) to everything inside it: sets the color variables
 * (see brandingStyle) and draws a slim band in the main color with an accent rule under it, then the banner image if there is one. Wrap the
 * public pages of an Event, and of its Tournaments, in it, and never a `/manage` page. With no
 * colors or banner it renders `children` as they are, so the default look stays untouched.
 *
 * `preview` is for the Branding section's sample: the same variables, with no band, and a different
 * marker so it can't be mistaken for a branded page.
 */
export function EventBranding({
  branding,
  preview = false,
  className,
  children,
}: {
  branding: EventBrandingData | null | undefined;
  preview?: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (!hasBranding(branding)) return <div className={className}>{children}</div>;
  return (
    <div
      {...(preview ? { "data-event-branding-preview": "" } : { "data-event-branding": "" })}
      style={brandingStyle(branding)}
      className={className}
    >
      {!preview && (isHexColor(branding.mainColor) || isHexColor(branding.accentColor)) && (
        <div aria-hidden className="h-2 border-b-4 border-event-accent bg-event-main" />
      )}
      {!preview && branding.bannerImageId && <EventBanner imageId={branding.bannerImageId} />}
      {children}
    </div>
  );
}
