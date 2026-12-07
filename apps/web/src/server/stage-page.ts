import type { Db } from "./operation";
import { NotFoundError } from "./errors";
import {
  tournamentPageForVisitor,
  type PagePool,
  type PageStage,
  type TournamentPage,
} from "./tournament-page";

// The Stage and Pool pages' read (ui-core spec §4, §7.2): the Tournament page read, narrowed to one
// Stage, or to one Pool of it. Same visibility as the Tournament page.

export interface StagePage {
  page: TournamentPage;
  stage: PageStage;
  /** Set for a Pool page. */
  pool: PagePool | null;
}

/** The URL segment, decoded; a malformed escape is kept as is (and so won't match anything). */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** A Pool by its label, or else by its number. A label wins over a number that looks the same. */
export function findPool(stage: PageStage, slug: string): PagePool | undefined {
  const wanted = decoded(slug);
  const byLabel = stage.pools.find((p) => p.label === wanted);
  if (byLabel) return byLabel;
  return /^[1-9]\d*$/.test(wanted) ? stage.pools.find((p) => p.number === Number(wanted)) : undefined;
}

/**
 * Narrows a Tournament page to a Stage by its slug, and to one of its Pools when `poolSlug` is
 * given. Throws NotFoundError for a Stage or Pool that isn't there.
 */
export function narrowToStage(page: TournamentPage, stageSlug: string, poolSlug?: string): StagePage {
  const stage = page.stages.find((s) => s.slug === decoded(stageSlug));
  if (!stage) throw new NotFoundError("Stage", stageSlug);
  if (poolSlug === undefined) return { page, stage, pool: null };
  const pool = findPool(stage, poolSlug);
  if (!pool) throw new NotFoundError("Pool", poolSlug);
  return { page, stage, pool };
}

/**
 * Public. The Stage page (`poolSlug` omitted) or Pool page read. Throws NotFoundError for an
 * unknown or Unpublished Tournament (see tournamentPageForVisitor), Stage or Pool.
 */
export async function stagePageForVisitor(
  db: Db,
  currentUserId: () => Promise<string | null>,
  input: { event?: string; tournament: string; stage: string; pool?: string },
): Promise<StagePage> {
  const page = await tournamentPageForVisitor(db, currentUserId, {
    slug: input.tournament,
    eventSlug: input.event,
  });
  return narrowToStage(page, input.stage, input.pool);
}
