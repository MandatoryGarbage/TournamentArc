import type { Metadata } from "next";
import { imageUrl, IMAGE_SIZES } from "@tournamentarc/shared";
import { formatEventDates } from "@/lib/events/format";
import type { EventPage } from "@/server/event-page";

// Open Graph tags for the Event page, so a link unfurls in Discord with the Event's name, dates and
// location, and its banner (events spec §2.2). The same banner goes on the Event's Tournament pages
// (og.ts calls withEventImage).

/** Our own address, which a link preview needs in front of an `/img` path: crawlers don't resolve relative URLs. */
export function siteUrl(): string {
  return (process.env.BETTER_AUTH_URL || "http://localhost:3000").replace(/\/+$/, "");
}

/** What a page of an Event needs to pick its link preview image. */
export interface EventImageIds {
  bannerImageId: string | null;
  logoImageId: string | null;
}

/**
 * Adds the Event's image to `metadata`: the banner (1200x630, a `summary_large_image` card), or with
 * no banner the logo (384x384, a `summary` card). With neither, `metadata` is returned as it is.
 */
export function withEventImage(metadata: Metadata, { bannerImageId, logoImageId }: EventImageIds): Metadata {
  const banner = !!bannerImageId;
  const id = bannerImageId || logoImageId;
  if (!id) return metadata;

  const size = banner ? IMAGE_SIZES.EVENT_BANNER.lg : IMAGE_SIZES.EVENT_LOGO.md;
  const url = `${siteUrl()}${imageUrl(id, banner ? "lg" : "md")}`;
  return {
    ...metadata,
    openGraph: {
      ...metadata.openGraph,
      images: [{ url, width: size.width, height: size.height }],
    },
    twitter: {
      ...metadata.twitter,
      card: banner ? "summary_large_image" : "summary",
      images: [url],
    },
  };
}

export function buildEventMetadata(
  page: Pick<EventPage, "name" | "startDate" | "endDate" | "location" | "bannerImageId" | "logoImageId">,
): Metadata {
  const title = page.name;
  const description = `${formatEventDates(page.startDate, page.endDate)} · ${page.location}`;
  return withEventImage(
    {
      title,
      description,
      openGraph: { type: "website", siteName: "TournamentArc", title, description },
      twitter: { card: "summary", title, description },
    },
    page,
  );
}
