import type { Metadata } from "next";
import { formatEventDates } from "@/lib/events/format";
import type { EventPage } from "@/server/event-page";

// Text-only Open Graph tags for the Event page (events spec §2.2: the banner joins them with
// branding), so a link unfurls in Discord with the Event's name, dates and location.

export function buildEventMetadata(
  page: Pick<EventPage, "name" | "startDate" | "endDate" | "location">,
): Metadata {
  const title = page.name;
  const description = `${formatEventDates(page.startDate, page.endDate)} · ${page.location}`;
  return {
    title,
    description,
    openGraph: { type: "website", siteName: "TournamentArc", title, description },
    twitter: { card: "summary", title, description },
  };
}
