import type { PrismaClient } from "@tournamentarc/db";
import { imageVariants } from "@tournamentarc/shared";
import type { ObjectStore } from "./storage";

// The purge job's work (ADR-0006, Cleanup): bucket objects are deleted 7 days after their Image was
// marked removed, so a removal by mistake can still be undone by hand, and no bucket lifecycle rule
// (whose deletions can't be undone) is involved. Run by `scripts/purge-images.ts` on a schedule.

export const PURGE_AFTER_DAYS = 7;

export interface PurgeResult {
  /** Images whose objects and row were deleted. */
  purged: number;
  /** Images that couldn't be, left for the next run. */
  failed: number;
}

/**
 * Deletes the bucket objects of every Image removed more than 7 days before `now`, then its row.
 * Images not removed, or removed less than 7 days ago, are never touched. One Image failing (the
 * bucket is unreachable, something still points at the row) is logged and left for the next run, and
 * doesn't stop the others.
 */
export async function purgeRemovedImages(
  db: PrismaClient,
  store: ObjectStore,
  now: Date = new Date(),
): Promise<PurgeResult> {
  const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * 24 * 60 * 60 * 1000);
  const images = await db.image.findMany({
    where: { removedAt: { not: null, lt: cutoff } },
    select: { id: true, variants: true },
    orderBy: { removedAt: "asc" },
  });

  const result: PurgeResult = { purged: 0, failed: 0 };
  for (const image of images) {
    try {
      const variants = imageVariants.parse(image.variants);
      await store.delete(Object.values(variants).map((v) => v.key));
      await db.image.delete({ where: { id: image.id } });
      result.purged++;
    } catch (error) {
      result.failed++;
      console.error(`purge-images: could not purge Image ${image.id}:`, error);
    }
  }
  return result;
}
