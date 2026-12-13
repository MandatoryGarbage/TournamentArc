import type { Metadata } from "next";
import { CARD_HEIGHT, CARD_WIDTH, cardAlt } from "@/lib/og/card";
import { siteUrl } from "@/lib/metadata/event-og";
import { getDb } from "@/server/db";
import type { Db } from "@/server/operation";
import { readCard, type CardRead } from "@/server/og-card";
import { formatVenueTime } from "@/lib/schedule/format";
import type { PagePool, PageStage, TournamentPage } from "@/server/tournament-page";

// Open Graph tags for the public Tournament, Stage and Pool pages (ui-core spec §4 Link previews), so
// a link unfurls in Discord with the Tournament or Stage name, Title, status and Participant count,
// and a generated card (src/lib/og/card.ts, drawn at /og/…). On a Tournament page in an Event the card
// takes the Event's colors, logo and banner (events spec §2.2), which replaces the plain banner the
// Event page itself keeps.

const statusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

const poolName = (pool: Pick<PagePool, "label" | "number">) => pool.label ?? `Pool ${pool.number}`;

/** The generated card as the page's image: the absolute URL with the version that makes it fresh. */
export type OgImage = Pick<CardRead, "card" | "version" | "path">;

/** The tags for a Tournament page, or for a Stage (or Pool) page when `stage` (and `pool`) is given. */
export function buildOgMetadata(
  page: TournamentPage,
  stage?: PageStage | null,
  pool?: PagePool | null,
  image?: OgImage,
): Metadata {
  const count = page.participants.length;
  const participants = `${count} ${count === 1 ? "Participant" : "Participants"}`;
  const subject = stage ? (pool ? `${stage.name}, ${poolName(pool)}` : stage.name) : page.name;
  const status = statusNames[stage ? stage.status : page.status];
  const title = stage ? `${subject} · ${page.name}` : page.name;
  // Link previews are text for everyone, so the start is in the venue's time zone only.
  const start =
    !stage && page.status === "DRAFT" && page.schedule
      ? ` · ${formatVenueTime(page.schedule.startsAt, page.schedule.timeZone)}`
      : "";
  const description = `${page.title.name} · ${status} · ${participants}${start}`;
  const metadata: Metadata = {
    title,
    description,
    openGraph: { type: "website", siteName: "TournamentArc", title, description },
    twitter: { card: "summary", title, description },
  };
  if (!image) return metadata;

  const url = `${siteUrl()}${image.path}?v=${image.version}`;
  const alt = cardAlt(image.card);
  return {
    ...metadata,
    openGraph: { ...metadata.openGraph, images: [{ url, width: CARD_WIDTH, height: CARD_HEIGHT, alt }] },
    twitter: { card: "summary_large_image", title, description, images: [{ url, alt }] },
  };
}

/**
 * The metadata for a route. The read is anonymous (it never looks at the session), so an
 * Unpublished or unknown Tournament, Stage or Pool gives no tags at all: the page itself 404s.
 */
export async function ogMetadataFor(
  input: { event?: string; tournament: string; stage?: string; pool?: string },
  db: Db = getDb(),
): Promise<Metadata> {
  const read = await readCard(db, input);
  if (!read) return {};
  return buildOgMetadata(read.page, read.stage, read.pool, read);
}
