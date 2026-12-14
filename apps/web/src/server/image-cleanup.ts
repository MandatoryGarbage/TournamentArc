import type { PrismaClient } from "@tournamentarc/db";
import { descriptionImageReferences, imageVariants } from "@tournamentarc/shared";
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

export interface RetireResult {
  /** Description images found in a saved description, whose `lastReferencedAt` is now. */
  referenced: number;
  /** Description images nothing referred to for 7 days, marked removed. */
  removed: number;
}

/**
 * Marks description images that no saved description has referred to for 7 days as removed, so the
 * purge job deletes them 7 days after that (ADR-0006, Cleanup).
 *
 * A saved description is the `description` of an Event or Tournament that isn't deleted: deleting or
 * taking down an Event or Tournament doesn't remove its images at once, but they stop counting as
 * referenced, so the same 7 days run from then. Each run stamps `lastReferencedAt` on every image it
 * finds referenced, and removes an unreferenced one once its stamp (or its upload, if it was never
 * seen referenced, so an image just uploaded into a draft isn't lost) is 7 days old. Because the
 * stamp is only refreshed when the job runs, an image is kept at least 7 days after it left the last
 * description, and at most 7 days plus the interval between runs. Safe to run twice in a row.
 */
export async function retireUnreferencedDescriptionImages(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<RetireResult> {
  const referenced = await referencedDescriptionImageIds(db);

  const stamped = await db.image.updateMany({
    where: { kind: "DESCRIPTION", removedAt: null, id: { in: [...referenced] } },
    data: { lastReferencedAt: now },
  });

  const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * 24 * 60 * 60 * 1000);
  const removed = await db.image.updateMany({
    where: {
      kind: "DESCRIPTION",
      removedAt: null,
      id: { notIn: [...referenced] },
      OR: [{ lastReferencedAt: { lt: cutoff } }, { lastReferencedAt: null, createdAt: { lt: cutoff } }],
    },
    data: { removedAt: now },
  });

  return { referenced: stamped.count, removed: removed.count };
}

/** The ids of the images the saved Event and Tournament descriptions refer to. */
async function referencedDescriptionImageIds(db: PrismaClient): Promise<Set<string>> {
  const where = { deletedAt: null, description: { contains: "/img/" } };
  const [events, tournaments] = await Promise.all([
    db.event.findMany({ where, select: { description: true } }),
    db.tournament.findMany({ where, select: { description: true } }),
  ]);
  const ids = new Set<string>();
  for (const { description } of [...events, ...tournaments]) {
    for (const ref of descriptionImageReferences(description ?? "")) ids.add(ref.id);
  }
  return ids;
}

export interface RetireUnusedResult {
  /** Unused avatars, banners and logos uploaded over 7 days ago, marked removed. */
  removed: number;
  /** Images that couldn't be marked, left for the next run. */
  failed: number;
}

/**
 * Marks avatars, Event banners and Event logos that nothing uses as removed, once they were uploaded
 * more than 7 days ago, so the purge job deletes them 7 days after that (ADR-0006, Cleanup). This
 * catches an upload that was never saved (a new Event's banner picked and then abandoned, say).
 *
 * An avatar is used while a User's `avatarImageId` is it; a banner or logo while an Event that isn't
 * deleted or taken down (`deletedAt` null) has it as its banner or logo. A deleted or taken-down
 * Event's banner and logo stop counting as used, as its description images stop counting as referenced.
 * Already-removed Images keep their `removedAt`. Safe to run twice in a row; one Image failing is
 * logged and doesn't stop the others.
 */
export async function retireUnusedUploads(
  db: PrismaClient,
  now: Date = new Date(),
): Promise<RetireUnusedResult> {
  const cutoff = new Date(now.getTime() - PURGE_AFTER_DAYS * 24 * 60 * 60 * 1000);
  const liveEvent = { deletedAt: null };
  const unused = await db.image.findMany({
    where: {
      kind: { in: ["AVATAR", "EVENT_BANNER", "EVENT_LOGO"] },
      removedAt: null,
      createdAt: { lt: cutoff },
      avatarOf: { none: {} },
      bannerOf: { none: liveEvent },
      logoOf: { none: liveEvent },
    },
    select: { id: true },
  });

  const result: RetireUnusedResult = { removed: 0, failed: 0 };
  for (const { id } of unused) {
    try {
      // `removedAt: null` keeps a row removed in the meantime (by a Take down, say) as it was.
      const { count } = await db.image.updateMany({
        where: { id, removedAt: null },
        data: { removedAt: now },
      });
      result.removed += count;
    } catch (error) {
      result.failed++;
      console.error(`purge-images: could not mark Image ${id} removed:`, error);
    }
  }
  return result;
}
