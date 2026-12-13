import { inSequence } from "@tournamentarc/db";
import { RuleViolationError } from "./errors";
import type { Tx } from "./operation";
import { isSiteAdmin } from "./titles";

/** How many Tournaments and Events a User can create in any rolling 24 hours (ADR-0005, Moderation). */
export const DEFAULT_CREATION_LIMIT = 100;
const WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * `CREATION_LIMIT_PER_DAY`, or 100 when it's unset or not a whole number of 0 or more. It exists so
 * tests and a browser check can lower the limit without creating a hundred of everything.
 */
export function creationLimit(env: Record<string, string | undefined> = process.env): number {
  const raw = env.CREATION_LIMIT_PER_DAY?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_CREATION_LIMIT;
  return Number(raw);
}

/**
 * Refuses a User who has already created `limit` Tournaments and Events (together) in the last 24
 * hours, with RuleViolationError CREATION_LIMIT_REACHED saying when they can create again. Site admins
 * are never refused. Call it inside the creating transaction, before the create.
 *
 * It counts rows by `createdById` and `createdAt` and nothing else: deleted rows (`deletedAt`) and
 * taken-down ones (Take down, whichever column marks them) still count, so deleting never resets the
 * limit. A Tournament created inside an Event counts like any other.
 *
 * Two creates by one User at once could both read "9" and both go through, so the check takes an
 * advisory lock per User that's held until the transaction ends: a User's creates run one at a time,
 * and the second sees the first. Other Users aren't held up.
 */
export async function requireUnderCreationLimit(
  tx: Tx,
  userId: string,
  limit: number = creationLimit(),
  now: Date = new Date(),
): Promise<void> {
  if (await isSiteAdmin(tx, userId)) return;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`creation-limit:${userId}`}))`;

  const since = new Date(now.getTime() - WINDOW_MS);
  const where = { createdById: userId, createdAt: { gt: since } };
  const [tournaments, events] = await inSequence(
    () => tx.tournament.findMany({ where, select: { createdAt: true } }),
    () => tx.event.findMany({ where, select: { createdAt: true } }),
  );
  const times = [...tournaments, ...events].map((row) => row.createdAt.getTime()).sort((a, b) => a - b);
  if (times.length < limit) return;

  // Creating again is fine once enough of them are 24 hours old to leave `limit - 1` in the window.
  const frees = new Date(times[times.length - limit]! + WINDOW_MS);
  throw new RuleViolationError(
    "CREATION_LIMIT_REACHED",
    `You can create ${limit} Tournaments and Events a day, and you've reached that. ` +
      `You can create another ${describeWait(frees.getTime() - now.getTime())}, at ${formatUtc(frees)}.`,
  );
}

export function describeWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
  const hours = Math.ceil(minutes / 60);
  return `in about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}

export function formatUtc(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
