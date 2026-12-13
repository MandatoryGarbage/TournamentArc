import type { Metadata } from "next";
import { withEventImage } from "@/lib/metadata/event-og";
import { getDb } from "@/server/db";
import type { Db } from "@/server/operation";
import { NotFoundError } from "@/server/errors";
import { formatVenueTime } from "@/lib/schedule/format";
import { findPool } from "@/server/stage-page";
import { tournamentPage, type PagePool, type PageStage, type TournamentPage } from "@/server/tournament-page";

// Text-only Open Graph tags for the public pages (ui-core spec §4 Link previews), so a link
// unfurls in Discord with the Tournament or Stage name, Title, status and Participant count.
// Generated Bracket images are deferred (§1).

const statusNames = { DRAFT: "Draft", STARTED: "Started", COMPLETED: "Completed" } as const;

const poolName = (pool: Pick<PagePool, "label" | "number">) => pool.label ?? `Pool ${pool.number}`;

/** The tags for a Tournament page, or for a Stage (or Pool) page when `stage` (and `pool`) is given. */
export function buildOgMetadata(
  page: TournamentPage,
  stage?: PageStage | null,
  pool?: PagePool | null,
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
  // A Tournament in an Event shows the Event's banner (or logo) in the preview (events spec §2.2).
  return withEventImage(
    {
      title,
      description,
      openGraph: { type: "website", siteName: "TournamentArc", title, description },
      twitter: { card: "summary", title, description },
    },
    { bannerImageId: page.eventBannerImageId, logoImageId: page.eventLogoImageId },
  );
}

/**
 * The metadata for a route. The read is anonymous (it never looks at the session), so an
 * Unpublished or unknown Tournament, Stage or Pool gives no tags at all: the page itself 404s.
 */
export async function ogMetadataFor(
  input: { event?: string; tournament: string; stage?: string; pool?: string },
  db: Db = getDb(),
): Promise<Metadata> {
  let page: TournamentPage;
  try {
    page = await tournamentPage(db, null, { slug: input.tournament, eventSlug: input.event });
  } catch (error) {
    if (error instanceof NotFoundError) return {};
    throw error;
  }
  if (input.stage === undefined) return buildOgMetadata(page);
  const stage = page.stages.find((s) => s.slug === input.stage);
  if (!stage) return {};
  if (input.pool === undefined) return buildOgMetadata(page, stage);
  const pool = findPool(stage, input.pool);
  return pool ? buildOgMetadata(page, stage, pool) : {};
}
