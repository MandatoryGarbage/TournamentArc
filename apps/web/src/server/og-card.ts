import {
  cardPath,
  cardVersion,
  maxMatchVersion,
  selectCard,
  type Card,
  type CardBranding,
} from "@/lib/og/card";
import { eventBrandingForTournament } from "./event-branding";
import { NotFoundError } from "./errors";
import type { Db } from "./operation";
import { findPool } from "./stage-page";
import { tournamentPage, type PagePool, type PageStage, type TournamentPage } from "./tournament-page";

// The read behind a link-preview card (ui-core spec §4 Link previews): what the card shows, its
// version, and the path of its image. Used by the page's tags (src/lib/metadata/og.ts), which put the
// version in the image's URL, and by the image routes (src/app/og), which draw it.

/** Which page the card is for. `stage` and `pool` are the URL segments (a Pool by its label, or else its number). */
export interface CardTarget {
  event?: string;
  tournament: string;
  stage?: string;
  pool?: string;
}

export interface CardRead {
  card: Card;
  branding: CardBranding | null;
  /** What `?v=` has to be for the image URL to be the current one. */
  version: string;
  /** The image's path, without the version: `/og/t/<tournament>/…`. */
  path: string;
  page: TournamentPage;
  /** The Stage and Pool the page is about, if it is a Stage or Pool page. */
  stage: PageStage | null;
  pool: PagePool | null;
}

/**
 * Public. The card for a Tournament, Stage or Pool page, read like the page itself is for a signed-out
 * visitor, so it's `null` for anything they can't see: Unpublished, deleted or taken down (and in an
 * Unpublished Event), and for a Stage or Pool that isn't there.
 */
export async function readCard(db: Db, target: CardTarget): Promise<CardRead | null> {
  let page: TournamentPage;
  try {
    page = await tournamentPage(db, null, { slug: target.tournament, eventSlug: target.event });
  } catch (error) {
    if (error instanceof NotFoundError) return null;
    throw error;
  }
  const stage =
    target.stage === undefined ? null : (page.stages.find((s) => s.slug === target.stage) ?? null);
  if (target.stage !== undefined && !stage) return null;
  const pool = stage && target.pool !== undefined ? (findPool(stage, target.pool) ?? null) : null;
  if (target.pool !== undefined && !pool) return null;

  // Only a running Tournament's card picks Matches by when they were decided.
  const completedAt = new Map<string, number>();
  if (!stage && page.status === "STARTED") {
    const rows = await db.match.findMany({
      where: { tournamentId: page.tournamentId, status: "COMPLETED" },
      select: { id: true, reportedAt: true, updatedAt: true },
    });
    for (const row of rows) completedAt.set(row.id, (row.reportedAt ?? row.updatedAt).getTime());
  }

  const brand = page.eventSlug === null ? null : await eventBrandingForTournament(db, page.tournamentId);
  const branding: CardBranding | null = brand && {
    mainColor: brand.mainColor,
    accentColor: brand.accentColor,
    bannerImageId: brand.bannerImageId,
    logoImageId: brand.logoImageId,
  };

  const card = selectCard(page, stage, pool, completedAt);
  const version = cardVersion({
    card,
    status: stage ? stage.status : page.status,
    participantCount: page.participants.length,
    maxMatchVersion: maxMatchVersion(page, stage, pool),
    branding,
  });
  const path = cardPath({
    event: page.eventSlug,
    tournament: page.slug,
    stage: stage?.slug,
    // The label, or else the number, which is how a Pool's own page is addressed.
    pool: pool ? (pool.label ?? String(pool.number)) : undefined,
  });
  return { card, branding, version, path, page, stage, pool };
}
