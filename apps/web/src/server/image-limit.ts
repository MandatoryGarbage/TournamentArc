import { RuleViolationError } from "./errors";
import { describeWait, formatUtc } from "./creation-limit";
import type { Db, Tx } from "./operation";
import { isSiteAdmin } from "./titles";

/** How many images a User can upload in any rolling 24 hours (ADR-0006, Limits). */
export const DEFAULT_IMAGE_UPLOAD_LIMIT = 50;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * `IMAGE_UPLOAD_LIMIT_PER_DAY`, or 50 when it's unset or not a whole number of 0 or more. Like
 * `CREATION_LIMIT_PER_DAY`, it exists so tests and a browser check can lower it.
 */
export function imageUploadLimit(env: Record<string, string | undefined> = process.env): number {
  const raw = env.IMAGE_UPLOAD_LIMIT_PER_DAY?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_IMAGE_UPLOAD_LIMIT;
  return Number(raw);
}

/**
 * Refuses a User who has already uploaded `limit` images in the last 24 hours, with RuleViolationError
 * IMAGE_LIMIT_REACHED saying when they can upload again. Site admins are never refused.
 *
 * It counts Image rows by `uploadedById` and `createdAt` and nothing else, so removing an image (or an
 * admin taking it down) never frees a slot. Built like requireUnderCreationLimit: inside the
 * transaction that creates the Image it takes an advisory lock per User, so two uploads at once can't
 * both read 49. Called with the plain client (outside a transaction) it's only a quick early check.
 */
export async function requireUnderImageLimit(
  db: Db | Tx,
  userId: string,
  limit: number = imageUploadLimit(),
  now: Date = new Date(),
): Promise<void> {
  if (await isSiteAdmin(db, userId)) return;
  await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`image-limit:${userId}`}))`;

  const since = new Date(now.getTime() - WINDOW_MS);
  const rows = await db.image.findMany({
    where: { uploadedById: userId, createdAt: { gt: since } },
    select: { createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (rows.length < limit) return;

  // Uploading again is fine once enough are 24 hours old to leave `limit - 1` in the window.
  const frees = new Date(rows[rows.length - limit]!.createdAt.getTime() + WINDOW_MS);
  throw new RuleViolationError(
    "IMAGE_LIMIT_REACHED",
    `You can upload ${limit} images a day, and you've reached that. ` +
      `You can upload another ${describeWait(frees.getTime() - now.getTime())}, at ${formatUtc(frees)}.`,
  );
}
